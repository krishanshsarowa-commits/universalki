/**
 * Per-bot memory archive access and 40-run activity log (MIT rules adapted from rohit3a/t3code).
 */
import {
  ThreadId,
  UniversalError,
  type UniversalBotArchiveResult,
  type UniversalBotRunLogEntry,
  type UniversalBotRunLogResult,
  type UniversalRecord,
} from "@t3tools/contracts";
import { routineSpan } from "@t3tools/shared/observability";
import { botIdOfProject, isBotWorkspace } from "@t3tools/shared/universal/chatWorkspace";
import {
  BOT_MEMORY_ARCHIVE_FILE,
  BOT_RUN_LOG_FILE,
  BOT_RUN_LOG_LIMIT,
  compactRunLogSummary,
  formatRunLogMarkdown,
  utf8ByteLength,
} from "@t3tools/shared/universal/memoryArchive";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../scheduling/Scheduler.ts";
import { UniversalBotFiles } from "./UniversalBotFiles.ts";
import * as UniversalStore from "./UniversalStore.ts";

/** Runs older than this aren't backfilled on upgrade. */
const LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000;
const BATCH_LIMIT = 40;
const QUIET_REPLY = "NOTHING NEW";

export class UniversalMemoryArchive extends Context.Service<
  UniversalMemoryArchive,
  {
    /** One upkeep pass: record new terminal bot runs and refresh archive/run-log files. */
    readonly pass: () => Effect.Effect<void>;
    readonly readArchive: (
      botId: string,
    ) => Effect.Effect<UniversalBotArchiveResult, UniversalError>;
    readonly listRunLog: (botId: string) => Effect.Effect<UniversalBotRunLogResult, UniversalError>;
  }
>()("t3/universal/UniversalMemoryArchive") {}

interface PendingRunRow {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly ordinal: number;
  readonly status: string;
  readonly finishedIso: string;
  readonly errorMessage: string | null;
}

interface StoredRunLogRow {
  readonly runId: string;
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly summary: string;
  readonly finishedAt: number;
}

const isUniversalError = Schema.is(UniversalError);

