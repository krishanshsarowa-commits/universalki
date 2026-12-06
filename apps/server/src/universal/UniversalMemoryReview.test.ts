import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type ServerProvider } from "@t3tools/contracts";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../persistence/Migrations.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import { UniversalBotFiles } from "./UniversalBotFiles.ts";
import * as UniversalMemoryReview from "./UniversalMemoryReview.ts";
import * as UniversalStore from "./UniversalStore.ts";

const NOVA = `bot-${"a".repeat(32)}`;
const NOVA_PROJECT = botProjectId(NOVA);
const THREAD = "universal-bot:nova-main";
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const MINUTE = 60_000;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
const MAIN = { instanceId: "opencode", model: "opencode/hy4-flash-free" };

const asked: Array<{ readonly model: string; readonly prompt: string }> = [];
const refreshed: Array<string> = [];
let answer = "NONE";
let answerFails = false;
let memoryEnabled: boolean | undefined;

const services = Layer.mergeAll(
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
                ...(memoryEnabled === undefined ? {} : { memoryEnabled }),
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
  Layer.mock(UniversalBotFiles)({
    write: (bot) => Effect.sync(() => void refreshed.push(bot.id)),
  }),
  Layer.mock(ProviderRegistry.ProviderRegistry)({
    getProviders: Effect.succeed([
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
    ] as unknown as ReadonlyArray<ServerProvider>),
  }),
  Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
    getInstance: () =>
      Effect.succeed({
        textGeneration: {
          generateTranscriptionPostProcessing: (input: {
            prompt: string;
            modelSelection: { model: string };
          }) =>
            Effect.suspend(() => {
              asked.push({ model: input.modelSelection.model, prompt: input.prompt });
              return answerFails
                ? Effect.fail("OpenCode is down")
                : Effect.succeed({ transcription: answer });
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

const layer = UniversalMemoryReview.layer.pipe(
  Layer.provide(services),
  Layer.provide(NodeServices.layer),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

/** A finished run of Nova's: the person's message, some steps, and the reply. */
const insertRun = Effect.fn(function* (input: {
  readonly ordinal: number;
  readonly thread?: string;
  readonly request?: string;
  readonly steps?: number;
  readonly reply?: string;
  readonly status?: string;
  readonly completedAt?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const thread = input.thread ?? THREAD;
  const runId = `${thread}:run-${input.ordinal}`;
  yield* sql`
    INSERT OR IGNORE INTO orchestration_v2_projection_threads
      (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
    VALUES (${thread}, ${NOVA_PROJECT}, 'Nova', 'opencode', 'full-access', 'default', ${iso(NOW)}, ${iso(NOW)}, '{}')
  `;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs
      (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
    VALUES (${runId}, ${thread}, ${input.ordinal}, 'opencode', ${input.status ?? "completed"},
      ${iso(NOW - 60 * MINUTE)}, ${iso(input.completedAt ?? NOW - 20 * MINUTE)}, '{}')
  `;
  const items = [
    { type: "user_message", text: input.request ?? `Check the Steam price, take ${input.ordinal}` },
    ...Array.from({ length: input.steps ?? 0 }, (_, index) => ({
      type: "mcp_tool_call",
      toolName: "preview_navigate",
      input: { url: `https://store.steampowered.com/app/${index}` },
    })),
    { type: "assistant_message", text: input.reply ?? "It costs ₹499 today." },
  ];
  for (const [index, item] of items.entries()) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
      VALUES (${`${runId}:${index}`}, ${thread}, ${runId}, ${index}, ${item.type}, 'completed',
        ${iso(NOW - 20 * MINUTE)}, ${JSON.stringify(item)})
    `;
  }
});

const insertNote = Effect.fn(function* (input: {
  readonly text: string;
  readonly site?: string;
  readonly origin?: "review" | "you";
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly id: number }>`
    INSERT INTO universal_bot_notes (bot_id, text, site, origin, created_at, updated_at)
    VALUES (${NOVA}, ${input.text}, ${input.site ?? null}, ${input.origin ?? "review"}, 1, 1)
    RETURNING id
  `;
  return String(row!.id);
});

const reset = Effect.gen(function* () {
  asked.length = 0;
  refreshed.length = 0;
  answer = "NONE";
  answerFails = false;
  memoryEnabled = undefined;
  yield* runMigrations();
  const sql = yield* SqlClient.SqlClient;
  for (const table of [
    "orchestration_v2_projection_threads",
    "orchestration_v2_projection_runs",
    "orchestration_v2_projection_turn_items",
    "universal_bot_notes",
    "universal_note_reviews",
    "universal_review_cursors",
  ]) {
    yield* sql.unsafe(`DELETE FROM ${table}`);
  }
  yield* TestClock.setTime(NOW);
});

const cursorOf = (thread: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly ordinal: number }>`
      SELECT last_run_ordinal AS ordinal FROM universal_review_cursors WHERE thread_id = ${thread}
    `;
    return row === undefined ? null : Number(row.ordinal);
  });

it.layer(layer)("the memory review", (it) => {
  it.effect("reviews a quiet chat after three runs, saves the notes, and says so", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      for (const ordinal of [1, 2, 3]) yield* insertRun({ ordinal, steps: 1 });
      answer = [
        "ADD | The person wants prices in rupees.",
        "ADD site store.steampowered.com | Regional prices show only after choosing India.",
        "SKILL | Steam price checks | The same three steps worked every time.",
      ].join("\n");
      yield* memory.pass();

      assert.strictEqual(asked.length, 1);
      assert.strictEqual(asked[0]?.model, "opencode/beam-free");
      assert.include(asked[0]?.prompt ?? "", "Person: Check the Steam price, take 1");
      assert.include(
        asked[0]?.prompt ?? "",
        `Bot's step: Used preview_navigate: {"url":"https://store.steampowered.com/app/0"}`,
      );
      assert.include(asked[0]?.prompt ?? "", '"transcription" field');
      const { notes } = yield* memory.listNotes(NOVA);
      assert.deepStrictEqual(
        notes.map((note) => [note.text, note.site, note.origin]),
        [
          ["The person wants prices in rupees.", null, "review"],
          ["Regional prices show only after choosing India.", "store.steampowered.com", "review"],
        ],
      );
      assert.deepStrictEqual(refreshed, [NOVA]);
      assert.strictEqual(yield* cursorOf(THREAD), 3);

      const first = yield* memory.subscribe(THREAD).pipe(Stream.take(1), Stream.runCollect);
      const review = first[0]?.review;
      assert.strictEqual(review?.status, "applied");
      assert.strictEqual(review?.runId, `${THREAD}:run-3`);
      assert.strictEqual(review?.added.length, 2);
      assert.deepStrictEqual(review?.skill, {
        name: "Steam price checks",
        why: "The same three steps worked every time.",
      });

      // Nothing new since: no second review.
      yield* memory.pass();
      assert.strictEqual(asked.length, 1);
    }),
  );

  it.effect("leaves a chat that is short, busy, too recent, a channel's, or too old", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      // Two short runs, quiet: not enough yet.
      yield* insertRun({ ordinal: 1 });
      yield* insertRun({ ordinal: 2 });
      // Three runs, but the last one finished a minute ago.
      for (const ordinal of [1, 2, 3])
        yield* insertRun({
          ordinal,
          thread: "universal-bot:nova-recent",
          completedAt: NOW - MINUTE,
        });
      // Three quiet runs and one still working.
      for (const ordinal of [1, 2, 3])
        yield* insertRun({ ordinal, thread: "universal-bot:nova-busy" });
      yield* insertRun({ ordinal: 4, thread: "universal-bot:nova-busy", status: "running" });
      // A channel's working thread.
      for (const ordinal of [1, 2, 3])
        yield* insertRun({ ordinal, thread: `universal-bot:channel-x:${NOVA}` });
      // Three runs from last week.
      for (const ordinal of [1, 2, 3])
        yield* insertRun({
          ordinal,
          thread: "universal-bot:nova-old",
          completedAt: NOW - 7 * 24 * 60 * MINUTE,
        });
      yield* memory.pass();
      assert.strictEqual(asked.length, 0);
    }),
  );

  it.effect("reviews ten runs at once, and one long task by its steps", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      for (let ordinal = 1; ordinal <= 10; ordinal++)
        yield* insertRun({ ordinal, completedAt: NOW - MINUTE });
      yield* memory.pass();
      assert.strictEqual(asked.length, 1);
      assert.strictEqual(yield* cursorOf(THREAD), 10);

      yield* insertRun({ ordinal: 1, thread: "universal-bot:nova-scan", steps: 6 });
      yield* memory.pass();
      assert.strictEqual(asked.length, 2);
      assert.include(asked[1]?.prompt ?? "", "store.steampowered.com/app/5");
      // A NONE answer changes nothing and shows nothing.
      assert.deepStrictEqual((yield* memory.listNotes(NOVA)).notes, []);
      const shown = yield* memory
        .subscribe("universal-bot:nova-scan")
        .pipe(Stream.take(1), Stream.runCollect);
      assert.strictEqual(shown[0]?.review, null);
    }),
  );

  it.effect("doesn't count quiet automation replies, and skips a bot with memory off", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      for (const ordinal of [1, 2, 3]) yield* insertRun({ ordinal, reply: "NOTHING NEW" });
      yield* memory.pass();
      assert.strictEqual(asked.length, 0);

      memoryEnabled = false;
      for (const ordinal of [4, 5, 6]) yield* insertRun({ ordinal });
      yield* memory.pass();
      assert.strictEqual(asked.length, 0);
      assert.strictEqual(yield* cursorOf(THREAD), 6);
    }),
  );

  it.effect("never changes the person's notes, and undo puts everything back", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      const rupees = yield* insertNote({ text: "Prefers rupees." });
      const pune = yield* insertNote({ text: "Lives in Pune.", origin: "you" });
      const stale = yield* insertNote({ text: "Wants a Steam Deck." });
      for (const ordinal of [1, 2, 3]) yield* insertRun({ ordinal });
      answer = [
        `CHANGE n${rupees} | Prefers prices in rupees, with tax.`,
        `CHANGE n${pune} | Lives in Mumbai.`,
        `FORGET n${stale}`,
        `FORGET n${pune}`,
        "ADD | Checks prices on Fridays.",
      ].join("\n");
      yield* memory.pass();
      assert.include(asked[0]?.prompt ?? "", `n${pune} (yours): Lives in Pune.`);
      const after = (yield* memory.listNotes(NOVA)).notes.map((note) => note.text);
      assert.deepStrictEqual(after, [
        "Prefers prices in rupees, with tax.",
        "Lives in Pune.",
        "Checks prices on Fridays.",
      ]);

      const [shown] = yield* memory.subscribe(THREAD).pipe(Stream.take(1), Stream.runCollect);
      const review = shown!.review!;
      assert.deepStrictEqual(review.changed, [
        { before: "Prefers rupees.", after: "Prefers prices in rupees, with tax." },
      ]);
      assert.deepStrictEqual(review.forgotten, [{ text: "Wants a Steam Deck.", site: null }]);

      refreshed.length = 0;
      yield* memory.undo({ reviewId: review.reviewId });
      const undone = (yield* memory.listNotes(NOVA)).notes.map((note) => note.text);
      assert.deepStrictEqual(undone, ["Prefers rupees.", "Lives in Pune.", "Wants a Steam Deck."]);
      assert.deepStrictEqual(refreshed, [NOVA]);
      const [again] = yield* memory.subscribe(THREAD).pipe(Stream.take(1), Stream.runCollect);
      assert.strictEqual(again?.review?.status, "undone");
      // A second undo does nothing.
      yield* memory.undo({ reviewId: review.reviewId });
      assert.strictEqual((yield* memory.listNotes(NOVA)).notes.length, 3);
    }),
  );

  it.effect("an edited note becomes the person's, and a deleted one goes", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      const first = yield* insertNote({ text: "Prefers rupees." });
      const second = yield* insertNote({ text: "Uses Firefox.", site: "store.steampowered.com" });
      const edited = yield* memory.editNote({
        botId: NOVA,
        id: first,
        text: "  Prefers rupees,\nalways with tax. ",
      });
      assert.deepStrictEqual(
        edited.notes.map((note) => [note.text, note.origin]),
        [
          ["Prefers rupees, always with tax.", "you"],
          ["Uses Firefox.", "review"],
        ],
      );
      const deleted = yield* memory.editNote({ botId: NOVA, id: second, text: null });
      assert.strictEqual(deleted.notes.length, 1);
      const gone = yield* memory.editNote({ botId: NOVA, id: second, text: "x" }).pipe(Effect.flip);
      assert.strictEqual(gone.category, "not-found");
      const otherBot = yield* memory
        .editNote({ botId: `bot-${"b".repeat(32)}`, id: first, text: "x" })
        .pipe(Effect.flip);
      assert.strictEqual(otherBot.category, "not-found");
      assert.deepStrictEqual(refreshed, [NOVA, NOVA]);
    }),
  );

  it.effect("closing hides the change line, and a following window sees it go", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      for (const ordinal of [1, 2, 3]) yield* insertRun({ ordinal });
      answer = "ADD | Checks prices on Fridays.";
      const seen: Array<ReadonlyArray<string> | null> = [];
      yield* Stream.runForEach(memory.subscribe(THREAD), (result) =>
        Effect.sync(() => void seen.push(result.review?.added.map((note) => note.text) ?? null)),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(Duration.millis(10));
      yield* memory.pass();
      yield* TestClock.adjust(Duration.millis(10));
      const [shown] = yield* memory.subscribe(THREAD).pipe(Stream.take(1), Stream.runCollect);
      yield* memory.markSeen({ reviewId: shown!.review!.reviewId });
      yield* TestClock.adjust(Duration.millis(10));
      assert.deepStrictEqual(seen, [null, ["Checks prices on Fridays."], null]);
    }),
  );

  it.effect("a failed review is tried again after a while, not every minute", () =>
    Effect.gen(function* () {
      yield* reset;
      const memory = yield* UniversalMemoryReview.UniversalMemoryReview;
      for (const ordinal of [1, 2, 3]) yield* insertRun({ ordinal });
      answerFails = true;
      yield* memory.pass();
      assert.strictEqual(asked.length, 1);
      assert.strictEqual(yield* cursorOf(THREAD), null);
      yield* TestClock.adjust("2 minutes");
      yield* memory.pass();
      assert.strictEqual(asked.length, 1);
      answerFails = false;
      answer = "ADD | Checks prices on Fridays.";
      yield* TestClock.adjust("15 minutes");
      yield* memory.pass();
      assert.strictEqual(asked.length, 2);
      assert.strictEqual((yield* memory.listNotes(NOVA)).notes.length, 1);
    }),
  );
});
