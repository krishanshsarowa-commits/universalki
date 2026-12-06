/**
 * The memory review: once a bot's chat has done enough and gone quiet, the checker model reads it
 * and keeps the bot's learned notes and site notes up to date, straight away and undoably. The
 * rules are in `@t3tools/shared/universal/memoryReview`.
 */
import {
  ThreadId,
  UniversalError,
  type UniversalLearnedNote,
  type UniversalLearnedNoteEditInput,
  type UniversalLearnedNotesResult,
  type UniversalNoteReview,
  type UniversalNoteReviewInput,
  type UniversalNoteReviewsResult,
  type UniversalRecord,
} from "@t3tools/contracts";
import { botIdOfProject, isBotWorkspace } from "@t3tools/shared/universal/chatWorkspace";
import {
  type LearnedNote,
  memoryReviewPrompt,
  NOTE_MAX,
  planReviewChanges,
  readReviewAnswer,
  REVIEW_EVERY_RUNS,
  REVIEW_QUIET_MS,
  REVIEW_TRANSCRIPTION_NOTE,
  reviewDue,
  reviewTranscript,
} from "@t3tools/shared/universal/memoryReview";
import { type RunItem } from "@t3tools/shared/universal/skillDrafts";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { makeCheckerModel } from "./UniversalCheckerModel.ts";
import { BOT_NOTES_FILE, UniversalBotFiles } from "./UniversalBotFiles.ts";
import * as UniversalStore from "./UniversalStore.ts";

/** The scheduler ticks every 5 s; a review pass runs once a minute. */
const PASS_EVERY_MS = 60_000;
/** Runs that finished longer ago than this aren't reviewed, so an upgrade doesn't review old chats. */
const LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000;
/** The model has this long to answer; after that the chat is tried again later. */
const REVIEW_TIMEOUT = Duration.seconds(90);
/** After a failed review, the chat waits this long before it's tried again. */
const RETRY_AFTER_MS = 15 * 60 * 1000;
/** A bot says this when a scheduled check found nothing worth telling anyone. */
const QUIET_REPLY = "NOTHING NEW";
const BUSY_RUN_STATUSES = ["preparing", "queued", "starting", "running", "waiting"];
const TOOL_STEP_TYPES = [
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "mcp_tool_call",
  "subagent",
  "image_view",
];

export class UniversalMemoryReview extends Context.Service<
  UniversalMemoryReview,
  {
    /** One review pass, whatever the time since the last. Tests call it. */
    readonly pass: () => Effect.Effect<void>;
    readonly listNotes: (
      botId: string,
    ) => Effect.Effect<UniversalLearnedNotesResult, UniversalError>;
    readonly editNote: (
      input: UniversalLearnedNoteEditInput,
    ) => Effect.Effect<UniversalLearnedNotesResult, UniversalError>;
    /** A chat's latest review the person hasn't closed, now and after each change. */
    readonly subscribe: (
      threadId: string,
    ) => Stream.Stream<UniversalNoteReviewsResult, UniversalError>;
    readonly undo: (input: UniversalNoteReviewInput) => Effect.Effect<void, UniversalError>;
    readonly markSeen: (input: UniversalNoteReviewInput) => Effect.Effect<void, UniversalError>;
  }
>()("t3/universal/UniversalMemoryReview") {}

interface NoteRow {
  readonly id: number;
  readonly text: string;
  readonly site: string | null;
  readonly origin: string;
  readonly updatedAt: number;
}

interface ReviewedNote {
  readonly id: string;
  readonly text: string;
  readonly site: string | null;
}

/** What a review did, kept so it can be shown and undone. */
interface ReviewChanges {
  readonly added: ReadonlyArray<ReviewedNote>;
  readonly changed: ReadonlyArray<{
    readonly id: string;
    readonly before: string;
    readonly after: string;
    readonly site: string | null;
  }>;
  readonly forgotten: ReadonlyArray<ReviewedNote>;
}

interface ReviewRow {
  readonly reviewId: string;
  readonly botId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly status: string;
  readonly changes: string;
  readonly skill: string | null;
  readonly createdAt: number;
}

