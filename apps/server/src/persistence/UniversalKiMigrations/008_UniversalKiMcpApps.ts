import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Direct Streamable-HTTP MCP connected apps metadata and cached tool lists.
 * Bearer / header tokens are NEVER stored here — they stay sealed in ServerSecretStore under
 * `universal-mcp-app:<id>`. Older builds ignore this table on rollback.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_mcp_apps (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    auth_header TEXT NOT NULL DEFAULT 'Authorization',
    has_token INTEGER NOT NULL DEFAULT 0,
    cached_tools_json TEXT NOT NULL DEFAULT '[]',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
  ) WITHOUT ROWID`;
});
