import { assert, it } from "@effect/vitest";
import { type ServerProvider } from "@t3tools/contracts";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UniversalFinishCheck from "./UniversalFinishCheck.ts";
import * as UniversalStore from "./UniversalStore.ts";

const NOVA = `bot-${"a".repeat(32)}`;
const NOVA_PROJECT = botProjectId(NOVA);
const THREAD = "universal-bot:nova-main";
const NOW = Date.UTC(2026, 10, 28, 9, 0, 0);
const MINUTE = 60_000;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
const MAIN = { instanceId: "opencode", model: "opencode/hy4-flash-free" };

const sent: Array<{
  readonly messageId: string;
  readonly text: string;
  readonly createdBy: string;
}> = [];
const asked: Array<{ readonly model: string; readonly prompt: string }> = [];
let checkerAnswer = '{"verdict":"done","missing":""}';
let finishCheck: boolean | undefined;
let withOpenCode = true;

const services = Layer.mergeAll(
  Layer.mock(ThreadManagement.ThreadManagementService)({
    sendToThread: (input) =>
      Effect.sync(() => {
        sent.push({ messageId: input.messageId, text: input.text, createdBy: input.createdBy });
        return {} as never;
      }),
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
              data: {
                modelSelection: MAIN,
                workspaceRoot: `/state/universal-workspaces/${NOVA}`,
                ...(finishCheck === undefined ? {} : { finishCheck }),
              },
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
          data: { modelSelection: MAIN },
          createdAt: 0,
          updatedAt: 0,
        },
      ]),
  }),
  Layer.mock(ProviderRegistry.ProviderRegistry)({
    getProviders: Effect.sync(
      () =>
        (withOpenCode
          ? [
              {
                instanceId: "opencode",
                driver: "opencode",
                enabled: true,
                status: "ready",
                models: [
                  { slug: "opencode/hy4-flash-free", name: "HY4 Flash Free" },
                  { slug: "opencode/beam-free", name: "Beam Free" },
                ],
              },
            ]
          : []) as unknown as ReadonlyArray<ServerProvider>,
    ),
  }),
  Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
    getInstance: () =>
      Effect.succeed({
        textGeneration: {
          generateTranscriptionPostProcessing: (input: {
            prompt: string;
            modelSelection: { model: string };
          }) =>
            Effect.sync(() => {
              asked.push({ model: input.modelSelection.model, prompt: input.prompt });
              return { transcription: checkerAnswer };
            }),
        },
      } as never),
  }),
  Layer.mock(ServerSettings.ServerSettingsService)({
    getSettings: Effect.succeed({
      providerInstances: {},
      universalCheckerModelSelection: null,
    } as never),
  }),
  Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
);

