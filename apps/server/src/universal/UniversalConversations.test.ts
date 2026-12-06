// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  CommandId,
  ProviderInstanceId,
  ProviderDriverKind,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as UniversalConversations from "./UniversalConversations.ts";
import * as UniversalStore from "./UniversalStore.ts";
import { purposeWorkspaceName } from "./workspace.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ServerConfig from "../config.ts";
import { createPendingAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const model = { instanceId: ProviderInstanceId.make("account-one"), model: "fixture" };
const database = Sqlite.layerMemory;
const registry = ProviderRegistry.layerFromAdapters([
  {
    instanceId: model.instanceId,
    driver: ProviderDriverKind.make("codex"),
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: () => Effect.die("Preparing a UniversalKi conversation must not start a provider"),
  } as ProviderAdapter.ProviderAdapterV2["Service"],
]);
const native = ThreadManagement.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProviderReplayHarness.layerWithRegistry({ name: "universal-conversations" }, registry, {
        databaseLayer: database,
        runEffectWorker: false,
      }),
      ServerSettings.layerTest({
        providerInstances: {
          [model.instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
        },
      }),
      CommandReceiptStore.layer.pipe(Layer.provide(database)),
    ),
  ),
);
const deletedProjects: Array<string> = [];
const projects = Layer.mock(ProjectService.ProjectService)({
  bootstrap: (input) =>
    Effect.succeed({
      created: true,
      project: {
        id: input.projectId,
        title: input.title,
        workspaceRoot: input.workspaceRoot,
        repositoryIdentity: null,
        faviconPath: null,
        defaultModelSelection: input.defaultModelSelection ?? null,
        defaultThreadEnvMode: null,
        scripts: [],
        pinnedAt: null,
        archivedAt: null,
        createdAt: "2026-11-03T00:00:00.000Z",
        updatedAt: "2026-11-03T00:00:00.000Z",
        deletedAt: null,
      },
    }),
  delete: (input) =>
    Effect.sync(() => {
      deletedProjects.push(input.projectId);
      return {} as never;
    }),
});
const layer = UniversalConversations.layer.pipe(
  Layer.provideMerge(UniversalStore.layer),
  Layer.provideMerge(native),
  Layer.provide(projects),
  Layer.provideMerge(
    ServerConfig.ServerConfig.layerTest("/disposable", { prefix: "universal-conversations-" }),
  ),
  Layer.provide(DocumentText.layer),
  Layer.provideMerge(database),
  Layer.provideMerge(NodeServices.layer),
);

