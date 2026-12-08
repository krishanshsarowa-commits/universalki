/* Built-in no-Tailscale remote HTTPS access for UniversalKi ("UniversalKi Anywhere"):
 * manages a local SHA-256-verified cloudflared tunnel (Quick Tunnel or Named Tunnel token)
 * or a user-provided custom HTTPS reverse proxy URL, advertises it to paired phones, and
 * authorizes end-to-end TLS password/API-key delivery over the active tunnel host. */
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Spawns and streams line output from the managed cloudflared binary.
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";

import {
  UniversalError,
  type UniversalRemoteTunnelStatus,
  type UniversalTunnelConfigureInput,
  type UniversalTunnelMode,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as RelayClient from "@t3tools/shared/relayClient";
import { isLocalLoopbackHost, isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";

const CONFIG_FILE_NAME = "universal-remote-tunnel.json";
const QUICK_TUNNEL_URL_PATTERN = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com\b/i;
const NAMED_TUNNEL_READY_PATTERN = /Registered tunnel connection/i;
const NAMED_TUNNEL_FALLBACK_READY_MS = 4_000;
const RESTART_BACKOFF_MS = [2_000, 5_000, 10_000, 30_000] as const;

const PersistedTunnelConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    mode: Schema.Literals(["off", "quick", "named", "custom"]),
    publicUrl: Schema.NullOr(Schema.String),
    namedToken: Schema.NullOr(Schema.String),
  }),
);
type PersistedTunnelConfig = typeof PersistedTunnelConfigSchema.Type;

const decodePersistedConfig = Schema.decodeUnknownEffect(PersistedTunnelConfigSchema);
const encodePersistedConfig = Schema.encodeEffect(PersistedTunnelConfigSchema);

const DEFAULT_PERSISTED_CONFIG: PersistedTunnelConfig = {
  mode: "off",
  publicUrl: null,
  namedToken: null,
};

export interface TunnelProcessHandle {
  readonly stop: () => void;
}

export interface TunnelProcessSpawnInput {
  readonly executablePath: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly onLine: (line: string) => void;
  readonly onExit: (
    code: number | null,
    signal: NodeJS.Signals | null,
    errorMessage: string | null,
  ) => void;
}

export interface TunnelProcessRunner {
  readonly spawn: (input: TunnelProcessSpawnInput) => TunnelProcessHandle;
}

export function normalizePublicHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname.length === 0) return null;
  if (isLocalLoopbackHost(hostname) || isPrivateNetworkHost(hostname)) return null;
  if (NodeNet.isIP(hostname) !== 0) return null;
  return parsed.origin;
}

export function extractHostFromHttpsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    return parsed.host.toLowerCase();
  } catch {
    return null;
  }
}

export function parseQuickTunnelUrlFromLine(line: string): string | null {
  const match = QUICK_TUNNEL_URL_PATTERN.exec(line);
  if (!match?.[1]) return null;
  return `https://${match[1].toLowerCase()}.trycloudflare.com`;
}

export function isNamedTunnelReadyLine(line: string): boolean {
  return NAMED_TUNNEL_READY_PATTERN.test(line);
}

function formatInstallStage(stage: string): string {
  switch (stage) {
    case "checking":
      return "Checking cloudflared installation…";
    case "waiting_for_lock":
      return "Waiting for cloudflared installer…";
    case "downloading":
      return "Downloading cloudflared (verified SHA-256)…";
    case "verifying":
      return "Verifying cloudflared SHA-256 checksum…";
    case "installing":
      return "Installing cloudflared…";
    case "validating":
      return "Validating cloudflared binary…";
    case "activating":
      return "Activating cloudflared…";
    default:
      return "Preparing cloudflared…";
  }
}

