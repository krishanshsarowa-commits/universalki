import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as RelayClient from "@t3tools/shared/relayClient";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as UniversalRemoteTunnel from "./UniversalRemoteTunnel.ts";

describe("UniversalRemoteTunnel helpers", () => {
  it("normalizes valid public https URLs and rejects http, loopback, and private hosts", () => {
    assert.equal(
      UniversalRemoteTunnel.normalizePublicHttpsUrl("https://My-PC.Example.com/"),
      "https://my-pc.example.com",
    );
    assert.equal(
      UniversalRemoteTunnel.normalizePublicHttpsUrl("https://abc-def.trycloudflare.com/path"),
      "https://abc-def.trycloudflare.com",
    );
    assert.isNull(UniversalRemoteTunnel.normalizePublicHttpsUrl("http://my-pc.example.com"));
    assert.isNull(UniversalRemoteTunnel.normalizePublicHttpsUrl("https://127.0.0.1:3773"));
    assert.isNull(UniversalRemoteTunnel.normalizePublicHttpsUrl("https://localhost:3773"));
    assert.isNull(UniversalRemoteTunnel.normalizePublicHttpsUrl("https://192.168.1.10:3773"));
    assert.isNull(
      UniversalRemoteTunnel.normalizePublicHttpsUrl("https://user:pass@pc.example.com"),
    );
  });

  it("extracts quick tunnel URLs and named tunnel readiness from cloudflared output", () => {
    assert.equal(
      UniversalRemoteTunnel.parseQuickTunnelUrlFromLine(
        "2026-12-09T03:00:00Z INF |  https://solar-comet-99.trycloudflare.com  |",
      ),
      "https://solar-comet-99.trycloudflare.com",
    );
    assert.isNull(UniversalRemoteTunnel.parseQuickTunnelUrlFromLine("https://example.com"));
    assert.isTrue(
      UniversalRemoteTunnel.isNamedTunnelReadyLine(
        "INF Registered tunnel connection connIndex=0 ip=198.41.192.7",
      ),
    );
  });
});

interface MockSpawn {
  readonly executablePath: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly stop: () => void;
  readonly emitLine: (line: string) => void;
  readonly emitExit: (code: number | null) => void;
}

