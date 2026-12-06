import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The finish check: one row per finished bot run that was looked at. 0.19.1 doesn't know this
 * table and leaves it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // root_run_id is the run the person's request started; carry-ons count against it. verdict is
  // done, continue, person, blocked, off, skipped or quiet; via is wording, model or none.
  yield* sql`CREATE TABLE IF NOT EXISTS universal_finish_checks (
    run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, root_run_id TEXT NOT NULL,
    verdict TEXT NOT NULL, via TEXT NOT NULL, missing TEXT, carried INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_finish_checks_root ON universal_finish_checks(root_run_id, carried)`;
});