const parseTimeMs = (iso: string, fallback: number): number => {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toEntry = (row: StoredRunLogRow): UniversalBotRunLogEntry => ({
  runId: row.runId,
  threadId: ThreadId.make(row.threadId),
  title: row.title,
  status: row.status === "failed" ? "failed" : "completed",
  summary: row.summary,
  finishedAt: Number(row.finishedAt),
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const files = yield* UniversalBotFiles;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scheduler = yield* Scheduler.Scheduler;

  const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({ category: "storage", operation, message, cause });

  const writeInPlace = Effect.fn("UniversalMemoryArchive.writeInPlace")(function* (
    file: string,
    text: string,
  ) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    yield* fs.writeFileString(temporary, text, { mode: 0o600 });
    yield* fs.rename(temporary, file);
  });

  const requireBotFolder = Effect.fn("UniversalMemoryArchive.requireBotFolder")(function* (
    operation: string,
    botId: string,
  ) {
    const bot = yield* store.get("bot", botId);
    const folder = bot?.data["workspaceRoot"];
    if (bot === undefined || typeof folder !== "string" || !isBotWorkspace(folder)) {
      return yield* new UniversalError({
        category: "not-found",
        operation,
        message: "This bot could not be found.",
      });
    }
    return { bot, folder };
  });

  const summaryForRun = Effect.fn("UniversalMemoryArchive.summaryForRun")(function* (
    row: PendingRunRow,
  ) {
    if (row.status === "failed") {
      const [errorItem] = yield* sql<{ readonly text: string | null }>`
        SELECT COALESCE(
          json_extract(payload_json, '$.message'),
          json_extract(payload_json, '$.text')
        ) AS text
        FROM orchestration_v2_projection_turn_items
        WHERE run_id = ${row.runId} AND type = 'error'
        ORDER BY ordinal DESC LIMIT 1
      `;
      const reason = errorItem?.text ?? row.errorMessage ?? "";
      if (reason.trim()) return compactRunLogSummary(reason, 240);
      return "Run failed";
    }
    const [reply] = yield* sql<{ readonly text: string | null }>`
      SELECT json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_turn_items
      WHERE run_id = ${row.runId} AND type = 'assistant_message'
      ORDER BY ordinal DESC LIMIT 1
    `;
    const text = reply?.text?.trim() ?? "";
    if (!text) return "(no reply)";
    if (text === QUIET_REPLY) return "Nothing new to report.";
    return compactRunLogSummary(text, 240);
  });

  const rowsForBot = (botId: string) =>
    sql<StoredRunLogRow>`
      SELECT run_id AS "runId", thread_id AS "threadId", title, status, summary,
        finished_at AS "finishedAt"
      FROM universal_bot_run_log
      WHERE bot_id = ${botId}
      ORDER BY finished_at DESC, run_id DESC
      LIMIT ${BOT_RUN_LOG_LIMIT}
    `;

  const syncBotFiles = Effect.fn("UniversalMemoryArchive.syncBotFiles")(function* (botId: string) {
    const bot: UniversalRecord | undefined = yield* store
      .get("bot", botId)
      .pipe(Effect.orElseSucceed(() => undefined));
    const folder = bot?.data["workspaceRoot"];
    if (bot === undefined || typeof folder !== "string" || !isBotWorkspace(folder)) return;
    const entries = (yield* rowsForBot(botId)).map(toEntry);
    if (bot.data["memoryEnabled"] !== false) {
      yield* writeInPlace(path.join(folder, BOT_RUN_LOG_FILE), formatRunLogMarkdown(entries)).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not write a bot's recent run log.", cause),
        ),
      );
    }
    yield* files.write(bot);
  });

  const IDLE_PASS_INTERVAL_MS = 60_000;
  const lastPassAt = yield* Ref.make(0);
  const hadPendingRuns = yield* Ref.make(true);

  const pass = Effect.fn("UniversalMemoryArchive.pass", { attributes: routineSpan })(function* () {
    const now = yield* Clock.currentTimeMillis;
    const since = DateTime.formatIso(DateTime.makeUnsafe(now - LOOKBACK_MS));
    const pending = yield* sql<PendingRunRow>`
      SELECT r.run_id AS "runId", th.thread_id AS "threadId", th.project_id AS "projectId",
        th.title AS title, r.ordinal AS ordinal, r.status AS status,
        COALESCE(r.completed_at, r.requested_at) AS "finishedIso",
        COALESCE(
          json_extract(r.payload_json, '$.failure.message'),
          json_extract(r.payload_json, '$.error.message')
        ) AS "errorMessage"
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_threads th ON th.thread_id = r.thread_id
      LEFT JOIN universal_run_log_cursors c ON c.thread_id = th.thread_id
      WHERE th.thread_id LIKE 'universal-bot:%'
        AND th.thread_id NOT LIKE 'universal-bot:channel-%'
        AND th.deleted_at IS NULL
        AND r.status IN ('completed', 'failed')
        AND r.ordinal > COALESCE(c.last_run_ordinal, 0)
        AND COALESCE(r.completed_at, r.requested_at) >= ${since}
      ORDER BY COALESCE(r.completed_at, r.requested_at) ASC, r.ordinal ASC
      LIMIT ${BATCH_LIMIT}
    `;
    yield* Ref.set(hadPendingRuns, pending.length > 0);
    if (pending.length === 0) return;

    const touchedBots = new Set<string>();
    for (const row of pending) {
      const botId = botIdOfProject(row.projectId);
      if (botId === undefined) continue;
      const summary = yield* summaryForRun(row);
      const finishedAt = parseTimeMs(row.finishedIso, now);
      const status = row.status === "failed" ? "failed" : "completed";
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`
            INSERT OR IGNORE INTO universal_bot_run_log
              (run_id, bot_id, thread_id, title, status, summary, finished_at)
            VALUES (${row.runId}, ${botId}, ${row.threadId}, ${row.title}, ${status}, ${summary}, ${finishedAt})
          `;
          yield* sql`
            INSERT INTO universal_run_log_cursors (thread_id, bot_id, last_run_ordinal, updated_at)
            VALUES (${row.threadId}, ${botId}, ${Number(row.ordinal)}, ${now})
            ON CONFLICT (thread_id) DO UPDATE SET
              last_run_ordinal = MAX(universal_run_log_cursors.last_run_ordinal, excluded.last_run_ordinal),
              updated_at = excluded.updated_at
          `;
          yield* sql`
            DELETE FROM universal_bot_run_log
            WHERE bot_id = ${botId} AND run_id NOT IN (
              SELECT run_id FROM universal_bot_run_log
              WHERE bot_id = ${botId}
              ORDER BY finished_at DESC, run_id DESC
              LIMIT ${BOT_RUN_LOG_LIMIT}
            )
          `;
        }),
      );
      touchedBots.add(botId);
    }

    for (const botId of touchedBots) {
      yield* syncBotFiles(botId);
    }
  });

  const safePass = () =>
    pass().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The bot run log and memory archive pass failed.").pipe(
          Effect.annotateLogs({ cause }),
        ),
      ),
    );

  yield* scheduler.register(
    "bot-memory-archive",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const busy = yield* Ref.get(hadPendingRuns);
      if (!busy && now - (yield* Ref.get(lastPassAt)) < IDLE_PASS_INTERVAL_MS) return;
      yield* Ref.set(lastPassAt, now);
      yield* safePass();
    }),
  );

  const readArchive = Effect.fn("UniversalMemoryArchive.readArchive")(
    function* (botId: string) {
      const { bot, folder } = yield* requireBotFolder("read-memory-archive", botId);
      // Rotate MEMORY.md first if it has grown past 4 KB since the last refresh.
      yield* files.write(bot);
      const archivePath = path.join(folder, BOT_MEMORY_ARCHIVE_FILE);
      const text = (yield* fs.exists(archivePath)) ? yield* fs.readFileString(archivePath) : "";
      return { text, archivedBytes: utf8ByteLength(text) };
    },
    Effect.mapError(
      asUniversalError("read-memory-archive", "This bot's archived notes could not be read."),
    ),
  );

  const listRunLog = Effect.fn("UniversalMemoryArchive.listRunLog")(
    function* (botId: string) {
      const entries = (yield* rowsForBot(botId)).map(toEntry);
      return { entries };
    },
    Effect.mapError(asUniversalError("list-run-log", "This bot's recent runs could not be read.")),
  );

  return UniversalMemoryArchive.of({
    pass: safePass,
    readArchive,
    listRunLog,
  });
});

export const layer = Layer.effect(UniversalMemoryArchive, make);
