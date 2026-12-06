/* Local-only Linux AppImage updater service: scans user-chosen local folder, verifies SHA256SUMS,
 * drains active runs, backs up SQLite, and spawns the detached crash-safe updater helper. */

// @effect-diagnostics-next-line nodeBuiltinImport:off -- Streaming SHA-256 & detached helper spawn surviving desktop quit.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Streaming SHA-256 digest of local AppImage files.
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Synchronous fd open for detached helper log and stream hashing.
import * as NodeFS from "node:fs";

import {
  UniversalError,
  UniversalUpdatesConfigureInput,
  UniversalUpdatesInstallHomeInput,
  UniversalUpdatesStartInput,
  type UniversalLocalUpdateStatus,
  type UniversalUpdateBackupSummary,
  type UniversalUpdateOutcome,
  type UniversalUpdatePhase,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { routineSpan } from "@t3tools/shared/observability";
import {
  CURRENT_APPIMAGE_NAME,
  DRAIN_LEASE_MS,
  isSafeLocalDirectoryPath,
  LOCAL_APP_DIR_NAME,
  LOCAL_DESKTOP_ENTRY_NAME,
  LOCAL_UPDATER_SCRIPT_NAME,
  parseAppImageVersion,
  parseSha256Sums,
  PREVIOUS_APPIMAGE_NAME,
  selectLatestReleaseCandidate,
  UPDATE_DRAIN_FILE_NAME,
  UPDATE_STATE_FILE_NAME,
  type LocalReleaseFileEntry,
} from "@t3tools/shared/universal/localUpdates";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as UniversalStore from "./UniversalStore.ts";
import {
  countActiveUniversalRuns,
  encodeDrainRecord,
  syncBootDrainFile,
  universalUpdateDrain,
} from "./UniversalUpdateDrain.ts";

const CONFIG_SETTING_ID = "local-update-config";
const SCAN_INTERVAL_MS = 60_000;
const IDLE_SCAN_INTERVAL_MS = 5 * 60_000;
const DRAIN_POLL_MS = 500;

const isUniversalError = Schema.is(UniversalError);
const decodeConfigure = Schema.decodeEffect(UniversalUpdatesConfigureInput);
const decodeInstallHome = Schema.decodeEffect(UniversalUpdatesInstallHomeInput);
const decodeStart = Schema.decodeEffect(UniversalUpdatesStartInput);

const PersistedUpdateState = Schema.Struct({
  phase: Schema.optional(Schema.String),
  message: Schema.optional(Schema.NullOr(Schema.String)),
  lastError: Schema.optional(Schema.NullOr(Schema.String)),
  currentVersion: Schema.optional(Schema.NullOr(Schema.String)),
  previousVersion: Schema.optional(Schema.NullOr(Schema.String)),
  lastOutcome: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        outcome: Schema.Literals(["updated", "rolled-back", "failed"]),
        fromVersion: Schema.String,
        toVersion: Schema.String,
        reason: Schema.NullOr(Schema.String),
        at: Schema.Number,
      }),
    ),
  ),
  outcomeDismissedAt: Schema.optional(Schema.NullOr(Schema.Number)),
  updatedAt: Schema.optional(Schema.Number),
});
type PersistedUpdateState = typeof PersistedUpdateState.Type;

const persistedStateJson = Schema.fromJsonString(PersistedUpdateState);
const decodePersistedState = Schema.decodeUnknownEffect(persistedStateJson);
const encodePersistedState = (state: PersistedUpdateState) =>
  Schema.encodeSync(persistedStateJson)(state);

const BackupMeta = Schema.Struct({
  version: Schema.String,
  createdAt: Schema.Number,
});
const decodeBackupMeta = Schema.decodeUnknownEffect(Schema.fromJsonString(BackupMeta));

const encodeJobJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

interface ActiveDrainState {
  readonly token: string;
  readonly action: "update" | "rollback";
  readonly targetVersion: string;
  readonly startedAt: number;
  readonly fiber: Fiber.Fiber<void, never>;
}

export interface UniversalLocalUpdaterHelper {
  readonly spawnDetached: (input: {
    readonly scriptPath: string;
    readonly action: "update" | "rollback";
    readonly jobPath: string;
    readonly logPath: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  }) => Effect.Effect<void, UniversalError>;
}

