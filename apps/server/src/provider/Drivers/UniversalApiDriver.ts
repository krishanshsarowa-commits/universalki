/**
 * API-key connections for UniversalKi Chat. Each instance is one service and one key. Chats run in
 * a small agent process (`__api-chat-agent`) on the shared ACP layer, so they behave like every
 * other provider. The key reaches only that process and the service it belongs to.
 */
import {
  ProviderDriverKind,
  TextGenerationError,
  UniversalApiSettings,
  type ModelCapabilities,
  type OrchestrationV2ProviderCapabilities,
} from "@t3tools/contracts";
import {
  AcpProviderCapabilitiesV2,
  makeAcpAdapterV2,
  type AcpAdapterV2Flavor,
} from "@t3tools/provider-acp/server/adapter";
import * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { makeAcpNativeLoggerFactory } from "@t3tools/provider-acp/server/nativeLogging";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  buildServerProvider,
  providerModelsFromSettings,
  type ProviderProbeResult,
} from "@t3tools/provider-core/server/snapshotProbe";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { createModelCapabilities } from "@t3tools/shared/model";
import {
  resolveSelfInvocation,
  selfInvocationArgs,
  type SelfInvocation,
} from "@t3tools/shared/nodeRuntime";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as EffectAcpErrors from "effect-acp/errors";

import { API_CHAT_SET_MODEL_METHOD } from "../../apiChat/agentProtocol.ts";
import { BRAVE_SEARCH_KEY_ENV, TAVILY_SEARCH_KEY_ENV } from "../../apiChat/search.ts";
import {
  API_VENDORS,
  listApiModels,
  resolveApiEndpoint,
  UNIVERSAL_API_BASE_URL_ENV,
  UNIVERSAL_API_KEY_ENV,
  UNIVERSAL_API_VENDOR_ENV,
} from "../../apiChat/vendors.ts";

export const UNIVERSAL_API_DRIVER_KIND = ProviderDriverKind.make("universalApi");
const decodeSettings = Schema.decodeSync(UniversalApiSettings);
const MAINTENANCE = makeManualOnlyProviderMaintenanceCapabilities({
  provider: UNIVERSAL_API_DRIVER_KIND,
  packageName: null,
});
const API_MODEL_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Reasoning effort",
      type: "select",
      options: [
        {
          id: "default",
          label: "Default",
          isDefault: true,
          description: "Use the model's default thinking level.",
        },
        { id: "off", label: "Off", description: "Disable extended thinking when supported." },
        { id: "low", label: "Low", description: "Lighter, faster reasoning." },
        { id: "medium", label: "Medium", description: "Balanced reasoning depth." },
        { id: "high", label: "High", description: "Deeper reasoning for harder tasks." },
      ],
    },
  ],
});

const VALID_API_EFFORTS = new Set(["off", "low", "medium", "high"]);

function apiReasoningEffortFromSelection(
  options: ReadonlyArray<{ readonly id: string; readonly value: unknown }> | undefined,
): string | undefined {
  const value = options?.find((option) => option.id === "reasoningEffort")?.value;
  return typeof value === "string" && VALID_API_EFFORTS.has(value) ? value : undefined;
}

const CAPABILITIES = {
  ...AcpProviderCapabilitiesV2,
  sessions: { ...AcpProviderCapabilitiesV2.sessions, supportsModelSwitchInSession: true },
  tools: { ...AcpProviderCapabilitiesV2.tools, supportsMcpTools: true },
} satisfies OrchestrationV2ProviderCapabilities;

const unsupportedTextGeneration: ProviderTextGeneration = (() => {
  const unsupported = (operation: string) =>
    Effect.fail(
      new TextGenerationError({
        operation,
        detail: "API-key chats do not provide application text generation.",
      }),
    );
  return {
    generateCommitMessage: () => unsupported("generateCommitMessage"),
    generatePrContent: () => unsupported("generatePrContent"),
    generateBranchName: () => unsupported("generateBranchName"),
    generateThreadTitle: () => unsupported("generateThreadTitle"),
    generateReviewGuide: () => unsupported("generateReviewGuide"),
    generateTranscriptionPostProcessing: () => unsupported("generateTranscriptionPostProcessing"),
  };
})();

