import { assert, it } from "@effect/vitest";
import {
  ModelSelection,
  ProjectId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
} from "@t3tools/contracts";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as UniversalBackupModels from "./UniversalBackupModels.ts";
import * as UniversalModelChoice from "./UniversalModelChoice.ts";
import * as UniversalStore from "./UniversalStore.ts";

const NOVA = `bot-${"a".repeat(32)}`;
const NOVA_PROJECT = botProjectId(NOVA);
const THREAD = "universal-bot:nova-main";
const NOW = Date.UTC(2026, 10, 28, 9, 0, 0);
const MINUTE = 60_000;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
const selection = Schema.decodeUnknownSync(ModelSelection);

const MAIN = selection({ instanceId: "opencode", model: "hy4-flash-free" });
const BEAM = selection({ instanceId: "opencode", model: "beam-free" });
const KEY = selection({ instanceId: "api-openai", model: "gpt-5-mini" });

const FREE_LIMIT =
  "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.";

interface Sent {
  readonly commandId: string;
  readonly threadId: string;
  readonly text: string;
  readonly modelSelection: ModelSelection | undefined;
  readonly createdBy: string;
}

const sent: Array<Sent> = [];
const dispatched: Array<{ readonly type: string; readonly modelSelection?: ModelSelection }> = [];
let threadModel: ModelSelection = MAIN;
let backups: ReadonlyArray<ModelSelection> = [BEAM, KEY];

const services = Layer.mergeAll(
  Layer.mock(ThreadManagement.ThreadManagementService)({
    sendToThread: (input) =>
      Effect.sync(() => {
        sent.push({
          commandId: input.commandId,
          threadId: input.threadId,
          text: input.text,
          modelSelection: input.modelSelection,
          createdBy: input.createdBy,
        });
        if (input.modelSelection) threadModel = input.modelSelection;
        return {} as never;
      }),
    dispatch: (command) =>
      Effect.sync(() => {
        dispatched.push(command as never);
        if (command.type === "thread.model-selection.set") threadModel = command.modelSelection;
        return {} as never;
      }),
    getThreadShell: (threadId) =>
      Effect.succeed(
        threadId === THREAD
          ? ({
              id: ThreadId.make(THREAD),
              projectId: ProjectId.make(NOVA_PROJECT),
              modelSelection: threadModel,
            } as unknown as OrchestrationV2ThreadShell)
          : null,
      ),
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
              data: { modelSelection: MAIN, backupModels: backups },
              createdAt: 0,
              updatedAt: 0,
            }
          : undefined,
      ),
  }),
  Layer.mock(ProviderRegistry.ProviderRegistry)({
    getProviders: Effect.succeed([
      {
        instanceId: "opencode",
        driver: "opencode",
        enabled: true,
        status: "ready",
        models: [
          { slug: "hy4-flash-free", name: "HY4 Flash Free" },
          { slug: "beam-free", name: "Beam Free" },
        ],
      },
      {
        instanceId: "api-openai",
        driver: "universalApi",
        enabled: true,
        status: "ready",
        models: [{ slug: "gpt-5-mini", name: "GPT-5 mini" }],
      },
    ] as unknown as ReadonlyArray<ServerProvider>),
  }),
  Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
);