function defaultProcessRunner(): TunnelProcessRunner {
  return {
    spawn: (input) => {
      const child = NodeChildProcess.spawn(input.executablePath, [...input.args], {
        env: { ...process.env, ...input.env },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      let exited = false;
      let stopped = false;
      const emitExit = (
        code: number | null,
        signal: NodeJS.Signals | null,
        errorMessage: string | null,
      ) => {
        if (exited) return;
        exited = true;
        input.onExit(code, signal, errorMessage);
      };
      const wireLines = (stream: NodeJS.ReadableStream | null) => {
        if (!stream) return;
        let buffer = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          buffer += chunk;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (line.length > 0) input.onLine(line);
          }
        });
        stream.on("end", () => {
          if (buffer.length > 0) {
            input.onLine(buffer);
            buffer = "";
          }
        });
      };
      wireLines(child.stdout);
      wireLines(child.stderr);
      child.once("error", (error) => {
        emitExit(null, null, error.message || "Could not start cloudflared.");
      });
      child.once("close", (code, signal) => {
        emitExit(code, signal, null);
      });
      return {
        stop: () => {
          if (stopped || exited) return;
          stopped = true;
          try {
            child.kill("SIGTERM");
          } catch {
            // Process already exited.
          }
          // @effect-diagnostics-next-line globalTimers:off -- SIGKILL fallback timer inside Node child process cleanup outside Effect.
          const forceKill = setTimeout(() => {
            if (exited) return;
            try {
              child.kill("SIGKILL");
            } catch {
              // Process already exited.
            }
          }, 2_000);
          forceKill.unref();
        },
      };
    },
  };
}

export interface UniversalRemoteTunnelShape {
  readonly status: () => Effect.Effect<UniversalRemoteTunnelStatus>;
  readonly subscribe: () => Stream.Stream<UniversalRemoteTunnelStatus>;
  readonly configure: (
    input: UniversalTunnelConfigureInput,
  ) => Effect.Effect<UniversalRemoteTunnelStatus, UniversalError>;
  readonly activePublicUrl: Effect.Effect<string | null>;
  readonly activePublicUrlChanges: Stream.Stream<string | null>;
}

export class UniversalRemoteTunnel extends Context.Service<
  UniversalRemoteTunnel,
  UniversalRemoteTunnelShape
>()("t3/universal/UniversalRemoteTunnel") {}

