import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The Inbox's seen marks and the stall watchdog's records. 0.9.0 doesn't know them and leaves them. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_inbox_seen (
    item_key TEXT PRIMARY KEY, seen_at REAL NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_run_stalls (
    run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, detected_at REAL NOT NULL,
    silent_since REAL NOT NULL, retried INTEGER NOT NULL DEFAULT 0, task_id TEXT
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_run_stalls_task ON universal_run_stalls(task_id, detected_at)`;
});