const computeSha256Hex = (filePath: string) =>
  Effect.callback<string, UniversalError>((resume) => {
    const hash = NodeCrypto.createHash("sha256");
    const stream = NodeFS.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", (cause) =>
      resume(
        Effect.fail(
          new UniversalError({
            category: "storage",
            operation: "hash-appimage",
            message: `Could not read ${filePath} to verify its checksum.`,
            cause,
          }),
        ),
      ),
    );
    stream.on("end", () => resume(Effect.succeed(hash.digest("hex"))));
    return Effect.sync(() => {
      stream.destroy();
    });
  });

const defaultHelperRunner: UniversalLocalUpdaterHelper = {
  spawnDetached: ({ scriptPath, action, jobPath, logPath, env: baseEnv }) =>
    Effect.try({
      try: () => {
        const logFd = NodeFS.openSync(logPath, "a", 0o600);
        try {
          // Prefer explicit node override if set, else reuse bundled Electron with ELECTRON_RUN_AS_NODE=1.
          const runnerBin = baseEnv.UNIVERSALKI_UPDATER_NODE?.trim() || process.execPath;
          const childEnv: NodeJS.ProcessEnv = {
            ...baseEnv,
            ELECTRON_RUN_AS_NODE: "1",
          };
          const child = NodeChildProcess.spawn(
            runnerBin,
            [scriptPath, "--action", action, "--config", jobPath],
            {
              detached: true,
              stdio: ["ignore", logFd, logFd],
              env: childEnv,
            },
          );
          child.unref();
        } finally {
          NodeFS.closeSync(logFd);
        }
      },
      catch: (cause) =>
        new UniversalError({
          category: "storage",
          operation: "spawn-updater",
          message: "Could not start the detached local updater helper.",
          cause,
        }),
    }),
};

export class UniversalLocalUpdater extends Context.Service<
  UniversalLocalUpdater,
  {
    readonly status: () => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
    readonly subscribe: () => Stream.Stream<UniversalLocalUpdateStatus, UniversalError>;
    readonly configure: (
      input: UniversalUpdatesConfigureInput,
    ) => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
    readonly installHome: (
      input: UniversalUpdatesInstallHomeInput,
    ) => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
    readonly start: (
      input: UniversalUpdatesStartInput,
    ) => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
    readonly cancel: () => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
    readonly rollback: () => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
    readonly dismissOutcome: () => Effect.Effect<UniversalLocalUpdateStatus, UniversalError>;
  }
>()("t3/universal/UniversalLocalUpdater") {}

