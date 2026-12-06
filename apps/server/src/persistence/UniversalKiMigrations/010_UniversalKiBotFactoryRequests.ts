import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Persists Bot Designer (`bot_create`) approval requests across turns and restarts.
 * Older builds ignore this table cleanly on rollback.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_bot_factory_requests (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    designer_bot_id TEXT NOT NULL,
    status TEXT NOT NULL,
    proposal_json TEXT NOT NULL,
    created_bot_id TEXT,
    created_at REAL NOT NULL,
    decided_at REAL
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_universal_bot_factory_requests_thread
    ON universal_bot_factory_requests (thread_id, status)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_universal_bot_factory_requests_status
    ON universal_bot_factory_requests (status, created_at DESC)`;
});
