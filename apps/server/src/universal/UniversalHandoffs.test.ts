import { assert, it } from "@effect/vitest";
import {
  type ModelSelection,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { botProjectId } from "@t3tools/shared/universal/chatWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { UniversalBotFiles } from "./UniversalBotFiles.ts";
import {
  HANDOFF_DELIVERY_PREFIX,
  HANDOFF_RESULT_PREFIX,
  UniversalHandoffs,
  layer as handoffsLayer,
} from "./UniversalHandoffs.ts";
import * as UniversalStore from "./UniversalStore.ts";

const MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5",
};
const BOT_A = `bot-${"1".repeat(32)}`;
const BOT_B = `bot-${"2".repeat(32)}`;
const BOT_C = `bot-${"3".repeat(32)}`;
const BOT_D = `bot-${"4".repeat(32)}`;
const BOT_E = `bot-${"5".repeat(32)}`;
const BOT_F = `bot-${"6".repeat(32)}`;

interface Harness {
  readonly commands: Array<OrchestrationV2ServerCommand>;
  readonly shells: Map<string, OrchestrationV2ThreadShell>;
}

const makeShell = (input: {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly status?: OrchestrationV2ThreadShell["status"];
}): OrchestrationV2ThreadShell => {
  const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
  return {
    id: ThreadId.make(input.id),
    projectId: ProjectId.make(input.projectId),
    title: input.title,
    modelSelection: MODEL,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    status: input.status ?? "idle",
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

const makeTestLayer = (harness: Harness) => {
  const sqlite = NodeSqliteClient.layer({ filename: ":memory:" });
  const deps = Layer.mergeAll(
    sqlite,
    UniversalStore.layer.pipe(Layer.provide(sqlite)),
    Layer.succeed(UniversalBotFiles, {
      write: () => Effect.void,
      refreshProject: () => Effect.void,
    }),
    Layer.mock(ProjectService.ProjectService)({
      bootstrap: () => Effect.void as never,
    }),
    Layer.mock(Scheduler.Scheduler)({
      register: () => Effect.void,
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      streamDomainEvents: Stream.empty,
      getThreadShell: (id: ThreadId) => Effect.succeed(harness.shells.get(id) ?? null),
      dispatch: (command: OrchestrationV2ServerCommand) =>
        Effect.sync(() => {
          harness.commands.push(command);
          if (command.type === "thread.create") {
            harness.shells.set(
              command.threadId,
              makeShell({
                id: command.threadId,
                projectId: command.projectId,
                title: command.title,
              }),
            );
          }
          return {} as never;
        }),
    }),
  );
  return handoffsLayer.pipe(Layer.provideMerge(deps));
};

const seedBots = Effect.gen(function* () {
  const store = yield* UniversalStore.UniversalStore;
  const specs = [
    { id: BOT_A, title: "Nova", handle: "nova", permission: "full-access", createdAt: 10 },
    {
      id: BOT_B,
      title: "Writer",
      handle: "writer",
      permission: "approval-required",
      createdAt: 20,
    },
    {
      id: BOT_C,
      title: "Analyst",
      handle: "analyst",
      permission: "auto-accept-edits",
      createdAt: 30,
    },
    { id: BOT_D, title: "Planner", handle: "planner", permission: "full-access", createdAt: 40 },
    { id: BOT_E, title: "Checker", handle: "checker", permission: "full-access", createdAt: 50 },
    { id: BOT_F, title: "Finisher", handle: "finisher", permission: "full-access", createdAt: 60 },
  ] as const;
  for (const spec of specs) {
    yield* store.save({
      kind: "bot",
      id: spec.id,
      threadId: null,
      title: spec.title,
      data: {
        handle: spec.handle,
        instructions: `Help with ${spec.title.toLowerCase()} tasks.`,
        modelSelection: MODEL,
        permission: spec.permission,
        projectId: botProjectId(spec.id),
        workspaceRoot: `/tmp/universal-workspaces/${spec.id}`,
      },
      createdAt: spec.createdAt,
      updatedAt: spec.createdAt,
    });
  }
});

it.effect(
  "lists bots, enforces permission isolation, loop/cycle guards, 4-hop cap, and returns results",
  () => {
    const harness: Harness = { commands: [], shells: new Map() };
    const threadA = "universal-bot:thread-a";
    harness.shells.set(
      threadA,
      makeShell({ id: threadA, projectId: botProjectId(BOT_A), title: "Nova main" }),
    );

    return Effect.gen(function* () {
      yield* runMigrations();
      yield* seedBots;
      const handoffs = yield* UniversalHandoffs;
      const sql = yield* SqlClient.SqlClient;

      // 1. bot_list lists handles and marks caller as (you)
      const listed = yield* handoffs.listBots(threadA);
      assert.include(listed, "@nova (Nova (you))");
      assert.include(listed, "@writer (Writer)");

      // Non-bot and channel threads are refused
      const chatErr = yield* Effect.flip(handoffs.listBots("universal-chat:1"));
      assert.equal(chatErr.category, "forbidden");
      const channelErr = yield* Effect.flip(
        handoffs.listBots(`universal-bot:channel-${"c".repeat(32)}:${BOT_A}`),
      );
      assert.equal(channelErr.category, "forbidden");

      // 2. Self-handoff is refused
      const selfErr = yield* Effect.flip(
        handoffs.createHandoff(threadA, { to: "@nova", prompt: "Do this yourself" }),
      );
      assert.equal(selfErr.category, "forbidden");
      assert.include(selfErr.message, "itself");

      // 3. Hop 1: Nova (full-access) -> Writer (approval-required): NEVER escalates permission
      const hop1Text = yield* handoffs.createHandoff(threadA, {
        to: "@writer",
        prompt: "Draft the launch note",
      });
      assert.include(hop1Text, "hop 1 of 4");
      const createCmd = harness.commands.find((cmd) => cmd.type === "thread.create");
      assert.isDefined(createCmd);
      if (createCmd?.type === "thread.create") {
        assert.equal(createCmd.runtimeMode, "approval-required");
      }
      const startCmd = harness.commands.find((cmd) => cmd.type === "message.dispatch");
      assert.isDefined(startCmd);
      if (startCmd?.type === "message.dispatch") {
        assert.isTrue(startCmd.messageId.startsWith(HANDOFF_DELIVERY_PREFIX));
      }

      const { handoffs: threadAHandoffs } = yield* handoffs.listForThread(ThreadId.make(threadA));
      assert.equal(threadAHandoffs.length, 1);
      const hop1 = threadAHandoffs[0]!;
      assert.equal(hop1.depth, 1);
      assert.equal(hop1.status, "working");

      // 4. Active cycle check: Writer -> Nova refused while Nova -> Writer is working
      const cycleErr = yield* Effect.flip(
        handoffs.createHandoff(hop1.toThreadId, { to: "@nova", prompt: "Bounce back" }),
      );
      assert.equal(cycleErr.category, "forbidden");
      assert.include(cycleErr.message, "loop");

      // 5. Chain up to 4 hops succeeds; 5th hop refused
      yield* handoffs.createHandoff(hop1.toThreadId, { to: "@analyst", prompt: "Hop 2" });
      const hop2 = (yield* handoffs.listForThread(hop1.toThreadId)).handoffs[0]!;
      assert.equal(hop2.depth, 2);

      yield* handoffs.createHandoff(hop2.toThreadId, { to: "@planner", prompt: "Hop 3" });
      const hop3 = (yield* handoffs.listForThread(hop2.toThreadId)).handoffs[0]!;
      assert.equal(hop3.depth, 3);

      yield* handoffs.createHandoff(hop3.toThreadId, { to: "@checker", prompt: "Hop 4" });
      const hop4 = (yield* handoffs.listForThread(hop3.toThreadId)).handoffs[0]!;
      assert.equal(hop4.depth, 4);

      const hop5Err = yield* Effect.flip(
        handoffs.createHandoff(hop4.toThreadId, { to: "@finisher", prompt: "Hop 5" }),
      );
      assert.equal(hop5Err.category, "forbidden");
      assert.include(hop5Err.message, "4 hops");

      // 6. When Writer's run completes, checkCompletions marks hop1 completed and delivers result back to threadA
      yield* sql`
      INSERT INTO orchestration_v2_projection_runs (
        run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json
      ) VALUES (
        'run-writer-1', ${hop1.toThreadId}, 1, 'codex', 'completed',
        '2026-12-01T00:01:00.000Z', '2026-12-01T00:01:05.000Z', '{}'
      )
    `;
      yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
      ) VALUES (
        'item-writer-1', ${hop1.toThreadId}, 'run-writer-1', 1, 'assistant_message', 'completed',
        '2026-12-01T00:01:05.000Z',
        ${JSON.stringify({ text: "Launch note drafted and ready." })}
      )
    `;

      const finished = yield* handoffs.checkCompletions();
      assert.equal(finished, 1);

      const updated = (yield* handoffs.listForThread(ThreadId.make(threadA))).handoffs[0]!;
      assert.equal(updated.status, "completed");
      assert.equal(updated.resultSummary, "Launch note drafted and ready.");

      const returnCmd = harness.commands.find(
        (cmd) =>
          cmd.type === "message.dispatch" && cmd.messageId === `${HANDOFF_RESULT_PREFIX}${hop1.id}`,
      );
      assert.isDefined(returnCmd);
      if (returnCmd?.type === "message.dispatch") {
        assert.equal(returnCmd.threadId, threadA);
        assert.include(returnCmd.text, "Writer (@writer) finished your handoff");
        assert.include(returnCmd.text, "Launch note drafted and ready.");
      }
    }).pipe(Effect.provide(makeTestLayer(harness)));
  },
);

it.effect(
  "dispatches cross-mode @mentions from Chat and Build with bounded 4x240 excerpt and dedup",
  () => {
    const harness: Harness = { commands: [], shells: new Map() };
    const chatThread = "universal-chat:1";
    const buildThread = "build-thread-1";
    const chatProject = `universal-project:chat-${"a".repeat(32)}`;
    harness.shells.set(
      chatThread,
      makeShell({ id: chatThread, projectId: chatProject, title: "Q4 Planning" }),
    );
    harness.shells.set(
      buildThread,
      makeShell({ id: buildThread, projectId: "project-build-1", title: "Fix login" }),
    );

    return Effect.gen(function* () {
      yield* runMigrations();
      yield* seedBots;
      const handoffs = yield* UniversalHandoffs;
      const sql = yield* SqlClient.SqlClient;

      // Seed 6 prior messages in the Chat thread (only last 4 should be included, each <= 240 chars)
      for (let i = 1; i <= 6; i += 1) {
        const text =
          i === 5 ? `Long ${"x".repeat(300)} <t3_context>hidden</t3_context>` : `Prior turn ${i}`;
        yield* sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES (
          ${`msg-${i}`}, ${chatThread}, NULL, ${i % 2 === 0 ? "assistant" : "user"}, 0,
          ${`2026-12-01T00:00:0${i}.000Z`}, ${`2026-12-01T00:00:0${i}.000Z`},
          ${JSON.stringify({ text })}
        )
      `;
      }

      const first = yield* handoffs.handleUserMessageMention({
        threadId: chatThread,
        messageId: "msg-chat-mention",
        text: "Hey @writer please summarize this thread.",
      });
      assert.equal(first.length, 1);
      assert.equal(first[0]?.kind, "mention");
      assert.equal(first[0]?.toBotHandle, "writer");

      // Duplicate delivery for the same messageId is a no-op
      const duplicate = yield* handoffs.handleUserMessageMention({
        threadId: chatThread,
        messageId: "msg-chat-mention",
        text: "Hey @writer please summarize this thread.",
      });
      assert.equal(duplicate.length, 0);

      // Check bounded excerpt in dispatched prompt
      const chatMentionDispatch = harness.commands.find(
        (cmd) => cmd.type === "message.dispatch" && cmd.threadId === first[0]?.toThreadId,
      );
      assert.isDefined(chatMentionDispatch);
      if (chatMentionDispatch?.type === "message.dispatch") {
        assert.include(chatMentionDispatch.text, 'Chat conversation ("Q4 Planning"');
        assert.notInclude(chatMentionDispatch.text, "Prior turn 1");
        assert.notInclude(chatMentionDispatch.text, "Prior turn 2");
        assert.include(chatMentionDispatch.text, "Prior turn 3");
        assert.include(chatMentionDispatch.text, "Prior turn 6");
        assert.notInclude(chatMentionDispatch.text, "hidden");
      }

      // Mention from Build thread also works
      const buildMentions = yield* handoffs.handleUserMessageMention({
        threadId: buildThread,
        messageId: "msg-build-mention",
        text: "@nova please write release notes for this fix",
      });
      assert.equal(buildMentions.length, 1);
      assert.equal(buildMentions[0]?.toBotHandle, "nova");

      // Channel threads are strictly ignored
      const channelMentions = yield* handoffs.handleUserMessageMention({
        threadId: `universal-bot:channel-${"c".repeat(32)}:${BOT_A}`,
        messageId: "msg-channel-1",
        text: "@writer hello",
      });
      assert.equal(channelMentions.length, 0);

      // Handoff-generated messages never recursively trigger mentions
      const recursiveMentions = yield* handoffs.handleUserMessageMention({
        threadId: chatThread,
        messageId: `${HANDOFF_DELIVERY_PREFIX}abc`,
        text: "@writer hello",
      });
      assert.equal(recursiveMentions.length, 0);
    }).pipe(Effect.provide(makeTestLayer(harness)));
  },
);
