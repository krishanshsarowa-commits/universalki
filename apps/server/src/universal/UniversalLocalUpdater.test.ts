// @effect-diagnostics-next-line nodeBuiltinImport:off -- Compute test SHA-256 fixture hashes.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CURRENT_APPIMAGE_NAME,
  LOCAL_DESKTOP_ENTRY_NAME,
  PREVIOUS_APPIMAGE_NAME,
  UPDATE_DRAIN_FILE_NAME,
  UPDATE_STATE_FILE_NAME,
} from "@t3tools/shared/universal/localUpdates";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as UniversalLocalUpdater from "./UniversalLocalUpdater.ts";
import * as UniversalStore from "./UniversalStore.ts";
import { universalUpdateDrain } from "./UniversalUpdateDrain.ts";

const sha256Of = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

interface SpawnedCall {
  readonly scriptPath: string;
  readonly action: "update" | "rollback";
  readonly jobPath: string;
  readonly logPath: string;
}

const makeTestLayer = (input: {
  readonly home: string;
  readonly installDir: string;
  readonly helperPath: string;
  readonly currentVersion: string;
  readonly spawns: Array<SpawnedCall>;
}) => {
  const hostLayer = Layer.mergeAll(
    Layer.succeed(HostProcess.Platform, "linux"),
    Layer.succeed(HostProcess.HomeDirectory, input.home),
    Layer.succeed(HostProcess.Environment, {
      HOME: input.home,
      UNIVERSALKI_APP_DIR: input.installDir,
      UNIVERSALKI_LOCAL_UPDATER_SCRIPT: input.helperPath,
      UNIVERSALKI_APP_VERSION_OVERRIDE: input.currentVersion,
    }),
  );
  const helperRunner: UniversalLocalUpdater.UniversalLocalUpdaterHelper = {
    spawnDetached: (call) =>
      Effect.sync(() => {
        input.spawns.push(call);
      }),
  };
  const base = Layer.mergeAll(
    Sqlite.layerMemory,
    ServerConfig.ServerConfig.layerTest("/disposable", { prefix: "universal-updater-" }),
    Layer.mock(Scheduler.Scheduler)({
      register: () => Effect.void,
    }),
    hostLayer,
  ).pipe(Layer.provideMerge(NodeServices.layer));

  const store = UniversalStore.layer.pipe(Layer.provideMerge(base));
  return UniversalLocalUpdater.layerWithHelper(helperRunner).pipe(Layer.provideMerge(store));
};

