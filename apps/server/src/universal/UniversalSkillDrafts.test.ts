import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderInstanceId, ThreadId, UniversalError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UniversalBots from "./UniversalBots.ts";
import * as UniversalSkillDrafts from "./UniversalSkillDrafts.ts";
import * as UniversalStore from "./UniversalStore.ts";

const penny = `bot-${"a".repeat(32)}`;
const other = `bot-${"b".repeat(32)}`;
const model = { instanceId: ProviderInstanceId.make("opencode"), model: "opencode/free" };
const SKILL = {
  name: "check-a-price",
  description: "Read a product's price.",
  body: "1. Open the page.",
  enabled: true,
  revision: "rev-1",
};

/** What the stand-in model was asked, and what it answers with. */
const asked: Array<string> = [];
let reply =
  "---\nname: Kettle Watch\ndescription: When asked to watch a price.\n---\n\n## Steps that worked\n1. Open it in the browser.";

const registry = Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
  getInstance: (instanceId) =>
    Effect.succeed(
      instanceId === "opencode"
        ? ({
            textGeneration: {
              generateTranscriptionPostProcessing: (input: { prompt: string; cwd: string }) =>
                Effect.sync(() => {
                  asked.push(input.prompt);
                  return { transcription: reply };
                }),
            },
          } as never)
        : undefined,
    ),
});

const bots = Layer.mock(UniversalBots.UniversalBots)({
  listSkills: (botId) =>
    Effect.succeed(
      botId === penny ? [{ name: SKILL.name, description: SKILL.description, enabled: true }] : [],
    ),
  readSkill: () => Effect.succeed(SKILL),
});

const layer = UniversalSkillDrafts.layer.pipe(
  Layer.provide(registry),
  Layer.provide(bots),
  Layer.provide(ServerSettings.layerTest({})),
  Layer.provideMerge(UniversalStore.layer),
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

const addBot = (id: string, modelSelection: unknown = model) =>
  Effect.flatMap(UniversalStore.UniversalStore, (store) =>
    store.save({
      kind: "bot",
      id,
      threadId: null,
      title: id === penny ? "Penny" : "Other",
      data: { modelSelection, workspaceRoot: `/state/universal-workspaces/${id}` },
      createdAt: 1,
      updatedAt: 1,
    }),
  );

const NOW = "2026-11-18T00:00:00.000Z";
interface Item {
  readonly type: string;
  readonly status?: string;
  readonly payload?: Record<string, unknown>;
}
/** A run in a thread of `botId`'s project, with these items, as the server keeps them. */
const addRun = (botId: string, runId: string, status: string, items: ReadonlyArray<Item>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threadId = ThreadId.make(`universal-bot:${botId.slice(4)}`);
    yield* sql`
      INSERT OR IGNORE INTO orchestration_v2_projection_threads
        (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
      VALUES (${threadId}, ${`universal-project:${botId}`}, 'Main', 'opencode', 'full-access', 'default', ${NOW}, ${NOW}, '{}')
    `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
      VALUES (${runId}, ${threadId}, (SELECT COALESCE(MAX(ordinal), 0) + 1 FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId}), 'opencode', ${status}, ${NOW}, '{}')
    `;
    for (const [ordinal, item] of items.entries()) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        VALUES (${`${runId}:${ordinal}`}, ${threadId}, ${runId}, ${ordinal}, ${item.type}, ${item.status ?? "completed"}, ${NOW}, ${JSON.stringify(item.payload ?? {})})
      `;
    }
    return threadId;
  });

const steps = (count: number, first: Item | null = null): ReadonlyArray<Item> => [
  { type: "user_message", payload: { text: "Watch this kettle." } },
  ...(first ? [first] : []),
  ...Array.from({ length: count - (first ? 1 : 0) }, (_, index) => ({
    type: "command_execution",
    payload: { input: `curl step-${index}`, output: "ok", exitCode: 0 },
  })),
  { type: "reasoning", payload: { text: "hmm" } },
  { type: "assistant_message", payload: { text: "Saved the kettle at £34.99." } },
];

const service = UniversalSkillDrafts.UniversalSkillDrafts;

