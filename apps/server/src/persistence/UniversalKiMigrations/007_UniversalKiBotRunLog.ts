import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Per-bot recent run log (capped at 40 entries per bot) and cursor tracking so completed and
 * failed bot runs are recorded once. Older versions ignore these tables on rollback.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_bot_run_log (
    run_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    finished_at REAL NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_bot_run_log_bot
    ON universal_bot_run_log(bot_id, finished_at DESC)`;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_run_log_cursors (
    thread_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    last_run_ordinal INTEGER NOT NULL,
    updated_at REAL NOT NULL
  ) WITHOUT ROWID`;
});
