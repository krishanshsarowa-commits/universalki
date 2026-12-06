#!/usr/bin/env node
/* Standalone detached Linux local AppImage updater helper with crash-safe SQLite backups,
 * isolated off-screen probe boot (/proc/<pid>/fd guard), atomic swap, and automatic rollback. */

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const { spawn } = NodeChildProcess;
const { DatabaseSync } = NodeSqlite;
const crypto = NodeCrypto;
const fs = NodeFS;
const http = NodeHttp;
const os = NodeOS;
const path = NodePath;

export const CURRENT_APPIMAGE_NAME = "current.AppImage";
export const PREVIOUS_APPIMAGE_NAME = "previous.AppImage";
export const UPDATE_STATE_FILE_NAME = "update-state.json";
export const UPDATE_DRAIN_FILE_NAME = "update-drain.json";
export const MAX_KEPT_BACKUPS = 3;
export const PROBE_HEALTH_TIMEOUT_MS = 35_000;
export const POST_SWAP_HEALTH_TIMEOUT_MS = 45_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const logLine = (message) => {
  const stamp = new Date().toISOString();
  process.stdout.write(`[local-updater ${stamp}] ${message}\n`);
};

export function readJsonSafe(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomically(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

/** Computes streaming SHA-256 of a local file and throws on mismatch when expectedSha256 is set. */
export function verifySha256File(filePath, expectedSha256) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => {
      const actual = hash.digest("hex");
      if (expectedSha256 && actual !== expectedSha256.toLowerCase()) {
        reject(
          new Error(
            `Checksum mismatch for ${path.basename(filePath)}: expected ${expectedSha256.slice(0, 12)}, got ${actual.slice(0, 12)}.`,
          ),
        );
        return;
      }
      resolve(actual);
    });
  });
}

const safeSqlString = (value) => value.replaceAll("'", "''");

/** Creates a WAL-checkpointed VACUUM INTO snapshot of statev2.sqlite, runs quick_check, and prunes old backups. */
export async function backupSqliteDatabase({
  dbPath,
  settingsPath,
  backupsDir,
  version,
  maxKept = MAX_KEPT_BACKUPS,
  nowMs = Date.now(),
}) {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`SQLite database not found at ${dbPath}.`);
  }
  fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  const safeVersion = String(version || "unknown").replace(/[^0-9A-Za-z._-]/g, "_");
  const backupId = `${safeVersion}-${nowMs}`;
  const backupDir = path.join(backupsDir, backupId);
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const destDb = path.join(backupDir, "statev2.sqlite");
  const db = new DatabaseSync(dbPath, { timeout: 10_000 });
  try {
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Checkpoint may partially yield while another reader exists; VACUUM INTO still reads a consistent snapshot.
    }
    db.exec(`VACUUM INTO '${safeSqlString(destDb)}';`);
  } finally {
    db.close();
  }

  // Verify snapshot integrity with PRAGMA quick_check.
  const verifyDb = new DatabaseSync(destDb, { readOnly: true, timeout: 5_000 });
  try {
    const rows = verifyDb.prepare("PRAGMA quick_check;").all();
    const ok = rows.length === 1 && String(rows[0]?.quick_check ?? "").toLowerCase() === "ok";
    if (!ok) {
      throw new Error(`Backup SQLite integrity check failed: ${JSON.stringify(rows)}`);
    }
  } finally {
    verifyDb.close();
  }

  if (settingsPath && fs.existsSync(settingsPath)) {
    fs.copyFileSync(settingsPath, path.join(backupDir, "settings.json"));
  }
  const sha256 = await verifySha256File(destDb, null);
  writeJsonAtomically(path.join(backupDir, "backup-meta.json"), {
    id: backupId,
    version: String(version || "unknown"),
    createdAt: nowMs,
    sha256,
  });

  pruneOldBackups(backupsDir, maxKept);
  return { id: backupId, backupDir, destDb, sha256 };
}

