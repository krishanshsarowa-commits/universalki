import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The memory review: bots' learned notes and site notes, the reviews that changed them, and how far
 * each chat has been reviewed. 0.20.0 doesn't know these tables and leaves them.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // origin is review or you; site is null for a learned note. A forgotten or undone note keeps its
  // row with deleted_at set, so an undo can bring it back.
  yield* sql`CREATE TABLE IF NOT EXISTS universal_bot_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, text TEXT NOT NULL, site TEXT,
    origin TEXT NOT NULL, review_id TEXT, created_at REAL NOT NULL, updated_at REAL NOT NULL,
    deleted_at REAL
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_bot_notes_bot ON universal_bot_notes(bot_id, deleted_at)`;
  // changes_json holds what undo needs. status is applied, undone or none.
  yield* sql`CREATE TABLE IF NOT EXISTS universal_note_reviews (
    review_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, thread_id TEXT NOT NULL, run_id TEXT NOT NULL,
    status TEXT NOT NULL, changes_json TEXT NOT NULL, skill_json TEXT, seen INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS universal_note_reviews_thread ON universal_note_reviews(thread_id, created_at)`;
  // The last run each chat's review read up to.
  yield* sql`CREATE TABLE IF NOT EXISTS universal_review_cursors (
    thread_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, last_run_ordinal INTEGER NOT NULL,
    reviewed_at REAL NOT NULL
  ) WITHOUT ROWID`;
});
