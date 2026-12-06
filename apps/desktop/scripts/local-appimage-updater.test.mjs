import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";

const { DatabaseSync } = NodeSqlite;
const crypto = NodeCrypto;
const fs = NodeFS;
const os = NodeOS;
const path = NodePath;

import {
  backupSqliteDatabase,
  checkProcessFdIsolation,
  CURRENT_APPIMAGE_NAME,
  PREVIOUS_APPIMAGE_NAME,
  pruneOldBackups,
  readJsonSafe,
  restoreSqliteBackup,
  runRollbackTransaction,
  runUpdateTransaction,
  UPDATE_DRAIN_FILE_NAME,
  UPDATE_STATE_FILE_NAME,
  verifySha256File,
} from "./local-appimage-updater.mjs";

const sha256Of = (text) => crypto.createHash("sha256").update(text).digest("hex");

function makeTestSqlite(dbPath, rows) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);");
    const stmt = db.prepare("INSERT INTO notes (body) VALUES (?)");
    for (const body of rows) stmt.run(body);
  } finally {
    db.close();
  }
}

function readNotes(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare("SELECT body FROM notes ORDER BY id")
      .all()
      .map((r) => r.body);
  } finally {
    db.close();
  }
}

describe("local-appimage-updater helper", () => {
  it("verifies SHA-256 digests and rejects mismatches", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uki-sha-test-"));
    try {
      const file = path.join(tmp, "UniversalKi-0.28.0-x86_64.AppImage");
      fs.writeFileSync(file, "appimage-payload");
      const expected = sha256Of("appimage-payload");
      expect(await verifySha256File(file, expected)).toBe(expected);
      await expect(verifySha256File(file, "0".repeat(64))).rejects.toThrow("Checksum mismatch");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("backs up WAL SQLite cleanly via VACUUM INTO, prunes beyond 3 backups, and restores data", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uki-backup-test-"));
    try {
      const dbPath = path.join(tmp, "statev2.sqlite");
      const settingsPath = path.join(tmp, "settings.json");
      const backupsDir = path.join(tmp, "backups");
      makeTestSqlite(dbPath, ["original-row-1", "original-row-2"]);
      fs.writeFileSync(settingsPath, JSON.stringify({ theme: "galaxy" }));

      let latest;
      for (let i = 1; i <= 5; i += 1) {
        latest = await backupSqliteDatabase({
          dbPath,
          settingsPath,
          backupsDir,
          version: `0.27.${i}`,
          maxKept: 3,
          nowMs: 1_764_576_000_000 + i * 1000,
        });
      }
      const remaining = fs.readdirSync(backupsDir);
      expect(remaining.length).toBe(3);
      expect(pruneOldBackups(backupsDir, 3)).toEqual([]);

      // Mutate database after backup, then restore from backup.
      makeTestSqlite(dbPath, ["corrupted-post-update-row"]);
      fs.writeFileSync(settingsPath, JSON.stringify({ theme: "broken" }));
      restoreSqliteBackup({ backupDir: latest.backupDir, dbPath, settingsPath });

      expect(readNotes(dbPath)).toEqual(["original-row-1", "original-row-2"]);
      expect(readJsonSafe(settingsPath)).toEqual({ theme: "galaxy" });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("detects open file descriptors inside forbidden prefixes via /proc/<pid>/fd", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uki-fd-test-"));
    const forbiddenDir = path.join(tmp, "forbidden");
    fs.mkdirSync(forbiddenDir, { recursive: true });
    const fd = fs.openSync(path.join(forbiddenDir, "leak.txt"), "w");
    try {
      const leaks = checkProcessFdIsolation([process.pid], [forbiddenDir]);
      expect(leaks.length).toBeGreaterThanOrEqual(1);
      expect(leaks[0].target).toContain("leak.txt");

      const clean = checkProcessFdIsolation([process.pid], [path.join(tmp, "untouched")]);
      expect(clean).toEqual([]);
    } finally {
      fs.closeSync(fd);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("aborts before touching current.AppImage if probe boot fails", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uki-probe-fail-"));
    try {
      const installDir = path.join(tmp, "app");
      const stateDir = path.join(tmp, "state");
      fs.mkdirSync(installDir, { recursive: true });
      fs.mkdirSync(stateDir, { recursive: true });
      const dbPath = path.join(stateDir, "statev2.sqlite");
      makeTestSqlite(dbPath, ["safe-row"]);
      const current = path.join(installDir, CURRENT_APPIMAGE_NAME);
      const candidate = path.join(tmp, "UniversalKi-0.29.0-x86_64.AppImage");
      fs.writeFileSync(current, "good-0.28.0");
      fs.writeFileSync(candidate, "broken-0.29.0");
      fs.writeFileSync(path.join(stateDir, UPDATE_DRAIN_FILE_NAME), "{}");

      const result = await runUpdateTransaction(
        {
          installDir,
          stateDir,
          dbPath,
          candidatePath: candidate,
          expectedSha256: sha256Of("broken-0.29.0"),
          fromVersion: "0.28.0",
          toVersion: "0.29.0",
          parentPid: null,
          serverPid: null,
        },
        {
          probe: async () => ({ ok: false, useExtractAndRun: false, reason: "segfault on boot" }),
        },
      );
      expect(result.ok).toBe(false);
      expect(result.outcome).toBe("failed");
      expect(fs.readFileSync(current, "utf8")).toBe("good-0.28.0");
      expect(fs.existsSync(path.join(installDir, PREVIOUS_APPIMAGE_NAME))).toBe(false);
      expect(fs.existsSync(path.join(stateDir, UPDATE_DRAIN_FILE_NAME))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("automatically rolls back binary and SQLite backup when post-swap health check fails, and supports manual rollback", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uki-rollback-test-"));
    try {
      const installDir = path.join(tmp, "app");
      const stateDir = path.join(tmp, "state");
      fs.mkdirSync(installDir, { recursive: true });
      fs.mkdirSync(stateDir, { recursive: true });
      const dbPath = path.join(stateDir, "statev2.sqlite");
      makeTestSqlite(dbPath, ["pre-update-note"]);
      const current = path.join(installDir, CURRENT_APPIMAGE_NAME);
      const candidate = path.join(tmp, "UniversalKi-0.29.0-x86_64.AppImage");
      fs.writeFileSync(current, "good-0.28.0");
      fs.writeFileSync(candidate, "bad-after-swap-0.29.0");
      fs.writeFileSync(path.join(stateDir, UPDATE_DRAIN_FILE_NAME), "{}");

      let launchCount = 0;
      const autoRollbackResult = await runUpdateTransaction(
        {
          installDir,
          stateDir,
          dbPath,
          candidatePath: candidate,
          expectedSha256: sha256Of("bad-after-swap-0.29.0"),
          fromVersion: "0.28.0",
          toVersion: "0.29.0",
          parentPid: null,
          serverPid: null,
        },
        {
          probe: async () => ({ ok: true, useExtractAndRun: false, version: "0.29.0" }),
          launch: () => {
            launchCount += 1;
            if (launchCount === 1) {
              // Simulate broken new build mutating DB before crashing.
              makeTestSqlite(dbPath, ["broken-migration-row"]);
            }
            return { pid: null };
          },
          waitHealthy: async ({ expectedVersion }) =>
            expectedVersion === "0.29.0"
              ? { ok: false, reason: "migration crashed" }
              : { ok: true, pid: 99999, version: "0.28.0" },
        },
      );

      expect(autoRollbackResult.outcome).toBe("rolled-back");
      expect(fs.readFileSync(current, "utf8")).toBe("good-0.28.0");
      expect(readNotes(dbPath)).toEqual(["pre-update-note"]);
      expect(fs.existsSync(path.join(stateDir, UPDATE_DRAIN_FILE_NAME))).toBe(false);
      const state = readJsonSafe(path.join(installDir, UPDATE_STATE_FILE_NAME));
      expect(state.phase).toBe("rolled-back");
      expect(state.lastOutcome.outcome).toBe("rolled-back");

      // Now test manual rollback when previous.AppImage is present.
      fs.writeFileSync(current, "current-0.28.0");
      fs.writeFileSync(path.join(installDir, PREVIOUS_APPIMAGE_NAME), "previous-0.27.0");
      const manual = await runRollbackTransaction(
        {
          installDir,
          stateDir,
          dbPath,
          fromVersion: "0.28.0",
          toVersion: "0.27.0",
          parentPid: null,
          serverPid: null,
        },
        {
          launch: () => ({ pid: null }),
          waitHealthy: async () => ({ ok: true, pid: 88888, version: "0.27.0" }),
        },
      );
      expect(manual.ok).toBe(true);
      expect(fs.readFileSync(current, "utf8")).toBe("previous-0.27.0");
      expect(fs.readFileSync(path.join(installDir, PREVIOUS_APPIMAGE_NAME), "utf8")).toBe(
        "current-0.28.0",
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
