/*
 * Bot handoffs (bot_list / bot_handoff) and cross-mode @mention dispatch.
 *
 * Adapted in part from rohit3a/t3code (feat/bots-v1, MIT license):
 * - apps/server/src/bots/BotHandoffService.ts
 * - apps/server/src/bots/BotMentionContext.ts
 */

import {
  CommandId,
  MessageId,
  ProjectId,
  ThreadId,
  UniversalError,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type UniversalBotHandoff,
  type UniversalBotHandoffsResult,
  type UniversalBotPermission,
  type UniversalRecord,
} from "@t3tools/contracts";
import { routineSpan } from "@t3tools/shared/observability";
import {
  buildMentionExcerpt,
  extractBotMentions,
  formatHandoffPrompt,
  formatHandoffReturnMessage,
  formatMentionPrompt,
  MAX_HANDOFF_DEPTH,
  normalizeBotHandle,
  resolveBotHandles,
  validateHandoffChain,
} from "@t3tools/shared/universal/botHandles";
import {
  BOT_THREAD_PREFIX,
  botIdOfProject,
  botProjectId,
  isBotProjectId,
  isBotThreadId,
  isBotWorkspace,
  isChannelThreadId,
  isChatProjectId,
} from "@t3tools/shared/universal/chatWorkspace";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { UniversalBotFiles } from "./UniversalBotFiles.ts";
import { UniversalModelChoice } from "./UniversalModelChoice.ts";
import * as UniversalStore from "./UniversalStore.ts";
import { botThreadName } from "./workspace.ts";

export const HANDOFF_DELIVERY_PREFIX = "universal-handoff:";
export const MENTION_DELIVERY_PREFIX = "universal-mention:";
export const HANDOFF_RESULT_PREFIX = "universal-handoff-result:";

const CHANGE_WINDOW = Duration.millis(150);
const SUMMARY_LIMIT = 600;
const DEFAULT_RECENT_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export const isHandoffGeneratedMessageId = (messageId: string): boolean =>
  messageId.startsWith(HANDOFF_DELIVERY_PREFIX) ||
  messageId.startsWith(MENTION_DELIVERY_PREFIX) ||
  messageId.startsWith(HANDOFF_RESULT_PREFIX);

interface StoredHandoffRow {
  readonly id: string;
  readonly kind: string;
  readonly fromThreadId: string;
  readonly fromBotId: string | null;
  readonly toBotId: string;
  readonly toThreadId: string;
  readonly rootHandoffId: string | null;
  readonly depth: number;
  readonly status: string;
  readonly prompt: string;
  readonly resultSummary: string | null;
  readonly createdAt: number;
  readonly completedAt: number | null;
}

interface ResolvedBot {
  readonly record: UniversalRecord;
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly instructions: string;
  readonly permission: UniversalBotPermission;
}

const isUniversalError = Schema.is(UniversalError);

const compactSummary = (text: string): string => {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.length > SUMMARY_LIMIT
    ? `${normalized.slice(0, SUMMARY_LIMIT - 3).trimEnd()}...`
    : normalized;
};

const botPermissionOf = (record: UniversalRecord): UniversalBotPermission => {
  const permission = record.data["permission"];
  if (
    permission === "approval-required" ||
    permission === "auto-accept-edits" ||
    permission === "full-access"
  ) {
    return permission;
  }
  return "approval-required";
};

const shortenTitle = (text: string, fallback: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length > 72 ? `${line.slice(0, 69).trimEnd()}...` : line;
};

export class UniversalHandoffs extends Context.Service<
  UniversalHandoffs,
  {
    /** For MCP `bot_list`: list the person's bots with `@handles` and brief summaries. */
    readonly listBots: (
      callerThreadId: string,
      query?: string,
    ) => Effect.Effect<string, UniversalError>;
    /** For MCP `bot_handoff`: delegate a task to another bot with loop/depth/permission guards. */
    readonly createHandoff: (
      callerThreadId: string,
      input: { readonly to: string; readonly prompt: string },
    ) => Effect.Effect<string, UniversalError>;
    /** Parses `@mentions` from a user message in any non-channel thread and starts mentioned bots. */
    readonly handleUserMessageMention: (input: {
      readonly threadId: string;
      readonly messageId: string;
      readonly text: string;
    }) => Effect.Effect<ReadonlyArray<UniversalBotHandoff>, UniversalError>;
    /** Checks working handoffs/mentions for completed/failed runs and delivers handoff results back. */
    readonly checkCompletions: () => Effect.Effect<number, UniversalError>;
    readonly listForThread: (
      threadId: ThreadId,
    ) => Effect.Effect<UniversalBotHandoffsResult, UniversalError>;
    readonly subscribeForThread: (
      threadId: ThreadId,
    ) => Stream.Stream<UniversalBotHandoffsResult, UniversalError>;
    readonly listRecent: (
      sinceMs?: number,
    ) => Effect.Effect<ReadonlyArray<UniversalBotHandoff>, UniversalError>;
    readonly subscribeChanges: () => Stream.Stream<void>;
  }