describe("UniversalRemoteTunnel service", () => {
  it.effect(
    "starts off cleanly, installs and launches a Quick Tunnel, supports Named Tunnel token via env, and validates Custom HTTPS",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "uki-tunnel-test-" });
          const spawnQueue = yield* Queue.unbounded<MockSpawn>();

          let installed = false;
          let stopCount = 0;

          const mockRelay = Layer.succeed(RelayClient.RelayClient, {
            resolve: Effect.sync(() =>
              installed
                ? ({
                    status: "available",
                    executablePath: "/mock/bin/cloudflared",
                    source: "managed",
                    version: "2026.10.4",
                  } as const)
                : ({ status: "missing", version: "2026.10.4" } as const),
            ),
            install: Effect.die("unused"),
            installWithProgress: (report) =>
              Effect.gen(function* () {
                yield* report({ type: "progress", stage: "downloading" });
                installed = true;
                return {
                  status: "available",
                  executablePath: "/mock/bin/cloudflared",
                  source: "managed",
                  version: "2026.10.4",
                } as const;
              }),
            pruneManagedVersions: Effect.void,
          });

          const mockRunner: UniversalRemoteTunnel.TunnelProcessRunner = {
            spawn: (input) => {
              const handle = {
                stop: () => {
                  stopCount += 1;
                },
              };
              Queue.offerUnsafe(spawnQueue, {
                executablePath: input.executablePath,
                args: input.args,
                env: input.env,
                stop: handle.stop,
                emitLine: input.onLine,
                emitExit: (code) => input.onExit(code, null, null),
              });
              return handle;
            },
          };

          const configLayer = ServerConfig.ServerConfig.layerTest(tmp, {
            prefix: "uki-tunnel-state-",
          });
          const layer = UniversalRemoteTunnel.layerWithRunner(mockRunner).pipe(
            Layer.provide(mockRelay),
            Layer.provideMerge(configLayer),
            Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
          );

          yield* Effect.gen(function* () {
            const tunnel = yield* UniversalRemoteTunnel.UniversalRemoteTunnel;
            const serverConfig = yield* ServerConfig.ServerConfig;

            const awaitActiveUrl = (expected: string) =>
              tunnel.activePublicUrlChanges.pipe(
                Stream.filter((url) => url === expected),
                Stream.runHead,
              );

            // 1. Default off state makes zero downloads or spawns.
            const initial = yield* tunnel.status();
            assert.equal(initial.mode, "off");
            assert.equal(initial.phase, "off");
            assert.isNull(initial.publicUrl);

            // 2. Quick Tunnel installs cloudflared, spawns against loopback port, and captures URL.
            yield* tunnel.configure({ mode: "quick" });
            const firstSpawn = yield* Queue.take(spawnQueue);
            assert.deepEqual(firstSpawn.args, [
              "tunnel",
              "--no-autoupdate",
              "--url",
              `http://127.0.0.1:${serverConfig.port}`,
            ]);
            const quickReady = yield* Effect.forkChild(
              awaitActiveUrl("https://bright-star-42.trycloudflare.com"),
              { startImmediately: true },
            );
            firstSpawn.emitLine("INF | https://bright-star-42.trycloudflare.com |");
            yield* Fiber.join(quickReady);
            assert.equal(yield* tunnel.activePublicUrl, "https://bright-star-42.trycloudflare.com");
            const quickStatus = yield* tunnel.status();
            assert.equal(quickStatus.phase, "running");
            assert.isTrue(quickStatus.cloudflaredInstalled);

            // 3. Named Tunnel passes token strictly via TUNNEL_TOKEN env (never CLI args or status).
            const secretToken = "eyJ0ZXN0IjoidG9rZW4tc2VjcmV0In0=";
            yield* tunnel.configure({
              mode: "named",
              publicUrl: "https://pc.example.com/",
              namedToken: secretToken,
            });
            const secondSpawn = yield* Queue.take(spawnQueue);
            assert.isAtLeast(stopCount, 1);
            assert.deepEqual(secondSpawn.args, ["tunnel", "--no-autoupdate", "run"]);
            assert.equal(secondSpawn.env.TUNNEL_TOKEN, secretToken);
            const namedReady = yield* Effect.forkChild(awaitActiveUrl("https://pc.example.com"), {
              startImmediately: true,
            });
            secondSpawn.emitLine("INF Registered tunnel connection connIndex=0");
            yield* Fiber.join(namedReady);
            const namedStatus = yield* tunnel.status();
            assert.equal(namedStatus.publicUrl, "https://pc.example.com");
            assert.isTrue(namedStatus.hasNamedToken);
            assert.notInclude(JSON.stringify(namedStatus), secretToken);

            // 4. Custom HTTPS mode stops cloudflared and advertises custom URL directly.
            const customStatus = yield* tunnel.configure({
              mode: "custom",
              publicUrl: "https://proxy.example.org",
            });
            assert.equal(customStatus.mode, "custom");
            assert.equal(customStatus.phase, "running");
            assert.equal(customStatus.publicUrl, "https://proxy.example.org");
            assert.equal(yield* tunnel.activePublicUrl, "https://proxy.example.org");

            // 5. Rejects plain HTTP custom URL.
            const rejected = yield* Effect.flip(
              tunnel.configure({ mode: "custom", publicUrl: "http://192.168.1.5:3773" }),
            );
            assert.equal(rejected.category, "invalid-data");

            // 6. Turning off clears activePublicUrl cleanly.
            const offStatus = yield* tunnel.configure({ mode: "off" });
            assert.equal(offStatus.phase, "off");
            assert.isNull(yield* tunnel.activePublicUrl);
            assert.isTrue(path.isAbsolute(tmp));
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );
});