const layer = UniversalBackupModels.layer.pipe(
  Layer.provideMerge(UniversalModelChoice.layer),
  Layer.provide(services),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

/** A run of Nova's in the projection tables, failed with `error` unless a status is given. */
const insertRun = Effect.fn(function* (input: {
  readonly runId: string;
  readonly ordinal?: number;
  readonly status?: string;
  readonly model?: ModelSelection;
  readonly error?: { readonly class: string; readonly message: string; readonly resetAt?: string };
  readonly completedAt?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT OR IGNORE INTO orchestration_v2_projection_threads
      (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
    VALUES (${THREAD}, ${NOVA_PROJECT}, 'Nova', 'opencode', 'full-access', 'default', ${iso(NOW)}, ${iso(NOW)}, '{}')
  `;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs
      (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
    VALUES (${input.runId}, ${THREAD}, ${input.ordinal ?? 1}, 'opencode', ${input.status ?? "failed"},
      ${iso(NOW - 5 * MINUTE)}, ${iso(input.completedAt ?? NOW - MINUTE)},
      ${JSON.stringify({ modelSelection: input.model ?? MAIN })})
  `;
  if (input.error !== undefined) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
      VALUES (${`${input.runId}:error`}, ${THREAD}, ${input.runId}, 9, 'error', 'failed',
        ${iso(NOW - MINUTE)}, ${JSON.stringify({ failure: { code: null, retryable: null, ...input.error } })})
    `;
  }
});

const restRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly model: string; readonly untilMs: number }>`
    SELECT model, until_ms AS "untilMs" FROM universal_model_rests ORDER BY model
  `;
});

const switchStatus = (runId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly status: string }>`
      SELECT status FROM universal_backup_switches WHERE run_id = ${runId}
    `;
    return row?.status ?? null;
  });

const reset = Effect.gen(function* () {
  sent.length = 0;
  dispatched.length = 0;
  threadModel = MAIN;
  backups = [BEAM, KEY];
  yield* runMigrations();
  const sql = yield* SqlClient.SqlClient;
  for (const table of [
    "orchestration_v2_projection_threads",
    "orchestration_v2_projection_runs",
    "orchestration_v2_projection_turn_items",
    "universal_model_rests",
    "universal_backup_switches",
  ]) {
    yield* sql.unsafe(`DELETE FROM ${table}`);
  }
  yield* TestClock.setTime(NOW);
});

it.layer(layer)("backup models", (it) => {
  it.effect("a free model at its limit rests, and the bot carries on with its first backup", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      yield* insertRun({ runId: "run-1", error: { class: "provider_error", message: FREE_LIMIT } });
      yield* backupsService.pass();

      assert.strictEqual(sent.length, 1);
      const [carryOn] = sent;
      assert.deepStrictEqual(carryOn?.modelSelection, BEAM);
      assert.strictEqual(carryOn?.threadId, THREAD);
      assert.strictEqual(carryOn?.createdBy, "agent");
      assert.include(carryOn?.text ?? "", "HY4 Flash Free hit its usage limit");
      assert.include(carryOn?.text ?? "", "carries on with Beam Free until about");
      const rests = yield* restRows;
      assert.deepStrictEqual(
        rests.map((row) => row.model),
        ["hy4-flash-free"],
      );
      assert.isAtLeast(Number(rests[0]?.untilMs), NOW + 10 * MINUTE);
      assert.strictEqual(yield* switchStatus("run-1"), "switched");

      // A second pass finds nothing new to do.
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 1);
    }),
  );

  it.effect("new runs use the backup while the bot's model rests, and its own model after", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      const choice = yield* UniversalModelChoice.UniversalModelChoice;
      yield* insertRun({
        runId: "run-1",
        error: { class: "usage_limit", message: "Usage limit reached" },
      });
      yield* backupsService.pass();
      assert.deepStrictEqual(yield* choice.forProject(NOVA_PROJECT, MAIN), BEAM);
      // Another model asked for on purpose stands.
      assert.deepStrictEqual(yield* choice.forProject(NOVA_PROJECT, KEY), KEY);
      // A project that isn't a bot's keeps its model.
      assert.deepStrictEqual(yield* choice.forProject("project-build", MAIN), MAIN);

      yield* TestClock.adjust(`${11 * MINUTE} millis`);
      assert.deepStrictEqual(yield* choice.forProject(NOVA_PROJECT, MAIN), MAIN);
    }),
  );

  it.effect("an idle thread goes back to the bot's own model once it has rested", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      yield* insertRun({ runId: "run-1", error: { class: "provider_error", message: FREE_LIMIT } });
      yield* backupsService.pass();
      assert.deepStrictEqual(threadModel, BEAM);

      // The backup's own run is still going: the thread stays on it.
      yield* insertRun({ runId: "run-2", ordinal: 2, status: "running", model: BEAM });
      yield* TestClock.adjust(`${11 * MINUTE} millis`);
      yield* backupsService.pass();
      assert.strictEqual(dispatched.length, 0);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'run-2'`;
      yield* backupsService.pass();
      assert.deepStrictEqual(
        dispatched.map((command) => [command.type, command.modelSelection]),
        [["thread.model-selection.set", MAIN]],
      );
      assert.strictEqual(yield* switchStatus("run-1"), "returned");
    }),
  );

  it.effect("leaves a thread the person moved to another model since", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      yield* insertRun({ runId: "run-1", error: { class: "provider_error", message: FREE_LIMIT } });
      yield* backupsService.pass();
      threadModel = KEY;
      yield* TestClock.adjust(`${11 * MINUTE} millis`);
      yield* backupsService.pass();
      assert.strictEqual(dispatched.length, 0);
      assert.strictEqual(yield* switchStatus("run-1"), "returned");
    }),
  );

  it.effect("leaves alone a failure another model can't fix, and a bot with no backups", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      yield* insertRun({
        runId: "run-1",
        error: {
          class: "provider_error",
          message: "OpenAI rejected your API key. Check it in Settings.",
        },
      });
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
      assert.strictEqual(yield* switchStatus("run-1"), "ignored");
      assert.strictEqual((yield* restRows).length, 0);

      backups = [];
      yield* insertRun({
        runId: "run-2",
        ordinal: 2,
        error: { class: "provider_error", message: FREE_LIMIT },
      });
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
      // Still rested, so its next run knows.
      assert.strictEqual((yield* restRows).length, 1);
    }),
  );

  it.effect("leaves a failure the person has already written past", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      yield* insertRun({ runId: "run-1", error: { class: "provider_error", message: FREE_LIMIT } });
      yield* insertRun({ runId: "run-2", ordinal: 2, status: "queued" });
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
    }),
  );

  it.effect("leaves a channel's turn to the channel", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      const sql = yield* SqlClient.SqlClient;
      const channelThread = `universal-bot:channel-${"c".repeat(32)}:${NOVA}`;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
        VALUES (${channelThread}, ${NOVA_PROJECT}, 'Team', 'opencode', 'full-access', 'default', ${iso(NOW)}, ${iso(NOW)}, '{}')
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_runs
          (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
        VALUES ('channel-run', ${channelThread}, 1, 'opencode', 'failed', ${iso(NOW - 5 * MINUTE)},
          ${iso(NOW - MINUTE)}, ${JSON.stringify({ modelSelection: MAIN })})
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        VALUES ('channel-run:error', ${channelThread}, 'channel-run', 9, 'error', 'failed', ${iso(NOW - MINUTE)},
          ${JSON.stringify({ failure: { class: "provider_error", message: FREE_LIMIT, code: null, retryable: null } })})
      `;
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
      assert.strictEqual(yield* switchStatus("channel-run"), null);
    }),
  );

  it.effect("leaves a failure from more than six hours ago", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      yield* insertRun({
        runId: "old",
        error: { class: "provider_error", message: FREE_LIMIT },
        completedAt: NOW - 7 * 60 * MINUTE,
      });
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
      assert.strictEqual(yield* switchStatus("old"), null);
    }),
  );

  it.effect("with every model resting, the thread waits, tries once more, then gives up", () =>
    Effect.gen(function* () {
      yield* reset;
      const backupsService = yield* UniversalBackupModels.UniversalBackupModels;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO universal_model_rests (instance_id, model, until_ms, reason, updated_at)
        VALUES ('opencode', 'beam-free', ${NOW + 30 * MINUTE}, 'usage-limit', ${NOW}),
               ('api-openai', 'gpt-5-mini', ${NOW + 20 * MINUTE}, 'rate-limit', ${NOW})`;
      yield* insertRun({ runId: "run-1", error: { class: "provider_error", message: FREE_LIMIT } });
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
      assert.strictEqual(yield* switchStatus("run-1"), "waiting");
      // The bot's own model rests the shortest time here (ten minutes, no reset named).
      const waits = yield* backupsService.waits;
      assert.strictEqual(waits.get("run-1"), NOW + 10 * MINUTE);

      yield* TestClock.adjust(`${9 * MINUTE} millis`);
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 0);
      yield* TestClock.adjust(`${2 * MINUTE} millis`);
      yield* backupsService.pass();
      assert.strictEqual(sent.length, 1);
      assert.deepStrictEqual(sent[0]?.modelSelection, MAIN);
      assert.include(sent[0]?.text ?? "", "HY4 Flash Free is available again");
      assert.strictEqual(yield* switchStatus("run-1"), "retried");

      // The retry fails too, with everything resting again: no second wait the same day.
      yield* sql`UPDATE universal_model_rests SET until_ms = ${NOW + 90 * MINUTE}`;
      yield* insertRun({
        runId: "run-2",
        ordinal: 2,
        error: { class: "provider_error", message: FREE_LIMIT },
        completedAt: NOW + 12 * MINUTE,
      });
      yield* backupsService.pass();
      assert.strictEqual(yield* switchStatus("run-2"), "gave-up");
      assert.strictEqual(sent.length, 1);
    }),
  );
});
