import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Backup models: how long each model rests after a limit, and what was done about each bot run
 * that failed on one. 0.19.1 doesn't know these tables and leaves them.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_model_rests (
    instance_id TEXT NOT NULL, model TEXT NOT NULL, until_ms REAL NOT NULL,
    reason TEXT NOT NULL, updated_at REAL NOT NULL,
    PRIMARY KEY (instance_id, model)
  ) WITHOUT ROWID`;
  // One row per failed run that was looked at. status: switched (carried on with a backup),
  // waiting (every model resting), retried (tried again after waiting), returned (the thread went
  // back to its main model), ignored (not a limit, or nothing to do).
  yield* sql`CREATE TABLE IF NOT EXISTS universal_backup_switches (
    run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, bot_id TEXT NOT NULL,
    status TEXT NOT NULL, from_json TEXT, to_json TEXT, main_json TEXT,
    until_ms REAL, created_at REAL NOT NULL, updated_at REAL NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_backup_switches_status ON universal_backup_switches(status, until_ms)`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_backup_switches_thread ON universal_backup_switches(thread_id, created_at)`;
});