describe("UniversalLocalUpdater", () => {
  it.live(
    "installs AppImage to home folder, rejects bad SHA256SUMS, drains active runs, supports cancel, and spawns detached helper",
    () =>
      Effect.gen(function* () {
        universalUpdateDrain.clearAll();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "uki-updater-test-" });
        const home = path.join(tmp, "home");
        const installDir = path.join(home, ".local", "share", "universalki-app");
        const releaseDir = path.join(tmp, "releases");
        const helperPath = path.join(tmp, "local-appimage-updater.mjs");
        const currentSource = path.join(tmp, "UniversalKi-0.28.0-x86_64.AppImage");
        const spawns: Array<SpawnedCall> = [];

        yield* fs.makeDirectory(home, { recursive: true });
        yield* fs.makeDirectory(releaseDir, { recursive: true });
        yield* fs.writeFileString(helperPath, "// stub updater helper\n");
        yield* fs.writeFileString(currentSource, "fake-current-appimage-0.28.0");

        const layer = makeTestLayer({
          home,
          installDir,
          helperPath,
          currentVersion: "0.28.0",
          spawns,
        });

        yield* Effect.gen(function* () {
          const updater = yield* UniversalLocalUpdater.UniversalLocalUpdater;
          const sql = yield* SqlClient.SqlClient;

          // 1. Rejects unsafe relative or traversal paths.
          const badCfg = yield* Effect.result(updater.configure({ releaseDir: "../etc" }));
          assert.equal(badCfg._tag, "Failure");

          // 2. Installs current AppImage to home folder & creates desktop entry.
          const installed = yield* updater.installHome({ sourceAppImagePath: currentSource });
          assert.equal(installed.installedAppImage, true);
          assert.equal(installed.desktopEntryInstalled, true);
          const desktopText = yield* fs.readFileString(
            path.join(home, ".local", "share", "applications", LOCAL_DESKTOP_ENTRY_NAME),
          );
          assert.include(desktopText, path.join(installDir, CURRENT_APPIMAGE_NAME));

          // 3. Configures release folder with a candidate whose SHA-256 is corrupted -> start MUST refuse!
          const badFile = "UniversalKi-0.29.0-x86_64.AppImage";
          yield* fs.writeFileString(path.join(releaseDir, badFile), "tampered-payload");
          yield* fs.writeFileString(
            path.join(releaseDir, "SHA256SUMS"),
            `${"f".repeat(64)}  ${badFile}\n`,
          );
          const detected = yield* updater.configure({ releaseDir });
          assert.equal(detected.phase, "available");
          assert.equal(detected.candidate?.version, "0.29.0");

          const badStart = yield* Effect.result(updater.start({}));
          assert.equal(badStart._tag, "Failure");
          if (badStart._tag === "Failure") {
            assert.include(badStart.failure.message, "Checksum mismatch");
          }
          assert.equal(spawns.length, 0);

          // 4. Write the real SHA-256 and seed an active SQLite run -> start enters drain and WAITS!
          const goodPayload = "verified-appimage-0.29.0";
          yield* fs.writeFileString(path.join(releaseDir, badFile), goodPayload);
          yield* fs.writeFileString(
            path.join(releaseDir, "SHA256SUMS"),
            `${sha256Of(goodPayload)}  ${badFile}\n`,
          );
          yield* sql`
            INSERT INTO orchestration_v2_projection_runs (
              run_id, thread_id, ordinal, provider, status, requested_at, payload_json
            ) VALUES (
              'run-busy-1', 'universal-bot:busy', 1, 'codex', 'running', '2026-12-01T00:00:00.000Z', '{}'
            )
          `;

          const drainingStatus = yield* updater.start({});
          assert.equal(drainingStatus.phase, "draining");
          assert.equal(drainingStatus.draining, true);
          assert.equal(drainingStatus.activeRuns, 1);
          assert.equal(spawns.length, 0);

          // Cancel waiting releases drain cleanly.
          const cancelled = yield* updater.cancel();
          assert.equal(cancelled.draining, false);
          assert.equal(cancelled.phase, "available");

          // 5. Start again while busy, then complete the SQLite run -> helper spawns automatically!
          yield* updater.start({});
          yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'run-busy-1'`;

          const postDrain = yield* updater.subscribe().pipe(
            Stream.filter((s) => s.phase === "backing-up"),
            Stream.runHead,
          );
          assert.equal(postDrain._tag, "Some");
          assert.equal(spawns.length, 1);
          assert.equal(spawns[0]!.action, "update");
          const config = yield* ServerConfig.ServerConfig;
          assert.equal(yield* fs.exists(path.join(config.stateDir, UPDATE_DRAIN_FILE_NAME)), true);

          // 6. Simulate helper aborting probe and clearing update-drain.json WITHOUT restarting server ->
          //    in-memory drain MUST reopen automatically so subsequent updates/rollbacks work immediately!
          yield* fs.remove(path.join(config.stateDir, UPDATE_DRAIN_FILE_NAME), { force: true });
          const afterAbort = yield* updater.status();
          assert.equal(afterAbort.draining, false);

          yield* fs.writeFileString(path.join(installDir, PREVIOUS_APPIMAGE_NAME), "old-0.27.0");
          yield* fs.writeFileString(
            path.join(installDir, UPDATE_STATE_FILE_NAME),
            JSON.stringify({
              phase: "rolled-back",
              previousVersion: "0.27.0",
              lastOutcome: {
                outcome: "rolled-back",
                fromVersion: "0.28.0",
                toVersion: "0.29.0",
                reason: "New build exited before /health answered.",
                at: 1_764_576_100_000,
              },
            }),
          );
          const rolled = yield* updater.status();
          assert.equal(rolled.phase, "rolled-back");
          assert.equal(rolled.canRollback, true);
          assert.equal(rolled.previousVersion, "0.27.0");
          assert.include(rolled.message ?? "", "New build exited");

          const dismissed = yield* updater.dismissOutcome();
          assert.equal(dismissed.lastOutcome, null);

          yield* updater.rollback();
          const postRollback = yield* updater.subscribe().pipe(
            Stream.filter((s) => s.phase === "backing-up"),
            Stream.runHead,
          );
          assert.equal(postRollback._tag, "Some");
          assert.equal(spawns.length, 2);
          assert.equal(spawns[1]!.action, "rollback");
        }).pipe(Effect.provide(layer));
        universalUpdateDrain.clearAll();
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