const layer = UniversalFinishCheck.layer.pipe(
  Layer.provide(services),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

/** A finished run of Nova's: the person's message, some steps, and the reply. */
const insertRun = Effect.fn(function* (input: {
  readonly runId: string;
  readonly ordinal?: number;
  readonly thread?: string;
  readonly userMessageId?: string;
  readonly request?: string;
  readonly steps?: number;
  readonly reply: string;
  readonly completedAt?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const thread = input.thread ?? THREAD;
  yield* sql`
    INSERT OR IGNORE INTO orchestration_v2_projection_threads
      (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
    VALUES (${thread}, ${NOVA_PROJECT}, 'Nova', 'opencode', 'full-access', 'default', ${iso(NOW)}, ${iso(NOW)}, '{}')
  `;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs
      (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
    VALUES (${input.runId}, ${thread}, ${input.ordinal ?? 1}, 'opencode', 'completed', ${iso(NOW - 5 * MINUTE)},
      ${iso(input.completedAt ?? NOW - MINUTE)},
      ${JSON.stringify({ modelSelection: MAIN, userMessageId: input.userMessageId ?? `${input.runId}:message` })})
  `;
  const items = [
    { type: "user_message", text: input.request ?? "Collect the prices into prices.csv" },
    ...Array.from({ length: input.steps ?? 2 }, (_, index) => ({
      type: "command_execution",
      input: `curl page-${index}`,
    })),
    { type: "assistant_message", text: input.reply },
  ];
  for (const [index, item] of items.entries()) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
      VALUES (${`${input.runId}:${index}`}, ${thread}, ${input.runId}, ${index}, ${item.type}, 'completed',
        ${iso(NOW - MINUTE)}, ${JSON.stringify(item)})
    `;
  }
});

const checkRow = (runId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{
      readonly verdict: string;
      readonly via: string;
      readonly carried: number;
      readonly rootRunId: string;
    }>`
      SELECT verdict, via, carried, root_run_id AS "rootRunId" FROM universal_finish_checks WHERE run_id = ${runId}
    `;
    return row === undefined ? null : { ...row, carried: Number(row.carried) };
  });

const reset = Effect.gen(function* () {
  sent.length = 0;
  asked.length = 0;
  checkerAnswer = '{"verdict":"done","missing":""}';
  finishCheck = undefined;
  withOpenCode = true;
  yield* runMigrations();
  const sql = yield* SqlClient.SqlClient;
  for (const table of [
    "orchestration_v2_projection_threads",
    "orchestration_v2_projection_runs",
    "orchestration_v2_projection_turn_items",
    "universal_model_rests",
    "universal_finish_checks",
  ]) {
    yield* sql.unsafe(`DELETE FROM ${table}`);
  }
  yield* TestClock.setTime(NOW);
});

it.layer(layer)("the finish check", (it) => {
  it.effect("sends back a bot that stops just before its next step, without asking a model", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      yield* insertRun({
        runId: "run-1",
        reply: "I found the first page of prices. Next, I'll fetch the rest.",
      });
      yield* finish.pass();
      assert.strictEqual(asked.length, 0);
      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0]?.messageId, "universal-finish:run-1");
      assert.strictEqual(sent[0]?.createdBy, "agent");
      assert.include(sent[0]?.text ?? "", "You stopped before your next step.");
      assert.include(sent[0]?.text ?? "", "(Check 1 of 3.)");
      assert.deepStrictEqual(yield* checkRow("run-1"), {
        verdict: "continue",
        via: "wording",
        carried: 1,
        rootRunId: "run-1",
      });
      yield* finish.pass();
      assert.strictEqual(sent.length, 1);
    }),
  );

  it.effect("asks a free model other than the bots' own, and sends back with what's missing", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      checkerAnswer = 'Here: {"verdict":"continue","missing":"Save the prices to prices.csv."}';
      yield* insertRun({ runId: "run-1", reply: "I collected 40 prices from three sites." });
      yield* finish.pass();
      assert.strictEqual(asked.length, 1);
      assert.strictEqual(asked[0]?.model, "opencode/beam-free");
      assert.include(
        asked[0]?.prompt ?? "",
        "<request>\nCollect the prices into prices.csv\n</request>",
      );
      assert.include(asked[0]?.prompt ?? "", "curl page-1");
      assert.include(
        sent[0]?.text ?? "",
        "The task isn't finished yet: Save the prices to prices.csv.",
      );
      assert.deepStrictEqual(yield* checkRow("run-1"), {
        verdict: "continue",
        via: "model",
        carried: 1,
        rootRunId: "run-1",
      });
    }),
  );

  it.effect("asks a provider's text generation for one line, and reads it", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      checkerAnswer = "continue | Save the prices to prices.csv.";
      yield* insertRun({ runId: "run-1", reply: "I collected 40 prices from three sites." });
      yield* finish.pass();
      assert.include(asked[0]?.prompt ?? "", 'then " | ", then what is still to do');
      assert.include(asked[0]?.prompt ?? "", 'whose "transcription" field holds that one line');
      assert.include(
        sent[0]?.text ?? "",
        "The task isn't finished yet: Save the prices to prices.csv.",
      );
    }),
  );

  it.effect("after a carry-on, shows the checker what the bot said before", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      checkerAnswer = '{"verdict":"continue","missing":"Write the rest."}';
      yield* insertRun({ runId: "run-1", request: "Count from 1 to 3.", reply: "1" });
      yield* finish.pass();
      checkerAnswer = '{"verdict":"done","missing":""}';
      yield* insertRun({
        runId: "run-2",
        ordinal: 2,
        userMessageId: "universal-finish:run-1",
        reply: "2 and 3. Done.",
      });
      yield* finish.pass();
      assert.strictEqual(asked.length, 2);
      assert.notInclude(asked[0]?.prompt ?? "", "<earlier_replies>");
      assert.include(asked[1]?.prompt ?? "", "<request>\nCount from 1 to 3.\n</request>");
      assert.include(asked[1]?.prompt ?? "", "<earlier_replies>");
      assert.include(asked[1]?.prompt ?? "", "- 1\n</earlier_replies>");
    }),
  );

  it.effect(
    "leaves a finished task, a question for the person, a quiet run, and a bot switched off",
    () =>
      Effect.gen(function* () {
        yield* reset;
        const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
        yield* insertRun({ runId: "done", reply: "All 40 prices are in prices.csv." });
        yield* finish.pass();
        assert.strictEqual((yield* checkRow("done"))?.verdict, "done");

        yield* reset;
        yield* insertRun({ runId: "asks", reply: "Should I use your work account or your own?" });
        yield* finish.pass();
        assert.strictEqual(asked.length, 0);
        assert.strictEqual((yield* checkRow("asks"))?.verdict, "person");

        yield* reset;
        yield* insertRun({ runId: "quiet", reply: "NOTHING NEW" });
        yield* finish.pass();
        assert.strictEqual((yield* checkRow("quiet"))?.verdict, "quiet");

        yield* reset;
        finishCheck = false;
        yield* insertRun({ runId: "off", reply: "Next, I'll fetch the rest." });
        yield* finish.pass();
        assert.strictEqual((yield* checkRow("off"))?.verdict, "off");
        assert.strictEqual(sent.length, 0);
      }),
  );

  it.effect("counts carry-ons against the person's request, and stops at three", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      checkerAnswer = '{"verdict":"continue","missing":"Finish the list."}';
      yield* insertRun({ runId: "run-1", reply: "Started the list." });
      yield* finish.pass();
      yield* insertRun({
        runId: "run-2",
        ordinal: 2,
        userMessageId: "universal-finish:run-1",
        reply: "Added more.",
      });
      yield* finish.pass();
      yield* insertRun({
        runId: "run-3",
        ordinal: 3,
        userMessageId: "universal-finish:run-2",
        reply: "Added even more.",
      });
      yield* finish.pass();
      yield* insertRun({
        runId: "run-4",
        ordinal: 4,
        userMessageId: "universal-finish:run-3",
        reply: "Almost there.",
      });
      yield* finish.pass();
      assert.strictEqual(sent.length, 3);
      assert.include(sent[2]?.text ?? "", "(Check 3 of 3.)");
      assert.deepStrictEqual(yield* checkRow("run-4"), {
        verdict: "limit",
        via: "none",
        carried: 0,
        rootRunId: "run-1",
      });
    }),
  );

  it.effect("uses the wording check twice at most, then asks the model", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      yield* insertRun({ runId: "run-1", reply: "Next, I'll fetch page two." });
      yield* finish.pass();
      yield* insertRun({
        runId: "run-2",
        ordinal: 2,
        userMessageId: "universal-finish:run-1",
        reply: "Next, I'll fetch page three.",
      });
      yield* finish.pass();
      yield* insertRun({
        runId: "run-3",
        ordinal: 3,
        userMessageId: "universal-finish:run-2",
        reply: "Next, I'll fetch page four.",
      });
      yield* finish.pass();
      assert.strictEqual(sent.length, 2);
      assert.strictEqual(asked.length, 1);
      assert.strictEqual((yield* checkRow("run-3"))?.via, "model");
    }),
  );

  it.effect("stops when a carry-on did nothing new", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      checkerAnswer = '{"verdict":"continue","missing":"Finish it."}';
      yield* insertRun({ runId: "run-1", reply: "I can't open the file." });
      yield* finish.pass();
      yield* insertRun({
        runId: "run-2",
        ordinal: 2,
        userMessageId: "universal-finish:run-1",
        steps: 0,
        reply: "I can't open the file.",
      });
      yield* finish.pass();
      assert.strictEqual(sent.length, 1);
      assert.strictEqual((yield* checkRow("run-2"))?.verdict, "blocked");
    }),
  );

  it.effect("with no checker, keeps to the wording check", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      withOpenCode = false;
      yield* insertRun({ runId: "run-1", reply: "I collected 40 prices." });
      yield* finish.pass();
      assert.strictEqual(asked.length, 0);
      assert.strictEqual((yield* checkRow("run-1"))?.verdict, "skipped");
    }),
  );

  it.effect("leaves a channel's turn, a run the person wrote past, and an old run", () =>
    Effect.gen(function* () {
      yield* reset;
      const finish = yield* UniversalFinishCheck.UniversalFinishCheck;
      yield* insertRun({
        runId: "channel-run",
        thread: `universal-bot:channel-${"c".repeat(32)}:${NOVA}`,
        reply: "Next, I'll fetch the rest.",
      });
      yield* insertRun({
        runId: "old",
        thread: "universal-bot:old",
        reply: "Next, I'll fetch the rest.",
        completedAt: NOW - 30 * MINUTE,
      });
      yield* insertRun({ runId: "run-1", reply: "Next, I'll fetch the rest." });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
        VALUES ('run-2', ${THREAD}, 2, 'opencode', 'running', ${iso(NOW)}, '{}')
      `;
      yield* finish.pass();
      assert.strictEqual(sent.length, 0);
      assert.strictEqual(yield* checkRow("channel-run"), null);
      assert.strictEqual(yield* checkRow("old"), null);
      assert.strictEqual(yield* checkRow("run-1"), null);
    }),
  );
});
