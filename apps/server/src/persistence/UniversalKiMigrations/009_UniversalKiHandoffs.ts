import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tracks bot-to-bot handoffs and cross-mode `@mention` dispatches.
 * Older builds ignore this table cleanly on rollback.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_bot_handoffs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    from_thread_id TEXT NOT NULL,
    from_bot_id TEXT,
    to_bot_id TEXT NOT NULL,
    to_thread_id TEXT NOT NULL,
    root_handoff_id TEXT,
    depth INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    prompt TEXT NOT NULL,
    result_summary TEXT,
    source_message_id TEXT,
    created_at REAL NOT NULL,
    completed_at REAL
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_universal_bot_handoffs_from_thread
    ON universal_bot_handoffs (from_thread_id, created_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_universal_bot_handoffs_to_thread
    ON universal_bot_handoffs (to_thread_id, created_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_universal_bot_handoffs_status
    ON universal_bot_handoffs (status, created_at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_universal_bot_handoffs_source_msg
    ON universal_bot_handoffs (source_message_id, to_bot_id)`;
});