const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);

/** The agent writes its failures for the person chatting, so they are shown as they are. */
const promptFailure = (cause: unknown) =>
  makeProviderFailure({
    cause,
    ...(isAcpRequestError(cause) ? { message: cause.errorMessage, code: String(cause.code) } : {}),
    class: "provider_error",
  });

/**
 * The environment for the agent process: its own settings and nothing else from the app's
 * environment. `env` carries ELECTRON_RUN_AS_NODE across the ACP layer's process wrapper, which
 * clears it from what it starts.
 */
export function apiChatAgentSpawn(input: {
  readonly self: SelfInvocation;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly vendor: UniversalApiSettings["vendor"];
  readonly baseUrl: string;
}): AcpSessionRuntime.AcpSpawnInput {
  const { environment } = input;
  const allowed = [
    UNIVERSAL_API_KEY_ENV,
    BRAVE_SEARCH_KEY_ENV,
    TAVILY_SEARCH_KEY_ENV,
    "HOME",
    "PATH",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    // A bot's commands run as the person, so they need what a terminal would have.
    "USER",
    "LOGNAME",
    "SHELL",
    "DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "XDG_SESSION_TYPE",
    "DBUS_SESSION_BUS_ADDRESS",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
  ];
  const env: NodeJS.ProcessEnv = {
    ELECTRON_RUN_AS_NODE: "1",
    [UNIVERSAL_API_VENDOR_ENV]: input.vendor,
    [UNIVERSAL_API_BASE_URL_ENV]: input.baseUrl,
  };
  for (const name of allowed) {
    const value = environment[name];
    if (value !== undefined) env[name] = value;
  }
  return {
    command: "/usr/bin/env",
    args: [
      "ELECTRON_RUN_AS_NODE=1",
      input.self.command,
      ...selfInvocationArgs(input.self, ["__api-chat-agent"]),
    ],
    cwd: input.cwd,
    env,
    extendEnv: false,
  };
}

const probeFor = (settings: UniversalApiSettings, environment: NodeJS.ProcessEnv) =>
  Effect.promise(() =>
    listApiModels(
      resolveApiEndpoint({
        vendor: settings.vendor,
        baseUrl: settings.baseUrl,
        apiKey: environment[UNIVERSAL_API_KEY_ENV],
      }),
    ),
  );

function snapshotFor(
  settings: UniversalApiSettings,
  displayName: string | undefined,
  checkedAt: string,
  probe: ProviderProbeResult,
  listed: ReadonlyArray<{ readonly id: string; readonly name: string }>,
) {
  const label = API_VENDORS[settings.vendor].label;
  return buildServerProvider({
    presentation: {
      displayName: displayName ?? label,
      showInteractionModeToggle: false,
      supportedRuntimeModes: ["approval-required", "auto-accept-edits", "full-access"],
    },
    enabled: settings.enabled,
    checkedAt,
    models: providerModelsFromSettings(
      listed.map((model) => ({
        slug: model.id,
        name: model.name,
        isCustom: false,
        capabilities: API_MODEL_CAPABILITIES,
      })),
      settings.customModels,
      API_MODEL_CAPABILITIES,
    ),
    probe,
  });
}

export type UniversalApiDriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | Path.Path
  | McpProviderSessions.McpProviderSessions
  | ProviderEventLoggers.ProviderEventLoggers
  | ProviderHost.ProviderHost;

