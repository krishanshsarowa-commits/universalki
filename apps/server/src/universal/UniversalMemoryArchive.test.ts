import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import {
  BOT_MEMORY_ARCHIVE_FILE,
  BOT_MEMORY_BYTE_BUDGET,
  BOT_RUN_LOG_FILE,
  BOT_RUN_LOG_LIMIT,
  utf8ByteLength,
} from "@t3tools/shared/universal/memoryArchive";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../persistence/Migrations.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { BOT_NOTES_FILE, layer as botFilesLayer, UniversalBotFiles } from "./UniversalBotFiles.ts";
import { layer as archiveLayer, UniversalMemoryArchive } from "./UniversalMemoryArchive.ts";
import * as UniversalStore from "./UniversalStore.ts";

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const BOT_ALPHA = `bot-${"a".repeat(32)}`;
const BOT_CAP = `bot-${"b".repeat(32)}`;
const BOT_MEM = `bot-${"c".repeat(32)}`;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const makeTestLayer = () => {
  const sqlite = NodeSqliteClient.layer({ filename: ":memory:" });
  const store = UniversalStore.layer.pipe(Layer.provide(sqlite));
  const files = botFilesLayer.pipe(
    Layer.provide(store),
    Layer.provide(sqlite),
    Layer.provide(NodeServices.layer),
  );
  const scheduler = Layer.succeed(Scheduler.Scheduler, {
    register: () => Effect.void,
  });
  const archive = archiveLayer.pipe(
    Layer.provide(sqlite),
    Layer.provide(store),
    Layer.provide(files),
    Layer.provide(scheduler),
    Layer.provide(NodeServices.layer),
  );
  return Layer.mergeAll(sqlite, store, files, archive, NodeServices.layer);
};

const seedBot = (botId: string, name: string, memoryEnabled = true) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const store = yield* UniversalStore.UniversalStore;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "universalki-archive-test-" });
    const folder = path.join(root, "universal-workspaces", botId);
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* store.save({
      kind: "bot",
      id: botId,
      threadId: null,
      title: name,
      data: {
        instructions: "Help the owner.",
        workspaceRoot: folder,
        memoryEnabled,
      },
      createdAt: NOW,
      updatedAt: NOW,
    });
    return folder;
  });

const seedRun = (input: {
  readonly botId: string;
  readonly threadId: string;
  readonly title: string;
  readonly runId: string;
  readonly ordinal: number;
  readonly status: "completed" | "failed";
  readonly completedAt: string;
  readonly reply?: string;
  readonly error?: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const projectId = botProjectId(input.botId);
    yield* sql`
      INSERT OR IGNORE INTO orchestration_v2_projection_threads
        (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
         created_at, updated_at, payload_json)
      VALUES (${input.threadId}, ${projectId}, ${input.title}, 'opencode', 'full-access', 'default',
        ${input.completedAt}, ${input.completedAt}, '{}')
    `;
    const payload = input.error ? JSON.stringify({ error: { message: input.error } }) : "{}";
    yield* sql`
      INSERT INTO orchestration_v2_projection_runs
        (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
      VALUES (${input.runId}, ${input.threadId}, ${input.ordinal}, 'opencode', ${input.status},
        ${input.completedAt}, ${input.completedAt}, ${payload})
    `;
    if (input.reply !== undefined) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        VALUES (${`${input.runId}:reply`}, ${input.threadId}, ${input.runId}, 1,
          'assistant_message', 'completed', ${input.completedAt}, ${JSON.stringify({ text: input.reply })})
      `;
    }
    if (input.error !== undefined) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        VALUES (${`${input.runId}:err`}, ${input.threadId}, ${input.runId}, 2,
          'error', 'completed', ${input.completedAt}, ${JSON.stringify({ message: input.error })})
      `;
    }
  });

