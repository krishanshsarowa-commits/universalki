import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as UniversalStore from "./UniversalStore.ts";

const snapshot = {
  format: "universalki-legacy",
  version: 1,
  exportedAt: "2026-11-03T00:00:00Z",
  stores: {
    conversations: [
      {
        id: "old-chat",
        title: "Retained conversation",
        messages: [{ role: "user", content: [{ type: "text", text: "Keep me" }] }],
      },
    ],
    driveFiles: [{ id: "deck", name: "Deck", content: "<html>saved</html>", mime: "text/html" }],
    memories: [{ id: "memory", text: "Prefers concise answers", provenance: "user_confirmed" }],
    settings: [{ key: "themeId", value: "uni-style-2" }],
    buildProjects: [
      {
        id: "build",
        name: "Old project",
        files: { "src/main.js": "export const saved = true" },
        entryFile: "src/main.js",
      },
    ],
    providers: [{ id: "old-key", apiKey: "never-activate-me" }],
  },
};

it.effect(
  "preserves all supported records and replays an import without duplicates or active credentials",
  () =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      const first = yield* store.importLegacySnapshot(snapshot);
      const replay = yield* store.importLegacySnapshot({
        ...snapshot,
        exportedAt: "2026-11-04T00:00:00Z",
      });
      assert.equal(first.imported, 5);
      assert.equal(first.skipped, 1);
      assert.isTrue(replay.replayed);
      const records = yield* store.list({ limit: 100 });
      assert.equal(records.length, 5);
      const summaries = yield* store.list({ metadataOnly: true });
      assert.isFalse(JSON.stringify(summaries).includes("<html>saved</html>"));
      assert.isFalse(JSON.stringify(summaries).includes("Keep me"));
      assert.equal(
        summaries.find((record) => record.kind === "memory")?.data["text"],
        "Prefers concise answers",
      );
      assert.isFalse(JSON.stringify(records).includes("never-activate-me"));
      const chat = records.find((record) => record.kind === "conversation")!;
      assert.equal(chat.data["title"], "Retained conversation");
      assert.isTrue(JSON.stringify(chat.data).includes("Keep me"));
      assert.equal(
        records.find((record) => record.kind === "build-archive")?.data["entryFile"],
        "src/main.js",
      );
    }).pipe(Effect.provide(UniversalStore.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);

it.effect("rolls back an interrupted import and can retry it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* UniversalStore.UniversalStore;
    yield* sql`CREATE TRIGGER fail_universal_import BEFORE INSERT ON universal_records WHEN NEW.kind = 'drive' BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`;
    const result = yield* store.importLegacySnapshot(snapshot).pipe(Effect.result);
    assert.equal(result._tag, "Failure");
    assert.deepEqual(yield* store.list({ limit: 100 }), []);
    const receipts = yield* sql`SELECT * FROM universal_import_receipts`;
    assert.equal(receipts.length, 0);
    yield* sql`DROP TRIGGER fail_universal_import`;
    assert.equal((yield* store.importLegacySnapshot(snapshot)).imported, 5);
  }).pipe(Effect.provide(UniversalStore.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);

it.effect(
  "retains conflicting legacy IDs as separate archived records and rejects malformed rows",
  () =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      const receipt = yield* store.importLegacySnapshot({
        ...snapshot,
        stores: {
          conversations: [{ id: "same", title: "first" }, { id: "same", title: "second" }, null],
        },
      });
      assert.equal(receipt.imported, 2);
      assert.equal(receipt.rejected, 1);
      const rows = yield* store.list({ kind: "conversation", limit: 100 });
      assert.equal(new Set(rows.map((row) => row.id)).size, 2);
      assert.sameMembers(
        rows.map((row) => row.title),
        ["first", "second"],
      );
    }).pipe(Effect.provide(UniversalStore.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);

it.effect(
  "includes pending child approvals in the parent workflow without including unrelated work",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* UniversalStore.UniversalStore;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id, thread_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
    VALUES ('task', 'parent', 'node', 'fixture', 'child', 'app_owned', 'running', '2026-11-03', '{}')`;
      for (const threadId of ["parent", "child", "unrelated"])
        yield* store.save({
          kind: "approval",
          id: threadId,
          threadId,
          title: threadId,
          data: { state: "pending", digest: "digest", plan: {} },
          createdAt: 0,
          updatedAt: 0,
        });
      const approvals = yield* store.list({
        threadId: "parent",
        includeChildren: true,
        pendingOnly: true,
      });
      assert.deepEqual(approvals.map((record) => record.threadId).sort(), ["child", "parent"]);
      assert.deepEqual(
        (yield* store.list({ threadId: "parent", pendingOnly: true })).map(
          (record) => record.threadId,
        ),
        ["parent"],
      );
    }).pipe(Effect.provide(UniversalStore.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);

it.effect(
  "sends a kind's list again soon after one of its records changes, and not for other kinds",
  () =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      const sent: Array<ReadonlyArray<string>> = [];
      yield* Stream.runForEach(store.subscribeList({ kind: "bot", limit: 200 }), (snapshot) =>
        Effect.sync(() => {
          sent.push(snapshot.records.map((record) => record.title));
        }),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(Duration.millis(10));
      assert.deepEqual(sent, [[]]);
      const record = { id: "bot-nova", threadId: null, data: {}, createdAt: 0, updatedAt: 0 };
      yield* store.save({ ...record, kind: "bot", title: "Nova" });
      yield* TestClock.adjust(UniversalStore.CHANGE_WINDOW);
      assert.deepEqual(sent, [[], ["Nova"]]);
      // A rename and an unrelated record together make one new list.
      yield* store.update({
        kind: "bot",
        id: "bot-nova",
        title: "Nova two",
        data: {},
        updatedAt: 1,
      });
      yield* store.save({
        ...record,
        kind: "memory",
        id: "memory-1",
        title: "m",
        data: { text: "x" },
      });
      yield* TestClock.adjust(UniversalStore.CHANGE_WINDOW);
      assert.deepEqual(sent, [[], ["Nova"], ["Nova two"]]);
      // Other kinds alone send nothing to a list of bots, and an idle list sends nothing.
      yield* store.save({
        ...record,
        kind: "memory",
        id: "memory-2",
        title: "m",
        data: { text: "y" },
      });
      yield* TestClock.adjust(Duration.seconds(5));
      assert.equal(sent.length, 3);
    }).pipe(Effect.provide(UniversalStore.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);
