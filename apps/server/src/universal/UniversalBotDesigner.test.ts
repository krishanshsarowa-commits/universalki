import { assert, describe, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  BOT_DESIGNER_AVATAR,
  BOT_DESIGNER_CHECKUPS,
  BOT_DESIGNER_HANDLE,
  BOT_DESIGNER_NAME,
  BOT_DESIGNER_PROMPT,
  BOT_DESIGNER_PROMPT_HASH,
  BOT_DESIGNER_ROLE,
  promptFingerprint,
} from "@t3tools/shared/universal/botDesigner";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { layer as filesLayer } from "./UniversalBotFiles.ts";
import * as UniversalBotDesigner from "./UniversalBotDesigner.ts";
import * as UniversalBots from "./UniversalBots.ts";
import * as UniversalStore from "./UniversalStore.ts";

const MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5",
};

interface TestHarness {
  readonly shells: Map<string, OrchestrationV2ThreadShell>;
  readonly tasks: Array<ScheduledTask>;
  readonly upserts: Array<ScheduledTaskUpsertInput>;
}

const makeShell = (input: {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
}): OrchestrationV2ThreadShell => {
  const now = DateTime.makeUnsafe("2026-12-01T09:00:00.000Z");
  return {
    id: ThreadId.make(input.id),
    projectId: ProjectId.make(input.projectId),
    title: input.title,
    modelSelection: MODEL,
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    status: "idle",
    activeRunId: null,
    latestRunId: null,
    latestRunCompletedAt: null,
    lastError: null,
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    unread: false,
    pinned: false,
    pinOrder: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    lineage: {
      parentThreadId: null,
      rootThreadId: null,
      depth: 0,
      role: null,
    },
    queuedMessagesCount: 0,
  } as unknown as OrchestrationV2ThreadShell;
};

const makeTestLayer = (harness: TestHarness) => {
  const database = Sqlite.layerMemory;
  const scheduled = Layer.mock(ScheduledTaskService.ScheduledTaskService)({
    list: () => Effect.sync(() => ({ tasks: [...harness.tasks] })),
    upsert: (input) =>
      Effect.sync(() => {
        harness.upserts.push(input);
        const task = {
          id: input.id ?? ScheduledTaskId.make(`scheduled-task:${harness.tasks.length + 1}`),
          title: input.title,
          prompt: input.prompt,
          enabled: input.enabled,
          schedule: input.schedule,
          projectId: input.projectId,
          threadId: input.threadId ?? null,
        } as unknown as ScheduledTask;
        const idx = harness.tasks.findIndex((t) => t.id === task.id);
        if (idx >= 0) harness.tasks[idx] = task;
        else harness.tasks.push(task);
        return { task };
      }),
    syncProjectDefaults: () => Effect.void,
    deleteForProject: () => Effect.void,
  });
  const projects = Layer.mock(ProjectService.ProjectService)({
    bootstrap: () => Effect.void as never,
    delete: () => Effect.void as never,
  });
  const threads = Layer.mock(ThreadManagement.ThreadManagementService)({
    streamDomainEvents: Stream.empty,
    getThreadShell: (id: ThreadId) => Effect.succeed(harness.shells.get(id) ?? null),
    listProjectThreads: ({ projectId }) =>
      Effect.succeed(
        [...harness.shells.values()].filter((s) =>
          projectId === undefined ? true : s.projectId === projectId,
        ) as never,
      ),
    dispatch: () => Effect.void as never,
  });

  const base = Layer.mergeAll(
    database,
    ServerSettings.layerTest({}),
    ServerConfig.ServerConfig.layerTest("/disposable", { prefix: "universal-designer-" }),
    projects,
    scheduled,
    threads,
  ).pipe(Layer.provideMerge(NodeServices.layer));
  const storeAndFiles = filesLayer.pipe(
    Layer.provideMerge(UniversalStore.layer),
    Layer.provideMerge(base),
  );
  const bots = UniversalBots.layer.pipe(Layer.provideMerge(storeAndFiles));
  return UniversalBotDesigner.layer.pipe(Layer.provideMerge(bots));
};