export const UniversalApiDriver: ProviderDriver<UniversalApiSettings, UniversalApiDriverEnv> = {
  driverKind: UNIVERSAL_API_DRIVER_KIND,
  metadata: {
    displayName: "API key",
    supportsMultipleInstances: true,
    hasDefaultInstance: false,
  },
  configSchema: UniversalApiSettings,
  defaultConfig: (): UniversalApiSettings => decodeSettings({}),
  create: Effect.fn("UniversalApiDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const processEnvironment = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const self = yield* resolveSelfInvocation();
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: UNIVERSAL_API_DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: UNIVERSAL_API_DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = { ...config, enabled } satisfies UniversalApiSettings;
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        DateTime.now.pipe(
          Effect.map((now) =>
            snapshotFor(
              settings.provider,
              displayName,
              DateTime.formatIso(now),
              { installed: true, version: null, status: "warning", auth: { status: "unknown" } },
              [],
            ),
          ),
          Effect.map(stampIdentity),
        ),
      checkProvider: Effect.gen(function* () {
        const now = DateTime.formatIso(yield* DateTime.now);
        const result = yield* probeFor(effectiveConfig, processEnvironment);
        const label = API_VENDORS[effectiveConfig.vendor].label;
        if (result.status === "ready") {
          return snapshotFor(
            effectiveConfig,
            displayName,
            now,
            {
              installed: true,
              version: null,
              status: "ready",
              auth: API_VENDORS[effectiveConfig.vendor].needsKey
                ? { status: "authenticated", type: "api_key", label: `${label} API key` }
                : { status: "unknown" },
            },
            result.models,
          );
        }
        return snapshotFor(
          effectiveConfig,
          displayName,
          now,
          {
            installed: true,
            version: null,
            status: result.status === "missing-key" ? "warning" : "error",
            auth:
              result.status === "unreachable"
                ? { status: "unknown" }
                : { status: "unauthenticated" },
            message: result.message,
          },
          [],
        );
      }).pipe(Effect.map(stampIdentity)),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: UNIVERSAL_API_DRIVER_KIND,
            instanceId,
            detail: "Failed to build the API key provider snapshot.",
            cause,
          }),
      ),
    );

    const providerEventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
    const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
    const flavor: AcpAdapterV2Flavor = {
      driver: UNIVERSAL_API_DRIVER_KIND,
      runtimeHarness: "UniversalKi",
      plainUserPrompt: true,
      capabilities: CAPABILITIES,
      mcpOverHttp: true,
      promptFailure,
      // The agent switches models in place (below), but its session/new lists no models, so the
      // switch is declared here; without it a thread can't change model between turns.
      modelOptionArrivesLate: true,
      // The agent has no model list of its own: the provider snapshot offers models to the picker.
      applyModelSelection: ({ runtime, startResult, modelSelection }) => {
        const reasoningEffort = apiReasoningEffortFromSelection(modelSelection.options);
        return runtime
          .request(API_CHAT_SET_MODEL_METHOD, {
            sessionId: startResult.sessionId,
            modelId: modelSelection.model,
            ...(reasoningEffort ? { reasoningEffort } : { reasoningEffort: null }),
          })
          .pipe(Effect.as(modelSelection.model));
      },
      makeRuntime: Effect.fn("UniversalApiDriver.makeRuntime")(function* (input) {
        const {
          runtimePolicy: _runtimePolicy,
          processEnvironment: mcpEnvironment,
          ...options
        } = input;
        const context = yield* Layer.build(
          AcpSessionRuntime.layer({
            ...options,
            spawn: apiChatAgentSpawn({
              self,
              cwd: input.cwd,
              environment: { ...processEnvironment, ...mcpEnvironment },
              vendor: effectiveConfig.vendor,
              baseUrl: effectiveConfig.baseUrl,
            }),
          }),
        );
        return yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
          Effect.provide(context),
        );
      }),
    };
    const orchestrationAdapter = yield* makeAcpAdapterV2({
      instanceId,
      flavor,
      selfInvocation: self,
      nativeLogging: (threadId) =>
        makeNativeLogger({
          nativeEventLogger: providerEventLoggers.native,
          provider: UNIVERSAL_API_DRIVER_KIND,
          threadId,
        }),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: UNIVERSAL_API_DRIVER_KIND,
            instanceId,
            detail: "Failed to build the API key chat adapter.",
            cause,
          }),
      ),
    );

    return {
      instanceId,
      driverKind: UNIVERSAL_API_DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      textGeneration: unsupportedTextGeneration,
    } satisfies ProviderInstance;
  }),
};