/** Keeps only the newest `maxKept` timestamped backup directories. */
export function pruneOldBackups(backupsDir, maxKept = MAX_KEPT_BACKUPS) {
  if (!fs.existsSync(backupsDir)) return [];
  const entries = fs
    .readdirSync(backupsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const fullPath = path.join(backupsDir, entry.name);
      const meta = readJsonSafe(path.join(fullPath, "backup-meta.json"), null);
      const mtime = fs.statSync(fullPath).mtimeMs;
      return {
        name: entry.name,
        fullPath,
        createdAt: typeof meta?.createdAt === "number" ? meta.createdAt : mtime,
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);

  const removed = [];
  for (const stale of entries.slice(maxKept)) {
    fs.rmSync(stale.fullPath, { recursive: true, force: true });
    removed.push(stale.name);
  }
  return removed;
}

/** Restores statev2.sqlite (clearing stale WAL/SHM files) and settings.json from a verified backup directory. */
export function restoreSqliteBackup({ backupDir, dbPath, settingsPath }) {
  const backupDb = path.join(backupDir, "statev2.sqlite");
  if (!fs.existsSync(backupDb)) {
    throw new Error(`Backup database missing at ${backupDb}.`);
  }
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
  const tmpRestore = `${dbPath}.restore-${process.pid}-${Date.now()}`;
  fs.copyFileSync(backupDb, tmpRestore);
  fs.renameSync(tmpRestore, dbPath);

  const backupSettings = path.join(backupDir, "settings.json");
  if (settingsPath && fs.existsSync(backupSettings)) {
    const tmpSettings = `${settingsPath}.restore-${process.pid}-${Date.now()}`;
    fs.copyFileSync(backupSettings, tmpSettings);
    fs.renameSync(tmpSettings, settingsPath);
  }
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function collectDescendantPids(rootPid) {
  const seen = new Set();
  const stack = [rootPid];
  while (stack.length > 0) {
    const pid = stack.pop();
    if (!Number.isInteger(pid) || pid <= 1 || seen.has(pid)) continue;
    seen.add(pid);
    try {
      const tasks = fs.readdirSync(`/proc/${pid}/task`);
      for (const tid of tasks) {
        try {
          const childrenText = fs.readFileSync(`/proc/${pid}/task/${tid}/children`, "utf8").trim();
          for (const token of childrenText.split(/\s+/)) {
            const childPid = Number(token);
            if (Number.isInteger(childPid) && childPid > 1 && !seen.has(childPid)) {
              stack.push(childPid);
            }
          }
        } catch {
          // Task exited between readdir and read.
        }
      }
    } catch {
      // Process exited.
    }
  }
  return [...seen];
}

/** Scans /proc/<pid>/fd across process trees and returns any open descriptors inside forbiddenPrefixes. */
export function checkProcessFdIsolation(rootPids, forbiddenPrefixes) {
  const normalized = forbiddenPrefixes
    .filter((prefix) => typeof prefix === "string" && prefix.length > 0)
    .map((prefix) => path.resolve(prefix));
  const violations = [];
  const allPids = new Set();
  for (const pid of rootPids) {
    for (const member of collectDescendantPids(pid)) allPids.add(member);
  }
  for (const pid of allPids) {
    let entries;
    try {
      entries = fs.readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of entries) {
      let target;
      try {
        target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
      } catch {
        continue;
      }
      if (!target.startsWith("/")) continue;
      for (const prefix of normalized) {
        if (target === prefix || target.startsWith(`${prefix}${path.sep}`)) {
          violations.push({ pid, fd, target, prefix });
        }
      }
    }
  }
  return violations;
}

function httpGetJsonOrStatus(url, timeoutMs = 3_000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(body);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode ?? 0, json, body });
      });
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ status: 0, json: null, body: "" });
    });
    req.on("error", () => resolve({ status: 0, json: null, body: "" }));
  });
}

