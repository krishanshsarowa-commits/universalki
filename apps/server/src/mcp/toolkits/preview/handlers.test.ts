import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  PreviewTabId,
  ProviderInstanceId,
  ThreadId,
  type PreviewAutomationRequest,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { flow } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import {
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { claimPreviewRecording, layerStandard } from "./handlers.ts";
import { PreviewStandardToolkit } from "./tools.ts";

const withPreviewScope = flow(
  Effect.provideService(McpInvocationContext.McpInvocationContext, {
    environmentId: EnvironmentId.make("environment-1"),
    requestNamespace: "provider-session-1",
    thread: {
      threadId: ThreadId.make("thread-1"),
      providerSessionId: "provider-session-1",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["preview"] as const),
    issuedAt: 1,
  }),
  Effect.provide(
    Layer.mergeAll(PreviewAutomationBroker.layer, liveThreadsLayer).pipe(
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

it.effect("preview_open navigates the opened tab to a dev server in one tool call", () =>
  Effect.gen(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
    const connected = yield* Deferred.make<void>();
    const tabId = PreviewTabId.make("opened-tab");
    const target = {
      kind: "environment-port" as const,
      port: 3000,
      path: "/settings?tab=account",
    };
    const requests: PreviewAutomationRequest[] = [];
    const status = {
      available: true,
      visible: false,
      tabId,
      url: "http://localhost:3000/settings?tab=account",
      title: "Settings",
      loading: false,
    };
    const events = yield* broker.connect({
      clientId: "client-1",
      environmentId: scope.environmentId,
    });
    yield* Stream.runForEach(events, (event) => {
      if (event.type === "connected") return Deferred.succeed(connected, undefined);
      requests.push(event.request);
      return broker.respond({
        clientId: "client-1",
        connectionId: event.connectionId,
        requestId: event.request.requestId,
        ok: true,
        result: event.request.operation === "open" ? { ...status, url: "about:blank" } : status,
      });
    }).pipe(Effect.forkScoped);
    yield* Deferred.await(connected);
    const toolkit = yield* PreviewStandardToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(layerStandard)),
    );
    const results = yield* toolkit
      .handle("preview_open", {
        url: "http://localhost:3000",
        target,
        open: false,
        reuseExistingTab: false,
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(results.at(-1)?.result).toEqual(status);
    expect(requests.map(({ operation, input }) => ({ operation, input }))).toEqual([
      { operation: "open", input: { open: false, show: false, reuseExistingTab: false } },
      { operation: "navigate", input: { target } },
    ]);
    expect(requests[1]?.tabId).toBe(tabId);
    expect(requests[1]?.tabIdExplicit).toBe(true);
  }).pipe(withPreviewScope),
);

it.effect(
  "preview_navigate automatically opens a tab when none exists and no tabId is pinned",
  () =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
      const connected = yield* Deferred.make<void>();
      const tabId = PreviewTabId.make("auto-opened-tab");
      const requests: PreviewAutomationRequest[] = [];
      const status = {
        available: true,
        visible: true,
        tabId,
        url: "https://example.com/",
        title: "Example",
        loading: false,
      };
      const events = yield* broker.connect({
        clientId: "client-1",
        environmentId: scope.environmentId,
      });
      yield* Stream.runForEach(events, (event) => {
        if (event.type === "connected") return Deferred.succeed(connected, undefined);
        requests.push(event.request);
        if (event.request.operation === "navigate") {
          return broker.respond({
            clientId: "client-1",
            connectionId: event.connectionId,
            requestId: event.request.requestId,
            ok: false,
            error: {
              _tag: "PreviewAutomationTabNotFoundError",
              message: "No server preview tab is open for this thread. Call preview_open first.",
            },
          });
        }
        return broker.respond({
          clientId: "client-1",
          connectionId: event.connectionId,
          requestId: event.request.requestId,
          ok: true,
          result: status,
        });
      }).pipe(Effect.forkScoped);
      yield* Deferred.await(connected);
      const toolkit = yield* PreviewStandardToolkit.pipe(
        Effect.provide(McpToolAccess.HandlersLayer.layer(layerStandard)),
      );
      const results = yield* toolkit
        .handle("preview_navigate", { url: "https://example.com" })
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(results.at(-1)?.result).toEqual(status);
      expect(requests.map(({ operation, input }) => ({ operation, input }))).toEqual([
        { operation: "navigate", input: { url: "https://example.com" } },
        { operation: "open", input: { url: "https://example.com", reuseExistingTab: true } },
      ]);
    }).pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment-1"),
        requestNamespace: "provider-session-1",
        thread: {
          threadId: ThreadId.make("thread-1"),
          providerSessionId: "provider-session-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["preview"] as const),
        issuedAt: 1,
      }),
      Effect.provide(
        Layer.mergeAll(PreviewAutomationBroker.layer, liveThreadsLayer).pipe(
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
);

it.effect("routes expanded browser history, diagnostics, profile, and workflow tools", () =>
  Effect.gen(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
    const connected = yield* Deferred.make<void>();
    const tabId = PreviewTabId.make("tab-1");
    const requests: PreviewAutomationRequest[] = [];
    const status = {
      available: true,
      visible: true,
      tabId,
      url: "https://shop.test/items",
      title: "Items",
      loading: false,
    };
    const events = yield* broker.connect({
      clientId: "client-1",
      environmentId: scope.environmentId,
      supportedOperations: [
        "status",
        "back",
        "forward",
        "reload",
        "downloads",
        "consoleLogs",
        "networkLogs",
        "profileCreate",
        "profileRename",
        "profileDelete",
        "workflowStart",
        "workflowStop",
      ],
    });
    yield* Stream.runForEach(events, (event) => {
      if (event.type === "connected") return Deferred.succeed(connected, undefined);
      requests.push(event.request);
      const resultByOp: Record<string, unknown> = {
        back: status,
        reload: status,
        downloads: { downloads: [] },
        consoleLogs: { consoleEntries: [] },
        networkLogs: { networkEntries: [] },
        profileCreate: {
          profile: { id: "profile-1", name: "Shop" },
          profiles: [{ id: "profile-1", name: "Shop" }],
        },
        profileRename: {
          profile: { id: "profile-1", name: "Shop 2" },
          profiles: [{ id: "profile-1", name: "Shop 2" }],
        },
        profileDelete: {
          deletedProfileId: "profile-1",
          profiles: [],
        },
        workflowStart: {
          tabId,
          recording: true,
          startedAt: "2026-11-30T10:00:00.000Z",
          startUrl: "https://shop.test/items",
        },
        workflowStop: {
          steps: [],
          startedAt: "2026-11-30T10:00:00.000Z",
          stoppedAt: "2026-11-30T10:00:05.000Z",
          startUrl: "https://shop.test/items",
          markdown: "# Browser workflow",
        },
      };
      return broker.respond({
        clientId: "client-1",
        connectionId: event.connectionId,
        requestId: event.request.requestId,
        ok: true,
        result: resultByOp[event.request.operation] ?? status,
      });
    }).pipe(Effect.forkScoped);
    yield* Deferred.await(connected);
    const toolkit = yield* PreviewStandardToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(layerStandard)),
    );
    yield* toolkit
      .handle("preview_history", { tabId, action: "back" })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_history", { tabId, action: "reload", hardReload: true })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_downloads", { tabId, limit: 5 })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_console_logs", { tabId, level: "error" })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_network_logs", { tabId, failedOnly: true })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_profile_create", { name: "Shop" })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_profile_rename", { profileId: "profile-1", name: "Shop 2" })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_profile_delete", { profileId: "profile-1" })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_workflow_start", { tabId })
      .pipe(Stream.unwrap, Stream.runCollect);
    yield* toolkit
      .handle("preview_workflow_stop", { tabId })
      .pipe(Stream.unwrap, Stream.runCollect);

    expect(requests.map((r) => r.operation)).toEqual([
      "back",
      "reload",
      "downloads",
      "consoleLogs",
      "networkLogs",
      "profileCreate",
      "profileRename",
      "profileDelete",
      "workflowStart",
      "workflowStop",
    ]);
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment-1"),
      requestNamespace: "provider-session-1",
      thread: {
        threadId: ThreadId.make("thread-1"),
        providerSessionId: "provider-session-1",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["preview"] as const),
      issuedAt: 1,
    }),
    Effect.provide(
      Layer.mergeAll(PreviewAutomationBroker.layer, liveThreadsLayer).pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

describe("claimPreviewRecording", () => {
  it.effect("overlapping and repeated claims return the same retained recording", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const uploadedAttachmentId = createPendingAttachmentId(".webm");
      const pendingPath = path.join(config.attachmentsDir, `${uploadedAttachmentId}.webm`);
      yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fileSystem.writeFileString(pendingPath, "video!");
      const response = {
        id: "desktop-recording",
        tabId: "tab-1",
        path: "/desktop/recording.webm",
        mimeType: "video/webm",
        sizeBytes: 6,
        createdAt: "2026-09-07T00:00:00.000Z",
        uploadedAttachmentId,
      };
      const claim = claimPreviewRecording(ThreadId.make("thread-1"), response);
      const [first, second] = yield* Effect.all([claim, claim], { concurrency: "unbounded" });
      expect(first).toEqual(second);
      expect(yield* claim).toEqual(first);
      expect(yield* fileSystem.readFileString(first.path)).toBe("video!");
      expect(yield* fileSystem.exists(pendingPath)).toBe(false);
      const wrongThread = yield* claimPreviewRecording(ThreadId.make("thread-2"), response).pipe(
        Effect.result,
      );
      expect(wrongThread._tag).toBe("Failure");
      const wrongPath = yield* claimPreviewRecording(ThreadId.make("thread-1"), {
        ...response,
        uploadedAttachmentId: `../${uploadedAttachmentId}`,
      }).pipe(Effect.result);
      expect(wrongPath._tag).toBe("Failure");
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-preview-recording-" }).pipe(
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );

  it.effect.each([5])(
    "claims only a complete uploaded recording (reported bytes: %s)",
    (sizeBytes) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const uploadedAttachmentId = createPendingAttachmentId(".webm");
        const pendingPath = path.join(config.attachmentsDir, `${uploadedAttachmentId}.webm`);
        yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
        yield* fileSystem.writeFileString(pendingPath, "video!");
        const response = {
          id: "desktop-recording",
          tabId: "tab-1",
          path: "/desktop/recording.webm",
          mimeType: "video/webm",
          sizeBytes,
          createdAt: "2026-09-07T00:00:00.000Z",
          uploadedAttachmentId,
        };
        const result = yield* claimPreviewRecording(ThreadId.make("thread-1"), response).pipe(
          Effect.result,
        );
        if (sizeBytes === 6) {
          expect(result._tag).toBe("Success");
          if (result._tag !== "Success") return;
          expect(result.success.path).not.toBe(response.path);
          expect(parseThreadSegmentFromAttachmentId(result.success.id)).toBe("thread-1");
          expect(yield* fileSystem.readFileString(result.success.path)).toBe("video!");
          expect(yield* fileSystem.exists(pendingPath)).toBe(false);
        } else {
          expect(result._tag).toBe("Failure");
          if (result._tag !== "Failure") return;
          expect(result.failure._tag).toBe("PreviewAutomationRecordingTransferError");
          expect(yield* fileSystem.exists(pendingPath)).toBe(true);
        }
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-preview-recording-" }).pipe(
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          ),
        ),
      ),
  );
});