describe("UniversalMemoryArchive", () => {
  it.effect("records completed and failed bot runs, writes RUN-LOG.md, and skips channels", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* runMigrations();
        const archive = yield* UniversalMemoryArchive;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* seedBot(BOT_ALPHA, "Alpha");
        const nowIso = iso(NOW);

        yield* seedRun({
          botId: BOT_ALPHA,
          threadId: `universal-bot:${BOT_ALPHA}:t1`,
          title: "Daily price check",
          runId: "run-1",
          ordinal: 1,
          status: "completed",
          completedAt: nowIso,
          reply: "Found 3 discounted titles.",
        });
        yield* seedRun({
          botId: BOT_ALPHA,
          threadId: `universal-bot:${BOT_ALPHA}:t1`,
          title: "Daily price check",
          runId: "run-2",
          ordinal: 2,
          status: "failed",
          completedAt: nowIso,
          error: "Rate limit exceeded",
        });
        // Channel working threads stay out of the bot's own run log.
        yield* seedRun({
          botId: BOT_ALPHA,
          threadId: `universal-bot:channel-c1:${BOT_ALPHA}`,
          title: "Channel turn",
          runId: "run-ch",
          ordinal: 1,
          status: "completed",
          completedAt: nowIso,
          reply: "Channel reply",
        });

        yield* archive.pass();

        const log = yield* archive.listRunLog(BOT_ALPHA);
        assert.equal(log.entries.length, 2);
        const statuses = log.entries.map((entry) => entry.status).toSorted();
        assert.deepEqual(statuses, ["completed", "failed"]);
        assert.isTrue(log.entries.some((entry) => entry.summary === "Found 3 discounted titles."));
        assert.isTrue(log.entries.some((entry) => entry.summary === "Rate limit exceeded"));

        const runLogText = yield* fs.readFileString(path.join(folder, BOT_RUN_LOG_FILE));
        assert.include(runLogText, "Daily price check");
        assert.include(runLogText, "Found 3 discounted titles.");
        assert.include(runLogText, "Rate limit exceeded");

        const agentsMd = yield* fs.readFileString(path.join(folder, "AGENTS.md"));
        assert.include(agentsMd, BOT_RUN_LOG_FILE);

        // Re-running pass does not duplicate already recorded runs.
        yield* archive.pass();
        assert.equal((yield* archive.listRunLog(BOT_ALPHA)).entries.length, 2);
      }),
    ).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("caps stored run log at 40 entries per bot", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* runMigrations();
        const archive = yield* UniversalMemoryArchive;
        yield* seedBot(BOT_CAP, "Cap");
        const baseMs = NOW - 60_000;

        for (let i = 1; i <= 45; i += 1) {
          yield* seedRun({
            botId: BOT_CAP,
            threadId: `universal-bot:${BOT_CAP}:t1`,
            title: `Run ${i}`,
            runId: `run-${String(i).padStart(2, "0")}`,
            ordinal: i,
            status: "completed",
            completedAt: iso(baseMs + i * 1000),
            reply: `Finished step ${i}`,
          });
        }

        // First pass handles up to 40, second pass handles the remaining 5 and prunes to 40.
        yield* archive.pass();
        yield* archive.pass();

        const log = yield* archive.listRunLog(BOT_CAP);
        assert.equal(log.entries.length, BOT_RUN_LOG_LIMIT);
        assert.equal(log.entries[0]?.runId, "run-45");
        assert.isFalse(log.entries.some((entry) => entry.runId === "run-01"));
      }),
    ).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("rotates MEMORY.md past 4 KB into memory/archive.md and points AGENTS.md to it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* runMigrations();
        const archive = yield* UniversalMemoryArchive;
        const files = yield* UniversalBotFiles;
        const store = yield* UniversalStore.UniversalStore;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* seedBot(BOT_MEM, "Mem");

        const bullets = Array.from(
          { length: 75 },
          (_, i) => `- Learned fact ${String(i + 1).padStart(2, "0")}: ${"content ".repeat(10)}`,
        );
        const bigMemory = `# Notes\n\n${bullets.join("\n")}\n`;
        assert.isAbove(utf8ByteLength(bigMemory), BOT_MEMORY_BYTE_BUDGET);
        yield* fs.writeFileString(path.join(folder, BOT_NOTES_FILE), bigMemory);

        const bot = yield* store.get("bot", BOT_MEM);
        assert.isDefined(bot);
        yield* files.write(bot!);

        const activeMemory = yield* fs.readFileString(path.join(folder, BOT_NOTES_FILE));
        assert.isAtMost(utf8ByteLength(activeMemory), BOT_MEMORY_BYTE_BUDGET);
        assert.include(activeMemory, "Learned fact 75:");
        assert.notInclude(activeMemory, "Learned fact 01:");

        const read = yield* archive.readArchive(BOT_MEM);
        assert.isAbove(read.archivedBytes, 0);
        assert.include(read.text, "Learned fact 01:");

        const agentsMd = yield* fs.readFileString(path.join(folder, "AGENTS.md"));
        assert.include(agentsMd, BOT_MEMORY_ARCHIVE_FILE);
        assert.notInclude(agentsMd, "[Cut off here.]");
      }),
    ).pipe(Effect.provide(makeTestLayer())),
  );
});