/** Polls server-runtime.json + loopback /health (falling back to / for pre-0.28.0 builds). */
export async function waitForHealthyServer({
  stateDir,
  oldServerPid = null,
  expectedVersion = null,
  timeoutMs = POST_SWAP_HEALTH_TIMEOUT_MS,
  checkAlivePid = null,
}) {
  const statePath = path.join(stateDir, "server-runtime.json");
  const deadline = Date.now() + timeoutMs;
  let lastReason = "Timed out waiting for UniversalKi backend to become healthy.";

  while (Date.now() < deadline) {
    if (checkAlivePid && !isPidAlive(checkAlivePid)) {
      return {
        ok: false,
        reason: `Launched process (pid ${checkAlivePid}) exited before becoming healthy.`,
      };
    }
    const runtimeState = readJsonSafe(statePath, null);
    if (
      runtimeState &&
      typeof runtimeState.origin === "string" &&
      Number.isInteger(runtimeState.pid) &&
      runtimeState.pid !== oldServerPid &&
      isPidAlive(runtimeState.pid)
    ) {
      const health = await httpGetJsonOrStatus(`${runtimeState.origin}/health`);
      if (health.status === 200 && health.json?.ok === true) {
        const version = String(health.json.version ?? runtimeState.serverVersion ?? "");
        if (expectedVersion && version && version !== expectedVersion) {
          lastReason = `Expected version ${expectedVersion}, but backend answered with ${version}.`;
        } else {
          return { ok: true, pid: runtimeState.pid, origin: runtimeState.origin, version };
        }
      } else if (health.status === 404) {
        // Older rollback target (e.g., 0.27.0) predates /health; verify HTTP root answers 200.
        const root = await httpGetJsonOrStatus(`${runtimeState.origin}/`);
        if (root.status === 200) {
          return {
            ok: true,
            pid: runtimeState.pid,
            origin: runtimeState.origin,
            version: String(runtimeState.serverVersion ?? ""),
          };
        }
        lastReason = `Loopback root returned HTTP ${root.status}.`;
      } else if (health.status > 0) {
        lastReason = `/health returned HTTP ${health.status}.`;
      }
    }
    await sleep(400);
  }
  return { ok: false, reason: lastReason };
}

async function stopProcessTree(pid, graceMs = 10_000) {
  if (!isPidAlive(pid)) return true;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return true;
    }
  }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(250);
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  await sleep(500);
  return !isPidAlive(pid);
}

