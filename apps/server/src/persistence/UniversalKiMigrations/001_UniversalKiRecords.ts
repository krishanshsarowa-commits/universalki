import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_records (
    kind TEXT NOT NULL, id TEXT NOT NULL, thread_id TEXT, title TEXT NOT NULL,
    data_json TEXT NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL,
    PRIMARY KEY (kind, id)
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_records_thread ON universal_records(thread_id, kind, updated_at)`;
  yield* sql`CREATE TABLE IF NOT EXISTS universal_import_receipts (
    digest TEXT PRIMARY KEY, receipt_json TEXT NOT NULL, imported_at REAL NOT NULL
  ) WITHOUT ROWID`;
});
