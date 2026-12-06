import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tables of their own rather than kinds in `universal_records`. Settings lists every kind there, and a
 * build that can't read a kind fails that list, so new kinds would break it after a rollback.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_channels (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, data_json TEXT NOT NULL,
    created_at REAL NOT NULL, updated_at REAL NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_channel_messages (
    channel_id TEXT NOT NULL, seq INTEGER NOT NULL, request_id TEXT,
    data_json TEXT NOT NULL, created_at REAL NOT NULL,
    PRIMARY KEY (channel_id, seq)
  ) WITHOUT ROWID`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS universal_channel_messages_request
    ON universal_channel_messages(channel_id, request_id) WHERE request_id IS NOT NULL`;
});
