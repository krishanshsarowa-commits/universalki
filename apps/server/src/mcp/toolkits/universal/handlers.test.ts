import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";
import * as UniversalService from "../../../universal/UniversalService.ts";
import * as UniversalStore from "../../../universal/UniversalStore.ts";
import * as CodeSandbox from "../../../universal/CodeSandbox.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
const layer = McpHttpServer.layerUniversalToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(UniversalService.layer.pipe(Layer.provide(CodeSandbox.layer))),
  Layer.provideMerge(UniversalStore.layer),
  Layer.provide(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
    }),
  ),
  Layer.provide(Layer.mergeAll(Sqlite.layerMemory, NodeServices.layer)),
);
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "fixture", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "fixture", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const owner = ThreadId.make("owner");
const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
  client: undefined,
  thread: {
    threadId: owner,
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};
it.effect(
  "serves only caller records, omits active HTML, and refuses a mismatched provider before writes",
  () =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      const server = yield* McpServer.McpServer;
      for (const id of ["owner", "other"])
        yield* store.save({
          kind: "drive",
          id,
          threadId: id,
          title: id,
          data: { content: "<script>private-content</script>" },
          createdAt: 0,
          updatedAt: 0,
        });
      const result = yield* server.callTool({
        name: "universal_records",
        arguments: { kind: "drive" },
      });
      const text = JSON.stringify(result);
      assert.include(text, "owner");
      assert.notInclude(text, "other");
      assert.notInclude(text, "private-content");
      const refused = yield* server
        .callTool({
          name: "universal_tool",
          arguments: { command: { type: "remember", text: "must-not-save" } },
        })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            ...scope,
            thread: {
              ...scope.thread!,
              providerInstanceId: ProviderInstanceId.make("wrong-account"),
            },
          }),
        );
      assert.isTrue(refused.isError);
      assert.equal((yield* store.list({ kind: "memory" })).length, 0);
    }).pipe(
      Effect.provide(layer),
      Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
);