>()("t3/universal/UniversalHandoffs") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const files = yield* UniversalBotFiles;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const scheduler = yield* Scheduler.Scheduler;
  const modelChoice = yield* Effect.serviceOption(UniversalModelChoice);
  const scope = yield* Effect.scope;

  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  const seqRef = yield* Ref.make(0);
  const seenMentionPairs = new Set<string>();
  const IDLE_SWEEP_INTERVAL_MS = 60_000;
  const lastPeriodicSweepAt = yield* Ref.make(0);
  const hadPendingHandoffs = yield* Ref.make(true);

  const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({ category: "storage", operation, message, cause });

  const resolveBots = Effect.fn("UniversalHandoffs.resolveBots")(function* () {
    const records = yield* store.list({ kind: "bot", limit: 200 });
    const handles = resolveBotHandles(
      records.map((record) => ({
        id: record.id,
        name: record.title,
        handle: typeof record.data["handle"] === "string" ? record.data["handle"] : undefined,
        createdAt: record.createdAt,
      })),
    );
    const list: Array<ResolvedBot> = records.map((record) => ({
      record,
      id: record.id,
      name: record.title,
      handle: handles.get(record.id) ?? "bot",
      instructions: String(record.data["instructions"] ?? ""),
      permission: botPermissionOf(record),
    }));
    const byId = new Map(list.map((bot) => [bot.id, bot]));
    const byHandle = new Map(list.map((bot) => [bot.handle, bot]));
    return { list, byId, byHandle };
  });

  const hydrateRow = (
    row: StoredHandoffRow,
    byId: ReadonlyMap<string, ResolvedBot>,
  ): UniversalBotHandoff => {
    const target = byId.get(row.toBotId);
    const kind = row.kind === "mention" ? "mention" : "handoff";
    const status =
      row.status === "pending" ||
      row.status === "working" ||
      row.status === "completed" ||
      row.status === "failed"
        ? row.status
        : "failed";
    return {
      id: row.id,
      kind,
      fromThreadId: ThreadId.make(row.fromThreadId),
      fromBotId: row.fromBotId,
      toBotId: row.toBotId,
      toBotName: target?.name ?? "Bot",
      toBotHandle: target?.handle ?? "bot",
      toThreadId: ThreadId.make(row.toThreadId),
      rootHandoffId: row.rootHandoffId,
      depth: Number(row.depth),
      status,
      prompt: row.prompt,
      resultSummary: row.resultSummary,
      createdAt: Number(row.createdAt),
      completedAt: row.completedAt === null ? null : Number(row.completedAt),
    };
  };

  const resolveModelForBot = Effect.fn("UniversalHandoffs.resolveModelForBot")(function* (
    bot: ResolvedBot,
  ) {
    const configured = (bot.record.data["modelSelection"] as ModelSelection | null) ?? undefined;
    if (configured === undefined) return undefined;
    if (Option.isNone(modelChoice)) return configured;
    return yield* modelChoice.value.forProject(botProjectId(bot.id), configured);
  });

  const nextHandoffId = Effect.fn("UniversalHandoffs.nextHandoffId")(function* (
    fromThreadId: string,
    toBotId: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const seq = yield* Ref.updateAndGet(seqRef, (n) => n + 1);
    return `handoff-${botThreadName(toBotId, `${fromThreadId}:${now}:${seq}`)}`;
  });

  const requireCallerBot = Effect.fn("UniversalHandoffs.requireCallerBot")(function* (
    operation: string,
    callerThreadId: string,
  ) {
    if (!isBotThreadId(callerThreadId) || isChannelThreadId(callerThreadId)) {
      return yield* new UniversalError({
        category: "forbidden",
        operation,
        message: "Bot handoffs are only available inside a bot's own conversation.",
      });
    }
    const shell = yield* threads.getThreadShell(ThreadId.make(callerThreadId));
    const botId = shell ? botIdOfProject(shell.projectId) : undefined;
    if (!shell || !botId) {
      return yield* new UniversalError({
        category: "forbidden",
        operation,
        message: "Could not identify the calling bot for this thread.",
      });
    }
    return { shell, botId };
  });

  const listBots = Effect.fn("UniversalHandoffs.listBots")(
    function* (callerThreadId: string, query?: string) {
      const caller = yield* requireCallerBot("bot-list", callerThreadId);
      const { list } = yield* resolveBots();
      const needle = query?.trim().toLowerCase() ?? "";
      const filtered = needle
        ? list.filter(
            (bot) =>
              bot.handle.toLowerCase().includes(needle) ||
              bot.name.toLowerCase().includes(needle) ||
              bot.instructions.toLowerCase().includes(needle),
          )
        : list;
      if (filtered.length === 0) {
        return needle ? `No bots match "${query?.trim()}".` : "No bots are configured yet.";
      }
      const lines = ["Available bots (use @handle with bot_handoff):"];
      for (const bot of filtered) {
        const selfTag = bot.id === caller.botId ? " (you)" : "";
        const summary = bot.instructions.replace(/\s+/g, " ").trim().slice(0, 160);
        const detail = summary ? ` - ${summary}` : "";
        lines.push(`- @${bot.handle} (${bot.name}${selfTag})${detail}`);
      }
      return lines.join("\n");
    },
    Effect.mapError(asUniversalError("bot-list", "Could not list available bots.")),
  );

  const launchTargetBotThread = Effect.fn("UniversalHandoffs.launchTargetBotThread")(
    function* (input: {
      readonly target: ResolvedBot;
      readonly toThreadId: ThreadId;
      readonly title: string;
      readonly messageId: MessageId;
      readonly prompt: string;
      readonly modelSelection: ModelSelection;
      readonly createdBy: "user" | "agent";
    }) {
      const folder = input.target.record.data["workspaceRoot"];
      if (typeof folder !== "string" || !isBotWorkspace(folder)) {
        return yield* new UniversalError({
          category: "invalid-data",
          operation: "launch-target-bot",
          message: `Workspace folder for @${input.target.handle} is missing.`,
        });
      }
      const projectId = ProjectId.make(botProjectId(input.target.id));
      yield* files.write(input.target.record);
      yield* projects.bootstrap({
        commandId: CommandId.make(`${input.target.id}:project`),
        projectId,
        title: input.target.name,
        workspaceRoot: folder,
        defaultModelSelection: input.modelSelection,
        scripts: [],
      });
      // Target bot ALWAYS runs under its own permission, never inheriting the caller's.
      yield* threads.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`${input.toThreadId}:create`),
        threadId: input.toThreadId,
        projectId,
        title: input.title,
        modelSelection: input.modelSelection,
        runtimeMode: input.target.permission,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: input.createdBy,
        creationSource: "server",
      });
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`${input.toThreadId}:handoff-start`),
        threadId: input.toThreadId,
        messageId: input.messageId,
        text: input.prompt,
        attachments: [],
        modelSelection: input.modelSelection,
        createdBy: input.createdBy,
        creationSource: "server",
        dispatchMode: { type: "start_immediately" },
      });
    },
  );

  const createHandoff = Effect.fn("UniversalHandoffs.createHandoff")(
    function* (callerThreadId: string, input: { readonly to: string; readonly prompt: string }) {
      const caller = yield* requireCallerBot("bot-handoff", callerThreadId);
      const { list, byId, byHandle } = yield* resolveBots();
      const fromBot = byId.get(caller.botId);
      if (!fromBot) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "bot-handoff",
          message: "The calling bot no longer exists.",
        });
      }
      const trimmedPrompt = input.prompt.trim();
      if (!trimmedPrompt) {
        return yield* new UniversalError({
          category: "invalid-data",
          operation: "bot-handoff",
          message: "Provide a clear prompt describing the task to hand off.",
        });
      }
      const rawTarget = input.to.trim();
      const normalized = normalizeBotHandle(rawTarget);
      const target =
        (normalized ? byHandle.get(normalized) : undefined) ??
        byId.get(rawTarget) ??
        list.find((candidate) => candidate.name.toLowerCase() === rawTarget.toLowerCase());
      if (!target) {
        const available = list
          .filter((bot) => bot.id !== fromBot.id)
          .map((bot) => `@${bot.handle}`)
          .join(", ");
        return yield* new UniversalError({
          category: "not-found",
          operation: "bot-handoff",
          message: available
            ? `No bot matches "${rawTarget}". Available bots: ${available}.`
            : `No bot matches "${rawTarget}".`,
        });
      }

      const [parentRow] = yield* sql<{
        readonly id: string;
        readonly rootHandoffId: string | null;
        readonly depth: number;
      }>`
        SELECT id, root_handoff_id AS "rootHandoffId", depth
        FROM universal_bot_handoffs
        WHERE to_thread_id = ${callerThreadId}
        ORDER BY created_at DESC LIMIT 1
      `;
      const parentDepth = parentRow ? Number(parentRow.depth) : 0;
      const activeEdges = yield* sql<{
        readonly fromBotId: string | null;
        readonly toBotId: string;
      }>`
        SELECT from_bot_id AS "fromBotId", to_bot_id AS "toBotId"
        FROM universal_bot_handoffs
        WHERE kind = 'handoff' AND status IN ('pending', 'working')
      `;
      const validation = validateHandoffChain({
        fromBotId: fromBot.id,
        toBotId: target.id,
        parentDepth,
        activeEdges,
      });
      if (!validation.ok) {
        return yield* new UniversalError({
          category: "forbidden",
          operation: "bot-handoff",
          message: validation.message,
        });
      }

      const selection = yield* resolveModelForBot(target);
      if (selection === undefined) {
        return yield* new UniversalError({
          category: "invalid-data",
          operation: "bot-handoff",
          message: `Choose a model for ${target.name} (@${target.handle}) first.`,
        });
      }

      const handoffId = yield* nextHandoffId(callerThreadId, target.id);
      const toThreadId = ThreadId.make(
        `${BOT_THREAD_PREFIX}${botThreadName(target.id, handoffId)}`,
      );
      const rootHandoffId = parentRow?.rootHandoffId ?? parentRow?.id ?? handoffId;
      const now = yield* Clock.currentTimeMillis;

      yield* sql`
        INSERT INTO universal_bot_handoffs (
          id, kind, from_thread_id, from_bot_id, to_bot_id, to_thread_id,
          root_handoff_id, depth, status, prompt, result_summary, source_message_id,
          created_at, completed_at
        ) VALUES (
          ${handoffId}, 'handoff', ${callerThreadId}, ${fromBot.id}, ${target.id}, ${toThreadId},
          ${rootHandoffId}, ${validation.depth}, 'working', ${trimmedPrompt}, NULL, NULL,
          ${now}, NULL
        )
      `;

      const deliveredPrompt = formatHandoffPrompt({
        fromBotName: fromBot.name,
        fromBotHandle: fromBot.handle,
        fromThreadId: callerThreadId,
        depth: validation.depth,
        prompt: trimmedPrompt,
      });

      yield* launchTargetBotThread({
        target,
        toThreadId,
        title: shortenTitle(
          `From @${fromBot.handle}: ${trimmedPrompt}`,
          `Handoff from ${fromBot.name}`,
        ),
        messageId: MessageId.make(`${HANDOFF_DELIVERY_PREFIX}${handoffId}`),
        prompt: deliveredPrompt,
        modelSelection: selection,
        createdBy: "agent",
      }).pipe(
        Effect.tapError((error) =>
          Clock.currentTimeMillis.pipe(
            Effect.flatMap(
              (failedAt) =>
                sql`
                UPDATE universal_bot_handoffs
                SET status = 'failed', result_summary = ${compactSummary(error.message)}, completed_at = ${failedAt}
                WHERE id = ${handoffId}
              `,
            ),
            Effect.andThen(notifyChanged),
            Effect.ignore,
          ),
        ),
      );

      yield* Ref.set(hadPendingHandoffs, true);
      yield* notifyChanged;
      return `Handed off to ${target.name} (@${target.handle}) in thread ${toThreadId} (hop ${validation.depth} of ${MAX_HANDOFF_DEPTH}). Their summary will be delivered back to this thread automatically once they finish.`;
    },
    Effect.mapError(asUniversalError("bot-handoff", "Could not hand off work to that bot.")),
  );

  const handleUserMessageMention = Effect.fn("UniversalHandoffs.handleUserMessageMention")(
    function* (input: {
      readonly threadId: string;
      readonly messageId: string;
      readonly text: string;
    }) {
      if (
        isChannelThreadId(input.threadId) ||
        isHandoffGeneratedMessageId(input.messageId) ||
        !input.text.includes("@")
      ) {
        return [] as ReadonlyArray<UniversalBotHandoff>;
      }
      const handles = extractBotMentions(input.text);
      if (handles.length === 0) return [] as ReadonlyArray<UniversalBotHandoff>;

      const { byId, byHandle } = yield* resolveBots();
      const matched = handles
        .map((handle) => byHandle.get(handle))
        .filter((bot): bot is ResolvedBot => bot !== undefined);
      if (matched.length === 0) return [] as ReadonlyArray<UniversalBotHandoff>;

      const sourceShell = yield* threads.getThreadShell(ThreadId.make(input.threadId));
      if (!sourceShell) return [] as ReadonlyArray<UniversalBotHandoff>;
      const sourceBotId = botIdOfProject(sourceShell.projectId) ?? null;
      const sourceMode = isBotProjectId(sourceShell.projectId)
        ? ("bots" as const)
        : isChatProjectId(sourceShell.projectId)
          ? ("chat" as const)
          : ("build" as const);

      const targets = matched.filter((bot) => bot.id !== sourceBotId);
      if (targets.length === 0) return [] as ReadonlyArray<UniversalBotHandoff>;

      const recentRows = yield* sql<{ readonly role: string; readonly text: string | null }>`
        SELECT role, json_extract(payload_json, '$.text') AS text
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${input.threadId}
          AND message_id <> ${input.messageId}
          AND role IN ('user', 'assistant')
        ORDER BY created_at DESC, updated_at DESC
        LIMIT 12
      `;
      const excerpt = buildMentionExcerpt(
        [...recentRows].reverse().map((row) => ({ role: row.role, text: row.text ?? "" })),
      );
      const mentionPrompt = formatMentionPrompt({
        sourceMode,
        sourceTitle: sourceShell.title,
        sourceThreadId: input.threadId,
        userMessage: input.text,
        excerpt,
      });

      const created: Array<UniversalBotHandoff> = [];
      for (const target of targets) {
        const pairKey = `${input.messageId}:${target.id}`;
        if (seenMentionPairs.has(pairKey)) continue;
        seenMentionPairs.add(pairKey);
        if (seenMentionPairs.size > 2_000) {
          const oldest = seenMentionPairs.values().next().value;
          if (oldest !== undefined) seenMentionPairs.delete(oldest);
        }

        const existing = yield* sql<{ readonly id: string }>`
          SELECT id FROM universal_bot_handoffs
          WHERE source_message_id = ${input.messageId} AND to_bot_id = ${target.id}
          LIMIT 1
        `;
        if (existing.length > 0) continue;

        const handoffId = yield* nextHandoffId(input.threadId, target.id);
        const toThreadId = ThreadId.make(
          `${BOT_THREAD_PREFIX}${botThreadName(target.id, handoffId)}`,
        );
        const now = yield* Clock.currentTimeMillis;
        const selection = yield* resolveModelForBot(target);

        if (selection === undefined) {
          const summary = `Choose a model for ${target.name} (@${target.handle}) first.`;
          yield* sql`
            INSERT INTO universal_bot_handoffs (
              id, kind, from_thread_id, from_bot_id, to_bot_id, to_thread_id,
              root_handoff_id, depth, status, prompt, result_summary, source_message_id,
              created_at, completed_at
            ) VALUES (
              ${handoffId}, 'mention', ${input.threadId}, ${sourceBotId}, ${target.id}, ${toThreadId},
              ${handoffId}, 0, 'failed', ${input.text.trim()}, ${summary}, ${input.messageId},
              ${now}, ${now}
            )
          `;
          created.push(
            hydrateRow(
              {
                id: handoffId,
                kind: "mention",
                fromThreadId: input.threadId,
                fromBotId: sourceBotId,
                toBotId: target.id,
                toThreadId,
                rootHandoffId: handoffId,
                depth: 0,
                status: "failed",
                prompt: input.text.trim(),
                resultSummary: summary,
                createdAt: now,
                completedAt: now,
              },
              byId,
            ),
          );
          continue;
        }

        yield* sql`
          INSERT INTO universal_bot_handoffs (
            id, kind, from_thread_id, from_bot_id, to_bot_id, to_thread_id,
            root_handoff_id, depth, status, prompt, result_summary, source_message_id,
            created_at, completed_at
          ) VALUES (
            ${handoffId}, 'mention', ${input.threadId}, ${sourceBotId}, ${target.id}, ${toThreadId},
            ${handoffId}, 0, 'working', ${input.text.trim()}, NULL, ${input.messageId},
            ${now}, NULL
          )
        `;

        const launchFailure = yield* launchTargetBotThread({
          target,
          toThreadId,
          title: shortenTitle(`Mention: ${input.text}`, `Mention from ${sourceShell.title}`),
          messageId: MessageId.make(`${MENTION_DELIVERY_PREFIX}${handoffId}`),
          prompt: mentionPrompt,
          modelSelection: selection,
          createdBy: "user",
        }).pipe(
          Effect.as<string | null>(null),
          Effect.catch((error) =>
            Effect.succeed(compactSummary(error.message) || "Could not start this bot."),
          ),
        );

        if (launchFailure !== null) {
          const failedAt = yield* Clock.currentTimeMillis;
          yield* sql`
            UPDATE universal_bot_handoffs
            SET status = 'failed', result_summary = ${launchFailure}, completed_at = ${failedAt}
            WHERE id = ${handoffId}
          `;
          created.push(
            hydrateRow(
              {
                id: handoffId,
                kind: "mention",
                fromThreadId: input.threadId,
                fromBotId: sourceBotId,
                toBotId: target.id,
                toThreadId,
                rootHandoffId: handoffId,
                depth: 0,
                status: "failed",
                prompt: input.text.trim(),
                resultSummary: launchFailure,
                createdAt: now,
                completedAt: failedAt,
              },
              byId,
            ),
          );
        } else {
          created.push(
            hydrateRow(
              {
                id: handoffId,
                kind: "mention",
                fromThreadId: input.threadId,
                fromBotId: sourceBotId,
                toBotId: target.id,
                toThreadId,
                rootHandoffId: handoffId,
                depth: 0,
                status: "working",
                prompt: input.text.trim(),
                resultSummary: null,
                createdAt: now,
                completedAt: null,
              },
              byId,
            ),
          );
        }
      }

      if (created.length > 0) yield* notifyChanged;
      return created;
    },
    Effect.mapError(asUniversalError("handle-mention", "Could not notify mentioned bots.")),
  );

  const readRunSummary = Effect.fn("UniversalHandoffs.readRunSummary")(function* (input: {
    readonly threadId: string;
    readonly runId: string;
    readonly status: "completed" | "failed";
    readonly errorMessage: string | null;
  }) {
    if (input.status === "failed") {
      const [errorItem] = yield* sql<{ readonly text: string | null }>`
        SELECT COALESCE(
          json_extract(payload_json, '$.message'),
          json_extract(payload_json, '$.text')
        ) AS text
        FROM orchestration_v2_projection_turn_items
        WHERE run_id = ${input.runId} AND type = 'error'
        ORDER BY ordinal DESC LIMIT 1
      `;
      return compactSummary(errorItem?.text ?? input.errorMessage ?? "") || "Run failed.";
    }
    const [replyItem] = yield* sql<{ readonly text: string | null }>`
      SELECT json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_turn_items
      WHERE run_id = ${input.runId} AND type = 'assistant_message'
      ORDER BY ordinal DESC LIMIT 1
    `;
    const fromTurn = compactSummary(replyItem?.text ?? "");
    if (fromTurn) return fromTurn;
    const [replyMsg] = yield* sql<{ readonly text: string | null }>`
      SELECT json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${input.threadId} AND role = 'assistant'
        AND COALESCE(json_extract(payload_json, '$.text'), '') <> ''
      ORDER BY created_at DESC, updated_at DESC LIMIT 1
    `;
    return compactSummary(replyMsg?.text ?? "") || "Finished.";
  });

  const deliverHandoffReturn = Effect.fn("UniversalHandoffs.deliverHandoffReturn")(
    function* (input: {
      readonly handoff: StoredHandoffRow;
      readonly status: "completed" | "failed";
      readonly summary: string;
      readonly byId: ReadonlyMap<string, ResolvedBot>;
    }) {
      const callerShell = yield* threads.getThreadShell(ThreadId.make(input.handoff.fromThreadId));
      if (!callerShell || callerShell.archivedAt !== null) return;
      const toBot = input.byId.get(input.handoff.toBotId);
      const toBotName = toBot?.name ?? "Bot";
      const toBotHandle = toBot?.handle ?? "bot";
      const selection = Option.isNone(modelChoice)
        ? callerShell.modelSelection
        : yield* modelChoice.value.forProject(callerShell.projectId, callerShell.modelSelection);

      const text = formatHandoffReturnMessage({
        toBotName,
        toBotHandle,
        toThreadId: input.handoff.toThreadId,
        status: input.status,
        summary: input.summary,
      });
      const dispatchMode =
        callerShell.status === "running"
          ? ({ type: "queue_after_active" } as const)
          : ({ type: "start_immediately" } as const);

      yield* threads
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`handoff-return:${input.handoff.id}`),
          threadId: ThreadId.make(input.handoff.fromThreadId),
          messageId: MessageId.make(`${HANDOFF_RESULT_PREFIX}${input.handoff.id}`),
          text,
          attachments: [],
          modelSelection: selection,
          createdBy: "agent",
          creationSource: "server",
          dispatchMode,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not deliver handoff result back to caller thread.", cause),
          ),
        );
    },
  );

  const checkCompletions = Effect.fn("UniversalHandoffs.checkCompletions", {
    attributes: routineSpan,
  })(
    function* () {
      const pending = yield* sql<StoredHandoffRow>`
        SELECT id, kind, from_thread_id AS "fromThreadId", from_bot_id AS "fromBotId",
          to_bot_id AS "toBotId", to_thread_id AS "toThreadId",
          root_handoff_id AS "rootHandoffId", depth, status, prompt,
          result_summary AS "resultSummary", created_at AS "createdAt",
          completed_at AS "completedAt"
        FROM universal_bot_handoffs
        WHERE status IN ('pending', 'working')
        ORDER BY created_at ASC
        LIMIT 50
      `;
      yield* Ref.set(hadPendingHandoffs, pending.length > 0);
      if (pending.length === 0) return 0;

      const { byId } = yield* resolveBots();
      const now = yield* Clock.currentTimeMillis;
      let transitionedCount = 0;

      for (const row of pending) {
        const [latestRun] = yield* sql<{
          readonly runId: string;
          readonly status: string;
          readonly errorMessage: string | null;
        }>`
          SELECT run_id AS "runId", status,
            COALESCE(
              json_extract(payload_json, '$.failure.message'),
              json_extract(payload_json, '$.error.message')
            ) AS "errorMessage"
          FROM orchestration_v2_projection_runs
          WHERE thread_id = ${row.toThreadId}
          ORDER BY ordinal DESC LIMIT 1
        `;
        if (!latestRun || (latestRun.status !== "completed" && latestRun.status !== "failed")) {
          continue;
        }
        const terminalStatus: "completed" | "failed" =
          latestRun.status === "failed" ? "failed" : "completed";
        const summary = yield* readRunSummary({
          threadId: row.toThreadId,
          runId: latestRun.runId,
          status: terminalStatus,
          errorMessage: latestRun.errorMessage,
        });

        const transitioned = yield* sql.withTransaction(
          Effect.gen(function* () {
            const [current] = yield* sql<{ readonly status: string }>`
              SELECT status FROM universal_bot_handoffs WHERE id = ${row.id}
            `;
            if (!current || (current.status !== "pending" && current.status !== "working")) {
              return false;
            }
            yield* sql`
              UPDATE universal_bot_handoffs
              SET status = ${terminalStatus}, result_summary = ${summary}, completed_at = ${now}
              WHERE id = ${row.id}
            `;
            return true;
          }),
        );

        if (!transitioned) continue;
        transitionedCount += 1;

        if (row.kind === "handoff") {
          yield* deliverHandoffReturn({
            handoff: row,
            status: terminalStatus,
            summary,
            byId,
          });
        }
      }

      if (transitionedCount > 0) yield* notifyChanged;
      return transitionedCount;
    },
    Effect.mapError(asUniversalError("check-completions", "Could not update bot handoff status.")),
  );

  const listForThread = Effect.fn("UniversalHandoffs.listForThread")(
    function* (threadId: ThreadId) {
      const { byId } = yield* resolveBots();
      const rows = yield* sql<StoredHandoffRow>`
        SELECT id, kind, from_thread_id AS "fromThreadId", from_bot_id AS "fromBotId",
          to_bot_id AS "toBotId", to_thread_id AS "toThreadId",
          root_handoff_id AS "rootHandoffId", depth, status, prompt,
          result_summary AS "resultSummary", created_at AS "createdAt",
          completed_at AS "completedAt"
        FROM universal_bot_handoffs
        WHERE from_thread_id = ${threadId}
        ORDER BY created_at DESC
        LIMIT 25
      `;
      return { handoffs: rows.map((row) => hydrateRow(row, byId)) };
    },
    Effect.mapError(asUniversalError("list-thread-handoffs", "Could not load thread handoffs.")),
  );

  const subscribeForThread = (threadId: ThreadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(listForThread(threadId)),
          Stream.fromSubscription(subscription).pipe(
            Stream.groupedWithin(100, CHANGE_WINDOW),
            Stream.mapEffect(() =>
              listForThread(threadId).pipe(
                Effect.map((result): ReadonlyArray<UniversalBotHandoffsResult> => [result]),
                Effect.orElseSucceed((): ReadonlyArray<UniversalBotHandoffsResult> => []),
              ),
            ),
            Stream.flattenIterable,
          ),
        );
      }),
    );

  const listRecent = Effect.fn("UniversalHandoffs.listRecent")(
    function* (sinceMs?: number) {
      const now = yield* Clock.currentTimeMillis;
      const cutoff = sinceMs ?? now - DEFAULT_RECENT_DAYS_MS;
      const { byId } = yield* resolveBots();
      const rows = yield* sql<StoredHandoffRow>`
        SELECT id, kind, from_thread_id AS "fromThreadId", from_bot_id AS "fromBotId",
          to_bot_id AS "toBotId", to_thread_id AS "toThreadId",
          root_handoff_id AS "rootHandoffId", depth, status, prompt,
          result_summary AS "resultSummary", created_at AS "createdAt",
          completed_at AS "completedAt"
        FROM universal_bot_handoffs
        WHERE status IN ('pending', 'working')
          OR COALESCE(completed_at, created_at) >= ${cutoff}
        ORDER BY COALESCE(completed_at, created_at) DESC
        LIMIT 100
      `;
      return rows.map((row) => hydrateRow(row, byId));
    },
    Effect.mapError(asUniversalError("list-recent-handoffs", "Could not load recent handoffs.")),
  );

  const subscribeChanges = () =>
    Stream.unwrap(
      PubSub.subscribe(changes).pipe(Effect.map((sub) => Stream.fromSubscription(sub))),
    );

  const onDomainEvent = (event: OrchestrationV2DomainEvent) => {
    if (
      event.type === "message.updated" &&
      event.payload.role === "user" &&
      event.payload.createdBy === "user" &&
      !event.payload.streaming &&
      event.payload.scheduledTaskId === undefined &&
      !isChannelThreadId(event.payload.threadId) &&
      !isHandoffGeneratedMessageId(event.payload.id) &&
      event.payload.text.includes("@")
    ) {
      return handleUserMessageMention({
        threadId: event.payload.threadId,
        messageId: event.payload.id,
        text: event.payload.text,
      }).pipe(
        Effect.asVoid,
        Effect.catchCause((cause) =>
          Effect.logWarning("Cross-mode @mention dispatch failed.", cause),
        ),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
    }
    if (event.type === "run.updated" && isBotThreadId(event.threadId)) {
      return checkCompletions().pipe(
        Effect.asVoid,
        Effect.catchCause((cause) => Effect.logWarning("Handoff completion check failed.", cause)),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
    }
    return Effect.void;
  };

  yield* Stream.runForEach(threads.streamDomainEvents, onDomainEvent).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning("UniversalHandoffs event listener restarted.", cause),
    ),
    Effect.retry(Schedule.spaced("10 seconds")),
    Effect.ignore,
    Effect.forkIn(scope),
  );

  yield* scheduler.register(
    "universal-handoffs:completions",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const busy = yield* Ref.get(hadPendingHandoffs);
      if (!busy && now - (yield* Ref.get(lastPeriodicSweepAt)) < IDLE_SWEEP_INTERVAL_MS) return;
      yield* Ref.set(lastPeriodicSweepAt, now);
      yield* checkCompletions();
    }).pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.logWarning("Periodic handoff completion sweep failed.", cause),
      ),
    ),
  );

  return UniversalHandoffs.of({
    listBots,
    createHandoff,
    handleUserMessageMention,
    checkCompletions,
    listForThread,
    subscribeForThread,
    listRecent,
    subscribeChanges,
  });
});

export const layer = Layer.effect(UniversalHandoffs, make);
