/**
 * Backup models: a bot run that failed on a usage limit or an outage rests its model, and the bot
 * carries on in the same thread with the next backup, waits for one, or goes back to its own model.
 * The rules are in `@t3tools/shared/universal/backupModels`.
 */
import {
  CommandId,
  MessageId,
  ModelSelection,
  ProjectId,
  ThreadId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  activeRests,
  backupCarryOnText,
  type BotModelSelection,
  chooseBotModel,
  cleanBackupModels,
  limitFromFailure,
  type ModelRestReason,
  restUntil,
  sameModel,
  waitedCarryOnText,
} from "@t3tools/shared/universal/backupModels";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import { routineSpan } from "@t3tools/shared/observability";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { selectionOf, UniversalModelChoice } from "./UniversalModelChoice.ts";
import * as UniversalStore from "./UniversalStore.ts";

/** Failed runs older than this are left alone: the person has moved on. */
const LOOKBACK_MS = 6 * 60 * 60 * 1000;
/** A thread waits for a model at most once a day, so a model that keeps failing can't loop. */
const WAIT_ONCE_PER_MS = 24 * 60 * 60 * 1000;
/** Each pass looks at this many new failures at most. */
const PASS_LIMIT = 20;
/** Runs in these states keep a thread busy, so it isn't moved back to its own model yet. */
const BUSY_RUN_STATUSES = ["preparing", "queued", "starting", "running", "waiting"];

/** Saved as text in the switches table; a model selection is plain data, so this can't throw. */
const selectionJson = (selection: BotModelSelection | null | undefined): string | null =>
  selection ? JSON.stringify(selection) : null;