describe("offering to save a run as a skill", () => {
  it.effect("offers after 10 tool steps, not after 3, and not before the run finishes", () =>
    Effect.gen(function* () {
      yield* addBot(penny);
      const drafts = yield* service;
      const long = yield* addRun(penny, "run-long", "completed", steps(10));
      const offer = yield* drafts.offer({ botId: penny, threadId: long, runId: "run-long" });
      assert.deepEqual(offer, { runId: "run-long", toolSteps: 10, offered: true, updates: null });
      yield* addRun(penny, "run-short", "completed", steps(3));
      const short = yield* drafts.offer({ botId: penny, threadId: long, runId: "run-short" });
      assert.isFalse(short.offered);
      assert.equal(short.toolSteps, 3);
      yield* addRun(penny, "run-going", "running", steps(12));
      assert.isFalse(
        (yield* drafts.offer({ botId: penny, threadId: long, runId: "run-going" })).offered,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("offers to update a skill the run read", () =>
    Effect.gen(function* () {
      yield* addBot(penny);
      const drafts = yield* service;
      const threadId = yield* addRun(
        penny,
        "run-skill",
        "completed",
        steps(10, {
          type: "dynamic_tool",
          payload: { toolName: "read", input: { filePath: "/bot/skills/check-a-price/SKILL.md" } },
        }),
      );
      const offer = yield* drafts.offer({ botId: penny, threadId, runId: "run-skill" });
      assert.deepEqual(offer.updates, { name: SKILL.name, description: SKILL.description });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("won't read another bot's run", () =>
    Effect.gen(function* () {
      yield* addBot(penny);
      yield* addBot(other);
      const drafts = yield* service;
      const theirs = yield* addRun(other, "run-theirs", "completed", steps(10));
      const failure = yield* drafts
        .offer({ botId: penny, threadId: theirs, runId: "run-theirs" })
        .pipe(Effect.flip);
      assert.instanceOf(failure, UniversalError);
      assert.include(failure.message, "isn't one of this bot's");
    }).pipe(Effect.provide(layer)),
  );
});

describe("the draft", () => {
  it.effect("is written by the bot's model from the run's record, and saves nothing", () =>
    Effect.gen(function* () {
      asked.length = 0;
      yield* addBot(penny);
      const drafts = yield* service;
      const threadId = yield* addRun(penny, "run-draft", "completed", steps(10));
      const draft = yield* drafts.draft({ botId: penny, threadId, runId: "run-draft" });
      assert.deepEqual(draft, {
        name: "kettle-watch",
        description: "When asked to watch a price.",
        body: "## Steps that worked\n1. Open it in the browser.",
        updates: null,
      });
      const prompt = asked[0]!;
      assert.include(prompt, "You are Penny.");
      assert.include(prompt, "What the person asked:\nWatch this kettle.");
      assert.include(prompt, "10. Ran: curl step-9 [exit 0] → ok");
      assert.include(prompt, "Your final reply:\nSaved the kettle at £34.99.");
      assert.include(prompt, '"transcription" field holds the whole skill file');
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "for an update, gives the current skill, keeps its name, and returns it for the diff",
    () =>
      Effect.gen(function* () {
        asked.length = 0;
        yield* addBot(penny);
        const drafts = yield* service;
        const threadId = yield* addRun(
          penny,
          "run-update",
          "completed",
          steps(10, {
            type: "command_execution",
            payload: { input: "cat skills/check-a-price/SKILL.md" },
          }),
        );
        const draft = yield* drafts.draft({ botId: penny, threadId, runId: "run-update" });
        assert.equal(draft.name, "check-a-price");
        assert.deepEqual(draft.updates, SKILL);
        assert.include(
          asked[0]!,
          '<current_skill name="check-a-price">\n1. Open the page.\n</current_skill>',
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a run that hasn't finished, a bot with no model, and an empty draft", () =>
    Effect.gen(function* () {
      yield* addBot(penny);
      yield* addBot(other, null);
      const drafts = yield* service;
      const going = yield* addRun(penny, "run-unfinished", "running", steps(10));
      const unfinished = yield* drafts
        .draft({ botId: penny, threadId: going, runId: "run-unfinished" })
        .pipe(Effect.flip);
      assert.include(unfinished.message, "Only a run that finished");
      const theirs = yield* addRun(other, "run-no-model", "completed", steps(10));
      const noModel = yield* drafts
        .draft({ botId: other, threadId: theirs, runId: "run-no-model" })
        .pipe(Effect.flip);
      assert.include(noModel.message, "Choose a model for Other first");
      reply = "";
      const done = yield* addRun(penny, "run-empty", "completed", steps(10));
      const empty = yield* drafts
        .draft({ botId: penny, threadId: done, runId: "run-empty" })
        .pipe(Effect.flip);
      assert.include(empty.message, "came back empty");
    }).pipe(Effect.provide(layer)),
  );
});