it.effect(
  "creates distinct managed workspaces and real Supervised native thread records, replaying safely without a provider turn",
  () =>
    Effect.gen(function* () {
      const conversations = yield* UniversalConversations.UniversalConversations;
      const native = yield* ThreadManagement.ThreadManagementService;
      const fs = yield* FileSystem.FileSystem;
      const input = {
        requestId: "first",
        purpose: "chat" as const,
        title: "Chat",
        modelSelection: model,
      };
      const first = yield* conversations.prepare(input);
      const replay = yield* conversations.prepare(input);
      const second = yield* conversations.prepare({
        ...input,
        requestId: "second",
        purpose: "slides",
      });
      assert.equal(first.threadId, replay.threadId);
      assert.notEqual(first.workspaceRoot, second.workspaceRoot);
      assert.notEqual(first.threadId, second.threadId);
      const shell = yield* native.getThreadShell(first.threadId);
      assert.equal(shell?.runtimeMode, "approval-required");
      assert.equal(shell?.providerInstanceId, model.instanceId);
      assert.equal(shell?.activeRunId, null);
      assert.isTrue(yield* fs.exists(first.workspaceRoot + "/AGENTS.md"));
      assert.equal(
        (yield* conversations.prepare({ ...input, purpose: "research" }).pipe(Effect.result))._tag,
        "Failure",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "hands off imported transcript data explicitly and copies only selected Drive inputs",
  () =>
    Effect.gen(function* () {
      const conversations = yield* UniversalConversations.UniversalConversations;
      const store = yield* UniversalStore.UniversalStore;
      const fs = yield* FileSystem.FileSystem;
      yield* store.importLegacySnapshot({
        format: "universalki-legacy",
        version: 1,
        stores: {
          conversations: [
            {
              id: "old",
              title: "Old chat",
              messages: [{ role: "user", content: "Retain this history" }],
            },
          ],
          driveFiles: [
            { id: "yes", title: "Include", content: "selected-content" },
            { id: "no", title: "Exclude", content: "unselected-content" },
          ],
          memories: [
            { id: "yes", text: "Use concise answers" },
            { id: "no", text: "Unrelated private preference" },
          ],
        },
      });
      const old = (yield* store.list({ kind: "conversation" }))[0]!;
      const selected = (yield* store.list({ kind: "drive" })).find(
        (row) => row.title === "Include",
      )!;
      const memory = (yield* store.list({ kind: "memory" })).find(
        (row) => row.data["text"] === "Use concise answers",
      )!;
      const result = yield* conversations.prepare({
        requestId: "import",
        purpose: "chat",
        title: "Continue",
        modelSelection: model,
        importId: old.id,
        driveIds: [selected.id],
        memoryIds: [memory.id],
      });
      assert.include(
        yield* fs.readFileString(result.workspaceRoot + "/imported-context.json"),
        "Retain this history",
      );
      const files = yield* fs.readDirectory(result.workspaceRoot + "/inputs");
      assert.equal(files.length, 1);
      assert.equal(
        yield* fs.readFileString(result.workspaceRoot + "/inputs/" + files[0]),
        "selected-content",
      );
      assert.include(
        yield* fs.readFileString(result.workspaceRoot + "/AGENTS.md"),
        "not native session history",
      );
      const context = yield* fs.readFileString(result.workspaceRoot + "/selected-memory.json");
      assert.include(context, "Use concise answers");
      assert.notInclude(context, "Unrelated private preference");
      const fresh = yield* conversations.prepare({
        requestId: "fresh",
        purpose: "chat",
        title: "Fresh",
        modelSelection: model,
      });
      assert.isFalse(yield* fs.exists(fresh.workspaceRoot + "/selected-memory.json"));
      assert.equal(
        (yield* conversations
          .prepare({
            requestId: "missing",
            purpose: "chat",
            title: "Missing",
            modelSelection: model,
            memoryIds: ["missing"],
          })
          .pipe(Effect.result))._tag,
        "Failure",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("sends the first message with the request, once, even when the request is retried", () =>
  Effect.gen(function* () {
    const conversations = yield* UniversalConversations.UniversalConversations;
    const native = yield* ThreadManagement.ThreadManagementService;
    const input = {
      requestId: "with-message",
      purpose: "chat" as const,
      title: "who is winning",
      modelSelection: model,
      firstMessage: "who is winning the election",
    };
    const created = yield* conversations.prepare(input);
    yield* conversations.prepare(input);
    const projection = yield* native.getThreadProjection(created.threadId);
    const sent = projection.messages.filter((message) => message.role === "user");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.text, "who is winning the election");
    assert.equal(projection.thread.title, "who is winning");
  }).pipe(Effect.provide(layer)),
);

it.effect("sends files attached on the start screen with the first message", () =>
  Effect.gen(function* () {
    const conversations = yield* UniversalConversations.UniversalConversations;
    const native = yield* ThreadManagement.ThreadManagementService;
    const config = yield* ServerConfig.ServerConfig;
    const pendingId = createPendingAttachmentId("txt")!;
    NodeFS.writeFileSync(NodePath.join(config.attachmentsDir, pendingId + ".txt"), "north: 946");
    const input = {
      requestId: "with-file",
      purpose: "chat" as const,
      title: "What does it say",
      modelSelection: model,
      firstMessage: "What does it say?",
      firstMessageAttachments: [
        {
          type: "file" as const,
          id: ChatAttachmentId.make(pendingId),
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 10,
        },
      ],
    };
    const created = yield* conversations.prepare(input);
    yield* conversations.prepare(input);
    const projection = yield* native.getThreadProjection(created.threadId);
    const sent = projection.messages.filter((message) => message.role === "user");
    assert.equal(sent.length, 1);
    const attachment = sent[0]?.attachments[0];
    assert.equal(sent[0]?.attachments.length, 1);
    assert.equal(attachment?.name, "notes.txt");
    // Claimed for this chat: a copy under the chat's own id, not the upload's.
    assert.notEqual(attachment?.id, pendingId);
    const path = resolveAttachmentPath({
      attachmentsDir: config.attachmentsDir,
      attachment: attachment!,
    });
    assert.equal(NodeFS.readFileSync(path!, "utf8"), "north: 946");
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses files without a message, and a missing upload before making the chat", () =>
  Effect.gen(function* () {
    const conversations = yield* UniversalConversations.UniversalConversations;
    const store = yield* UniversalStore.UniversalStore;
    const native = yield* ThreadManagement.ThreadManagementService;
    const file = {
      type: "file" as const,
      id: ChatAttachmentId.make(createPendingAttachmentId("txt")!),
      name: "gone.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
    };
    const common = { purpose: "chat" as const, title: "Files", modelSelection: model };
    const withoutMessage = yield* conversations
      .prepare({ ...common, requestId: "files-only", firstMessageAttachments: [file] })
      .pipe(Effect.flip);
    assert.include(withoutMessage.message, "first message");
    const missing = yield* conversations
      .prepare({
        ...common,
        requestId: "file-gone",
        firstMessage: "Read this",
        firstMessageAttachments: [file],
      })
      .pipe(Effect.flip);
    assert.equal(missing.category, "invalid-data");
    assert.include(missing.message, "gone.txt");
    const records = yield* store.list({ kind: "conversation", metadataOnly: true });
    assert.isFalse(records.some((record) => record.title === "Files"));
    const threadId = ThreadId.make(`universal:${purposeWorkspaceName("chat", "file-gone")}`);
    assert.isUndefined((yield* native.getThreadShell(threadId)) ?? undefined);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "deleting a chat removes its thread, workspace and record, and keeps saved Drive files",
  () =>
    Effect.gen(function* () {
      const conversations = yield* UniversalConversations.UniversalConversations;
      const store = yield* UniversalStore.UniversalStore;
      const native = yield* ThreadManagement.ThreadManagementService;
      const fs = yield* FileSystem.FileSystem;
      const created = yield* conversations.prepare({
        requestId: "to-delete",
        purpose: "chat",
        title: "Private",
        modelSelection: model,
      });
      yield* fs.makeDirectory(created.workspaceRoot + "/.universalki-chat");
      yield* fs.writeFileString(created.workspaceRoot + "/.universalki-chat/s.json", "private");
      yield* store.save({
        kind: "drive",
        id: "kept-file",
        threadId: created.threadId,
        title: "Kept",
        data: { content: "<p>kept</p>" },
        createdAt: 1,
        updatedAt: 1,
      });
      yield* conversations.remove(created.threadId);
      assert.isFalse(yield* fs.exists(created.workspaceRoot));
      assert.isUndefined(yield* store.get("conversation", created.threadId));
      assert.isDefined(yield* store.get("drive", "kept-file"));
      assert.include(deletedProjects, created.projectId);
      const projection = yield* native.getThreadProjection(created.threadId).pipe(
        Effect.map((value) => value.thread.deletedAt !== null),
        Effect.orElseSucceed(() => true),
      );
      assert.isTrue(projection);
    }).pipe(Effect.provide(layer)),
);

it.effect("refuses to delete an imported transcript or an unknown chat", () =>
  Effect.gen(function* () {
    const conversations = yield* UniversalConversations.UniversalConversations;
    const store = yield* UniversalStore.UniversalStore;
    yield* store.importLegacySnapshot({
      format: "universalki-legacy",
      version: 1,
      stores: { conversations: [{ id: "old", title: "Old chat", messages: [] }] },
    });
    const imported = (yield* store.list({ kind: "conversation" }))[0]!;
    assert.equal((yield* conversations.remove(imported.id).pipe(Effect.result))._tag, "Failure");
    assert.isDefined(yield* store.get("conversation", imported.id));
    assert.equal((yield* conversations.remove("missing").pipe(Effect.result))._tag, "Failure");
  }).pipe(Effect.provide(layer)),
);

it.effect("cleans up chats deleted elsewhere and leaves live chats alone", () =>
  Effect.gen(function* () {
    const conversations = yield* UniversalConversations.UniversalConversations;
    const store = yield* UniversalStore.UniversalStore;
    const native = yield* ThreadManagement.ThreadManagementService;
    const fs = yield* FileSystem.FileSystem;
    const common = { purpose: "chat" as const, title: "Chat", modelSelection: model };
    const gone = yield* conversations.prepare({ ...common, requestId: "gone" });
    const live = yield* conversations.prepare({ ...common, requestId: "live" });
    yield* native.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("test-delete"),
      threadId: gone.threadId,
    });
    assert.equal(yield* conversations.sweepDeleted, 1);
    assert.isFalse(yield* fs.exists(gone.workspaceRoot));
    assert.isUndefined(yield* store.get("conversation", gone.threadId));
    assert.isTrue(yield* fs.exists(live.workspaceRoot));
    assert.isDefined(yield* store.get("conversation", live.threadId));
    assert.equal(yield* conversations.sweepDeleted, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("never removes a folder it could not have created", () =>
  Effect.gen(function* () {
    const conversations = yield* UniversalConversations.UniversalConversations;
    const store = yield* UniversalStore.UniversalStore;
    const fs = yield* FileSystem.FileSystem;
    const outside = yield* fs.makeTempDirectoryScoped({ prefix: "not-a-chat-" });
    yield* fs.writeFileString(outside + "/precious.txt", "keep");
    yield* store.save({
      kind: "conversation",
      id: "universal:forged",
      threadId: "universal:forged",
      title: "Forged",
      data: { workspaceRoot: outside, projectId: "not-universal" },
      createdAt: 1,
      updatedAt: 1,
    });
    assert.equal(yield* conversations.sweepDeleted, 1);
    assert.isTrue(yield* fs.exists(outside + "/precious.txt"));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
