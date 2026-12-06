import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ScheduledTask,
} from "@t3tools/contracts";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as UniversalApps from "./UniversalApps.ts";
import * as UniversalChannels from "./UniversalChannels.ts";
import * as UniversalInbox from "./UniversalInbox.ts";
import * as UniversalStore from "./UniversalStore.ts";

const NOVA = `bot-${"a".repeat(32)}`;
const NOVA_PROJECT = botProjectId(NOVA);
const NOW = Date.UTC(2026, 10, 17, 9, 0, 0);
const MINUTE = 60_000;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const interrupted: Array<string> = [];
const ranNow: Array<string> = [];
let tasks: Array<ScheduledTask> = [];
let shells: Array<OrchestrationV2ThreadShell> = [];
let novaReadsInbox = true;

const shell = (id: string, status: string): OrchestrationV2ThreadShell =>
  ({
    id: ThreadId.make(id),
    projectId: ProjectId.make(NOVA_PROJECT),
    title: "Nova",
    status,
    latestRunId: null,
    latestRunCompletedAt: null,
    lastError: null,
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    updatedAt: DateTime.makeUnsafe(NOW),
    archivedAt: null,
  }) as unknown as OrchestrationV2ThreadShell;

const task = (lastRunAt: number): ScheduledTask =>
  ({
    id: ScheduledTaskId.make("scheduled-task:morning"),
    title: "Morning brief",
    projectId: ProjectId.make(NOVA_PROJECT),
    lastRunAt: iso(lastRunAt),
    lastRunStatus: "succeeded",
    lastRunError: null,
  }) as unknown as ScheduledTask;

const services = Layer.mergeAll(
  Layer.mock(ThreadManagement.ThreadManagementService)({
    listProjectThreads: () => Effect.succeed(shells),
    readShellSnapshot: (options) =>
      Effect.succeed(
        Effect.succeed({
          schemaVersion: 1,
          snapshotSequence: 0,
          threads: shells.filter((s) => options?.threadIds?.includes(s.id) ?? true),
          archivedThreads: [],
        } as never),
      ),
    getThreadShell: (threadId) => Effect.succeed(shells.find((s) => s.id === threadId) ?? null),
    interruptThread: (input) =>
      Effect.sync(() => {
        interrupted.push(input.threadId);
        return undefined as never;
      }),
    waitForThread: () => Effect.succeed({ timedOut: false } as never),
    streamDomainEvents: Stream.empty,
  }),
  Layer.mock(UniversalStore.UniversalStore)({
    get: (kind, id) =>
      Effect.sync(() =>
        kind === "bot" && id === NOVA
          ? {
              id: NOVA,
              kind: "bot" as const,
              threadId: null,
              title: "Nova",
              data: { inboxAccess: novaReadsInbox },
              createdAt: 0,
              updatedAt: 0,
            }
          : undefined,
      ),
    list: () =>
      Effect.succeed([
        {
          id: NOVA,
          kind: "bot",
          threadId: null,
          title: "Nova",
          data: {},
          createdAt: 0,
          updatedAt: 0,
        },
      ]),
  }),
  Layer.mock(UniversalApps.UniversalApps)({
    requests: () => Stream.make({ requests: [] }),
  }),
  Layer.mock(UniversalChannels.UniversalChannels)({
    list: () => Effect.succeed({ channels: [] }),
    subscribe: () => Stream.empty,
  }),
  Layer.mock(ScheduledTaskService.ScheduledTaskService)({
    list: () => Effect.sync(() => ({ tasks })),
    subscribeList: () => Stream.empty,
    runNow: (input) =>
      Effect.sync(() => {
        ranNow.push(input.id);
        return { threadId: null } as never;
      }),
  }),
  Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
);

