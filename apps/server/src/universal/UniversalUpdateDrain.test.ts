import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DRAIN_LEASE_MS,
  STALE_BOOT_DRAIN_MS,
  UPDATE_DRAIN_FILE_NAME,
} from "@t3tools/shared/universal/localUpdates";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  encodeDrainRecord,
  honorsBootDrain,
  initializeUniversalUpdateDrain,
  makeUpdateDrain,
  startsUniversalWork,
  syncBootDrainFile,
} from "./UniversalUpdateDrain.ts";

describe("UniversalUpdateDrain", () => {
  it("blocks new work while draining, tracks in-flight admissions, and expires after lease", () => {
    const drain = makeUpdateDrain();
    const t0 = 1_764_576_000_000;

    assert.equal(drain.admit(t0), true);
    assert.equal(drain.activeAdmitted(), 1);
    assert.equal(drain.close("tok-1", t0), true);
    assert.equal(drain.isDraining(t0), true);
    // New work is refused immediately while drain is active.
    assert.equal(drain.admit(t0 + 1000), false);
    // Another token cannot hijack the active lease.
    assert.equal(drain.close("tok-2", t0 + 1000), false);
    // In-flight work releases cleanly.
    drain.release();
    assert.equal(drain.activeAdmitted(), 0);
    // Reopening with wrong token does nothing; right token restores admission.
    drain.reopen("tok-2");
    assert.equal(drain.isDraining(t0 + 2000), true);
    drain.reopen("tok-1");
    assert.equal(drain.isDraining(t0 + 2000), false);
    assert.equal(drain.admit(t0 + 2000), true);
    drain.release();

    // Lease automatically expires after DRAIN_LEASE_MS.
    assert.equal(drain.close("tok-3", t0), true);
    assert.equal(drain.isDraining(t0 + DRAIN_LEASE_MS + 1), false);
    assert.equal(drain.admit(t0 + DRAIN_LEASE_MS + 1), true);
    drain.release();
  });

  it("classifies work-starting orchestration commands accurately", () => {
    assert.equal(startsUniversalWork("message.dispatch"), true);
    assert.equal(startsUniversalWork("delegated_task.request"), true);
    assert.equal(startsUniversalWork("thread.fork"), true);
    assert.equal(startsUniversalWork("thread.metadata.update"), false);
  });

  it("honors fresh boot drains and ignores stale boot drains past 10 minutes", () => {
    const now = 1_764_576_000_000;
    assert.equal(honorsBootDrain(now - 60_000, now), true);
    assert.equal(honorsBootDrain(now - STALE_BOOT_DRAIN_MS, now), true);
    assert.equal(honorsBootDrain(now - STALE_BOOT_DRAIN_MS - 1, now), false);
    assert.equal(honorsBootDrain(undefined, now), false);
  });

  it.effect(
    "reads fresh update-drain.json on boot, cleans stale files, and unlocks when removed",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "uki-drain-" });
        const now = yield* Clock.currentTimeMillis;
        const drainFile = path.join(tmp, UPDATE_DRAIN_FILE_NAME);

        // Stale boot drain (>10 min old) is ignored and deleted.
        const staleDrain = makeUpdateDrain();
        yield* fs.writeFileString(
          drainFile,
          encodeDrainRecord({
            token: "boot:stale",
            blockOnBoot: true,
            writtenAt: now - STALE_BOOT_DRAIN_MS - 5000,
          }),
        );
        const staleArmed = yield* initializeUniversalUpdateDrain(tmp, staleDrain);
        assert.equal(staleArmed, false);
        assert.equal(staleDrain.isDraining(now), false);
        assert.equal(yield* fs.exists(drainFile), false);

        // Fresh boot drain arms admission gate, then clears once file is removed.
        const freshDrain = makeUpdateDrain();
        yield* fs.writeFileString(
          drainFile,
          encodeDrainRecord({ token: "boot:fresh", blockOnBoot: true, writtenAt: now }),
        );
        const freshArmed = yield* initializeUniversalUpdateDrain(tmp, freshDrain);
        assert.equal(freshArmed, true);
        assert.equal(freshDrain.isDraining(now), true);

        yield* fs.remove(drainFile);
        yield* syncBootDrainFile(tmp, freshDrain);
        assert.equal(freshDrain.isDraining(now), false);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
