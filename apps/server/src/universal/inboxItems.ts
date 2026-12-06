import type {
  ScheduledTask,
  UniversalAppRequest,
  UniversalBotFactoryRequest,
  UniversalBotHandoff,
  UniversalChannel,
  UniversalInboxItem,
} from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { clockTime } from "@t3tools/shared/universal/backupModels";
import {
  botIdOfProject,
  channelIdOfThread,
  isBotProjectId,
} from "@t3tools/shared/universal/chatWorkspace";

/** Done items older than this leave the Inbox. Problems and requests stay while they last. */
export const INBOX_DONE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const TEXT_LENGTH = 200;
/** A bot says this when a scheduled check found nothing worth interrupting anyone for. */
const QUIET_REPLY = "NOTHING NEW";

/** The part of a thread the Inbox reads, with times in milliseconds. */
export interface InboxThread {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly status: string;
  readonly latestRunId: string | null;
  readonly latestRunCompletedAt: number | null;
  readonly lastError: string | null;
  readonly pendingRequest: {
    readonly id: string;
    readonly kind: string;
    readonly createdAt: number;
    readonly blocking: boolean;
  } | null;
  /** The assistant's latest visible reply, if the latest visible message is one. */
  readonly latestReply: { readonly text: string; readonly at: number } | null;
  readonly updatedAt: number;
  readonly archived: boolean;
}

export interface InboxStall {
  readonly runId: string;
  readonly threadId: string;
  readonly silentSince: number;
  readonly retried: boolean;
}

export interface InboxSources {
  readonly now: number;
  /** Bot id to its name now. */
  readonly bots: ReadonlyMap<string, string>;
  readonly threads: ReadonlyArray<InboxThread>;
  readonly appRequests: ReadonlyArray<UniversalAppRequest>;
  readonly channels: ReadonlyArray<UniversalChannel>;
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly stalls: ReadonlyArray<InboxStall>;
  readonly seen: ReadonlySet<string>;
  /** Failed runs waiting for a model to come off its limit, with when one is back. */
  readonly waits?: ReadonlyMap<string, number>;
  /** Recent bot handoffs and cross-mode `@mentions`. */
  readonly handoffs?: ReadonlyArray<UniversalBotHandoff>;
  /** Pending bot-creation proposals from the built-in Bot Designer (Architect). */
  readonly factoryRequests?: ReadonlyArray<UniversalBotFactoryRequest>;
}

/** A failed run that waits for a model says so, with roughly when it tries again. */
const waitingText = (untilMs: number | undefined): string | null => {
  if (untilMs === undefined) return null;
  return `Every model this bot uses is at its limit. It tries again at about ${clockTime(untilMs)}.`;
};

export const oneLine = (text: string | null | undefined): string => {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  return line.length > TEXT_LENGTH ? `${line.slice(0, TEXT_LENGTH - 1).trimEnd()}…` : line;
};

const isQuietReply = (text: string) => text.trim() === QUIET_REPLY;

const requestKind = (kind: string): "approval" | "question" =>
  kind === "user_input" || kind === "auth_refresh" ? "question" : "approval";

const requestText = (kind: string) =>
  kind === "auth_refresh"
    ? "Needs you to sign in again."
    : kind === "user_input"
      ? "Asked you a question."
      : "Wants your approval.";

type Draft = Omit<UniversalInboxItem, "seen">;

