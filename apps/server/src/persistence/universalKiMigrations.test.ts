// @effect-diagnostics nodeBuiltinImport:off - the test writes a real database file and reads its copy.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "./Migrations.ts";
import UniversalKiRecords from "./UniversalKiMigrations/001_UniversalKiRecords.ts";
import UniversalKiChannels from "./UniversalKiMigrations/002_UniversalKiChannels.ts";

type Row = { readonly migration_id: number; readonly name: string };

const upstreamTail = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<Row>`
    SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id >= 78 ORDER BY migration_id
  `).map((row): readonly [number, string] => [row.migration_id, row.name]);
});

const universalKiRecorded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<Row>`
    SELECT migration_id, name FROM universalki_migrations ORDER BY migration_id
  `).map((row): readonly [number, string] => [row.migration_id, row.name]);
});

/** Upstream's steps from 78 on, from its own list, so a catch-up that adds steps needs no edit here. */
const UPSTREAM_TAIL: ReadonlyArray<readonly [number, string]> = migrationManifest
  .filter(([id]) => id >= 78)
  .map(([id, name]) => [id, name] as const);
const UNIVERSALKI_STEPS: ReadonlyArray<readonly [number, string]> = [
  [1, "UniversalKiRecords"],
  [2, "UniversalKiChannels"],
  [3, "UniversalKiInbox"],
  [4, "UniversalKiBackupModels"],
  [5, "UniversalKiFinishChecks"],
  [6, "UniversalKiBotNotes"],
  [7, "UniversalKiBotRunLog"],
  [8, "UniversalKiMcpApps"],
  [9, "UniversalKiHandoffs"],
  [10, "UniversalKiBotFactoryRequests"],
];

/** A database as UniversalKi 0.7.2 left it: upstream through 78, then ours recorded as 79 and 80. */
const writeLegacyDatabase = (steps: ReadonlyArray<"records" | "channels">) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 78 });
    if (steps.includes("records")) {
      yield* UniversalKiRecords;
      yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (79, 'UniversalKiRecords')`;
      yield* sql`INSERT INTO universal_records (kind, id, thread_id, title, data_json, created_at, updated_at)
        VALUES ('bot', 'bot-1', NULL, 'Nova', '{}', 1, 1)`;
    }
    if (steps.includes("channels")) {
      yield* UniversalKiChannels;
      yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (80, 'UniversalKiChannels')`;
    }
  });

it.effect("a new database records upstream's steps and UniversalKi's apart", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    assert.deepEqual(yield* upstreamTail, UPSTREAM_TAIL);
    assert.deepEqual(yield* universalKiRecorded, UNIVERSALKI_STEPS);
    const sql = yield* SqlClient.SqlClient;
    const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table'
        AND name IN ('universal_records', 'universal_channels', 'universal_channel_messages')
      ORDER BY name
    `;
    assert.deepEqual(
      tables.map((row) => row.name),
      ["universal_channel_messages", "universal_channels", "universal_records"],
    );
    const noteTables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table'
        AND name IN ('universal_bot_notes', 'universal_note_reviews', 'universal_review_cursors')
      ORDER BY name
    `;
    assert.deepEqual(
      noteTables.map((row) => row.name),
      ["universal_bot_notes", "universal_note_reviews", "universal_review_cursors"],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("a 0.7.2 database is copied, then upstream's later steps run and the data stays", () => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "universalki-migrations-"));
  const filename = NodePath.join(folder, "state.sqlite");
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* writeLegacyDatabase(["records", "channels"]);

    yield* runMigrations();

    assert.deepEqual(yield* upstreamTail, UPSTREAM_TAIL);
    assert.deepEqual(yield* universalKiRecorded, UNIVERSALKI_STEPS);
    const bots = yield* sql<{ readonly title: string }>`SELECT title FROM universal_records`;
    assert.deepEqual(
      bots.map((row) => row.title),
      ["Nova"],
    );
    // Upstream's step 80 added this column.
    yield* sql`SELECT thread_mode FROM scheduled_tasks LIMIT 0`;

    const copies = NodeFS.readdirSync(folder).filter((name) =>
      name.startsWith("state.sqlite.before-universalki-0.9.0-"),
    );
    assert.equal(copies.length, 1);
    const copy = new NodeSqlite.DatabaseSync(NodePath.join(folder, copies[0]!), {
      readOnly: true,
    });
    try {
      const before = copy
        .prepare("SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id >= 79")
        .all()
        .map((row) => [Number(row.migration_id), String(row.name)]);
      assert.deepEqual(before, [
        [79, "UniversalKiRecords"],
        [80, "UniversalKiChannels"],
      ]);
    } finally {
      copy.close();
    }

    // A second start finds nothing to move and makes no second copy.
    yield* runMigrations();
    assert.deepEqual(yield* universalKiRecorded, UNIVERSALKI_STEPS);
    assert.equal(
      NodeFS.readdirSync(folder).filter((name) => name.includes("before-universalki")).length,
      1,
    );
  }).pipe(
    Effect.provide(NodeSqliteClient.layer({ filename })),
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(folder, { recursive: true, force: true }))),
  );
});

it.effect("a 0.4.0 database with only step 79 moves it and then gets the channel tables", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* writeLegacyDatabase(["records"]);

    yield* runMigrations();

    assert.deepEqual(yield* upstreamTail, UPSTREAM_TAIL);
    assert.deepEqual(yield* universalKiRecorded, UNIVERSALKI_STEPS);
    const channels = yield* sql`SELECT name FROM sqlite_master WHERE name = 'universal_channels'`;
    assert.equal(channels.length, 1);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
