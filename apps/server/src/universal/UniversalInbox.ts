import {
  CommandId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  UniversalError,
  UniversalInboxMarkSeenInput,
  UniversalInboxStopRunInput,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type UniversalAppRequest,
  type UniversalBotFactoryRequest,
  type UniversalInboxResult,
} from "@t3tools/contracts";
import { routineSpan } from "@t3tools/shared/observability";
import { botIdOfProject, isBotThreadId } from "@t3tools/shared/universal/chatWorkspace";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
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
import { listProjectThreadShells } from "./threadShells.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import {
  buildInboxItems,
  INBOX_DONE_DAYS,
  inboxForBot,
  type InboxStall,
  type InboxThread,
} from "./inboxItems.ts";
import * as UniversalApps from "./UniversalApps.ts";
import * as UniversalBotDesigner from "./UniversalBotDesigner.ts";
import * as UniversalChannels from "./UniversalChannels.ts";
import * as UniversalHandoffs from "./UniversalHandoffs.ts";
import * as UniversalStore from "./UniversalStore.ts";

/** A bot run with no sign of life for this long, and nothing it is waiting on, has stalled. */
export const DEFAULT_STALL_AFTER_MS = 10 * 60 * 1000;
/** How often the watchdog looks. */
const STALL_CHECK_EVERY_MS = 60 * 1000;
/** An automation's run started within this of the task's last run belongs to it. */
const AUTOMATION_MATCH_MS = 60 * 1000;
/** Changes within this of the first one become one new list. */
export const CHANGE_WINDOW = Duration.millis(300);
const DAY_MS = 24 * 60 * 60 * 1000;

export class UniversalInbox extends Context.Service<
  UniversalInbox,
  {
    readonly list: () => Effect.Effect<UniversalInboxResult, UniversalError>;
    readonly subscribe: () => Stream.Stream<UniversalInboxResult, UniversalError>;
    readonly markSeen: (input: UniversalInboxMarkSeenInput) => Effect.Effect<void, UniversalError>;
    readonly stopRun: (input: UniversalInboxStopRunInput) => Effect.Effect<void, UniversalError>;
    /** One pass of the stall watchdog. The layer runs it every minute; tests call it directly. */
    readonly checkStalls: () => Effect.Effect<void, UniversalError>;
    /** For `inbox_read`: the Inbox since a time, for the bot of this thread, if it may read it. */
    readonly readForBot: (
      threadId: string,
      input: { readonly since?: string | undefined; readonly hours?: number | undefined },
    ) => Effect.Effect<string, UniversalError>;
  }
>()("t3/universal/UniversalInbox") {}

const isUniversalError = Schema.is(UniversalError);

const millis = (value: DateTime.DateTime | null | undefined) =>
  value === null || value === undefined ? null : DateTime.toEpochMillis(value);

