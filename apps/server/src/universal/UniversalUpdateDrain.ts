/* Admission gate pausing new orchestration and automation runs while a local update drains.
 * Adapted from rohit3a/t3code (feat/bots-v1, MIT): apps/server/src/r3/UpdateDrain.ts. */

import type { OrchestrationV2ServerCommand } from "@t3tools/contracts";
import { routineSpan } from "@t3tools/shared/observability";
import {
  DRAIN_LEASE_MS,
  STALE_BOOT_DRAIN_MS,
  UPDATE_DRAIN_FILE_NAME,
} from "@t3tools/shared/universal/localUpdates";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

export const UniversalUpdateDrainRecord = Schema.Struct({
  token: Schema.String,
  blockOnBoot: Schema.Boolean,
  writtenAt: Schema.optional(Schema.Number),
});
export type UniversalUpdateDrainRecord = typeof UniversalUpdateDrainRecord.Type;

const drainRecordJsonCodec = Schema.fromJsonString(UniversalUpdateDrainRecord);
const decodeDrainRecord = Schema.decodeUnknownEffect(drainRecordJsonCodec);
export const encodeDrainRecord = (record: UniversalUpdateDrainRecord): string =>
  Schema.encodeSync(drainRecordJsonCodec)(record);

/** True if a boot drain file was written within the 10-minute stale-boot window. */
export const honorsBootDrain = (writtenAt: number | undefined, now: number): boolean =>
  writtenAt !== undefined && now - writtenAt <= STALE_BOOT_DRAIN_MS;

export interface UpdateDrainController {
  readonly admit: (now: number) => boolean;
  readonly release: () => void;
  readonly close: (token: string, now: number, leaseMs?: number) => boolean;
  readonly reopen: (token: string) => void;
  readonly clearAll: () => void;
  readonly isDraining: (now: number) => boolean;
  readonly activeAdmitted: () => number;
  readonly activeToken: (now: number) => string | null;
}

export const makeUpdateDrain = (): UpdateDrainController => {
  let admitted = 0;
  let lease: { readonly token: string; readonly until: number } | undefined;

  const isDraining = (now: number) => {
    if (lease === undefined) return false;
    if (lease.until <= now) {
      lease = undefined;
      return false;
    }
    return true;
  };

  const admit = (now: number) => {
    if (isDraining(now)) return false;
    admitted += 1;
    return true;
  };

  const release = () => {
    admitted = Math.max(0, admitted - 1);
  };

  const close = (token: string, now: number, leaseMs = DRAIN_LEASE_MS) => {
    if (lease && lease.until > now && lease.token !== token) return false;
    lease = { token, until: now + leaseMs };
    return true;
  };

  const reopen = (token: string) => {
    if (lease?.token === token) lease = undefined;
  };

  const clearAll = () => {
    lease = undefined;
  };

  const activeAdmitted = () => admitted;
  const activeToken = (now: number) => (isDraining(now) ? (lease?.token ?? null) : null);

  return { admit, release, close, reopen, clearAll, isDraining, activeAdmitted, activeToken };
};

export const universalUpdateDrain = makeUpdateDrain();

export function startsUniversalWork(type: OrchestrationV2ServerCommand["type"]): boolean {
  return (
    type === "message.dispatch" ||
    type === "thread.guest-message.submit" ||
    type === "prepared-run.release" ||
    type === "prepared-run.retry" ||
    type === "runtime-request.respond" ||
    type === "thread.fork" ||
    type === "thread.merge_back" ||
    type === "delegated_task.request"
  );
}

export const withUniversalUpdateAdmission = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  rejected: E,
) =>
  Effect.acquireUseRelease(
    Clock.currentTimeMillis.pipe(Effect.map(universalUpdateDrain.admit)),
    (admitted) => (admitted ? effect : Effect.fail(rejected)),
    (admitted) => (admitted ? Effect.sync(universalUpdateDrain.release) : Effect.void),
  );

/** Counts active runs in SQLite plus in-flight admitted orchestration dispatches. */
export const countActiveUniversalRuns = (sql: SqlClient.SqlClient) =>
  sql<{ readonly count: number }>`
    SELECT COUNT(*) AS count
    FROM orchestration_v2_projection_runs
    WHERE status IN ('starting', 'running')
  `.pipe(
    Effect.map((rows) => Number(rows[0]?.count ?? 0) + universalUpdateDrain.activeAdmitted()),
    Effect.orElseSucceed(() => universalUpdateDrain.activeAdmitted()),
  );

/** Arms boot drain on launch if an active updater wrote a non-stale update-drain.json. */
export const initializeUniversalUpdateDrain = Effect.fn("universalUpdate.initializeDrain")(
  function* (stateDir: string, drain: UpdateDrainController = universalUpdateDrain) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const file = path.join(stateDir, UPDATE_DRAIN_FILE_NAME);
    const record = yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeDrainRecord),
      Effect.orElseSucceed(() => undefined),
    );
    if (!record?.blockOnBoot) return false;
    const now = yield* Clock.currentTimeMillis;
    const statMtime = yield* fs.stat(file).pipe(
      Effect.map((info) => Option.getOrUndefined(info.mtime)?.getTime()),
      Effect.orElseSucceed(() => undefined),
    );
    const writtenAt = record.writtenAt ?? statMtime;
    if (!honorsBootDrain(writtenAt, now)) {
      yield* fs.remove(file, { force: true }).pipe(Effect.ignore);
      return false;
    }
    drain.close(record.token, now, STALE_BOOT_DRAIN_MS);
    return true;
  },
);

/** Clears a boot-drain lease once the updater removes update-drain.json after healthy boot. */
export const syncBootDrainFile = Effect.fn("universalUpdate.syncBootDrainFile", {
  attributes: routineSpan,
})(function* (stateDir: string, drain: UpdateDrainController = universalUpdateDrain) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const now = yield* Clock.currentTimeMillis;
  const token = drain.activeToken(now);
  if (!token || !token.startsWith("boot:")) return;
  const file = path.join(stateDir, UPDATE_DRAIN_FILE_NAME);
  const exists = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  if (!exists) {
    drain.reopen(token);
  }
});