/** Everything bots did and need, newest first, with what the person has already looked at marked. */
export function buildInboxItems(sources: InboxSources): ReadonlyArray<UniversalInboxItem> {
  const doneSince = sources.now - INBOX_DONE_DAYS * DAY_MS;
  const channelNames = new Map(sources.channels.map((channel) => [channel.id, channel.name]));
  const botName = (botId: string | undefined, fallback: string) =>
    (botId === undefined ? undefined : sources.bots.get(botId)) ?? fallback;
  const drafts: Array<Draft> = [];
  const handoffThreads = new Set(
    (sources.handoffs ?? []).map((handoff) => String(handoff.toThreadId)),
  );
  const base = {
    channelId: null,
    threadId: null,
    runId: null,
    requestId: null,
    silentSince: null,
    retried: false,
  } as const;
  const threadsById = new Map<string, InboxThread>();

  for (const thread of sources.threads) {
    if (thread.archived || !isBotProjectId(thread.projectId)) continue;
    threadsById.set(thread.id, thread);
    const botId = botIdOfProject(thread.projectId) ?? null;
    const channelId = channelIdOfThread(thread.id) ?? null;
    const name = botName(botId ?? undefined, thread.title);
    const title = channelId ? `${name} in ${channelNames.get(channelId) ?? "a channel"}` : name;
    const where = { ...base, botId, channelId, threadId: ThreadId.make(thread.id), title };
    const request = thread.pendingRequest;
    if (request !== null && request.blocking) {
      drafts.push({
        ...where,
        key: `request:${request.id}`,
        section: "needs-you",
        kind: requestKind(request.kind),
        runId: thread.latestRunId,
        requestId: request.id,
        text: requestText(request.kind),
        at: request.createdAt,
      });
    }
    if (
      thread.status === "failed" &&
      thread.latestRunId !== null &&
      !handoffThreads.has(thread.id)
    ) {
      drafts.push({
        ...where,
        key: `failed:${thread.latestRunId}`,
        section: "problem",
        kind: "failed",
        runId: thread.latestRunId,
        text:
          waitingText(sources.waits?.get(thread.latestRunId)) ??
          (oneLine(thread.lastError) || "Couldn't finish."),
        at: thread.latestRunCompletedAt ?? thread.updatedAt,
      });
    }
    // A channel speaks for its bots' working threads, so their turns aren't listed one by one.
    if (
      thread.status === "completed" &&
      channelId === null &&
      !handoffThreads.has(thread.id) &&
      thread.latestRunId !== null &&
      thread.latestReply !== null &&
      !isQuietReply(thread.latestReply.text) &&
      (thread.latestRunCompletedAt ?? thread.latestReply.at) >= doneSince
    ) {
      drafts.push({
        ...where,
        key: `done:${thread.latestRunId}`,
        section: "done",
        kind: "finished",
        runId: thread.latestRunId,
        text: oneLine(thread.latestReply.text),
        at: thread.latestRunCompletedAt ?? thread.latestReply.at,
      });
    }
  }

  for (const stall of sources.stalls) {
    const thread = threadsById.get(stall.threadId);
    if (thread === undefined) continue;
    const botId = botIdOfProject(thread.projectId) ?? null;
    const channelId = channelIdOfThread(thread.id) ?? null;
    const name = botName(botId ?? undefined, thread.title);
    drafts.push({
      ...base,
      key: `stalled:${stall.runId}`,
      section: "problem",
      kind: "stalled",
      botId,
      channelId,
      threadId: ThreadId.make(thread.id),
      runId: stall.runId,
      title: channelId ? `${name} in ${channelNames.get(channelId) ?? "a channel"}` : name,
      text: stall.retried
        ? "Went silent while working, so its automation was stopped and started again."
        : "Went silent while working.",
      at: stall.silentSince,
      silentSince: stall.silentSince,
      retried: stall.retried,
    });
  }

  for (const request of sources.appRequests) {
    const actions = request.actions.map((action) => action.action).join(", ");
    drafts.push({
      ...base,
      key: `app-request:${request.id}`,
      section: "needs-you",
      kind: "app-request",
      botId: request.botId,
      channelId: request.channelId,
      threadId: request.threadId,
      requestId: request.id,
      title: request.botName,
      text: oneLine(
        `${request.sends ? "Wants to send" : "Wants to change"} something through a connected app: ${actions}`,
      ),
      at: request.createdAt,
    });
  }

  // Pending bot-factory approval cards reuse the existing "approval" Inbox kind so
  // Android 0.9.1 wire decoding stays unchanged.
  for (const request of sources.factoryRequests ?? []) {
    if (request.status !== "pending") continue;
    drafts.push({
      ...base,
      key: `factory-request:${request.id}`,
      section: "needs-you",
      kind: "approval",
      botId: request.designerBotId,
      threadId: request.threadId,
      requestId: request.id,
      title: botName(request.designerBotId, request.designerBotName),
      text: oneLine(
        `Wants your approval to create bot ${request.proposal.name} (@${request.proposal.handle}).`,
      ),
      at: request.createdAt,
    });
  }

  for (const channel of sources.channels) {
    const last = channel.lastMessage;
    if (channel.paused) {
      drafts.push({
        ...base,
        key: `channel-paused:${channel.id}:${channel.lastSeq}`,
        section: "problem",
        kind: "channel-paused",
        botId: null,
        channelId: channel.id,
        title: channel.name,
        text: "Paused after the bots took many turns in a row. Open it to let them carry on.",
        at: last?.createdAt ?? channel.createdAt,
      });
    }
    const quiet = channel.active === null && channel.queue.length === 0;
    if (
      quiet &&
      last !== null &&
      last.author.type === "bot" &&
      !isQuietReply(last.text) &&
      last.createdAt >= doneSince
    ) {
      drafts.push({
        ...base,
        key: `channel:${channel.id}:${last.seq}`,
        section: "done",
        kind: "channel",
        botId: last.author.botId,
        channelId: channel.id,
        threadId: last.threadId ?? null,
        title: channel.name,
        text: oneLine(`${last.author.name}: ${last.text}`),
        at: last.createdAt,
      });
    }
  }

  for (const task of sources.tasks) {
    if (!isBotProjectId(task.projectId) || task.lastRunStatus !== "failed") continue;
    const botId = botIdOfProject(task.projectId) ?? null;
    const name = botName(botId ?? undefined, "A bot");
    drafts.push({
      ...base,
      key: `automation:${task.id}:${task.lastRunAt ?? ""}`,
      section: "problem",
      kind: "automation-failed",
      botId,
      requestId: task.id,
      title: `${name}: ${task.title}`,
      // The scheduler's own words name internal ids, so this says what the Automations page says.
      text: `Couldn't start. Check that ${name}'s model is still connected, then try Run now.`,
      at: task.lastRunAt === null ? sources.now : Date.parse(task.lastRunAt) || sources.now,
    });
  }

  // Handoffs and cross-mode mentions reuse existing Inbox kinds ("finished" / "failed") so
  // Android 0.9.1 wire decoding stays unchanged.
  for (const handoff of sources.handoffs ?? []) {
    const at = handoff.completedAt ?? handoff.createdAt;
    if (handoff.status === "completed" && at < doneSince) continue;
    const targetName = botName(handoff.toBotId, handoff.toBotName);
    const callerName = handoff.fromBotId ? botName(handoff.fromBotId, "A bot") : null;
    const title =
      handoff.kind === "mention"
        ? `${targetName} (from @mention)`
        : `${callerName ?? "Bot"} to ${targetName} (handoff)`;
    if (handoff.status === "failed") {
      drafts.push({
        ...base,
        key: `handoff:${handoff.id}`,
        section: "problem",
        kind: "failed",
        botId: handoff.toBotId,
        threadId: handoff.toThreadId,
        title,
        text: oneLine(handoff.resultSummary) || "Couldn't finish.",
        at,
      });
    } else if (handoff.status === "completed") {
      drafts.push({
        ...base,
        key: `handoff:${handoff.id}`,
        section: "done",
        kind: "finished",
        botId: handoff.toBotId,
        threadId: handoff.toThreadId,
        title,
        text: oneLine(handoff.resultSummary) || "Finished.",
        at,
      });
    } else {
      drafts.push({
        ...base,
        key: `handoff:${handoff.id}`,
        section: "done",
        kind: "finished",
        botId: handoff.toBotId,
        threadId: handoff.toThreadId,
        title,
        text: oneLine(
          handoff.kind === "mention"
            ? `Working on @${handoff.toBotHandle} mention: ${handoff.prompt}`
            : `Working on handoff (hop ${handoff.depth}/4): ${handoff.prompt}`,
        ),
        at: handoff.createdAt,
      });
    }
  }

  return drafts
    .map((draft) => ({ ...draft, seen: sources.seen.has(draft.key) }))
    .toSorted((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

const SECTION_TITLES = { "needs-you": "Needs you", problem: "Problems", done: "Done" } as const;
/** Minutes are enough, and UTC can't be mistaken. */
const stamp = (at: number) =>
  `${DateTime.formatIso(DateTime.makeUnsafe(at)).slice(0, 16).replace("T", " ")} UTC`;

/**
 * What a bot reads with `inbox_read`: one line per item since a time, under the Inbox's own
 * headings, never whole conversations.
 */
export function inboxForBot(items: ReadonlyArray<UniversalInboxItem>, sinceMs: number): string {
  const listed = items.filter((item) => item.at >= sinceMs);
  if (listed.length === 0) return `Nothing new in the Inbox since ${stamp(sinceMs)}.`;
  const lines = [`The Inbox since ${stamp(sinceMs)}, newest first:`];
  for (const section of ["needs-you", "problem", "done"] as const) {
    const entries = listed.filter((item) => item.section === section);
    if (entries.length === 0) continue;
    lines.push("", `${SECTION_TITLES[section]}:`);
    for (const item of entries) {
      const when = `${stamp(item.at)}${item.seen ? ", already seen" : ""}`;
      lines.push(`- ${item.title} (${when}): ${item.text}`);
    }
  }
  return lines.join("\n");
}