const parseJson = (text: string | null | undefined): unknown => {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

export class UniversalBackupModels extends Context.Service<
  UniversalBackupModels,
  {
    /** One pass: new failures, finished waits, and threads that can go back. Tests call it. */
    readonly pass: () => Effect.Effect<void>;
    /** Failed runs waiting for a model, with when one is free again, for the Inbox. */
    readonly waits: Effect.Effect<ReadonlyMap<string, number>>;
  }
>()("t3/universal/UniversalBackupModels") {}

interface FailedRunRow {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly payload: string;
}

interface SwitchRow {
  readonly runId: string;
  readonly threadId: string;
  readonly botId: string;
  readonly toJson: string | null;
  readonly mainJson: string | null;
  readonly createdAt: number;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const choice = yield* UniversalModelChoice;
  const scheduler = yield* Scheduler.Scheduler;
  // For checks only: how long a failed model rests, in place of the rules' time.
  const restOverrideMs = yield* Config.Int("UNIVERSALKI_MODEL_REST_MS").pipe(Config.withDefault(0));

  const readRests = (now: number) =>
    sql<{ readonly instanceId: string; readonly model: string; readonly untilMs: number }>`
      SELECT instance_id AS "instanceId", model, until_ms AS "untilMs"
      FROM universal_model_rests WHERE until_ms > ${now}
    `.pipe(Effect.map((rows) => activeRests(rows, now)));

  const rest = (
    selection: BotModelSelection,
    untilMs: number,
    reason: ModelRestReason,
    now: number,
  ) =>
    sql`
      INSERT INTO universal_model_rests (instance_id, model, until_ms, reason, updated_at)
      VALUES (${selection.instanceId}, ${selection.model}, ${untilMs}, ${reason}, ${now})
      ON CONFLICT (instance_id, model) DO UPDATE SET
        until_ms = max(universal_model_rests.until_ms, excluded.until_ms),
        reason = excluded.reason, updated_at = excluded.updated_at
    `;

  const record = (input: {
    readonly runId: string;
    readonly threadId: string;
    readonly botId: string;
    readonly status: string;
    readonly from?: BotModelSelection | null;
    readonly to?: BotModelSelection | null;
    readonly main?: BotModelSelection | null;
    readonly untilMs?: number | null;
    readonly now: number;
  }) =>
    sql`
      INSERT INTO universal_backup_switches
        (run_id, thread_id, bot_id, status, from_json, to_json, main_json, until_ms, created_at, updated_at)
      VALUES (${input.runId}, ${input.threadId}, ${input.botId}, ${input.status},
        ${selectionJson(input.from)}, ${selectionJson(input.to)},
        ${selectionJson(input.main)}, ${input.untilMs ?? null}, ${input.now}, ${input.now})
      ON CONFLICT (run_id) DO NOTHING
    `;

  const setStatus = (runId: string, status: string, now: number, toJson?: string | null) =>
    toJson === undefined
      ? sql`UPDATE universal_backup_switches SET status = ${status}, updated_at = ${now} WHERE run_id = ${runId}`
      : sql`UPDATE universal_backup_switches SET status = ${status}, to_json = ${toJson}, updated_at = ${now} WHERE run_id = ${runId}`;

  const latestRun = (threadId: string) =>
    sql<{ readonly runId: string; readonly status: string }>`
      SELECT run_id AS "runId", status FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId} ORDER BY ordinal DESC LIMIT 1
    `.pipe(Effect.map((rows) => rows[0] ?? null));

  const botFor = Effect.fn("UniversalBackupModels.botFor")(function* (projectOrBotId: {
    readonly projectId?: string;
    readonly botId?: string;
  }) {
    const botId = projectOrBotId.botId ?? botIdOfProject(projectOrBotId.projectId);
    if (botId === undefined) return undefined;
    return yield* store.get("bot", botId).pipe(Effect.orElseSucceed(() => undefined));
  });

  /** Sends the message that makes a bot carry on, with the model it should use. */
  const carryOn = (input: {
    readonly key: string;
    readonly projectId: string;
    readonly threadId: string;
    readonly text: string;
    readonly selection: ModelSelection;
  }) =>
    threads.sendToThread({
      projectId: ProjectId.make(input.projectId),
      commandId: CommandId.make(`universal-backup:${input.key}`),
      threadId: ThreadId.make(input.threadId),
      messageId: MessageId.make(`universal-backup:${input.key}`),
      text: input.text,
      attachments: [],
      modelSelection: input.selection,
      mode: "queue",
      createdBy: "agent",
      creationSource: "server",
    });

  const handleFailures = Effect.fn("UniversalBackupModels.handleFailures", {
    attributes: routineSpan,
  })(function* (
    now: number,
    label: (selection: BotModelSelection) => string,
    canRun: (selection: BotModelSelection) => boolean,
  ) {
    const since = DateTime.formatIso(DateTime.makeUnsafe(now - LOOKBACK_MS));
    const rows = yield* sql<FailedRunRow>`
      SELECT r.run_id AS "runId", r.thread_id AS "threadId", th.project_id AS "projectId",
        r.payload_json AS "payload"
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_threads th ON th.thread_id = r.thread_id
      WHERE r.status = 'failed' AND r.thread_id LIKE 'universal-bot:%'
        -- A channel's turns are run by the channel, which uses the model choice for its next one.
        AND r.thread_id NOT LIKE 'universal-bot:channel-%'
        AND th.deleted_at IS NULL AND th.archived_at IS NULL
        AND r.completed_at >= ${since}
        AND r.ordinal = (SELECT max(r2.ordinal) FROM orchestration_v2_projection_runs r2
          WHERE r2.thread_id = r.thread_id)
        AND NOT EXISTS (SELECT 1 FROM universal_backup_switches s WHERE s.run_id = r.run_id)
      LIMIT ${PASS_LIMIT}
    `;
    if (rows.length === 0) return 0;
    for (const row of rows) {
      const bot = yield* botFor({ projectId: row.projectId });
      const base = { runId: row.runId, threadId: row.threadId, botId: bot?.id ?? "", now };
      const payload = parseJson(row.payload) as { readonly modelSelection?: unknown } | undefined;
      const failed = selectionOf(payload?.modelSelection);
      const [errorRow] = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS "payload" FROM orchestration_v2_projection_turn_items
        WHERE run_id = ${row.runId} AND type = 'error' ORDER BY ordinal DESC LIMIT 1
      `;
      const failure = (parseJson(errorRow?.payload) as { readonly failure?: unknown } | undefined)
        ?.failure as
        | { class?: unknown; message?: unknown; code?: unknown; resetAt?: unknown }
        | undefined;
      const limit =
        failure && typeof failure.class === "string" && typeof failure.message === "string"
          ? limitFromFailure(
              {
                class: failure.class,
                message: failure.message,
                code: typeof failure.code === "string" ? failure.code : null,
                resetAt: typeof failure.resetAt === "string" ? failure.resetAt : null,
              },
              now,
            )
          : null;
      if (bot === undefined || failed === null || limit === null) {
        yield* record({ ...base, status: "ignored", from: failed });
        continue;
      }
      yield* rest(
        failed,
        restOverrideMs > 0 ? now + restOverrideMs : limit.untilMs,
        limit.reason,
        now,
      );
      const main = selectionOf(bot.data["modelSelection"]);
      const backups = cleanBackupModels(bot.data["backupModels"], main);
      if (main === null || backups.length === 0) {
        // No list to carry on with: the rest still keeps the bot's next runs informed.
        yield* record({ ...base, status: "ignored", from: failed, main });
        continue;
      }
      const next = chooseBotModel({ main, backups, rests: yield* readRests(now), canRun });
      if (next.type === "waiting") {
        const [recent] = yield* sql<{ readonly count: number }>`
          SELECT count(*) AS count FROM universal_backup_switches
          WHERE thread_id = ${row.threadId} AND status = 'retried' AND created_at > ${now - WAIT_ONCE_PER_MS}
        `;
        yield* record({
          ...base,
          status: Number(recent?.count ?? 0) > 0 ? "gave-up" : "waiting",
          from: failed,
          to: next.selection,
          main,
          untilMs: next.untilMs,
        });
        yield* Effect.logInfo("Every model a bot uses is resting; its thread waits.").pipe(
          Effect.annotateLogs({ threadId: row.threadId, untilMs: next.untilMs }),
        );
        continue;
      }
      const target = selectionOf(next.selection);
      if (target === null || sameModel(target, failed)) {
        yield* record({ ...base, status: "ignored", from: failed, main });
        continue;
      }
      const text = backupCarryOnText({
        from: label(failed),
        to: label(target),
        reason: limit.reason,
        mainRestsUntil: next.type === "backup" ? next.mainRestsUntil : null,
      });
      const sent = yield* carryOn({
        key: row.runId,
        projectId: row.projectId,
        threadId: row.threadId,
        text,
        selection: target,
      }).pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("A bot couldn't carry on with its backup model.").pipe(
            Effect.annotateLogs({ threadId: row.threadId, cause }),
            Effect.as(false),
          ),
        ),
      );
      yield* record({
        ...base,
        status: sent ? "switched" : "ignored",
        from: failed,
        to: target,
        main,
        untilMs: next.type === "backup" ? next.mainRestsUntil : null,
      });
    }
    return rows.length;
  });

  const handleWaits = Effect.fn("UniversalBackupModels.handleWaits", {
    attributes: routineSpan,
  })(function* (
    now: number,
    label: (selection: BotModelSelection) => string,
    canRun: (selection: BotModelSelection) => boolean,
  ) {
    const rows = yield* sql<SwitchRow>`
      SELECT run_id AS "runId", thread_id AS "threadId", bot_id AS "botId", to_json AS "toJson",
        main_json AS "mainJson", created_at AS "createdAt"
      FROM universal_backup_switches WHERE status = 'waiting' AND until_ms <= ${now}
    `;
    if (rows.length === 0) return 0;
    for (const row of rows) {
      const latest = yield* latestRun(row.threadId);
      const bot = yield* botFor({ botId: row.botId });
      // The person wrote again, or the bot or thread is gone: nothing to carry on.
      if (latest?.runId !== row.runId || bot === undefined) {
        yield* setStatus(row.runId, "ignored", now);
        continue;
      }
      const main = selectionOf(bot.data["modelSelection"]);
      if (main === null) {
        yield* setStatus(row.runId, "ignored", now);
        continue;
      }
      const backups = cleanBackupModels(bot.data["backupModels"], main);
      const next = chooseBotModel({ main, backups, rests: yield* readRests(now), canRun });
      if (next.type === "waiting") {
        yield* sql`UPDATE universal_backup_switches SET until_ms = ${next.untilMs}, updated_at = ${now} WHERE run_id = ${row.runId}`;
        continue;
      }
      const target = selectionOf(next.selection);
      if (target === null) continue;
      const shell = yield* threads
        .getThreadShell(ThreadId.make(row.threadId))
        .pipe(Effect.orElseSucceed(() => null));
      if (shell === null) {
        yield* setStatus(row.runId, "ignored", now);
        continue;
      }
      const sent = yield* carryOn({
        key: `${row.runId}:retry`,
        projectId: shell.projectId,
        threadId: row.threadId,
        text: waitedCarryOnText({ model: label(target) }),
        selection: target,
      }).pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("A waiting bot couldn't carry on.").pipe(
            Effect.annotateLogs({ threadId: row.threadId, cause }),
            Effect.as(false),
          ),
        ),
      );
      yield* setStatus(row.runId, sent ? "retried" : "ignored", now, selectionJson(target));
    }
    return rows.length;
  });

  const handleReturns = Effect.fn("UniversalBackupModels.handleReturns", {
    attributes: routineSpan,
  })(function* (now: number) {
    const rows = yield* sql<SwitchRow>`
      SELECT run_id AS "runId", thread_id AS "threadId", bot_id AS "botId", to_json AS "toJson",
        main_json AS "mainJson", created_at AS "createdAt"
      FROM universal_backup_switches WHERE status = 'switched' ORDER BY created_at
    `;
    if (rows.length === 0) return 0;
    const rests = yield* readRests(now);
    const newest = new Map<string, SwitchRow>();
    for (const row of rows) newest.set(row.threadId, row);
    for (const row of rows) {
      // An older switch in the same thread is covered by the newer one.
      if (newest.get(row.threadId) !== row) {
        yield* setStatus(row.runId, "returned", now);
        continue;
      }
      const main = selectionOf(parseJson(row.mainJson));
      const to = selectionOf(parseJson(row.toJson));
      if (main === null || to === null || sameModel(main, to)) {
        yield* setStatus(row.runId, "returned", now);
        continue;
      }
      if (restUntil(rests, main) !== null) continue;
      const latest = yield* latestRun(row.threadId);
      if (latest !== null && BUSY_RUN_STATUSES.includes(latest.status)) continue;
      const shell = yield* threads
        .getThreadShell(ThreadId.make(row.threadId))
        .pipe(Effect.orElseSucceed(() => null));
      // Moved by the person since, or gone: leave the thread's model as it is.
      if (shell !== null && sameModel(shell.modelSelection, to)) {
        yield* threads
          .dispatch({
            type: "thread.model-selection.set",
            commandId: CommandId.make(`universal-backup-return:${row.runId}`),
            threadId: ThreadId.make(row.threadId),
            modelSelection: main,
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("A bot's thread couldn't go back to its own model.").pipe(
                Effect.annotateLogs({ threadId: row.threadId, cause }),
              ),
            ),
          );
      }
      yield* setStatus(row.runId, "returned", now);
    }
    return rows.length;
  });

  const IDLE_PASS_INTERVAL_MS = 30_000;
  const lastPassAt = yield* Ref.make(0);
  const hadActiveWork = yield* Ref.make(true);

  const pass = Effect.fn("UniversalBackupModels.pass", { attributes: routineSpan })(function* () {
    const now = yield* Clock.currentTimeMillis;
    const providers: ReadonlyArray<ServerProvider> = yield* registry.getProviders.pipe(
      Effect.orElseSucceed((): ReadonlyArray<ServerProvider> => []),
    );
    const runnable = new Set(
      providers
        .filter(
          (provider) =>
            provider.enabled && (provider.status === "ready" || provider.status === "warning"),
        )
        .map((provider) => provider.instanceId as string),
    );
    yield* choice.setRunnable(providers.length === 0 ? null : runnable);
    const canRun = yield* choice.canRun;
    const label = (selection: BotModelSelection) =>
      providers
        .find((provider) => provider.instanceId === selection.instanceId)
        ?.models.find((model) => model.slug === selection.model)?.name ?? selection.model;
    const failures = yield* handleFailures(now, label, canRun);
    const waitsHandled = yield* handleWaits(now, label, canRun);
    const returnsHandled = yield* handleReturns(now);
    yield* Ref.set(hadActiveWork, failures + waitsHandled + returnsHandled > 0);
  });

  const safePass = () =>
    pass().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The backup model check failed.").pipe(Effect.annotateLogs({ cause })),
      ),
    );

  yield* scheduler.register(
    "bot-backup-models",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const busy = yield* Ref.get(hadActiveWork);
      if (!busy && now - (yield* Ref.get(lastPassAt)) < IDLE_PASS_INTERVAL_MS) return;
      yield* Ref.set(lastPassAt, now);
      yield* safePass();
    }),
  );

  const waits = sql<{ readonly runId: string; readonly untilMs: number }>`
    SELECT run_id AS "runId", until_ms AS "untilMs" FROM universal_backup_switches WHERE status = 'waiting'
  `.pipe(
    Effect.map((rows) => new Map(rows.map((row) => [row.runId, Number(row.untilMs)] as const))),
    Effect.orElseSucceed(() => new Map<string, number>()),
  );

  return UniversalBackupModels.of({ pass: safePass, waits });
});

export const layer = Layer.effect(UniversalBackupModels, make);