const makeWith = Effect.fn("UniversalRemoteTunnel.makeWith")(function* (
  runner: TunnelProcessRunner,
) {
  const config = yield* ServerConfig.ServerConfig;
  const relayClient = yield* RelayClient.RelayClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const scope = yield* Scope.Scope;

  const configPath = path.join(config.stateDir, CONFIG_FILE_NAME);
  const configureMutex = yield* Semaphore.make(1);
  const statusPubSub = yield* PubSub.sliding<UniversalRemoteTunnelStatus>(16);

  const nowIso = () => DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const readPersistedConfig = fs.readFileString(configPath).pipe(
    Effect.flatMap(decodePersistedConfig),
    Effect.orElseSucceed(() => DEFAULT_PERSISTED_CONFIG),
  );

  const writePersistedConfig = Effect.fn("UniversalRemoteTunnel.writePersistedConfig")(function* (
    next: PersistedTunnelConfig,
  ) {
    yield* fs.makeDirectory(config.stateDir, { recursive: true });
    const serialized = yield* encodePersistedConfig(next);
    const tmpPath = `${configPath}.tmp`;
    yield* fs.writeFileString(tmpPath, `${serialized}\n`);
    if (platform !== "win32") {
      yield* fs.chmod(tmpPath, 0o600).pipe(Effect.ignore);
    }
    yield* fs.rename(tmpPath, configPath);
    if (platform !== "win32") {
      yield* fs.chmod(configPath, 0o600).pipe(Effect.ignore);
    }
  });

  const initialPersisted = yield* readPersistedConfig;
  const initialRelay = yield* relayClient.resolve.pipe(
    Effect.orElseSucceed((): RelayClient.RelayClientStatus => ({
      status: "missing",
      version: RelayClient.CLOUDFLARED_VERSION,
    })),
  );

  const persistedRef = yield* Ref.make<PersistedTunnelConfig>(initialPersisted);
  const generationRef = yield* Ref.make(0);
  const activeProcessRef = yield* Ref.make<TunnelProcessHandle | null>(null);
  const activeFiberRef = yield* Ref.make<Fiber.Fiber<void, never> | null>(null);

  const initialTimestamp = yield* nowIso();
  const initialCustomValidUrl =
    initialPersisted.mode === "custom" && initialPersisted.publicUrl
      ? normalizePublicHttpsUrl(initialPersisted.publicUrl)
      : null;

  const statusRef = yield* Ref.make<UniversalRemoteTunnelStatus>({
    mode: initialPersisted.mode,
    phase: initialCustomValidUrl ? "running" : "off",
    publicUrl: initialCustomValidUrl,
    configuredUrl: initialPersisted.publicUrl,
    hasNamedToken: Boolean(initialPersisted.namedToken && initialPersisted.namedToken.length > 0),
    cloudflaredInstalled: initialRelay.status === "available",
    cloudflaredVersion: initialRelay.status === "available" ? initialRelay.version : null,
    installStage: null,
    message: initialCustomValidUrl ? "Advertising your custom HTTPS URL to paired phones." : null,
    updatedAt: initialTimestamp,
  });

  const publishStatus = Effect.fn("UniversalRemoteTunnel.publishStatus")(function* (
    patch: Partial<Omit<UniversalRemoteTunnelStatus, "updatedAt">>,
  ) {
    const updatedAt = yield* nowIso();
    const next = yield* Ref.updateAndGet(statusRef, (current) => ({
      ...current,
      ...patch,
      updatedAt,
    }));
    yield* PubSub.publish(statusPubSub, next);
    return next;
  });

  const stopActiveRuntime = Effect.gen(function* () {
    yield* Ref.update(generationRef, (gen) => gen + 1);
    const proc = yield* Ref.getAndSet(activeProcessRef, null);
    if (proc) {
      yield* Effect.sync(() => proc.stop());
    }
    const fiber = yield* Ref.getAndSet(activeFiberRef, null);
    if (fiber) {
      yield* Fiber.interrupt(fiber);
    }
  });

  yield* Effect.addFinalizer(() => stopActiveRuntime);

  const ensureCloudflared = Effect.fn("UniversalRemoteTunnel.ensureCloudflared")(function* (
    generation: number,
  ) {
    const current = yield* relayClient.resolve;
    if (current.status === "available") {
      yield* publishStatus({
        cloudflaredInstalled: true,
        cloudflaredVersion: current.version,
        installStage: null,
      });
      return current;
    }
    if (current.status === "unsupported") {
      return yield* new UniversalError({
        category: "unsupported",
        operation: "tunnel.install",
        message: `Managed cloudflared binary is not available for ${current.platform}-${current.arch}.`,
      });
    }
    yield* publishStatus({
      phase: "installing",
      installStage: "downloading",
      message: "Downloading cloudflared (verified SHA-256)…",
    });
    const installed = yield* relayClient
      .installWithProgress((event) =>
        Effect.gen(function* () {
          if (event.type !== "progress") return;
          if ((yield* Ref.get(generationRef)) !== generation) return;
          yield* publishStatus({
            phase: "installing",
            installStage: event.stage,
            message: formatInstallStage(event.stage),
          });
        }),
      )
      .pipe(
        Effect.mapError(
          (error) =>
            new UniversalError({
              category: "storage",
              operation: "tunnel.install",
              message: error.message,
              cause: error,
            }),
        ),
      );
    if ((yield* Ref.get(generationRef)) === generation) {
      yield* publishStatus({
        cloudflaredInstalled: true,
        cloudflaredVersion: installed.version,
        installStage: null,
      });
    }
    return installed;
  });

  const runTunnelSupervisor = Effect.fn("UniversalRemoteTunnel.runTunnelSupervisor")(function* (
    generation: number,
    target:
      | { readonly mode: "quick" }
      | { readonly mode: "named"; readonly publicUrl: string; readonly namedToken: string },
  ) {
    const services = yield* Effect.context<never>();
    const runEffect = (effect: Effect.Effect<void>) => {
      void Effect.runPromiseWith(services)(effect);
    };

    const installed = yield* ensureCloudflared(generation).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          if ((yield* Ref.get(generationRef)) === generation) {
            yield* publishStatus({
              phase: "error",
              publicUrl: null,
              installStage: null,
              message: error.message,
            });
          }
          return null;
        }),
      ),
    );
    if (!installed) return;

    let attempt = 0;
    while ((yield* Ref.get(generationRef)) === generation) {
      yield* publishStatus({
        phase: "starting",
        publicUrl: null,
        installStage: null,
        message:
          target.mode === "quick"
            ? "Starting Cloudflare Quick Tunnel…"
            : "Connecting Cloudflare Named Tunnel…",
      });

      const localOrigin = `http://127.0.0.1:${config.port}`;
      const args =
        target.mode === "quick"
          ? ["tunnel", "--no-autoupdate", "--url", localOrigin]
          : ["tunnel", "--no-autoupdate", "run"];
      const env: Record<string, string> =
        target.mode === "named" ? { TUNNEL_TOKEN: target.namedToken } : {};

      let ready = false;
      const markRunning = Effect.fn("UniversalRemoteTunnel.markRunning")(function* (
        url: string,
        msg: string,
      ) {
        if (ready) return;
        if ((yield* Ref.get(generationRef)) !== generation) return;
        ready = true;
        attempt = 0;
        yield* publishStatus({
          phase: "running",
          publicUrl: url,
          message: msg,
        });
      });

      const namedFallbackFiber =
        target.mode === "named"
          ? yield* Effect.sleep(Duration.millis(NAMED_TUNNEL_FALLBACK_READY_MS)).pipe(
              Effect.andThen(markRunning(target.publicUrl, "Cloudflare Named Tunnel is running.")),
              Effect.forkChild,
            )
          : null;

      const exitResult = yield* Effect.callback<{
        readonly code: number | null;
        readonly signal: NodeJS.Signals | null;
        readonly errorMessage: string | null;
      }>((resume) => {
        const proc = runner.spawn({
          executablePath: installed.executablePath,
          args,
          env,
          onLine: (line) => {
            if (target.mode === "quick") {
              const quickUrl = parseQuickTunnelUrlFromLine(line);
              if (quickUrl) {
                runEffect(markRunning(quickUrl, "Cloudflare Quick Tunnel is live."));
              }
            } else if (isNamedTunnelReadyLine(line)) {
              runEffect(markRunning(target.publicUrl, "Cloudflare Named Tunnel is live."));
            }
          },
          onExit: (code, signal, errorMessage) => {
            resume(Effect.succeed({ code, signal, errorMessage }));
          },
        });

        runEffect(Ref.set(activeProcessRef, proc));

        return Effect.sync(() => {
          proc.stop();
        });
      }).pipe(
        Effect.ensuring(
          namedFallbackFiber
            ? Fiber.interrupt(namedFallbackFiber).pipe(Effect.ignore)
            : Effect.void,
        ),
      );

      yield* Ref.set(activeProcessRef, null);
      if ((yield* Ref.get(generationRef)) !== generation) return;

      const backoffMs =
        RESTART_BACKOFF_MS[Math.min(attempt, RESTART_BACKOFF_MS.length - 1)] ?? 30_000;
      attempt += 1;
      const reason =
        exitResult.errorMessage ??
        (exitResult.code !== null
          ? `cloudflared exited with code ${exitResult.code}.`
          : `cloudflared stopped unexpectedly.`);
      yield* publishStatus({
        phase: "error",
        publicUrl: null,
        message: `${reason} Retrying in ${Math.round(backoffMs / 1000)}s…`,
      });
      yield* Effect.sleep(Duration.millis(backoffMs));
    }
  });

  const applyConfig = Effect.fn("UniversalRemoteTunnel.applyConfig")(function* (
    nextConfig: PersistedTunnelConfig,
  ) {
    yield* stopActiveRuntime;
    const generation = yield* Ref.get(generationRef);
    const hasNamedToken = Boolean(nextConfig.namedToken && nextConfig.namedToken.length > 0);

    if (nextConfig.mode === "off") {
      return yield* publishStatus({
        mode: "off",
        phase: "off",
        publicUrl: null,
        configuredUrl: nextConfig.publicUrl,
        hasNamedToken,
        installStage: null,
        message: null,
      });
    }

    if (nextConfig.mode === "custom") {
      const normalized = nextConfig.publicUrl
        ? normalizePublicHttpsUrl(nextConfig.publicUrl)
        : null;
      if (!normalized) {
        return yield* publishStatus({
          mode: "custom",
          phase: "error",
          publicUrl: null,
          configuredUrl: nextConfig.publicUrl,
          hasNamedToken,
          installStage: null,
          message: "Enter a public https:// URL (for example https://my-pc.example.com).",
        });
      }
      return yield* publishStatus({
        mode: "custom",
        phase: "running",
        publicUrl: normalized,
        configuredUrl: normalized,
        hasNamedToken,
        installStage: null,
        message: "Advertising your custom HTTPS URL to paired phones.",
      });
    }

    if (nextConfig.mode === "named") {
      const normalized = nextConfig.publicUrl
        ? normalizePublicHttpsUrl(nextConfig.publicUrl)
        : null;
      if (!normalized || !nextConfig.namedToken) {
        return yield* publishStatus({
          mode: "named",
          phase: "error",
          publicUrl: null,
          configuredUrl: nextConfig.publicUrl,
          hasNamedToken,
          installStage: null,
          message: "Enter both your Cloudflare Tunnel token and public https:// URL.",
        });
      }
      const status = yield* publishStatus({
        mode: "named",
        phase: "starting",
        publicUrl: null,
        configuredUrl: normalized,
        hasNamedToken: true,
        installStage: null,
        message: "Starting Cloudflare Named Tunnel…",
      });
      const fiber = yield* runTunnelSupervisor(generation, {
        mode: "named",
        publicUrl: normalized,
        namedToken: nextConfig.namedToken,
      }).pipe(Effect.forkIn(scope));
      yield* Ref.set(activeFiberRef, fiber);
      return status;
    }

    const status = yield* publishStatus({
      mode: "quick",
      phase: "starting",
      publicUrl: null,
      configuredUrl: nextConfig.publicUrl,
      hasNamedToken,
      installStage: null,
      message: "Starting Cloudflare Quick Tunnel…",
    });
    const fiber = yield* runTunnelSupervisor(generation, { mode: "quick" }).pipe(
      Effect.forkIn(scope),
    );
    yield* Ref.set(activeFiberRef, fiber);
    return status;
  });

  // Auto-start persisted tunnel mode on server boot without blocking startup.
  if (initialPersisted.mode === "quick" || initialPersisted.mode === "named") {
    yield* applyConfig(initialPersisted);
  }

  const status = () => Ref.get(statusRef);

  const subscribe = (): Stream.Stream<UniversalRemoteTunnelStatus> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const snapshot = yield* Ref.get(statusRef);
        const updates = Stream.fromPubSub(statusPubSub);
        return Stream.concat(Stream.make(snapshot), updates);
      }),
    );

  const configure = Effect.fn("UniversalRemoteTunnel.configure")(function* (
    input: UniversalTunnelConfigureInput,
  ) {
    return yield* configureMutex.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(persistedRef);
        const mode: UniversalTunnelMode = input.mode;

        let nextPublicUrl = current.publicUrl;
        if (input.publicUrl !== undefined) {
          const trimmed = input.publicUrl?.trim() ?? "";
          if (trimmed.length === 0) {
            nextPublicUrl = null;
          } else {
            const normalized = normalizePublicHttpsUrl(trimmed);
            if (!normalized) {
              return yield* new UniversalError({
                category: "invalid-data",
                operation: "tunnel.configure",
                message:
                  "Enter a valid public https:// URL (local IP addresses and http:// URLs are not allowed).",
              });
            }
            nextPublicUrl = normalized;
          }
        }

        let nextNamedToken = current.namedToken;
        if (input.namedToken !== undefined) {
          const trimmed = input.namedToken?.trim() ?? "";
          nextNamedToken = trimmed.length > 0 ? trimmed : null;
        }

        if (mode === "custom" && !nextPublicUrl) {
          return yield* new UniversalError({
            category: "invalid-data",
            operation: "tunnel.configure",
            message: "Enter your public https:// URL before enabling Custom HTTPS mode.",
          });
        }
        if (mode === "named" && (!nextPublicUrl || !nextNamedToken)) {
          return yield* new UniversalError({
            category: "invalid-data",
            operation: "tunnel.configure",
            message:
              "Provide both a Cloudflare Tunnel token and your tunnel's public https:// URL.",
          });
        }

        const nextConfig: PersistedTunnelConfig = {
          mode,
          publicUrl: nextPublicUrl,
          namedToken: nextNamedToken,
        };
        yield* writePersistedConfig(nextConfig).pipe(
          Effect.mapError(
            (cause) =>
              new UniversalError({
                category: "storage",
                operation: "tunnel.configure",
                message: "Could not save remote tunnel settings.",
                cause,
              }),
          ),
        );
        yield* Ref.set(persistedRef, nextConfig);
        return yield* applyConfig(nextConfig);
      }),
    );
  });

  const activePublicUrl = Ref.get(statusRef).pipe(
    Effect.map((current) => (current.phase === "running" ? current.publicUrl : null)),
  );

  const activePublicUrlChanges = subscribe().pipe(
    Stream.map((current) => (current.phase === "running" ? current.publicUrl : null)),
    Stream.changes,
  );

  return UniversalRemoteTunnel.of({
    status,
    subscribe,
    configure,
    activePublicUrl,
    activePublicUrlChanges,
  });
});

export const layerWithRunner = (runner: TunnelProcessRunner) =>
  Layer.effect(UniversalRemoteTunnel, makeWith(runner));

export const layer = layerWithRunner(defaultProcessRunner());