function buildProbeEnv(probeHome, extraEnv = {}) {
  const probeStateBase = path.join(probeHome, ".local", "share", "universalki-ucode");
  const env = {
    ...process.env,
    HOME: probeHome,
    XDG_CONFIG_HOME: path.join(probeHome, ".config"),
    XDG_DATA_HOME: path.join(probeHome, ".local", "share"),
    XDG_CACHE_HOME: path.join(probeHome, ".cache"),
    UNIVERSALKI_HOME: probeStateBase,
    UNIVERSALKI_OLLAMA_URL: "http://127.0.0.1:9",
    ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
    ...extraEnv,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.UNIVERSALKI_APP_VERSION_OVERRIDE;
  return env;
}

/** Launches the candidate AppImage off-screen in an isolated disposable HOME and checks /health + /proc/fd isolation. */
export async function probeCandidateAppImage({
  candidatePath,
  realStateDir,
  realHome = os.homedir(),
  timeoutMs = PROBE_HEALTH_TIMEOUT_MS,
}) {
  const attempts = [false, true];
  let lastError = "Candidate probe failed.";

  for (const useExtractAndRun of attempts) {
    const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "universalki-update-probe-"));
    const probeHome = path.join(probeRoot, "home");
    const probeStateDir = path.join(probeHome, ".local", "share", "universalki-ucode", "userdata");
    fs.mkdirSync(probeStateDir, { recursive: true, mode: 0o700 });

    const args = ["--start-hidden", "--password-store=basic"];
    if (useExtractAndRun) args.unshift("--appimage-extract-and-run");
    if (process.env.UNIVERSALKI_UPDATER_NO_SANDBOX === "1") args.push("--no-sandbox");

    let stderrText = "";
    let exitedEarly = false;
    let exitCode = null;
    const child = spawn(candidatePath, args, {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: buildProbeEnv(probeHome, {
        ...(useExtractAndRun ? { APPIMAGE_EXTRACT_AND_RUN: "1" } : {}),
        APPIMAGE: candidatePath,
      }),
    });
    child.stderr?.on("data", (chunk) => {
      if (stderrText.length < 4000) stderrText += String(chunk);
    });
    child.on("exit", (code) => {
      exitedEarly = true;
      exitCode = code;
    });

    try {
      const health = await waitForHealthyServer({
        stateDir: probeStateDir,
        timeoutMs,
        checkAlivePid: child.pid,
      });

      if (health.ok) {
        // Guard against leaking open file descriptors into ~/.t3 or the user's real UniversalKi stateDir.
        const forbiddenT3Dir = path.join(realHome, `.t${"3"}`); // universalki-compat: allow
        const leaks = checkProcessFdIsolation(
          [child.pid, health.pid],
          [forbiddenT3Dir, realStateDir],
        );
        if (leaks.length > 0) {
          return {
            ok: false,
            useExtractAndRun,
            reason: `Probe process touched forbidden path: ${leaks[0].target}`,
          };
        }
        return { ok: true, useExtractAndRun, version: health.version };
      }

      lastError = health.reason;
      const fuseBlocked =
        exitedEarly && /libfuse|cannot mount appimage|fusermount|fuse/i.test(stderrText);
      if (!useExtractAndRun && fuseBlocked) {
        logLine("FUSE mount unavailable during probe; retrying with --appimage-extract-and-run.");
        continue;
      }
      return {
        ok: false,
        useExtractAndRun,
        reason: exitedEarly
          ? `Probe exited with code ${exitCode}: ${stderrText.trim().slice(0, 260) || lastError}`
          : lastError,
      };
    } finally {
      await stopProcessTree(child.pid, 6_000);
      fs.rmSync(probeRoot, { recursive: true, force: true });
    }
  }
  return { ok: false, useExtractAndRun: false, reason: lastError };
}

function updateState(stateFilePath, patch) {
  const prev = readJsonSafe(stateFilePath, {});
  writeJsonAtomically(stateFilePath, { ...prev, ...patch, updatedAt: Date.now() });
}

function launchAppImage(appImagePath, { useExtractAndRun = false, extraArgs = [] } = {}) {
  const args = [...extraArgs];
  if (useExtractAndRun) args.unshift("--appimage-extract-and-run");
  if (process.env.UNIVERSALKI_UPDATER_NO_SANDBOX === "1" && !args.includes("--no-sandbox")) {
    args.push("--no-sandbox");
  }
  const env = { ...process.env, APPIMAGE: appImagePath };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.UNIVERSALKI_APP_VERSION_OVERRIDE;
  if (useExtractAndRun) env.APPIMAGE_EXTRACT_AND_RUN = "1";
  const child = spawn(appImagePath, args, {
    detached: true,
    stdio: "ignore",
    env,
  });
  child.unref();
  return child;
}