const layer = UniversalInbox.layer.pipe(
  Layer.provide(services),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

/** A bot run in the projection tables, with its last message and steps. */
const insertRun = Effect.fn(function* (input: {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId?: string;
  readonly requestedAt: number;
  readonly messageAt?: number;
  readonly busyCommandAt?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const projectId = input.projectId ?? NOVA_PROJECT;
  yield* sql`
    INSERT OR IGNORE INTO orchestration_v2_projection_threads
      (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
    VALUES (${input.threadId}, ${projectId}, 'Nova', 'codex', 'full-access', 'default', ${iso(input.requestedAt)}, ${iso(input.requestedAt)}, '{}')
  `;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
    VALUES (${input.runId}, ${input.threadId}, 1, 'codex', 'running', ${iso(input.requestedAt)}, '{}')
  `;
  if (input.messageAt !== undefined) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
      VALUES (${`${input.runId}:message`}, ${input.threadId}, ${input.runId}, 'assistant', 1, ${iso(input.requestedAt)}, ${iso(input.messageAt)}, '{}')
    `;
  }
  if (input.busyCommandAt !== undefined) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
      VALUES (${`${input.runId}:command`}, ${input.threadId}, ${input.runId}, 1, 'command_execution', 'running', ${iso(input.busyCommandAt)}, '{}')
    `;
  }
});

const stallRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{
    readonly runId: string;
    readonly retried: number;
    readonly taskId: string | null;
  }>`
    SELECT run_id AS "runId", retried, task_id AS "taskId" FROM universal_run_stalls ORDER BY run_id
  `).map((row) => [row.runId, Number(row.retried), row.taskId]);
});

const reset = Effect.gen(function* () {
  interrupted.length = 0;
  ranNow.length = 0;
  novaReadsInbox = true;
  tasks = [];
  shells = [];
  yield* runMigrations();
  // The tests share one database, so each starts from empty tables.
  const sql = yield* SqlClient.SqlClient;
  for (const table of [
    "orchestration_v2_projection_threads",
    "orchestration_v2_projection_runs",
    "orchestration_v2_projection_messages",
    "orchestration_v2_projection_turn_items",
    "universal_run_stalls",
    "universal_inbox_seen",
  ]) {
    yield* sql.unsafe(`DELETE FROM ${table}`);
  }
  yield* TestClock.setTime(NOW);
});

it.layer(layer)("the Inbox's stall watchdog", (it) => {
  it.effect(
    "marks a silent bot run as stalled, but not one at work, a recent one, or Build's",
    () =>
      Effect.gen(function* () {
        yield* reset;
        const inbox = yield* UniversalInbox.UniversalInbox;
        yield* insertRun({
          runId: "silent",
          threadId: "universal-bot:silent",
          requestedAt: NOW - 20 * MINUTE,
          messageAt: NOW - 15 * MINUTE,
        });
        yield* insertRun({
          runId: "command",
          threadId: "universal-bot:command",
          requestedAt: NOW - 40 * MINUTE,
          busyCommandAt: NOW - 30 * MINUTE,
        });
        yield* insertRun({
          runId: "recent",
          threadId: "universal-bot:recent",
          requestedAt: NOW - 20 * MINUTE,
          messageAt: NOW - 2 * MINUTE,
        });
        yield* insertRun({
          runId: "build",
          threadId: "build-thread",
          projectId: "project-build",
          requestedAt: NOW - 60 * MINUTE,
        });
        shells = [
          shell("universal-bot:silent", "running"),
          shell("universal-bot:command", "running"),
        ];

        yield* inbox.checkStalls();

        assert.deepEqual(yield* stallRows, [["silent", 0, null]]);
        const { items } = yield* inbox.list();
        assert.deepEqual(
          items.map((item) => [item.key, item.kind, item.silentSince, item.retried]),
          [["stalled:silent", "stalled", NOW - 15 * MINUTE, false]],
        );
        // Nobody started it from an automation, so nothing is stopped behind the person's back.
        assert.deepEqual(interrupted, []);
        assert.deepEqual(ranNow, []);

        // A second look records nothing new.
        yield* inbox.checkStalls();
        assert.deepEqual(yield* stallRows, [["silent", 0, null]]);
      }),
  );

  it.effect("stops a stalled automation and starts it once more, but doesn't retry the retry", () =>
    Effect.gen(function* () {
      yield* reset;
      const inbox = yield* UniversalInbox.UniversalInbox;
      const firstStart = NOW - 15 * MINUTE;
      tasks = [task(firstStart + 2_000)];
      yield* insertRun({
        runId: "first",
        threadId: "universal-bot:auto-1",
        requestedAt: firstStart,
        messageAt: firstStart + 10_000,
      });
      shells = [shell("universal-bot:auto-1", "running")];

      yield* inbox.checkStalls();
      assert.deepEqual(interrupted, ["universal-bot:auto-1"]);
      assert.deepEqual(ranNow, ["scheduled-task:morning"]);
      assert.deepEqual(yield* stallRows, [["first", 1, "scheduled-task:morning"]]);

      // The first run was stopped; the retried stall stays listed, so the retry is known.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'interrupted' WHERE run_id = 'first'`;

      // The retry starts now and goes silent too.
      const retryStart = NOW + 5_000;
      tasks = [task(retryStart)];
      yield* insertRun({
        runId: "second",
        threadId: "universal-bot:auto-2",
        requestedAt: retryStart,
      });
      shells = [...shells, shell("universal-bot:auto-2", "running")];
      yield* TestClock.setTime(retryStart + 11 * MINUTE);
      yield* inbox.checkStalls();

      assert.deepEqual(ranNow, ["scheduled-task:morning"]);
      assert.deepEqual(interrupted, ["universal-bot:auto-1"]);
      assert.deepEqual(yield* stallRows, [
        ["first", 1, "scheduled-task:morning"],
        ["second", 0, "scheduled-task:morning"],
      ]);
      const stalled = (yield* inbox.list()).items.filter((item) => item.kind === "stalled");
      assert.deepEqual(
        stalled.map((item) => [item.runId, item.retried]),
        [
          ["second", false],
          ["first", true],
        ],
      );
    }),
  );

  it.effect(
    "lists a finished bot run under Done with its latest reply, read from the messages",
    () =>
      Effect.gen(function* () {
        yield* reset;
        const inbox = yield* UniversalInbox.UniversalInbox;
        const sql = yield* SqlClient.SqlClient;
        yield* insertRun({
          runId: "done",
          threadId: "universal-bot:done",
          requestedAt: NOW - 5 * MINUTE,
        });
        yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'done'`;
        yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('done:reply', 'universal-bot:done', 'done', 'assistant', 0, ${iso(NOW - 4 * MINUTE)}, ${iso(NOW - 4 * MINUTE)}, '{"text":"Found 3 deals\\nunder 500."}')
      `;
        shells = [
          {
            ...shell("universal-bot:done", "completed"),
            latestRunId: "done",
            latestRunCompletedAt: DateTime.makeUnsafe(NOW - 4 * MINUTE),
          } as unknown as OrchestrationV2ThreadShell,
        ];
        const { items } = yield* inbox.list();
        assert.deepEqual(
          items.map((item) => [item.key, item.section, item.text]),
          [["done:done", "done", "Found 3 deals under 500."]],
        );
      }),
  );

  it.effect("sends a new list soon after a change, even while changes keep coming", () =>
    Effect.gen(function* () {
      yield* reset;
      const inbox = yield* UniversalInbox.UniversalInbox;
      const sentAt: Array<number> = [];
      yield* Stream.runForEach(inbox.subscribe(), () =>
        Clock.currentTimeMillis.pipe(Effect.map((at) => sentAt.push(at))),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(Duration.millis(10));
      assert.equal(sentAt.length, 1);
      // A change every 100 ms for 2 seconds: busy bots, as far as the Inbox can tell.
      for (let tick = 0; tick < 20; tick += 1) {
        yield* inbox.markSeen({ keys: [`busy:${tick}`] });
        yield* TestClock.adjust(Duration.millis(100));
      }
      // Waiting for a quiet spell would have sent nothing until the changes stopped.
      assert.ok(sentAt.length >= 4, `${sentAt.length} lists`);
      const firstChange = NOW + 10;
      assert.ok(sentAt[1]! - firstChange <= 400, `${sentAt[1]! - firstChange} ms`);
      yield* TestClock.adjust(Duration.seconds(5));
      const settled = sentAt.length;
      yield* TestClock.adjust(Duration.seconds(5));
      assert.equal(sentAt.length, settled, "an idle Inbox sends nothing");
    }),
  );

  it.effect("reads the Inbox to a bot that may, leaving out its own automation's runs", () =>
    Effect.gen(function* () {
      yield* reset;
      const inbox = yield* UniversalInbox.UniversalInbox;
      const failed = (id: string, title: string, error: string) =>
        ({
          ...shell(id, "failed"),
          title,
          latestRunId: `${id}:run`,
          latestRunCompletedAt: DateTime.makeUnsafe(NOW - 30 * MINUTE),
          lastError: error,
        }) as unknown as OrchestrationV2ThreadShell;
      shells = [
        failed("universal-bot:research", "Research", "The key was rejected."),
        // Yesterday's brief, and today's asking: the same automation, so neither is told.
        failed("universal-bot:brief-yesterday", "Morning brief", "Yesterday's brief failed."),
        { ...shell("universal-bot:brief-today", "running"), title: "Morning brief" } as never,
      ];
      assert.equal(
        yield* inbox.readForBot("universal-bot:brief-today", {}),
        [
          "The Inbox since 2026-11-16 09:00 UTC, newest first:",
          "",
          "Problems:",
          "- Nova (2026-11-17 08:30 UTC): The key was rejected.",
        ].join("\n"),
      );
      assert.equal(
        yield* inbox.readForBot("universal-bot:brief-today", { since: iso(NOW - 10 * MINUTE) }),
        "Nothing new in the Inbox since 2026-11-17 08:50 UTC.",
      );
      novaReadsInbox = false;
      assert.include(
        yield* inbox.readForBot("universal-bot:brief-today", {}),
        "isn't allowed to read the Inbox",
      );
      const refused = yield* inbox.readForBot("build-thread", {}).pipe(Effect.flip);
      assert.equal(refused.category, "forbidden");
    }),
  );

  it.effect("marks items seen, and stops only a bot's thread", () =>
    Effect.gen(function* () {
      yield* reset;
      const inbox = yield* UniversalInbox.UniversalInbox;
      yield* insertRun({
        runId: "silent",
        threadId: "universal-bot:silent",
        requestedAt: NOW - 20 * MINUTE,
      });
      shells = [shell("universal-bot:silent", "running")];
      yield* inbox.checkStalls();
      yield* inbox.markSeen({ keys: ["stalled:silent"] });
      assert.deepEqual(
        (yield* inbox.list()).items.map((item) => [item.key, item.seen]),
        [["stalled:silent", true]],
      );

      const refused = yield* inbox
        .stopRun({ threadId: ThreadId.make("build-thread") })
        .pipe(Effect.flip);
      assert.equal(refused.category, "forbidden");
      yield* inbox.stopRun({ threadId: ThreadId.make("universal-bot:silent") });
      assert.deepEqual(interrupted, ["universal-bot:silent"]);
    }),
  );
});