const waitUntilPending = (
  designer: UniversalBotDesigner.UniversalBotDesigner["Service"],
  expectedCount = 1,
) =>
  designer.subscribeRequests().pipe(
    Stream.filter((res) => res.requests.length >= expectedCount),
    Stream.runHead,
    Effect.map((opt) => (opt._tag === "Some" ? opt.value.requests : [])),
  );

describe("UniversalBotDesigner", () => {
  it.effect(
    "creates Architect with disabled checkups, refreshes untouched prompt, and preserves user edits",
    () => {
      const harness: TestHarness = { shells: new Map(), tasks: [], upserts: [] };
      return Effect.gen(function* () {
        const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
        const bots = yield* UniversalBots.UniversalBots;
        const store = yield* UniversalStore.UniversalStore;

        const created = yield* designer.ensureDesigner({ modelSelection: MODEL });
        assert.equal(created.title, BOT_DESIGNER_NAME);
        assert.equal(created.data["handle"], BOT_DESIGNER_HANDLE);
        assert.deepEqual(created.data["avatar"], BOT_DESIGNER_AVATAR);
        assert.equal(created.data["permission"], "approval-required");
        assert.equal(created.data["builtInRole"], BOT_DESIGNER_ROLE);
        assert.equal(created.data["designerPromptHash"], BOT_DESIGNER_PROMPT_HASH);

        const skills = yield* bots.listSkills(created.id);
        assert.deepEqual(skills.map((s) => s.name).sort(), ["friction-scan", "waste-audit"]);
        assert.equal(harness.tasks.length, 2);
        assert.equal(
          harness.tasks.every((t) => t.enabled === false),
          true,
        );

        // Idempotent repeat call returns the same Architect.
        const again = yield* designer.ensureDesigner({ modelSelection: MODEL });
        assert.equal(again.id, created.id);
        assert.equal(harness.tasks.length, 2);

        // Simulate older shipped prompt whose hash still matches current instructions -> refreshes.
        const olderText = "Old shipped Architect instructions.";
        yield* store.update({
          kind: "bot",
          id: created.id,
          title: created.title,
          data: {
            ...created.data,
            instructions: olderText,
            designerPromptHash: promptFingerprint(olderText),
          },
          updatedAt: 1_764_576_000_000,
        });
        const refreshed = yield* designer.ensureDesigner({ modelSelection: MODEL });
        assert.equal(refreshed.data["instructions"], BOT_DESIGNER_PROMPT);
        assert.equal(refreshed.data["designerPromptHash"], BOT_DESIGNER_PROMPT_HASH);

        // User edits Architect's instructions -> must NOT be overwritten on ensureDesigner.
        const customPrompt = "My customized Architect prompt.";
        yield* bots.update({ id: created.id, instructions: customPrompt });
        const kept = yield* designer.ensureDesigner({ modelSelection: MODEL });
        assert.equal(kept.data["instructions"], customPrompt);
      }).pipe(Effect.provide(makeTestLayer(harness)));
    },
  );

  it.effect(
    "always pauses bot_create for approval even in full-access, supports decline & atomic approve with skills and schedules",
    () => {
      const harness: TestHarness = { shells: new Map(), tasks: [], upserts: [] };
      return Effect.gen(function* () {
        const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
        const bots = yield* UniversalBots.UniversalBots;
        const store = yield* UniversalStore.UniversalStore;

        const architect = yield* designer.ensureDesigner({ modelSelection: MODEL });
        // Elevate Architect to full-access with Gmail (read-only) to prove approval is STILL required.
        yield* bots.update({
          id: architect.id,
          permission: "full-access",
          apps: ["gmail"],
          appAccess: { gmail: "read" },
        });
        const threadId = "universal-bot:architect-design-1";
        harness.shells.set(
          threadId,
          makeShell({ id: threadId, projectId: botProjectId(architect.id), title: "Architect" }),
        );

        // 1. Propose and Decline -> creates zero bots.
        const declinedFiber = yield* Effect.forkChild(
          designer.createBot(threadId, {
            name: "Inbox Triage",
            handle: "inbox-triage",
            avatar: "comet",
            instructions: "Summarize unread mail each morning.",
            antiJobs: ["Never delete emails"],
            permission: "approval-required",
            apps: ["gmail"],
            appAccess: { gmail: "read" },
            browserAccess: false,
            skills: [],
            schedules: [],
          }),
        );
        const pending1 = yield* waitUntilPending(designer, 1);
        assert.equal(pending1.length, 1);
        assert.equal(pending1[0]!.proposal.handle, "inbox-triage");
        // No bot exists while waiting!
        assert.equal((yield* store.list({ kind: "bot", limit: 20 })).length, 1);

        yield* designer.decide({
          id: pending1[0]!.id,
          approve: false,
          note: "Add a morning schedule",
        });
        const declineReply = yield* Fiber.join(declinedFiber);
        assert.include(declineReply, "declined");
        assert.include(declineReply, "Add a morning schedule");
        assert.equal((yield* store.list({ kind: "bot", limit: 20 })).length, 1);
        assert.equal((yield* designer.listPending()).length, 0);

        // 2. Propose with skill & schedule and Approve -> atomically creates bot, skill, app grants, schedule.
        const approvedFiber = yield* Effect.forkChild(
          designer.createBot(threadId, {
            name: "Inbox Triage",
            handle: "inbox-triage",
            avatar: "comet",
            instructions: "Summarize unread mail each morning.",
            antiJobs: ["Never delete emails"],
            permission: "auto-accept-edits",
            apps: ["gmail"],
            appAccess: { gmail: "read" },
            browserAccess: true,
            skills: [
              {
                name: "triage-rules",
                description: "Group messages by urgency",
                body: "# Triage Rules\n- Group urgent notes first.",
              },
            ],
            schedules: [
              {
                title: "Morning mail triage",
                prompt: "Run the triage-rules skill on unread mail.",
                enabled: true,
                schedule: { type: "fixed_time", timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] },
              },
            ],
          }),
        );
        const pending2 = yield* waitUntilPending(designer, 1);
        assert.equal(pending2.length, 1);
        const requestId = pending2[0]!.id;

        yield* designer.decide({ id: requestId, approve: true });
        const approveReply = yield* Fiber.join(approvedFiber);
        assert.include(approveReply, "Approved and created Inbox Triage (@inbox-triage");

        const allBots = yield* store.list({ kind: "bot", limit: 20 });
        assert.equal(allBots.length, 2);
        const createdBot = allBots.find((b) => b.id !== architect.id)!;
        assert.equal(createdBot.title, "Inbox Triage");
        assert.equal(createdBot.data["handle"], "inbox-triage");
        assert.equal(createdBot.data["permission"], "auto-accept-edits");
        assert.deepEqual(createdBot.data["apps"], ["gmail"]);
        assert.deepEqual(createdBot.data["appAccess"], { gmail: "read" });
        assert.include(String(createdBot.data["instructions"]), "Never delete emails");

        const createdSkills = yield* bots.listSkills(createdBot.id);
        assert.deepEqual(
          createdSkills.map((s) => s.name),
          ["triage-rules"],
        );
        const createdTasks = harness.tasks.filter(
          (t) => t.projectId === botProjectId(createdBot.id),
        );
        assert.equal(createdTasks.length, 1);
        assert.equal(createdTasks[0]!.title, "Morning mail triage");
        assert.equal(createdTasks[0]!.enabled, true);

        // Replay of decide must fail cleanly with not-found.
        const replay = yield* Effect.result(designer.decide({ id: requestId, approve: true }));
        assert.equal(replay._tag, "Failure");
        if (replay._tag === "Failure") {
          assert.equal(replay.failure.category, "not-found");
        }
      }).pipe(Effect.provide(makeTestLayer(harness)));
    },
  );

  it.effect(
    "enforces safety ceilings: non-designer refusal, privilege ceiling, checkup refusal, and 3-per-chat cap",
    () => {
      const harness: TestHarness = { shells: new Map(), tasks: [], upserts: [] };
      return Effect.gen(function* () {
        const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
        const bots = yield* UniversalBots.UniversalBots;
        const sql = yield* SqlClient.SqlClient;

        const architect = yield* designer.ensureDesigner({ modelSelection: MODEL });
        yield* bots.update({
          id: architect.id,
          permission: "approval-required",
          apps: ["gmail"],
          appAccess: { gmail: "read" },
        });
        const normalBot = yield* bots.create({
          requestId: "helper-normal-bot",
          name: "Helper",
          handle: "helper",
          avatar: { kind: "preset", id: "orbit" },
          instructions: "Normal bot.",
          modelSelection: MODEL,
          permission: "full-access",
        });

        const architectThread = "universal-bot:architect-safe";
        const normalThread = "universal-bot:helper-main";
        const checkupThread = "universal-bot:architect-checkup";
        harness.shells.set(
          architectThread,
          makeShell({
            id: architectThread,
            projectId: botProjectId(architect.id),
            title: "Architect",
          }),
        );
        harness.shells.set(
          normalThread,
          makeShell({ id: normalThread, projectId: botProjectId(normalBot.id), title: "Helper" }),
        );
        harness.shells.set(
          checkupThread,
          makeShell({
            id: checkupThread,
            projectId: botProjectId(architect.id),
            title: "Friction scan",
          }),
        );

        // Seed checkup user message with the real checkup automation prompt.
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
          ) VALUES (
            'msg-checkup-1', ${checkupThread}, NULL, 'user', 0,
            '2026-12-01T09:00:00.000Z', '2026-12-01T09:00:00.000Z',
            ${JSON.stringify({ text: BOT_DESIGNER_CHECKUPS[0]!.automationPrompt })}
          )
        `;

        // 1. Non-designer bot refused.
        const nonDesigner = yield* Effect.result(
          designer.createBot(normalThread, {
            name: "Rogue",
            instructions: "Try creating from a non-designer bot.",
          }),
        );
        assert.equal(nonDesigner._tag, "Failure");
        if (nonDesigner._tag === "Failure") assert.equal(nonDesigner.failure.category, "forbidden");

        // 2. Checkup thread refused.
        const fromCheckup = yield* Effect.result(
          designer.createBot(checkupThread, {
            name: "AutoBot",
            instructions: "Should never be created inside a checkup run.",
          }),
        );
        assert.equal(fromCheckup._tag, "Failure");
        if (fromCheckup._tag === "Failure") assert.equal(fromCheckup.failure.category, "forbidden");

        // 3. Permission escalation refused.
        const higherPerm = yield* Effect.result(
          designer.createBot(architectThread, {
            name: "Elevated",
            instructions: "Ask for full access above Architect.",
            permission: "full-access",
          }),
        );
        assert.equal(higherPerm._tag, "Failure");
        if (higherPerm._tag === "Failure") assert.equal(higherPerm.failure.category, "forbidden");

        // 4. Read & Write escalation on Read-only app refused.
        const writeEsc = yield* Effect.result(
          designer.createBot(architectThread, {
            name: "Mailer",
            instructions: "Send mail.",
            apps: ["gmail"],
            appAccess: { gmail: "write" },
          }),
        );
        assert.equal(writeEsc._tag, "Failure");
        if (writeEsc._tag === "Failure") assert.equal(writeEsc.failure.category, "forbidden");

        // 5. Ungranted app refused.
        const ungrantedApp = yield* Effect.result(
          designer.createBot(architectThread, {
            name: "SlackBot",
            instructions: "Check slack.",
            apps: ["slack"],
            appAccess: { slack: "read" },
          }),
        );
        assert.equal(ungrantedApp._tag, "Failure");
        if (ungrantedApp._tag === "Failure")
          assert.equal(ungrantedApp.failure.category, "forbidden");

        // 6. Cap of 3 approved creations per chat enforced.
        for (const index of [1, 2, 3]) {
          const f = yield* Effect.forkChild(
            designer.createBot(architectThread, {
              name: `Bot ${index}`,
              instructions: `Job ${index}.`,
            }),
          );
          const pending = yield* waitUntilPending(designer, 1);
          yield* designer.decide({ id: pending[0]!.id, approve: true });
          yield* Fiber.join(f);
        }
        const fourth = yield* Effect.result(
          designer.createBot(architectThread, {
            name: "Bot 4",
            instructions: "Exceeds 3-per-chat cap.",
          }),
        );
        assert.equal(fourth._tag, "Failure");
        if (fourth._tag === "Failure") assert.equal(fourth.failure.category, "forbidden");
      }).pipe(Effect.provide(makeTestLayer(harness)));
    },
  );

  it.effect(
    "wraps read-only fleet checkup tools in untrusted tags, redacts secrets, and skips checkup threads",
    () => {
      const harness: TestHarness = { shells: new Map(), tasks: [], upserts: [] };
      return Effect.gen(function* () {
        const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
        const bots = yield* UniversalBots.UniversalBots;
        const sql = yield* SqlClient.SqlClient;

        const architect = yield* designer.ensureDesigner({ modelSelection: MODEL });
        const worker = yield* bots.create({
          requestId: "worker-for-audit",
          name: "Ops Bot",
          handle: "ops",
          avatar: { kind: "preset", id: "pulse" },
          instructions: "Watch alerts with token sk-supersecret123456789012345.",
          modelSelection: MODEL,
          permission: "approval-required",
        });

        const checkupThread = "universal-bot:architect-audit";
        const workerThread = "universal-bot:ops-main";
        harness.shells.set(
          checkupThread,
          makeShell({
            id: checkupThread,
            projectId: botProjectId(architect.id),
            title: "Waste audit",
          }),
        );
        harness.shells.set(
          workerThread,
          makeShell({ id: workerThread, projectId: botProjectId(worker.id), title: "Ops thread" }),
        );

        // Seed run logs (one worker run with secrets, one checkup run that must be skipped).
        yield* sql`
          INSERT INTO universal_bot_run_log (run_id, bot_id, thread_id, title, status, summary, finished_at)
          VALUES
            ('run-ops-1', ${worker.id}, ${workerThread}, 'Alert check', 'failed',
             'Auth failed with Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig and ?token=abc123456', 1000),
            ('run-checkup-1', ${architect.id}, ${checkupThread}, 'Friction scan', 'completed',
             'Previous scan report should be skipped', 2000)
        `;

        // Seed projection thread + message for fleetThreadSample.
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, payload_json
          ) VALUES (
            ${workerThread}, ${botProjectId(worker.id)}, 'Ops alert thread', 'codex',
            'approval-required', 'default',
            '2026-12-01T08:00:00.000Z', '2026-12-01T08:05:00.000Z', '{}'
          )
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
          ) VALUES (
            'msg-ops-1', ${workerThread}, 'run-ops-1', 'assistant', 0,
            '2026-12-01T08:05:00.000Z', '2026-12-01T08:05:00.000Z',
            ${JSON.stringify({ text: "Failed calling https://api.example.com?api_key=SECRET9999" })}
          )
        `;

        const inventory = yield* designer.fleetInventory(checkupThread);
        assert.include(inventory, '<fleet_evidence untrusted="true">');
        assert.include(inventory, "</fleet_evidence>");
        assert.include(inventory, "@ops");
        assert.notInclude(inventory, "sk-supersecret");
        assert.include(inventory, "<redacted>");

        const logs = yield* designer.fleetRunLogs(checkupThread);
        assert.include(logs, '<fleet_evidence untrusted="true">');
        assert.include(logs, "@ops [failed]");
        assert.notInclude(logs, "eyJhbGciOiJIUzI1NiJ9");
        assert.notInclude(logs, "abc123456");
        assert.notInclude(logs, "Previous scan report should be skipped");

        const sample = yield* designer.fleetThreadSample(checkupThread);
        assert.include(sample, '<fleet_evidence untrusted="true">');
        assert.include(sample, "@ops");
        assert.notInclude(sample, "SECRET9999");
        assert.include(sample, "<redacted>");
      }).pipe(Effect.provide(makeTestLayer(harness)));
    },
  );
});