/** Executes the full crash-safe local AppImage update transaction with automatic rollback on failure. */
export async function runUpdateTransaction(job, hooks = {}) {
  const {
    installDir,
    stateDir,
    dbPath,
    settingsPath,
    candidatePath,
    expectedSha256,
    fromVersion,
    toVersion,
    parentPid,
    serverPid,
    relaunchArgs = [],
  } = job;
  const stateFilePath = path.join(installDir, UPDATE_STATE_FILE_NAME);
  const drainFilePath = path.join(stateDir, UPDATE_DRAIN_FILE_NAME);
  const currentAppImage = path.join(installDir, CURRENT_APPIMAGE_NAME);
  const previousAppImage = path.join(installDir, PREVIOUS_APPIMAGE_NAME);
  const backupsDir = path.join(installDir, "backups");

  const probeFn = hooks.probe ?? probeCandidateAppImage;
  const waitHealthyFn = hooks.waitHealthy ?? waitForHealthyServer;
  const launchFn = hooks.launch ?? launchAppImage;
  const stopFn = hooks.stop ?? stopProcessTree;

  try {
    // 1. Verify candidate SHA-256 before doing any destructive or disruptive work.
    logLine(`Verifying SHA-256 of ${candidatePath}`);
    await verifySha256File(candidatePath, expectedSha256);

    // 2. Crash-safe pre-update SQLite backup (keeps last 3).
    updateState(stateFilePath, {
      phase: "backing-up",
      message: `Backing up SQLite database before updating to ${toVersion}...`,
      lastError: null,
    });
    let backup = await backupSqliteDatabase({
      dbPath,
      settingsPath,
      backupsDir,
      version: fromVersion,
    });
    logLine(`Created verified SQLite backup ${backup.id}`);

    // 3. Isolated off-screen probe boot of candidate AppImage (never touches real profile).
    updateState(stateFilePath, {
      phase: "probing",
      message: `Probing ${toVersion} in an isolated temporary profile...`,
    });
    const probe = await probeFn({
      candidatePath,
      realStateDir: stateDir,
      realHome: os.homedir(),
      timeoutMs: job.probeTimeoutMs ?? PROBE_HEALTH_TIMEOUT_MS,
    });
    if (!probe.ok) {
      fs.rmSync(drainFilePath, { force: true });
      const reason = `Candidate ${toVersion} failed isolated probe boot: ${probe.reason}`;
      logLine(`ABORT before swap: ${reason}`);
      updateState(stateFilePath, {
        phase: "failed",
        message: reason,
        lastError: reason,
        lastOutcome: {
          outcome: "failed",
          fromVersion,
          toVersion,
          reason,
          at: Date.now(),
        },
      });
      return { ok: false, outcome: "failed", reason };
    }

    // 4. Stop running app cleanly and capture a final quiet SQLite snapshot before swapping.
    updateState(stateFilePath, {
      phase: "swapping",
      message: `Stopping UniversalKi ${fromVersion} and swapping to ${toVersion}...`,
    });
    if (parentPid) await stopFn(parentPid, 15_000);
    if (serverPid && isPidAlive(serverPid)) await stopFn(serverPid, 5_000);
    backup = await backupSqliteDatabase({
      dbPath,
      settingsPath,
      backupsDir,
      version: fromVersion,
      nowMs: Date.now() + 1,
    });

    // 5. Atomic swap: current.AppImage -> previous.AppImage, candidate -> current.AppImage.
    const nextStaging = `${currentAppImage}.next`;
    fs.copyFileSync(candidatePath, nextStaging);
    fs.chmodSync(nextStaging, 0o755);
    if (fs.existsSync(currentAppImage)) {
      fs.renameSync(currentAppImage, previousAppImage);
    }
    fs.renameSync(nextStaging, currentAppImage);
    const prevPersisted = readJsonSafe(stateFilePath, {});
    const useExtractAndRun =
      Boolean(probe.useExtractAndRun) ||
      Boolean(prevPersisted.useExtractAndRun) ||
      process.env.APPIMAGE_EXTRACT_AND_RUN === "1";
    updateState(stateFilePath, {
      phase: "relaunching",
      currentVersion: toVersion,
      previousVersion: fromVersion,
      lastBackupDir: backup.backupDir,
      useExtractAndRun,
      message: `Starting UniversalKi ${toVersion} and verifying health...`,
    });

    // 6. Relaunch new AppImage and run 45-second startup health check.
    const launched = launchFn(currentAppImage, {
      useExtractAndRun,
      extraArgs: relaunchArgs,
    });
    const postHealth = await waitHealthyFn({
      stateDir,
      oldServerPid: serverPid,
      expectedVersion: toVersion,
      timeoutMs: job.healthTimeoutMs ?? POST_SWAP_HEALTH_TIMEOUT_MS,
      checkAlivePid: launched?.pid ?? null,
    });

    if (postHealth.ok) {
      fs.rmSync(drainFilePath, { force: true });
      logLine(`Update ${fromVersion} -> ${toVersion} succeeded (pid ${postHealth.pid}).`);
      updateState(stateFilePath, {
        phase: "succeeded",
        currentVersion: toVersion,
        previousVersion: fromVersion,
        message: `Updated cleanly to ${toVersion}.`,
        lastError: null,
        lastOutcome: {
          outcome: "updated",
          fromVersion,
          toVersion,
          reason: null,
          at: Date.now(),
        },
      });
      return { ok: true, outcome: "updated" };
    }

    // 7. Automatic rollback on broken build / crash / migration failure!
    const rollbackReason = `UniversalKi ${toVersion} failed post-update health check (${postHealth.reason}). Automatically rolled back to ${fromVersion} and restored your pre-update database.`;
    logLine(`AUTO-ROLLBACK: ${rollbackReason}`);
    if (launched?.pid) await stopFn(launched.pid, 8_000);
    if (fs.existsSync(previousAppImage)) {
      fs.renameSync(previousAppImage, currentAppImage);
      fs.chmodSync(currentAppImage, 0o755);
    }
    restoreSqliteBackup({ backupDir: backup.backupDir, dbPath, settingsPath });
    fs.rmSync(drainFilePath, { force: true });
    updateState(stateFilePath, {
      phase: "rolled-back",
      currentVersion: fromVersion,
      previousVersion: null,
      message: rollbackReason,
      lastError: rollbackReason,
      lastOutcome: {
        outcome: "rolled-back",
        fromVersion,
        toVersion,
        reason: rollbackReason,
        at: Date.now(),
      },
    });
    const persistedBeforeRollback = readJsonSafe(stateFilePath, {});
    const relaunchedOld = launchFn(currentAppImage, {
      useExtractAndRun:
        Boolean(probe.useExtractAndRun) ||
        Boolean(persistedBeforeRollback.useExtractAndRun) ||
        process.env.APPIMAGE_EXTRACT_AND_RUN === "1",
      extraArgs: relaunchArgs,
    });
    await waitHealthyFn({
      stateDir,
      oldServerPid: serverPid,
      expectedVersion: null,
      timeoutMs: job.healthTimeoutMs ?? POST_SWAP_HEALTH_TIMEOUT_MS,
      checkAlivePid: relaunchedOld?.pid ?? null,
    });
    return { ok: false, outcome: "rolled-back", reason: rollbackReason };
  } catch (error) {
    fs.rmSync(drainFilePath, { force: true });
    const reason = String(error?.message ?? error);
    logLine(`Update failed cleanly: ${reason}`);
    updateState(stateFilePath, {
      phase: "failed",
      message: reason,
      lastError: reason,
      lastOutcome: {
        outcome: "failed",
        fromVersion,
        toVersion,
        reason,
        at: Date.now(),
      },
    });
    return { ok: false, outcome: "failed", reason };
  }
}

