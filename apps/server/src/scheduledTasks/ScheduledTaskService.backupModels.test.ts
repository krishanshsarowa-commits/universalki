// UniversalKi: a bot's automation starts on the model its backups choose while its own model rests.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import { UniversalModelChoice } from "../universal/UniversalModelChoice.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

const MAIN: ModelSelection = {
  instanceId: ProviderInstanceId.make("opencode"),
  model: "hy4-flash-free",
};
const BEAM: ModelSelection = {
  instanceId: ProviderInstanceId.make("opencode"),
  model: "beam-free",
};
const BOT_PROJECT = ProjectId.make(botProjectId(`bot-${"b".repeat(32)}`));
const BOUND = ThreadId.make("universal-bot:bound");

const harness = (chosen: ModelSelection) =>
  Effect.gen(function* () {
    const launches = yield* Ref.make<Array<ModelSelection>>([]);
    const sends = yield* Ref.make<Array<ModelSelection | undefined>>([]);
    const asked = yield* Ref.make<Array<string>>([]);
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            launch: (input) =>
              Ref.update(launches, (all) => [...all, input.modelSelection]).pipe(
                Effect.as({
                  threadId: ThreadId.make("universal-bot:launched"),
                  resumed: false,
                } as never),
              ),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: () =>
              Effect.succeed({
                deletedAt: null,
                archivedAt: null,
                projectId: BOT_PROJECT,
              } as never),
            sendToThread: (input) =>
              Ref.update(sends, (all) => [...all, input.modelSelection]).pipe(
                Effect.as({} as never),
              ),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
          Layer.mock(UniversalModelChoice)({
            forProject: (projectId, fallback) =>
              Ref.update(asked, (all) => [...all, projectId]).pipe(
                Effect.as(projectId === BOT_PROJECT ? chosen : fallback),
              ),
          }),
        ),
      ),
    );
    return { layer, launches, sends, asked };
  });

const task = (projectId: ProjectId, threadId: ThreadId | null) =>
  ({
    id: ScheduledTaskId.make(`task:${projectId}:${threadId ?? "new"}`),
    title: "Price check",
    prompt: "Check the prices",
    enabled: true,
    schedule: { type: "interval", everyMs: 60_000 },
    projectId,
    threadId,
    workspaceStrategy: { type: "root" },
    modelSelection: MAIN,
    runtimeMode: "full-access",
    interactionMode: "default",
  }) as const;

it.effect("a bot's automation launches on the backup while its own model rests", () =>
  Effect.gen(function* () {
    const { layer, launches, sends } = yield* harness(BEAM);
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const fresh = task(BOT_PROJECT, null);
      yield* service.upsert({ ...fresh, threadMode: "new_thread" });
      yield* service.runNow({ id: fresh.id });
      const bound = task(BOT_PROJECT, BOUND);
      yield* service.upsert({ ...bound, threadMode: "continue" });
      yield* service.runNow({ id: bound.id });
    }).pipe(Effect.provide(layer));
    assert.deepEqual(yield* Ref.get(launches), [BEAM]);
    assert.deepEqual(yield* Ref.get(sends), [BEAM]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a bot's automation keeps its model when that one isn't resting", () =>
  Effect.gen(function* () {
    const { layer, sends } = yield* harness(MAIN);
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const bound = task(BOT_PROJECT, BOUND);
      yield* service.upsert({ ...bound, threadMode: "continue" });
      yield* service.runNow({ id: bound.id });
    }).pipe(Effect.provide(layer));
    // The thread's own model stands, as before backup models.
    assert.deepEqual(yield* Ref.get(sends), [undefined]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("another project's automation never asks", () =>
  Effect.gen(function* () {
    const { layer, launches, asked } = yield* harness(BEAM);
    const other = ProjectId.make("project:build");
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const fresh = task(other, null);
      yield* service.upsert({ ...fresh, threadMode: "new_thread" });
      yield* service.runNow({ id: fresh.id });
    }).pipe(Effect.provide(layer));
    assert.deepEqual(yield* Ref.get(launches), [MAIN]);
    assert.deepEqual(yield* Ref.get(asked), []);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
