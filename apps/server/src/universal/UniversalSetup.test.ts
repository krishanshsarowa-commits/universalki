// @effect-diagnostics nodeBuiltinImport:off - a real home folder and a real local HTTP server stand in for OpenCode's install and Ollama.
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as ServerSettings from "../serverSettings.ts";
import * as UniversalBots from "./UniversalBots.ts";
import * as UniversalSetup from "./UniversalSetup.ts";

const patches: Array<unknown> = [];
const adopted: Array<unknown> = [];

const setupWith = (ollamaUrl: string) =>
  UniversalSetup.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ServerSettings.ServerSettingsService)({
          updateSettings: (patch) =>
            Effect.sync(() => {
              patches.push(patch);
              return {} as never;
            }),
        }),
        Layer.mock(UniversalBots.UniversalBots)({
          adoptStarterModel: (selection) =>
            Effect.sync(() => {
              adopted.push(selection);
              return "bot-nova";
            }),
        }),
        NodeServices.layer,
      ),
    ),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ UNIVERSALKI_OLLAMA_URL: ollamaUrl })),
    ),
  );

/** A stand-in Ollama that lists two models, as `GET /api/tags` does. */
const ollamaStandIn = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ server: NodeHttp.Server; url: string }>((resolve) => {
        const server = NodeHttp.createServer((request, response) => {
          response.writeHead(request.url === "/api/tags" ? 200 : 404, {
            "content-type": "application/json",
          });
          response.end(
            JSON.stringify({ models: [{ name: "llama3.2:latest" }, { name: "qwen3:4b" }] }),
          );
        });
        server.listen(0, "127.0.0.1", () => {
          const address = server.address() as { port: number };
          resolve({ server, url: `http://127.0.0.1:${address.port}` });
        });
      }),
  ),
  ({ server }) => Effect.promise(() => new Promise<void>((done) => server.close(() => done()))),
);

/** A temporary home folder, removed when the test ends. */
const tempHome = (withOpenCode: boolean) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "universalki-setup-"));
      if (withOpenCode) {
        NodeFS.mkdirSync(NodePath.join(home, ".opencode", "bin"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(home, ".opencode", "bin", "opencode"), "#!/bin/sh\n", {
          mode: 0o755,
        });
      }
      return home;
    }),
    (home) => Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
  );

it.effect("finds OpenCode where its installer puts it, and Ollama with its models", () =>
  Effect.gen(function* () {
    const { url } = yield* ollamaStandIn;
    const home = yield* tempHome(true);
    const finds = yield* Effect.gen(function* () {
      const setup = yield* UniversalSetup.UniversalSetup;
      return yield* setup.finds();
    }).pipe(
      Effect.provide(setupWith(url)),
      Effect.provideService(HostProcess.Environment, { HOME: home, PATH: "/nonexistent-bin" }),
    );
    assert.deepEqual(finds, {
      opencodePath: NodePath.join(home, ".opencode", "bin", "opencode"),
      ollama: { running: true, baseUrl: url, models: ["llama3.2:latest", "qwen3:4b"] },
    });
  }).pipe(Effect.scoped),
);

it.effect("finds OpenCode under USERPROFILE as opencode.exe on Windows", () =>
  Effect.gen(function* () {
    const home = yield* tempHome(false);
    const binDir = NodePath.join(home, ".opencode", "bin");
    NodeFS.mkdirSync(binDir, { recursive: true });
    const winBinary = NodePath.join(binDir, "opencode.exe");
    NodeFS.writeFileSync(winBinary, "exe");
    const finds = yield* Effect.gen(function* () {
      const setup = yield* UniversalSetup.UniversalSetup;
      return yield* setup.finds();
    }).pipe(
      Effect.provide(setupWith("http://127.0.0.1:9")),
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, { USERPROFILE: home, PATH: "" }),
    );
    assert.equal(finds.opencodePath, winBinary);
  }).pipe(Effect.scoped),
);

it.effect("finds nothing when neither is there", () =>
  Effect.gen(function* () {
    const home = yield* tempHome(false);
    const finds = yield* Effect.gen(function* () {
      const setup = yield* UniversalSetup.UniversalSetup;
      return yield* setup.finds();
    }).pipe(
      // A port nothing listens on, as on a computer without Ollama.
      Effect.provide(setupWith("http://127.0.0.1:9")),
      Effect.provideService(HostProcess.Environment, { HOME: home, PATH: "/nonexistent-bin" }),
    );
    assert.deepEqual(finds, {
      opencodePath: null,
      ollama: { running: false, baseUrl: "http://127.0.0.1:9", models: [] },
    });
  }).pipe(Effect.scoped),
);

it.effect("saves the chosen model for Chat and gives it to the starter bot", () =>
  Effect.gen(function* () {
    patches.length = 0;
    adopted.length = 0;
    const selection = {
      instanceId: ProviderInstanceId.make("opencode"),
      model: "opencode/beam-free",
    };
    const result = yield* Effect.gen(function* () {
      const setup = yield* UniversalSetup.UniversalSetup;
      return yield* setup.finish({ modelSelection: selection });
    }).pipe(Effect.provide(setupWith("http://127.0.0.1:9")));
    assert.deepEqual(result, { starterBotId: "bot-nova" });
    assert.deepEqual(patches, [{ universalChatModelSelection: selection }]);
    assert.deepEqual(adopted, [selection]);
  }),
);