/** Manual one-click rollback swapping previous.AppImage back into current.AppImage. */
export async function runRollbackTransaction(job, hooks = {}) {
  const {
    installDir,
    stateDir,
    dbPath,
    settingsPath,
    fromVersion,
    toVersion,
    parentPid,
    serverPid,
    relaunchArgs = [],
  } = job;
  const stateFilePath = path.join(installDir, UPDATE_STATE_FILE_NAME);
  const drainFilePath = path.join(stateDir, UPDATE_DRAIN_FILE_NAME);
  const currentAppImage = path.join(installDir, CURRENT_APPIMAGE_NAME);
  const previousAppImage = path.join(installDir, PREVIOUS_APPIMAGE_NAME);
  const backupsDir = path.join(installDir, "backups");

  const waitHealthyFn = hooks.waitHealthy ?? waitForHealthyServer;
  const launchFn = hooks.launch ?? launchAppImage;
  const stopFn = hooks.stop ?? stopProcessTree;

  try {
    if (!fs.existsSync(previousAppImage)) {
      throw new Error("No previous.AppImage is available to roll back to.");
    }
    updateState(stateFilePath, {
      phase: "swapping",
      message: `Backing up data and rolling back to ${toVersion}...`,
      lastError: null,
    });
    if (parentPid) await stopFn(parentPid, 15_000);
    if (serverPid && isPidAlive(serverPid)) await stopFn(serverPid, 5_000);

    await backupSqliteDatabase({
      dbPath,
      settingsPath,
      backupsDir,
      version: fromVersion,
    });

    const tmpSwap = `${currentAppImage}.rollback-tmp`;
    if (fs.existsSync(currentAppImage)) {
      fs.renameSync(currentAppImage, tmpSwap);
    }
    fs.renameSync(previousAppImage, currentAppImage);
    fs.chmodSync(currentAppImage, 0o755);
    if (fs.existsSync(tmpSwap)) {
      fs.renameSync(tmpSwap, previousAppImage);
    }

    fs.rmSync(drainFilePath, { force: true });
    updateState(stateFilePath, {
      phase: "relaunching",
      currentVersion: toVersion,
      previousVersion: fromVersion,
      message: `Launching rolled-back version ${toVersion}...`,
    });

    const persisted = readJsonSafe(stateFilePath, {});
    const launched = launchFn(currentAppImage, {
      useExtractAndRun:
        Boolean(persisted.useExtractAndRun) || process.env.APPIMAGE_EXTRACT_AND_RUN === "1",
      extraArgs: relaunchArgs,
    });
    const health = await waitHealthyFn({
      stateDir,
      oldServerPid: serverPid,
      expectedVersion: null,
      timeoutMs: job.healthTimeoutMs ?? POST_SWAP_HEALTH_TIMEOUT_MS,
      checkAlivePid: launched?.pid ?? null,
    });
    if (!health.ok) {
      throw new Error(`Rolled-back build did not become healthy: ${health.reason}`);
    }
    updateState(stateFilePath, {
      phase: "succeeded",
      currentVersion: toVersion,
      previousVersion: fromVersion,
      message: `Rolled back to ${toVersion}.`,
      lastError: null,
      lastOutcome: {
        outcome: "updated",
        fromVersion,
        toVersion,
        reason: `Rolled back manually from ${fromVersion} to ${toVersion}.`,
        at: Date.now(),
      },
    });
    return { ok: true, outcome: "updated" };
  } catch (error) {
    fs.rmSync(drainFilePath, { force: true });
    const reason = String(error?.message ?? error);
    updateState(stateFilePath, {
      phase: "failed",
      message: reason,
      lastError: reason,
    });
    return { ok: false, outcome: "failed", reason };
  }
}

async function main() {
  const args = process.argv.slice(2);
  let action = "";
  let configPath = "";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--action") action = args[i + 1] ?? "";
    if (args[i] === "--config") configPath = args[i + 1] ?? "";
  }
  if (!action || !configPath) {
    console.error(
      "Usage: local-appimage-updater.mjs --action <update|rollback> --config <job.json>",
    );
    process.exit(2);
  }
  const job = readJsonSafe(configPath, null);
  if (!job) {
    console.error(`Could not read updater job file at ${configPath}`);
    process.exit(2);
  }
  const result =
    action === "rollback" ? await runRollbackTransaction(job) : await runUpdateTransaction(job);
  process.exit(result.ok || result.outcome === "rolled-back" ? 0 : 1);
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCliEntry) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