const makeWith = Effect.fn("UniversalLocalUpdater.makeWith")(function* (
  helperRunner: UniversalLocalUpdaterHelper,
) {
  const config = yield* ServerConfig.ServerConfig;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scheduler = yield* Scheduler.Scheduler;
  const scope = yield* Effect.scope;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const env = yield* HostProcess.Environment;

  const supported = platform === "linux";
  const installDir =
    env.UNIVERSALKI_APP_DIR?.trim() || path.join(home, ".local", "share", LOCAL_APP_DIR_NAME);
  const applicationsDir = path.join(home, ".local", "share", "applications");
  const desktopEntryPath = path.join(applicationsDir, LOCAL_DESKTOP_ENTRY_NAME);
  const currentAppImagePath = path.join(installDir, CURRENT_APPIMAGE_NAME);
  const previousAppImagePath = path.join(installDir, PREVIOUS_APPIMAGE_NAME);
  const installedHelperPath = path.join(installDir, LOCAL_UPDATER_SCRIPT_NAME);
  const stateFilePath = path.join(installDir, UPDATE_STATE_FILE_NAME);
  const backupsDir = path.join(installDir, "backups");
  const currentVersion = env.UNIVERSALKI_APP_VERSION_OVERRIDE?.trim() || packageJson.version;

  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  const activeDrainRef = yield* Ref.make<ActiveDrainState | null>(null);
  const transientErrorRef = yield* Ref.make<string | null>(null);
  const lastScanRef = yield* Ref.make(0);
  const hasReleaseDirRef = yield* Ref.make<boolean | null>(null);
  const lastDigestRef = yield* Ref.make("");

  const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({ category: "storage", operation, message, cause });

  const invalid = (operation: string, message: string) =>
    new UniversalError({ category: "invalid-data", operation, message });

  const resolveBundledHelperPath = Effect.fn("UniversalLocalUpdater.resolveBundledHelperPath")(
    function* () {
      const candidates = [
        env.UNIVERSALKI_LOCAL_UPDATER_SCRIPT?.trim(),
        path.join(
          path.dirname(process.execPath),
          "resources",
          "local-updater",
          LOCAL_UPDATER_SCRIPT_NAME,
        ),
        path.resolve(config.cwd, "apps", "desktop", "scripts", LOCAL_UPDATER_SCRIPT_NAME),
        installedHelperPath,
      ].filter((candidate): candidate is string => Boolean(candidate));
      for (const candidate of candidates) {
        if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
          return candidate;
        }
      }
      return yield* new UniversalError({
        category: "not-found",
        operation: "resolve-helper",
        message: `Local updater helper (${LOCAL_UPDATER_SCRIPT_NAME}) was not found.`,
      });
    },
  );

  const readReleaseDir = Effect.fn("UniversalLocalUpdater.readReleaseDir")(function* () {
    const record = yield* store.get("setting", CONFIG_SETTING_ID);
    const saved = record?.data["releaseDir"];
    return typeof saved === "string" && isSafeLocalDirectoryPath(saved) ? saved.trim() : null;
  });

  const readPersistedState = () =>
    fs.readFileString(stateFilePath).pipe(
      Effect.flatMap(decodePersistedState),
      Effect.orElseSucceed((): PersistedUpdateState => ({})),
    );

  const writePersistedState = (next: PersistedUpdateState) =>
    fs.makeDirectory(installDir, { recursive: true, mode: 0o700 }).pipe(
      Effect.andThen(
        fs.writeFileString(`${stateFilePath}.tmp`, `${encodePersistedState(next)}\n`, {
          mode: 0o600,
        }),
      ),
      Effect.andThen(fs.rename(`${stateFilePath}.tmp`, stateFilePath)),
    );

  const listBackups = Effect.fn("UniversalLocalUpdater.listBackups")(function* () {
    const exists = yield* fs.exists(backupsDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return [] as ReadonlyArray<UniversalUpdateBackupSummary>;
    const entries = yield* fs.readDirectory(backupsDir).pipe(Effect.orElseSucceed(() => []));
    const summaries: Array<UniversalUpdateBackupSummary> = [];
    for (const id of entries) {
      const dirPath = path.join(backupsDir, id);
      const metaPath = path.join(dirPath, "backup-meta.json");
      const meta = yield* fs.readFileString(metaPath).pipe(
        Effect.flatMap(decodeBackupMeta),
        Effect.orElseSucceed(() => null),
      );
      if (meta) {
        summaries.push({ id, version: meta.version, createdAt: meta.createdAt, path: dirPath });
      }
    }
    return summaries.sort((a, b) => b.createdAt - a.createdAt);
  });

  const scanReleaseDir = Effect.fn("UniversalLocalUpdater.scanReleaseDir")(function* (
    releaseDir: string | null,
  ) {
    if (!releaseDir) return { candidate: null, unverifiedReason: null };
    const exists = yield* fs.exists(releaseDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return {
        candidate: null,
        unverifiedReason: `Configured release folder does not exist: ${releaseDir}`,
      };
    }
    const names = yield* fs.readDirectory(releaseDir).pipe(Effect.orElseSucceed(() => []));
    const files: Array<LocalReleaseFileEntry> = [];
    for (const fileName of names) {
      if (!fileName.endsWith(".AppImage")) continue;
      const filePath = path.join(releaseDir, fileName);
      const info = yield* fs.stat(filePath).pipe(Effect.orElseSucceed(() => null));
      if (!info || info.type !== "File") continue;
      files.push({ fileName, filePath, sizeBytes: Number(info.size) });
    }
    const sumsText = yield* fs
      .readFileString(path.join(releaseDir, "SHA256SUMS"))
      .pipe(Effect.orElseSucceed(() => ""));
    const sha256Map = parseSha256Sums(sumsText);
    return selectLatestReleaseCandidate(files, sha256Map, currentVersion);
  });

  const syncDrain = () =>
    syncBootDrainFile(config.stateDir).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const status = Effect.fn("UniversalLocalUpdater.status")(
    function* () {
      yield* syncDrain();
      const now = yield* Clock.currentTimeMillis;
      const releaseDir = yield* readReleaseDir();
      const [
        installedAppImage,
        canRollback,
        desktopEntryInstalled,
        persisted,
        backups,
        scan,
        activeRuns,
        activeDrain,
        transientError,
      ] = yield* Effect.all([
        fs.exists(currentAppImagePath).pipe(Effect.orElseSucceed(() => false)),
        fs.exists(previousAppImagePath).pipe(Effect.orElseSucceed(() => false)),
        fs.exists(desktopEntryPath).pipe(Effect.orElseSucceed(() => false)),
        readPersistedState(),
        listBackups(),
        scanReleaseDir(releaseDir),
        countActiveUniversalRuns(sql),
        Ref.get(activeDrainRef),
        Ref.get(transientErrorRef),
      ]);

      const envAppImage = env.APPIMAGE?.trim() ?? "";
      const runningFromLocalAppImage =
        envAppImage.length > 0 && path.resolve(envAppImage) === path.resolve(currentAppImagePath);

      const rawOutcome = persisted.lastOutcome ?? null;
      const outcomeDismissed =
        rawOutcome !== null &&
        persisted.outcomeDismissedAt !== null &&
        persisted.outcomeDismissedAt !== undefined &&
        persisted.outcomeDismissedAt >= rawOutcome.at;
      const lastOutcome: UniversalUpdateOutcome | null = outcomeDismissed ? null : rawOutcome;

      const draining = activeDrain !== null || universalUpdateDrain.isDraining(now);
      const helperPhase = persisted.phase;
      let phase: UniversalUpdatePhase = "idle";
      let message: string | null = null;
      if (activeDrain !== null) {
        phase = "draining";
        message =
          activeRuns > 0
            ? `Waiting for ${activeRuns} active ${activeRuns === 1 ? "run" : "runs"} to finish before ${activeDrain.action === "rollback" ? "rolling back" : `updating to ${activeDrain.targetVersion}`}...`
            : `No active runs left. Starting ${activeDrain.action === "rollback" ? "rollback" : `update to ${activeDrain.targetVersion}`}...`;
      } else if (
        helperPhase === "backing-up" ||
        helperPhase === "probing" ||
        helperPhase === "swapping" ||
        helperPhase === "relaunching"
      ) {
        phase = helperPhase;
        message = persisted.message ?? null;
      } else if (lastOutcome?.outcome === "rolled-back") {
        phase = "rolled-back";
        message =
          lastOutcome.reason ??
          `Update to ${lastOutcome.toVersion} failed startup health checks and was automatically rolled back to ${lastOutcome.fromVersion}.`;
      } else if (scan.candidate !== null) {
        phase = "available";
        message = `Verified local update ${scan.candidate.version} is ready to install.`;
      } else if (transientError || persisted.lastError) {
        phase = "failed";
        message = transientError ?? persisted.lastError ?? null;
      } else if (lastOutcome?.outcome === "updated") {
        phase = "succeeded";
        message = `Updated cleanly from ${lastOutcome.fromVersion} to ${lastOutcome.toVersion}.`;
      }

      const snapshot = {
        supported,
        currentVersion,
        installDir,
        installedAppImage,
        runningFromLocalAppImage,
        previousVersion: persisted.previousVersion ?? null,
        canRollback,
        releaseDir,
        candidate: scan.candidate,
        unverifiedReason: scan.unverifiedReason,
        phase,
        draining,
        activeRuns,
        message,
        lastError: transientError ?? persisted.lastError ?? null,
        lastOutcome,
        backups: [...backups],
        desktopEntryInstalled,
      } satisfies UniversalLocalUpdateStatus;

      const digest = [
        snapshot.phase,
        snapshot.installedAppImage,
        snapshot.canRollback,
        snapshot.previousVersion ?? "",
        snapshot.releaseDir ?? "",
        snapshot.candidate?.version ?? "",
        snapshot.candidate?.sha256 ?? "",
        snapshot.unverifiedReason ?? "",
        snapshot.draining,
        snapshot.activeRuns,
        snapshot.backups.length,
        snapshot.lastError ?? "",
        snapshot.lastOutcome?.at ?? "",
      ].join("|");
      if (digest !== (yield* Ref.getAndSet(lastDigestRef, digest))) {
        yield* notifyChanged;
      }

      return snapshot;
    },
    Effect.mapError(asUniversalError("updates-status", "Could not read local update status.")),
  );

  const subscribe = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(status()),
          Stream.fromSubscription(subscription).pipe(
            Stream.mapEffect(() =>
              status().pipe(
                Effect.map((value): ReadonlyArray<UniversalLocalUpdateStatus> => [value]),
                Effect.orElseSucceed((): ReadonlyArray<UniversalLocalUpdateStatus> => []),
              ),
            ),
            Stream.flattenIterable,
          ),
        );
      }),
    );

  const configure = Effect.fn("UniversalLocalUpdater.configure")(
    function* (raw: UniversalUpdatesConfigureInput) {
      const input = yield* decodeConfigure(raw).pipe(
        Effect.mapError(() => invalid("updates-configure", "Release folder setting is invalid.")),
      );
      const trimmed = input.releaseDir === null ? null : input.releaseDir.trim() || null;
      if (trimmed !== null && !isSafeLocalDirectoryPath(trimmed)) {
        return yield* invalid(
          "updates-configure",
          "Enter a full local folder path starting with / (no .. segments).",
        );
      }
      const now = yield* Clock.currentTimeMillis;
      const existing = yield* store.get("setting", CONFIG_SETTING_ID);
      if (existing) {
        yield* store.update({
          kind: "setting",
          id: CONFIG_SETTING_ID,
          title: "Local update folder",
          data: { ...existing.data, releaseDir: trimmed },
          updatedAt: now,
        });
      } else {
        yield* store.save({
          kind: "setting",
          id: CONFIG_SETTING_ID,
          threadId: null,
          title: "Local update folder",
          data: { releaseDir: trimmed },
          createdAt: now,
          updatedAt: now,
        });
      }
      yield* Ref.set(hasReleaseDirRef, trimmed !== null);
      yield* Ref.set(transientErrorRef, null);
      yield* notifyChanged;
      return yield* status();
    },
    Effect.mapError(
      asUniversalError("updates-configure", "Could not save the local release folder."),
    ),
  );

  const installHome = Effect.fn("UniversalLocalUpdater.installHome")(
    function* (raw: UniversalUpdatesInstallHomeInput) {
      if (!supported) {
        return yield* new UniversalError({
          category: "unsupported",
          operation: "updates-install-home",
          message: "Local AppImage installation is only available on Linux.",
        });
      }
      const input = yield* decodeInstallHome(raw).pipe(
        Effect.mapError(() => invalid("updates-install-home", "Invalid install parameters.")),
      );
      const sourcePath = input.sourceAppImagePath?.trim() || env.APPIMAGE?.trim() || "";
      if (
        !sourcePath ||
        !isSafeLocalDirectoryPath(sourcePath) ||
        !sourcePath.endsWith(".AppImage")
      ) {
        return yield* invalid(
          "updates-install-home",
          "Launch UniversalKi from an AppImage or supply a local .AppImage file path to install into your home folder.",
        );
      }
      if (!(yield* fs.exists(sourcePath))) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "updates-install-home",
          message: `Source AppImage not found at ${sourcePath}.`,
        });
      }
      yield* fs.makeDirectory(installDir, { recursive: true, mode: 0o700 });
      if (path.resolve(sourcePath) !== path.resolve(currentAppImagePath)) {
        const tmpDest = `${currentAppImagePath}.install-tmp`;
        yield* fs.copyFile(sourcePath, tmpDest);
        yield* fs.chmod(tmpDest, 0o755);
        yield* fs.rename(tmpDest, currentAppImagePath);
      } else {
        yield* fs.chmod(currentAppImagePath, 0o755);
      }

      const helperSource = yield* resolveBundledHelperPath().pipe(Effect.orElseSucceed(() => null));
      if (helperSource && path.resolve(helperSource) !== path.resolve(installedHelperPath)) {
        yield* fs.copyFile(helperSource, installedHelperPath);
        yield* fs.chmod(installedHelperPath, 0o700);
      }

      yield* fs.makeDirectory(applicationsDir, { recursive: true, mode: 0o755 });
      const desktopEntry = [
        "[Desktop Entry]",
        "Type=Application",
        "Name=UniversalKi (Local AppImage)",
        "Comment=UniversalKi Chat, Build, and Bots installed in your home folder",
        `Exec="${currentAppImagePath}" %U`,
        "Icon=universalki",
        "Terminal=false",
        "Categories=Development;",
        "StartupWMClass=com.universalki.UCode",
        "MimeType=x-scheme-handler/universal;x-scheme-handler/universal-dev;",
        "",
      ].join("\n");
      yield* fs.writeFileString(desktopEntryPath, desktopEntry, { mode: 0o644 });

      const previousState = yield* readPersistedState();
      yield* writePersistedState({
        ...previousState,
        currentVersion: parseAppImageVersion(path.basename(sourcePath)) ?? currentVersion,
        updatedAt: yield* Clock.currentTimeMillis,
      });
      yield* Ref.set(transientErrorRef, null);
      yield* notifyChanged;
      return yield* status();
    },
    Effect.mapError(
      asUniversalError(
        "updates-install-home",
        "Could not install the AppImage into your home folder.",
      ),
    ),
  );

  const launchHelperAfterDrain = Effect.fn("UniversalLocalUpdater.launchHelperAfterDrain")(
    function* (params: {
      readonly token: string;
      readonly action: "update" | "rollback";
      readonly targetVersion: string;
      readonly candidatePath?: string;
      readonly expectedSha256?: string;
    }) {
      const deadline = (yield* Clock.currentTimeMillis) + DRAIN_LEASE_MS;
      while ((yield* Clock.currentTimeMillis) < deadline) {
        const active = yield* countActiveUniversalRuns(sql);
        yield* notifyChanged;
        if (active === 0) break;
        yield* Effect.sleep(Duration.millis(DRAIN_POLL_MS));
      }

      const stillActive = yield* countActiveUniversalRuns(sql);
      if (stillActive > 0) {
        universalUpdateDrain.reopen(params.token);
        yield* Ref.set(activeDrainRef, null);
        yield* Ref.set(
          transientErrorRef,
          `Timed out waiting for ${stillActive} active run(s) to finish. Update cancelled safely.`,
        );
        yield* notifyChanged;
        return;
      }

      const helperSource = yield* resolveBundledHelperPath();
      yield* fs.makeDirectory(installDir, { recursive: true, mode: 0o700 });
      if (path.resolve(helperSource) !== path.resolve(installedHelperPath)) {
        yield* fs.copyFile(helperSource, installedHelperPath);
        yield* fs.chmod(installedHelperPath, 0o700);
      }

      const now = yield* Clock.currentTimeMillis;
      const bootToken = `boot:${params.token}`;
      yield* fs.writeFileString(
        path.join(config.stateDir, UPDATE_DRAIN_FILE_NAME),
        encodeDrainRecord({ token: bootToken, blockOnBoot: true, writtenAt: now }),
        { mode: 0o600 },
      );
      // Hand the in-memory drain lease over to bootToken so clearing update-drain.json on a probe abort reopens immediately.
      universalUpdateDrain.reopen(params.token);
      universalUpdateDrain.close(bootToken, now, DRAIN_LEASE_MS);

      const jobPath = path.join(installDir, "update-job.json");
      const logPath = path.join(installDir, "updater.log");
      const job = {
        action: params.action,
        token: bootToken,
        fromVersion: currentVersion,
        toVersion: params.targetVersion,
        installDir,
        stateDir: config.stateDir,
        dbPath: config.dbPath,
        settingsPath: config.settingsPath,
        parentPid: process.ppid > 1 ? process.ppid : null,
        serverPid: process.pid,
        ...(params.candidatePath ? { candidatePath: params.candidatePath } : {}),
        ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
        relaunchArgs: env.UNIVERSALKI_RELAUNCH_ARGS
          ? env.UNIVERSALKI_RELAUNCH_ARGS.split(" ").filter(Boolean)
          : [],
        createdAt: now,
      };
      yield* fs.writeFileString(jobPath, `${encodeJobJson(job)}\n`, { mode: 0o600 });

      yield* writePersistedState({
        ...(yield* readPersistedState()),
        phase: "backing-up",
        message:
          params.action === "rollback"
            ? `Preparing rollback to ${params.targetVersion}...`
            : `Backing up data and probing ${params.targetVersion}...`,
        lastError: null,
        updatedAt: now,
      });
      yield* Ref.set(activeDrainRef, null);
      yield* notifyChanged;

      yield* helperRunner.spawnDetached({
        scriptPath: installedHelperPath,
        action: params.action,
        jobPath,
        logPath,
        env,
      });
    },
  );

  const start = Effect.fn("UniversalLocalUpdater.start")(
    function* (raw: UniversalUpdatesStartInput) {
      if (!supported) {
        return yield* new UniversalError({
          category: "unsupported",
          operation: "updates-start",
          message: "Safe local AppImage updates are only supported on Linux.",
        });
      }
      const input = yield* decodeStart(raw).pipe(
        Effect.mapError(() => invalid("updates-start", "Invalid update start parameters.")),
      );
      if ((yield* Ref.get(activeDrainRef)) !== null) {
        return yield* status();
      }
      yield* syncDrain();
      const releaseDir = yield* readReleaseDir();
      const scan = yield* scanReleaseDir(releaseDir);
      const candidate = scan.candidate;
      if (!candidate) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "updates-start",
          message:
            scan.unverifiedReason ??
            "No verified newer AppImage was found in your configured local release folder.",
        });
      }
      if (
        input.candidatePath &&
        path.resolve(input.candidatePath) !== path.resolve(candidate.filePath)
      ) {
        return yield* invalid(
          "updates-start",
          "Requested candidate does not match the verified candidate in your release folder.",
        );
      }

      // Verify the real SHA-256 digest of the candidate AppImage before entering drain!
      const actualSha256 = yield* computeSha256Hex(candidate.filePath);
      if (actualSha256 !== candidate.sha256) {
        const mismatchMsg = `Checksum mismatch for ${candidate.fileName}: SHA256SUMS expects ${candidate.sha256.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}.... Update refused.`;
        yield* Ref.set(transientErrorRef, mismatchMsg);
        yield* notifyChanged;
        return yield* invalid("updates-start", mismatchMsg);
      }

      if (!(yield* fs.exists(currentAppImagePath))) {
        // Ensure current.AppImage exists before swapping if launched directly from another AppImage.
        const activeAppImage = env.APPIMAGE?.trim();
        if (activeAppImage && (yield* fs.exists(activeAppImage))) {
          yield* installHome({ sourceAppImagePath: activeAppImage });
        } else {
          return yield* new UniversalError({
            category: "not-found",
            operation: "updates-start",
            message: `Install UniversalKi to ${installDir} first so rollback can preserve your current AppImage.`,
          });
        }
      }

      const now = yield* Clock.currentTimeMillis;
      const token = `update-${now}`;
      if (!universalUpdateDrain.close(token, now, DRAIN_LEASE_MS)) {
        return yield* new UniversalError({
          category: "pending",
          operation: "updates-start",
          message: "Another update is already draining active work.",
        });
      }

      yield* Ref.set(transientErrorRef, null);
      const fiber = yield* launchHelperAfterDrain({
        token,
        action: "update",
        targetVersion: candidate.version,
        candidatePath: candidate.filePath,
        expectedSha256: candidate.sha256,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            universalUpdateDrain.reopen(token);
            universalUpdateDrain.reopen(`boot:${token}`);
            yield* Ref.set(activeDrainRef, null);
            yield* Ref.set(transientErrorRef, `Update could not start: ${String(cause)}`);
            yield* notifyChanged;
          }),
        ),
        Effect.forkIn(scope),
      );
      yield* Ref.set(activeDrainRef, {
        token,
        action: "update" as const,
        targetVersion: candidate.version,
        startedAt: now,
        fiber,
      });
      yield* notifyChanged;
      return yield* status();
    },
    Effect.mapError(asUniversalError("updates-start", "Could not start the safe local update.")),
  );

  const cancel = Effect.fn("UniversalLocalUpdater.cancel")(
    function* () {
      const active = yield* Ref.getAndSet(activeDrainRef, null);
      if (active) {
        yield* Fiber.interrupt(active.fiber).pipe(Effect.ignore);
        universalUpdateDrain.reopen(active.token);
      }
      yield* fs
        .remove(path.join(config.stateDir, UPDATE_DRAIN_FILE_NAME), { force: true })
        .pipe(Effect.ignore);
      yield* Ref.set(transientErrorRef, null);
      yield* notifyChanged;
      return yield* status();
    },
    Effect.mapError(asUniversalError("updates-cancel", "Could not cancel the update.")),
  );

  const rollback = Effect.fn("UniversalLocalUpdater.rollback")(
    function* () {
      if (!supported) {
        return yield* new UniversalError({
          category: "unsupported",
          operation: "updates-rollback",
          message: "Local AppImage rollback is only supported on Linux.",
        });
      }
      if ((yield* Ref.get(activeDrainRef)) !== null) {
        return yield* status();
      }
      yield* syncDrain();
      if (!(yield* fs.exists(previousAppImagePath))) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "updates-rollback",
          message: "No previous AppImage is stored for rollback.",
        });
      }
      const persisted = yield* readPersistedState();
      const targetVersion = persisted.previousVersion ?? "previous";
      const now = yield* Clock.currentTimeMillis;
      const token = `rollback-${now}`;
      if (!universalUpdateDrain.close(token, now, DRAIN_LEASE_MS)) {
        return yield* new UniversalError({
          category: "pending",
          operation: "updates-rollback",
          message: "Another update or rollback is already draining active work.",
        });
      }
      yield* Ref.set(transientErrorRef, null);
      const fiber = yield* launchHelperAfterDrain({
        token,
        action: "rollback",
        targetVersion,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            universalUpdateDrain.reopen(token);
            universalUpdateDrain.reopen(`boot:${token}`);
            yield* Ref.set(activeDrainRef, null);
            yield* Ref.set(transientErrorRef, `Rollback could not start: ${String(cause)}`);
            yield* notifyChanged;
          }),
        ),
        Effect.forkIn(scope),
      );
      yield* Ref.set(activeDrainRef, {
        token,
        action: "rollback" as const,
        targetVersion,
        startedAt: now,
        fiber,
      });
      yield* notifyChanged;
      return yield* status();
    },
    Effect.mapError(
      asUniversalError("updates-rollback", "Could not start rolling back to the previous version."),
    ),
  );

  const dismissOutcome = Effect.fn("UniversalLocalUpdater.dismissOutcome")(
    function* () {
      const persisted = yield* readPersistedState();
      const now = yield* Clock.currentTimeMillis;
      yield* writePersistedState({
        ...persisted,
        phase: "idle",
        lastError: null,
        outcomeDismissedAt: now,
        updatedAt: now,
      });
      yield* Ref.set(transientErrorRef, null);
      yield* notifyChanged;
      return yield* status();
    },
    Effect.mapError(
      asUniversalError("updates-dismiss-outcome", "Could not dismiss the update notice."),
    ),
  );

  // Periodically scan the configured local release folder (zero network traffic) and sync boot drain.
  if (supported) {
    yield* scheduler.register(
      "universal-local-updates",
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const activeToken = universalUpdateDrain.activeToken(now);
        if (activeToken !== null && activeToken.startsWith("boot:")) {
          yield* syncDrain();
        }
        const hasReleaseDir = yield* Ref.get(hasReleaseDirRef);
        const intervalMs = hasReleaseDir === false ? IDLE_SCAN_INTERVAL_MS : SCAN_INTERVAL_MS;
        if (now - (yield* Ref.get(lastScanRef)) < intervalMs) return;
        yield* Ref.set(lastScanRef, now);
        const snapshot = yield* status().pipe(
          Effect.annotateSpans(routineSpan),
          Effect.orElseSucceed(() => null),
        );
        if (snapshot !== null) {
          yield* Ref.set(hasReleaseDirRef, snapshot.releaseDir !== null);
        }
      }),
    );
  }

  return UniversalLocalUpdater.of({
    status,
    subscribe,
    configure,
    installHome,
    start,
    cancel,
    rollback,
    dismissOutcome,
  });
});

export const layerWithHelper = (helperRunner: UniversalLocalUpdaterHelper) =>
  Layer.effect(UniversalLocalUpdater, makeWith(helperRunner));

export const layer = layerWithHelper(defaultHelperRunner);