interface DueRow {
  readonly threadId: string;
  readonly projectId: string;
  readonly runs: number;
  readonly steps: number;
  readonly lastOrdinal: number;
  readonly lastFinishedMs: number;
  readonly busy: number;
}

const EMPTY_CHANGES: ReviewChanges = { added: [], changed: [], forgotten: [] };

const parseJson = (text: string | null | undefined): unknown => {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** Kept as text in the reviews table; it's plain data, so this can't throw. */
const changesJson = (changes: ReviewChanges): string => JSON.stringify(changes);
const skillJson = (skill: { readonly name: string; readonly why: string } | null): string | null =>
  skill === null ? null : JSON.stringify(skill);

const readChanges = (text: string): ReviewChanges => {
  const parsed = parseJson(text) as Partial<ReviewChanges> | undefined;
  return {
    added: Array.isArray(parsed?.added) ? parsed.added : [],
    changed: Array.isArray(parsed?.changed) ? parsed.changed : [],
    forgotten: Array.isArray(parsed?.forgotten) ? parsed.forgotten : [],
  };
};

const readSkill = (text: string | null): UniversalNoteReview["skill"] => {
  const parsed = parseJson(text) as { name?: unknown; why?: unknown } | undefined;
  return typeof parsed?.name === "string" && typeof parsed.why === "string"
    ? { name: parsed.name, why: parsed.why }
    : null;
};

const toNote = (row: NoteRow): UniversalLearnedNote => ({
  id: String(row.id),
  text: row.text,
  site: row.site,
  origin: row.origin === "you" ? "you" : "review",
  updatedAt: Number(row.updatedAt),
});

const toReview = (row: ReviewRow): UniversalNoteReview => {
  const changes = readChanges(row.changes);
  return {
    reviewId: row.reviewId,
    botId: row.botId,
    threadId: ThreadId.make(row.threadId),
    runId: row.runId,
    status: row.status === "undone" ? "undone" : row.status === "none" ? "none" : "applied",
    added: changes.added.map((note) => ({ text: note.text, site: note.site })),
    changed: changes.changed.map((note) => ({ before: note.before, after: note.after })),
    forgotten: changes.forgotten.map((note) => ({ text: note.text, site: note.site })),
    skill: readSkill(row.skill),
    at: Number(row.createdAt),
  };
};

const isUniversalError = Schema.is(UniversalError);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const files = yield* UniversalBotFiles;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scheduler = yield* Scheduler.Scheduler;
  const checkerModel = yield* makeCheckerModel;
  // For checks only: how long a chat stays quiet before its review, in place of the rules' time.
  // With it set, a pass runs at every scheduler tick, so a check needn't wait a minute.
  const quietOverrideMs = yield* Config.Int("UNIVERSALKI_REVIEW_QUIET_MS").pipe(
    Config.withDefault(0),
  );
  const quietMs = quietOverrideMs > 0 ? quietOverrideMs : REVIEW_QUIET_MS;
  const passEveryMs = quietOverrideMs > 0 ? 0 : PASS_EVERY_MS;
  const changes = yield* PubSub.sliding<string>(16);
  const lastPassAt = yield* Ref.make(0);
  const retryAfter = yield* Ref.make(new Map<string, number>());

  const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({ category: "storage", operation, message, cause });

  const notesOf = (botId: string) =>
    sql<NoteRow>`
      SELECT id, text, site, origin, updated_at AS "updatedAt" FROM universal_bot_notes
      WHERE bot_id = ${botId} AND deleted_at IS NULL
      ORDER BY site IS NOT NULL, site, id
    `;

  const itemsOf = Effect.fn("UniversalMemoryReview.itemsOf")(function* (runId: string) {
    const rows = yield* sql<{ readonly type: string; readonly payload: string }>`
      SELECT type, payload_json AS payload FROM orchestration_v2_projection_turn_items
      WHERE run_id = ${runId} ORDER BY ordinal
    `;
    return rows.map((row): RunItem => {
      const payload = parseJson(row.payload);
      return {
        ...(payload !== null && typeof payload === "object" ? (payload as object) : {}),
        type: row.type,
      };
    });
  });

  const refreshInstructions = (botId: string) =>
    store.get("bot", botId).pipe(
      Effect.flatMap((bot) => (bot ? files.write(bot) : Effect.void)),
      Effect.catchCause((cause) =>
        Effect.logWarning("A bot's instructions weren't refreshed after its notes changed.", cause),
      ),
    );

  const moveCursor = (input: {
    readonly threadId: string;
    readonly botId: string;
    readonly ordinal: number;
    readonly now: number;
  }) =>
    sql`
      INSERT INTO universal_review_cursors (thread_id, bot_id, last_run_ordinal, reviewed_at)
      VALUES (${input.threadId}, ${input.botId}, ${input.ordinal}, ${input.now})
      ON CONFLICT (thread_id) DO UPDATE SET last_run_ordinal = excluded.last_run_ordinal,
        reviewed_at = excluded.reviewed_at
    `;

  const review = Effect.fn("UniversalMemoryReview.review")(function* (row: DueRow, now: number) {
    const botId = botIdOfProject(row.projectId);
    if (botId === undefined) return;
    const cursor = { threadId: row.threadId, botId, ordinal: Number(row.lastOrdinal), now };
    const bot: UniversalRecord | undefined = yield* store
      .get("bot", botId)
      .pipe(Effect.orElseSucceed(() => undefined));
    const folder = bot?.data["workspaceRoot"];
    // With memory off, the chat is passed over, so it isn't looked at again every minute.
    if (
      bot === undefined ||
      typeof folder !== "string" ||
      !isBotWorkspace(folder) ||
      bot.data["memoryEnabled"] === false
    ) {
      return yield* moveCursor(cursor);
    }
    const checker = yield* checkerModel.choose(now);
    if (checker === null) return;

    const [previous] = yield* sql<{ readonly ordinal: number }>`
      SELECT last_run_ordinal AS ordinal FROM universal_review_cursors WHERE thread_id = ${row.threadId}
    `;
    const since = DateTime.formatIso(DateTime.makeUnsafe(now - LOOKBACK_MS));
    const runs = yield* sql<{ readonly runId: string }>`
      SELECT run_id AS "runId" FROM (
        SELECT r.run_id, r.ordinal FROM orchestration_v2_projection_runs r
        WHERE r.thread_id = ${row.threadId} AND r.status = 'completed'
          AND r.ordinal > ${Number(previous?.ordinal ?? 0)} AND r.ordinal <= ${Number(row.lastOrdinal)}
          AND r.completed_at >= ${since}
        ORDER BY r.ordinal DESC LIMIT ${REVIEW_EVERY_RUNS}
      ) ORDER BY ordinal
    `;
    const runItems: Array<ReadonlyArray<RunItem>> = [];
    let lastRunId: string | null = null;
    for (const run of runs) {
      const items = yield* itemsOf(run.runId);
      const reply = items.filter((item) => item.type === "assistant_message").at(-1);
      if (typeof reply?.["text"] === "string" && reply["text"].trim() === QUIET_REPLY) continue;
      runItems.push(items);
      lastRunId = run.runId;
    }
    if (lastRunId === null) return yield* moveCursor(cursor);

    const notes: ReadonlyArray<LearnedNote> = (yield* notesOf(botId)).map((note) => {
      const { updatedAt: _, ...rest } = toNote(note);
      return rest;
    });
    const ownNotes = yield* fs
      .readFileString(path.join(folder, BOT_NOTES_FILE))
      .pipe(Effect.orElseSucceed(() => ""));
    const prompt = memoryReviewPrompt({
      botName: bot.title,
      notes,
      ownNotes,
      transcript: reviewTranscript(runItems),
    });
    const answer = yield* checkerModel
      .ask(checker, folder, {
        system: "You keep an AI bot's long-term notes. You answer with lines only.",
        api: prompt,
        provider: `${prompt}\n\n${REVIEW_TRANSCRIPTION_NOTE}`,
      })
      .pipe(
        Effect.timeout(REVIEW_TIMEOUT),
        Effect.asSome,
        Effect.catchCause((cause) =>
          Effect.logInfo(
            "A bot's memory review didn't get an answer; it's tried again later.",
          ).pipe(
            Effect.annotateLogs({ threadId: row.threadId, cause }),
            Effect.as(Option.none<string>()),
          ),
        ),
      );
    if (Option.isNone(answer)) {
      return yield* Ref.update(retryAfter, (current) =>
        new Map(current).set(row.threadId, now + RETRY_AFTER_MS),
      );
    }
    const { ops, skill } = readReviewAnswer(answer.value);
    // An answer that is neither NONE nor readable lines is logged, clipped, so it can be looked into.
    if (ops.length === 0 && skill === null && !/^\s*NONE\s*$/i.test(answer.value)) {
      yield* Effect.logWarning("A bot's memory review answer couldn't be read.").pipe(
        Effect.annotateLogs({ threadId: row.threadId, answer: answer.value.slice(0, 600) }),
      );
    }
    yield* Effect.logInfo("A bot's memory review answered.").pipe(
      Effect.annotateLogs({ threadId: row.threadId, changes: ops.length, skill: skill !== null }),
    );
    const planned = planReviewChanges(notes, ops);
    const reviewId = `review:${row.threadId}:${row.lastOrdinal}`;
    const changed = planned.adds.length + planned.changes.length + planned.forgets.length > 0;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const added: Array<ReviewedNote> = [];
        for (const note of planned.adds) {
          const [inserted] = yield* sql<{ readonly id: number }>`
            INSERT INTO universal_bot_notes (bot_id, text, site, origin, review_id, created_at, updated_at)
            VALUES (${botId}, ${note.text}, ${note.site}, 'review', ${reviewId}, ${now}, ${now})
            RETURNING id
          `;
          if (inserted) added.push({ id: String(inserted.id), text: note.text, site: note.site });
        }
        const siteOfNote = (id: string) => notes.find((note) => note.id === id)?.site ?? null;
        for (const change of planned.changes) {
          yield* sql`
            UPDATE universal_bot_notes SET text = ${change.after}, updated_at = ${now}
            WHERE id = ${Number(change.id)} AND bot_id = ${botId} AND origin = 'review'
          `;
        }
        for (const note of planned.forgets) {
          yield* sql`
            UPDATE universal_bot_notes SET deleted_at = ${now}
            WHERE id = ${Number(note.id)} AND bot_id = ${botId} AND origin = 'review'
          `;
        }
        const record: ReviewChanges = changed
          ? {
              added,
              changed: planned.changes.map((change) => ({
                ...change,
                site: siteOfNote(change.id),
              })),
              forgotten: planned.forgets.map((note) => ({
                id: note.id,
                text: note.text,
                site: note.site,
              })),
            }
          : EMPTY_CHANGES;
        yield* sql`
          INSERT INTO universal_note_reviews
            (review_id, bot_id, thread_id, run_id, status, changes_json, skill_json, seen, created_at)
          VALUES (${reviewId}, ${botId}, ${row.threadId}, ${lastRunId}, ${changed ? "applied" : "none"},
            ${changesJson(record)}, ${skillJson(skill)}, 0, ${now})
          ON CONFLICT (review_id) DO NOTHING
        `;
        yield* moveCursor(cursor);
      }),
    );
    if (changed) yield* refreshInstructions(botId);
    if (changed || skill !== null) yield* PubSub.publish(changes, row.threadId);
  });

  const pass = Effect.fn("UniversalMemoryReview.pass")(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.set(lastPassAt, now);
    const since = DateTime.formatIso(DateTime.makeUnsafe(now - LOOKBACK_MS));
    const rows = yield* sql<DueRow>`
      SELECT th.thread_id AS "threadId", th.project_id AS "projectId", count(*) AS runs,
        sum((SELECT count(*) FROM orchestration_v2_projection_turn_items i
          WHERE i.run_id = r.run_id AND i.type IN ${sql.in(TOOL_STEP_TYPES)})) AS steps,
        max(r.ordinal) AS "lastOrdinal",
        CAST((julianday(max(r.completed_at)) - 2440587.5) * 86400000 AS INTEGER) AS "lastFinishedMs",
        EXISTS (SELECT 1 FROM orchestration_v2_projection_runs b
          WHERE b.thread_id = th.thread_id AND b.status IN ${sql.in(BUSY_RUN_STATUSES)}) AS busy
      FROM orchestration_v2_projection_threads th
      JOIN orchestration_v2_projection_runs r ON r.thread_id = th.thread_id
      LEFT JOIN universal_review_cursors c ON c.thread_id = th.thread_id
      WHERE th.thread_id LIKE 'universal-bot:%'
        -- A channel's threads belong to the channel, which keeps its own record.
        AND th.thread_id NOT LIKE 'universal-bot:channel-%'
        AND th.deleted_at IS NULL AND th.archived_at IS NULL
        AND r.status = 'completed' AND r.ordinal > coalesce(c.last_run_ordinal, 0)
        AND r.completed_at >= ${since}
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items q
          WHERE q.run_id = r.run_id AND q.type = 'assistant_message'
            AND trim(json_extract(q.payload_json, '$.text')) = ${QUIET_REPLY})
      GROUP BY th.thread_id
    `;
    const waiting = yield* Ref.get(retryAfter);
    const due = rows
      .filter((row) => (waiting.get(row.threadId) ?? 0) <= now)
      .filter((row) =>
        reviewDue({
          runs: Number(row.runs),
          steps: Number(row.steps ?? 0),
          lastFinishedMs: Number(row.lastFinishedMs),
          nowMs: now,
          quietMs,
          busy: Number(row.busy) === 1,
        }),
      )
      .toSorted((a, b) => Number(a.lastFinishedMs) - Number(b.lastFinishedMs));
    // One review a pass: each one is a model request, and the next pass is a minute away.
    const first = due[0];
    if (first === undefined) return;
    yield* review(first, now).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("A bot's memory review failed.").pipe(
          Effect.annotateLogs({ threadId: first.threadId, cause }),
          Effect.andThen(
            Ref.update(retryAfter, (current) =>
              new Map(current).set(first.threadId, now + RETRY_AFTER_MS),
            ),
          ),
        ),
      ),
    );
  });

  const safePass = () =>
    pass().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The memory review pass failed.").pipe(Effect.annotateLogs({ cause })),
      ),
    );

  yield* scheduler.register(
    "bot-memory-review",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now - (yield* Ref.get(lastPassAt)) < passEveryMs) return;
      yield* safePass();
    }),
  );

  const listNotes = Effect.fn("UniversalMemoryReview.listNotes")(
    function* (botId: string) {
      return { notes: (yield* notesOf(botId)).map(toNote) };
    },
    Effect.mapError(asUniversalError("list-learned-notes", "This bot's notes could not be read.")),
  );

  const editNote = Effect.fn("UniversalMemoryReview.editNote")(
    function* (input: UniversalLearnedNoteEditInput) {
      const now = yield* Clock.currentTimeMillis;
      const text = input.text?.replaceAll(/\s+/g, " ").trim().slice(0, NOTE_MAX) ?? null;
      if (text === "") {
        return yield* new UniversalError({
          category: "invalid-data",
          operation: "edit-learned-note",
          message: "A note needs some text. Delete it instead.",
        });
      }
      const updated =
        text === null
          ? yield* sql`
              UPDATE universal_bot_notes SET deleted_at = ${now}
              WHERE id = ${Number(input.id)} AND bot_id = ${input.botId} AND deleted_at IS NULL
              RETURNING id
            `
          : yield* sql`
              UPDATE universal_bot_notes SET text = ${text}, origin = 'you', updated_at = ${now}
              WHERE id = ${Number(input.id)} AND bot_id = ${input.botId} AND deleted_at IS NULL
              RETURNING id
            `;
      if (updated.length === 0) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "edit-learned-note",
          message: "This note is gone. It may have been changed by the bot's memory review.",
        });
      }
      yield* refreshInstructions(input.botId);
      return { notes: (yield* notesOf(input.botId)).map(toNote) };
    },
    Effect.mapError(asUniversalError("edit-learned-note", "This note could not be saved.")),
  );

  const latest = Effect.fn("UniversalMemoryReview.latest")(
    function* (threadId: string) {
      const [row] = yield* sql<ReviewRow>`
        SELECT review_id AS "reviewId", bot_id AS "botId", thread_id AS "threadId", run_id AS "runId",
          status, changes_json AS changes, skill_json AS skill, created_at AS "createdAt"
        FROM universal_note_reviews
        WHERE thread_id = ${threadId} AND seen = 0 AND (status <> 'none' OR skill_json IS NOT NULL)
        ORDER BY created_at DESC LIMIT 1
      `;
      return { review: row === undefined ? null : toReview(row) };
    },
    Effect.mapError(
      asUniversalError("read-note-review", "This chat's note changes could not be read."),
    ),
  );

  const subscribe = (threadId: string) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before reading, so a change while reading isn't missed.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(latest(threadId)),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === threadId),
            Stream.mapEffect(() => latest(threadId)),
          ),
        );
      }),
    );

  const reviewById = (reviewId: string) =>
    sql<ReviewRow>`
      SELECT review_id AS "reviewId", bot_id AS "botId", thread_id AS "threadId", run_id AS "runId",
        status, changes_json AS changes, skill_json AS skill, created_at AS "createdAt"
      FROM universal_note_reviews WHERE review_id = ${reviewId}
    `.pipe(Effect.map((rows) => rows[0]));

  const undo = Effect.fn("UniversalMemoryReview.undo")(
    function* (input: UniversalNoteReviewInput) {
      const row = yield* reviewById(input.reviewId);
      if (row === undefined) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "undo-note-review",
          message: "These note changes can't be found any more.",
        });
      }
      if (row.status !== "applied") return;
      const now = yield* Clock.currentTimeMillis;
      const done = readChanges(row.changes);
      // A note the person has edited since is theirs now, so undo leaves it as they wrote it.
      yield* sql.withTransaction(
        Effect.gen(function* () {
          for (const note of done.added) {
            yield* sql`
              UPDATE universal_bot_notes SET deleted_at = ${now}
              WHERE id = ${Number(note.id)} AND bot_id = ${row.botId} AND origin = 'review'
                AND deleted_at IS NULL
            `;
          }
          for (const change of done.changed) {
            yield* sql`
              UPDATE universal_bot_notes SET text = ${change.before}, updated_at = ${now}
              WHERE id = ${Number(change.id)} AND bot_id = ${row.botId} AND origin = 'review'
                AND text = ${change.after}
            `;
          }
          for (const note of done.forgotten) {
            yield* sql`
              UPDATE universal_bot_notes SET deleted_at = NULL, updated_at = ${now}
              WHERE id = ${Number(note.id)} AND bot_id = ${row.botId}
            `;
          }
          yield* sql`UPDATE universal_note_reviews SET status = 'undone' WHERE review_id = ${row.reviewId}`;
        }),
      );
      yield* refreshInstructions(row.botId);
      yield* PubSub.publish(changes, row.threadId);
    },
    Effect.mapError(
      asUniversalError("undo-note-review", "These note changes could not be undone."),
    ),
  );

  const markSeen = Effect.fn("UniversalMemoryReview.markSeen")(
    function* (input: UniversalNoteReviewInput) {
      const row = yield* reviewById(input.reviewId);
      if (row === undefined) return;
      yield* sql`UPDATE universal_note_reviews SET seen = 1 WHERE review_id = ${row.reviewId}`;
      yield* PubSub.publish(changes, row.threadId);
    },
    Effect.mapError(asUniversalError("close-note-review", "This couldn't be closed. Try again.")),
  );

  return UniversalMemoryReview.of({
    pass: safePass,
    listNotes,
    editNote,
    subscribe,
    undo,
    markSeen,
  });
});

export const layer = Layer.effect(UniversalMemoryReview, make);