const parseTime = (value: string | null | undefined) => {
  const at = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

/**
 * Listed threads leave message text out, so the Inbox reads each bot thread's latest reply itself.
 * `reply` is that, when the thread summary has none.
 */
export const toInboxThread = (
  shell: OrchestrationV2ThreadShell,
  reply?: { readonly text: string; readonly at: number },
): InboxThread => {
  const request = shell.pendingRuntimeRequest;
  const latest = shell.latestVisibleMessage;
  return {
    id: shell.id,
    projectId: shell.projectId,
    title: shell.title,
    status: shell.status,
    latestRunId: shell.latestRunId,
    latestRunCompletedAt: millis(shell.latestRunCompletedAt),
    lastError: shell.lastError ?? null,
    pendingRequest:
      request === null
        ? null
        : {
            id: request.id,
            kind: request.kind,
            createdAt: DateTime.toEpochMillis(request.createdAt),
            blocking: request.blocking !== false,
          },
    latestReply:
      latest !== null && latest.role === "assistant"
        ? { text: latest.text, at: DateTime.toEpochMillis(latest.updatedAt) }
        : (reply ?? null),
    updatedAt: DateTime.toEpochMillis(shell.updatedAt),
    archived: shell.archivedAt !== null,
  };
};

/** Only these change what the Inbox shows; streamed text and steps don't. */
const changesInbox = (event: OrchestrationV2DomainEvent) =>
  isBotThreadId(event.threadId) &&
  (event.type === "run.created" ||
    event.type === "run.updated" ||
    event.type === "runtime-request.updated" ||
    event.type.startsWith("thread."));

interface RunRow {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly requestedAt: string;
  readonly itemAt: string | null;
  readonly messageAt: string | null;
  readonly busy: number;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const store = yield* UniversalStore.UniversalStore;
  const apps = yield* UniversalApps.UniversalApps;
  const channels = yield* UniversalChannels.UniversalChannels;
  const designer = yield* Effect.serviceOption(UniversalBotDesigner.UniversalBotDesigner);
  const handoffs = yield* Effect.serviceOption(UniversalHandoffs.UniversalHandoffs);
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const scheduler = yield* Scheduler.Scheduler;
  const scope = yield* Effect.scope;
  const stallAfterMs = yield* Config.Int("UNIVERSALKI_STALL_AFTER_MS").pipe(
    Config.withDefault(DEFAULT_STALL_AFTER_MS),
  );

  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  const appRequests = yield* Ref.make<ReadonlyArray<UniversalAppRequest>>([]);
  const factoryRequests = yield* Ref.make<ReadonlyArray<UniversalBotFactoryRequest>>([]);
  const stalls = yield* Ref.make<ReadonlyMap<string, InboxStall>>(new Map());
  const lastCheck = yield* Ref.make(0);
  const lastCleanup = yield* Ref.make(0);
  const lastWaits = yield* Ref.make("");

  const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({ category: "storage", operation, message, cause });

  /** Follows a source for as long as it runs; one that fails is followed again after a pause. */
  const follow = <A, E>(
    name: string,
    source: Stream.Stream<A, E>,
    onItem: (a: A) => Effect.Effect<void>,
  ) =>
    Stream.runForEach(source, onItem).pipe(
      Effect.tapCause((cause) => Effect.logWarning(`The Inbox lost track of ${name}.`, cause)),
      Effect.retry(Schedule.spaced("10 seconds")),
      Effect.ignore,
      Effect.forkIn(scope),
    );

  yield* follow("connected-app requests", apps.requests(), (result) =>
    Ref.set(appRequests, result.requests).pipe(Effect.andThen(notifyChanged)),
  );
  yield* follow("channels", channels.subscribe(), () => notifyChanged);
  if (Option.isSome(designer)) {
    yield* follow("bot-factory requests", designer.value.subscribeRequests(), (result) =>
      Ref.set(factoryRequests, result.requests).pipe(Effect.andThen(notifyChanged)),
    );
  }
  if (Option.isSome(handoffs)) {
    yield* follow("handoffs", handoffs.value.subscribeChanges(), () => notifyChanged);
  }
  yield* follow("automations", tasks.subscribeList(), () => notifyChanged);
  yield* follow("bot threads", threads.streamDomainEvents, (event) =>
    changesInbox(event) ? notifyChanged : Effect.void,
  );

  const list = Effect.fn("UniversalInbox.list")(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      const shells = yield* listProjectThreadShells(threads, { includeSubagents: false });
      const botRecords = yield* store.list({ kind: "bot", metadataOnly: true, limit: 200 });
      const { channels: channelList } = yield* channels.list();
      const { tasks: taskList } = yield* tasks.list();
      const seenRows = yield* sql<{ readonly key: string }>`
        SELECT item_key AS key FROM universal_inbox_seen
      `;
      const replyRows = yield* sql<{
        readonly threadId: string;
        readonly text: string | null;
        readonly updatedAt: string;
      }>`
        SELECT thread.thread_id AS "threadId",
          substr(json_extract(message.payload_json, '$.text'), 1, 400) AS "text",
          message.updated_at AS "updatedAt"
        FROM orchestration_v2_projection_threads AS thread
        JOIN orchestration_v2_projection_messages AS message ON message.message_id = (
          SELECT candidate.message_id FROM orchestration_v2_projection_messages AS candidate
          WHERE candidate.thread_id = thread.thread_id AND candidate.role = 'assistant'
            AND COALESCE(json_extract(candidate.payload_json, '$.text'), '') <> ''
          ORDER BY candidate.created_at DESC, candidate.updated_at DESC
          LIMIT 1
        )
        WHERE thread.thread_id LIKE 'universal-bot:%' AND thread.deleted_at IS NULL
      `;
      const replies = new Map(
        replyRows.map((row) => [
          row.threadId,
          { text: row.text ?? "", at: parseTime(row.updatedAt) ?? now },
        ]),
      );
      // A stall that led to a retry stays listed after its run was stopped, so the retry is known.
      const retriedRows = yield* sql<{
        readonly runId: string;
        readonly threadId: string;
        readonly silentSince: number;
      }>`
        SELECT run_id AS "runId", thread_id AS "threadId", silent_since AS "silentSince"
        FROM universal_run_stalls
        WHERE retried = 1 AND detected_at >= ${now - INBOX_DONE_DAYS * DAY_MS}
      `;
      const current = yield* Ref.get(stalls);
      const allStalls = [
        ...current.values(),
        ...retriedRows
          .filter((row) => !current.has(row.runId))
          .map((row) => ({
            runId: row.runId,
            threadId: row.threadId,
            silentSince: Number(row.silentSince),
            retried: true,
          })),
      ];
      const waitRows = yield* sql<{ readonly runId: string; readonly untilMs: number }>`
        SELECT run_id AS "runId", until_ms AS "untilMs" FROM universal_backup_switches
        WHERE status = 'waiting'
      `.pipe(Effect.orElseSucceed(() => []));
      const recentHandoffs = Option.isSome(handoffs)
        ? yield* handoffs.value
            .listRecent(now - INBOX_DONE_DAYS * DAY_MS)
            .pipe(Effect.orElseSucceed(() => []))
        : [];
      const pendingFactory = Option.isSome(designer)
        ? yield* designer.value.listPending().pipe(Effect.catch(() => Ref.get(factoryRequests)))
        : yield* Ref.get(factoryRequests);
      const items = buildInboxItems({
        now,
        bots: new Map(botRecords.map((record) => [record.id, record.title])),
        threads: shells.map((shell) => toInboxThread(shell, replies.get(shell.id))),
        appRequests: yield* Ref.get(appRequests),
        channels: channelList,
        tasks: taskList,
        stalls: allStalls,
        seen: new Set(seenRows.map((row) => row.key)),
        waits: new Map(waitRows.map((row) => [row.runId, Number(row.untilMs)] as const)),
        handoffs: recentHandoffs,
        factoryRequests: pendingFactory,
      });
      return { items };
    },
    Effect.mapError(asUniversalError("list-inbox", "Your Inbox could not be read.")),
  );

  const subscribe = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before reading, so a change while reading isn't missed.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list()),
          Stream.fromSubscription(subscription).pipe(
            // Changes are gathered from the first one for a short while, then the list is rebuilt
            // once. Waiting for a quiet spell instead could wait for as long as bots stay busy.
            Stream.groupedWithin(1000, CHANGE_WINDOW),
            // A list that can't be read now ends nothing: the next change sends it again.
            Stream.mapEffect(() =>
              list().pipe(
                Effect.map((result): ReadonlyArray<UniversalInboxResult> => [result]),
                Effect.catch((error) =>
                  Effect.logWarning("The Inbox couldn't be refreshed.", error).pipe(Effect.as([])),
                ),
              ),
            ),
            Stream.flattenIterable,
          ),
        );
      }),
    );

  const markSeen = Effect.fn("UniversalInbox.markSeen")(
    function* (input: UniversalInboxMarkSeenInput) {
      const now = yield* Clock.currentTimeMillis;
      const keys = input.all === true ? (yield* list()).items.map((item) => item.key) : input.keys;
      if (keys.length === 0) return;
      yield* sql.withTransaction(
        Effect.forEach(
          keys,
          (key) => sql`
            INSERT INTO universal_inbox_seen (item_key, seen_at) VALUES (${key}, ${now})
            ON CONFLICT (item_key) DO UPDATE SET seen_at = excluded.seen_at
          `,
          { discard: true },
        ),
      );
      yield* notifyChanged;
    },
    Effect.mapError(asUniversalError("mark-inbox-seen", "The Inbox couldn't be updated.")),
  );

  const stopRun = Effect.fn("UniversalInbox.stopRun")(
    function* (input: UniversalInboxStopRunInput) {
      if (!isBotThreadId(input.threadId)) {
        return yield* new UniversalError({
          category: "forbidden",
          operation: "stop-inbox-run",
          message: "Only a bot's thread can be stopped from the Inbox.",
        });
      }
      const shell = yield* threads.getThreadShell(input.threadId);
      if (shell === null) return;
      const now = yield* Clock.currentTimeMillis;
      yield* threads.interruptThread({
        projectId: shell.projectId,
        commandId: CommandId.make(`inbox-stop:${input.threadId}:${now}`),
        threadId: input.threadId,
      });
      yield* notifyChanged;
    },
    Effect.mapError(asUniversalError("stop-inbox-run", "The bot couldn't be stopped.")),
  );

  /** Stops a stalled automation's run and starts the automation once more, unless this is that retry. */
  const retryAutomation = Effect.fn("UniversalInbox.retryAutomation")(function* (
    row: RunRow,
    requestedAt: number,
  ) {
    const { tasks: all } = yield* tasks.list();
    const task = all.find((candidate) => {
      const ranAt = parseTime(candidate.lastRunAt);
      return (
        candidate.projectId === row.projectId &&
        ranAt !== null &&
        Math.abs(ranAt - requestedAt) <= AUTOMATION_MATCH_MS
      );
    });
    if (task === undefined) return { retried: false, taskId: null } as const;
    const earlier = yield* sql`
      SELECT 1 FROM universal_run_stalls
      WHERE task_id = ${task.id} AND retried = 1 AND detected_at >= ${requestedAt - 2 * AUTOMATION_MATCH_MS}
      LIMIT 1
    `;
    if (earlier.length > 0) return { retried: false, taskId: task.id } as const;
    const projectId = ProjectId.make(row.projectId);
    const threadId = ThreadId.make(row.threadId);
    yield* threads
      .interruptThread({
        projectId,
        commandId: CommandId.make(`inbox-stall:${row.runId}`),
        threadId,
      })
      .pipe(Effect.ignore);
    yield* threads
      .waitForThread({ projectId, threadId, runId: RunId.make(row.runId), timeoutMs: 30_000 })
      .pipe(Effect.ignore);
    const retried = yield* tasks.runNow({ id: ScheduledTaskId.make(task.id) }).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("A stalled automation couldn't be started again.", error).pipe(
          Effect.as(false),
        ),
      ),
    );
    return { retried, taskId: task.id } as const;
  });

  const checkStalls = Effect.fn("UniversalInbox.checkStalls", { attributes: routineSpan })(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* Ref.set(lastCheck, now);
      const rows = yield* sql<RunRow>`
        SELECT r.run_id AS "runId", r.thread_id AS "threadId", th.project_id AS "projectId",
          r.requested_at AS "requestedAt",
          (SELECT max(t.updated_at) FROM orchestration_v2_projection_turn_items t
            WHERE t.run_id = r.run_id) AS "itemAt",
          (SELECT max(m.updated_at) FROM orchestration_v2_projection_messages m
            WHERE m.run_id = r.run_id) AS "messageAt",
          (SELECT count(*) FROM orchestration_v2_projection_turn_items t
            WHERE t.run_id = r.run_id AND t.status IN ('pending', 'running', 'waiting')
              AND t.type NOT IN ('assistant_message', 'reasoning')) AS "busy"
        FROM orchestration_v2_projection_runs r
        JOIN orchestration_v2_projection_threads th ON th.thread_id = r.thread_id
        WHERE r.status IN ('starting', 'running') AND r.thread_id LIKE 'universal-bot:%'
          AND th.deleted_at IS NULL
      `;
      const next = new Map<string, InboxStall>();
      for (const row of rows) {
        const requestedAt = parseTime(row.requestedAt) ?? now;
        const silentSince = Math.max(
          requestedAt,
          parseTime(row.itemAt) ?? 0,
          parseTime(row.messageAt) ?? 0,
        );
        // A command or tool at work, or a question or approval waiting, is not a stall.
        if (Number(row.busy) > 0 || now - silentSince < stallAfterMs) continue;
        const [known] = yield* sql<{ readonly retried: number }>`
          SELECT retried FROM universal_run_stalls WHERE run_id = ${row.runId}
        `;
        let retried = known !== undefined && Number(known.retried) === 1;
        if (known === undefined) {
          yield* sql`
            INSERT INTO universal_run_stalls (run_id, thread_id, detected_at, silent_since, retried, task_id)
            VALUES (${row.runId}, ${row.threadId}, ${now}, ${silentSince}, 0, NULL)
          `;
          yield* Effect.logWarning("A bot's run went silent.").pipe(
            Effect.annotateLogs({ runId: row.runId, threadId: row.threadId, silentSince }),
          );
          const retry = yield* retryAutomation(row, requestedAt);
          if (retry.taskId !== null) {
            yield* sql`
              UPDATE universal_run_stalls SET retried = ${retry.retried ? 1 : 0}, task_id = ${retry.taskId}
              WHERE run_id = ${row.runId}
            `;
          }
          retried = retry.retried;
        }
        next.set(row.runId, { runId: row.runId, threadId: row.threadId, silentSince, retried });
      }
      const previous = yield* Ref.get(stalls);
      const same =
        previous.size === next.size &&
        [...next].every(([runId, stall]) => previous.get(runId)?.retried === stall.retried);
      yield* Ref.set(stalls, next);
      if (!same) yield* notifyChanged;
      if (now - (yield* Ref.get(lastCleanup)) >= DAY_MS) {
        yield* Ref.set(lastCleanup, now);
        const cutoff = now - INBOX_DONE_DAYS * DAY_MS;
        yield* sql`DELETE FROM universal_inbox_seen WHERE seen_at < ${cutoff}`;
        yield* sql`DELETE FROM universal_run_stalls WHERE detected_at < ${cutoff}`;
      }
    },
    Effect.mapError(asUniversalError("check-stalls", "The stall check couldn't read the runs.")),
  );

  yield* scheduler.register(
    "inbox-stalls",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now - (yield* Ref.get(lastCheck)) < STALL_CHECK_EVERY_MS) return;
      yield* checkStalls();
    }),
  );

  // Backup models record their waits apart from any thread event, so the Inbox looks periodically.
  const IDLE_BACKUP_WAIT_CHECK_MS = 30_000;
  const lastBackupWaitCheckAt = yield* Ref.make(0);
  yield* scheduler.register(
    "inbox-backup-waits",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const hadWaits = (yield* Ref.get(lastWaits)).length > 0;
      if (!hadWaits && now - (yield* Ref.get(lastBackupWaitCheckAt)) < IDLE_BACKUP_WAIT_CHECK_MS) {
        return;
      }
      yield* Ref.set(lastBackupWaitCheckAt, now);
      const waiting = (yield* sql<{ readonly runId: string; readonly untilMs: number }>`
        SELECT run_id AS "runId", until_ms AS "untilMs" FROM universal_backup_switches
        WHERE status = 'waiting' ORDER BY run_id
      `.pipe(
        Effect.withSpan("UniversalInbox.backupWaits", { attributes: routineSpan }),
        Effect.orElseSucceed(() => []),
      ))
        .map((row) => `${row.runId}@${row.untilMs}`)
        .join(",");
      if (waiting !== (yield* Ref.getAndSet(lastWaits, waiting))) yield* notifyChanged;
    }),
  );

  const readForBot = Effect.fn("UniversalInbox.readForBot")(
    function* (
      threadId: string,
      input: { readonly since?: string | undefined; readonly hours?: number | undefined },
    ) {
      const shell = yield* threads.getThreadShell(ThreadId.make(threadId));
      const botId = botIdOfProject(shell?.projectId);
      if (!shell || !botId) {
        return yield* new UniversalError({
          category: "forbidden",
          operation: "read-inbox",
          message: "The Inbox is only for UniversalKi bots, in a bot's own chat.",
        });
      }
      const bot = yield* store.get("bot", botId);
      if (!bot) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "read-inbox",
          message: "This bot no longer exists.",
        });
      }
      // Said to the bot rather than failed, so it can tell the person what to switch on.
      if (bot.data["inboxAccess"] !== true) {
        return `${bot.title} isn't allowed to read the Inbox. Ask the person to switch on "Let this bot read your Inbox" in your Bot settings.`;
      }
      const now = yield* Clock.currentTimeMillis;
      const asked = input.since === undefined ? Number.NaN : Date.parse(input.since);
      const since = Number.isFinite(asked)
        ? Math.min(asked, now)
        : now - (input.hours ?? 24) * 60 * 60 * 1000;
      // Earlier runs of the same automation share its name, so a brief never reports on itself.
      const own = new Set<string>([threadId]);
      for (const other of yield* threads.listProjectThreads({
        projectId: shell.projectId,
        includeSubagents: false,
      })) {
        if (other.title === shell.title) own.add(other.id);
      }
      const { items } = yield* list();
      return inboxForBot(
        items.filter((item) => item.threadId === null || !own.has(item.threadId)),
        since,
      );
    },
    Effect.mapError(asUniversalError("read-inbox", "The Inbox couldn't be read.")),
  );

  return UniversalInbox.of({ list, subscribe, markSeen, stopRun, checkStalls, readForBot });
});

export const layer = Layer.effect(UniversalInbox, make);
