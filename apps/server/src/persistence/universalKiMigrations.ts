import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import UniversalKiRecords from "./UniversalKiMigrations/001_UniversalKiRecords.ts";
import UniversalKiChannels from "./UniversalKiMigrations/002_UniversalKiChannels.ts";
import UniversalKiInbox from "./UniversalKiMigrations/003_UniversalKiInbox.ts";
import UniversalKiBackupModels from "./UniversalKiMigrations/004_UniversalKiBackupModels.ts";
import UniversalKiFinishChecks from "./UniversalKiMigrations/005_UniversalKiFinishChecks.ts";
import UniversalKiBotNotes from "./UniversalKiMigrations/006_UniversalKiBotNotes.ts";
import UniversalKiBotRunLog from "./UniversalKiMigrations/007_UniversalKiBotRunLog.ts";
import UniversalKiMcpApps from "./UniversalKiMigrations/008_UniversalKiMcpApps.ts";
import UniversalKiHandoffs from "./UniversalKiMigrations/009_UniversalKiHandoffs.ts";
import UniversalKiBotFactoryRequests from "./UniversalKiMigrations/010_UniversalKiBotFactoryRequests.ts";

/**
 * UniversalKi's own schema steps, recorded in a table of their own. The migrator skips every id up
 * to the highest one recorded, so sharing upstream's numbering would let either list hide the
 * other's new steps.
 */
export const UNIVERSALKI_MIGRATIONS_TABLE = "universalki_migrations";

const universalKiEntries = [
  [1, "UniversalKiRecords", UniversalKiRecords],
  [2, "UniversalKiChannels", UniversalKiChannels],
  [3, "UniversalKiInbox", UniversalKiInbox],
  [4, "UniversalKiBackupModels", UniversalKiBackupModels],
  [5, "UniversalKiFinishChecks", UniversalKiFinishChecks],
  [6, "UniversalKiBotNotes", UniversalKiBotNotes],
  [7, "UniversalKiBotRunLog", UniversalKiBotRunLog],
  [8, "UniversalKiMcpApps", UniversalKiMcpApps],
  [9, "UniversalKiHandoffs", UniversalKiHandoffs],
  [10, "UniversalKiBotFactoryRequests", UniversalKiBotFactoryRequests],
] as const;

export const universalKiMigrationManifest = universalKiEntries.map(
  ([id, name]) => [id, name] as const,
);

/**
 * UniversalKi 0.3.0 to 0.7.2 recorded these steps in upstream's table under ids that upstream
 * later gave to its own steps.
 */
const LEGACY_UPSTREAM_IDS: ReadonlyArray<readonly [number, string, number]> = [
  [79, "UniversalKiRecords", 1],
  [80, "UniversalKiChannels", 2],
];

const backupName = (databaseFile: string, now: DateTime.Utc) =>
  `${databaseFile}.before-universalki-0.9.0-${DateTime.formatIso(now).replace(/[:.]/g, "-")}`;

/**
 * Moves UniversalKi's step records out of upstream's table, so upstream's steps with the same ids
 * run. A file database is copied beside itself first; if the copy fails, nothing is moved.
 * Returns how many records moved and the copy's path (null with nothing to move or no file).
 */
export const moveLegacyUniversalKiMigrations = Effect.fn("moveLegacyUniversalKiMigrations")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
    `;
    if (tables.length === 0) return { moved: 0, backup: null };
    const recorded = yield* sql<{
      readonly migration_id: number;
      readonly name: string;
      readonly created_at: string;
    }>`SELECT migration_id, name, created_at FROM effect_sql_migrations WHERE migration_id IN (79, 80)`;
    const legacy = recorded.flatMap((row) => {
      const match = LEGACY_UPSTREAM_IDS.find(
        ([id, name]) => id === row.migration_id && name === row.name,
      );
      return match === undefined ? [] : [{ ...row, universalKiId: match[2] }];
    });
    if (legacy.length === 0) return { moved: 0, backup: null };

    const [main] = yield* sql<{ readonly file: string }>`
      SELECT file FROM pragma_database_list WHERE name = 'main'
    `;
    let backup: string | null = null;
    if (main !== undefined && main.file !== "") {
      backup = backupName(main.file, yield* DateTime.now);
      const path = backup;
      yield* sql`VACUUM INTO ${path}`.pipe(
        Effect.mapError(
          (cause) =>
            new Migrator.MigrationError({
              kind: "BadState",
              message: `UniversalKi couldn't save a copy of its database at ${path} before updating it, so nothing was changed: ${String(cause)}`,
            }),
        ),
      );
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`CREATE TABLE IF NOT EXISTS ${sql(UNIVERSALKI_MIGRATIONS_TABLE)} (
          migration_id integer PRIMARY KEY NOT NULL,
          created_at datetime NOT NULL DEFAULT current_timestamp,
          name VARCHAR(255) NOT NULL
        )`;
        for (const row of legacy) {
          yield* sql`INSERT OR IGNORE INTO ${sql(UNIVERSALKI_MIGRATIONS_TABLE)}
            (migration_id, created_at, name) VALUES (${row.universalKiId}, ${row.created_at}, ${row.name})`;
          yield* sql`DELETE FROM effect_sql_migrations
            WHERE migration_id = ${row.migration_id} AND name = ${row.name}`;
        }
      }),
    );
    yield* Effect.log("Moved UniversalKi's schema records to their own table").pipe(
      Effect.annotateLogs({ moved: legacy.map((row) => row.name), backup }),
    );
    return { moved: legacy.length, backup };
  },
);

const runUniversalKi = Migrator.make({});

const LATEST_UNIVERSALKI_ID = Math.max(...universalKiEntries.map(([id]) => id));

/** Runs UniversalKi's own steps, after upstream's. A current database is only read, never locked. */
export const runUniversalKiMigrations = Effect.fn("runUniversalKiMigrations")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${UNIVERSALKI_MIGRATIONS_TABLE}
  `;
  if (tables.length > 0) {
    const [latest] = yield* sql<{ readonly id: number | null }>`
      SELECT MAX(migration_id) AS id FROM ${sql(UNIVERSALKI_MIGRATIONS_TABLE)}
    `;
    if ((latest?.id ?? 0) >= LATEST_UNIVERSALKI_ID) return [];
  }
  return yield* runUniversalKi({
    table: UNIVERSALKI_MIGRATIONS_TABLE,
    loader: Migrator.fromRecord(
      Object.fromEntries(
        universalKiEntries.map(([id, name, migration]) => [`${id}_${name}`, migration]),
      ),
    ),
  });
});
