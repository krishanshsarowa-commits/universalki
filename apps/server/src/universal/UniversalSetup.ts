import {
  UniversalError,
  type UniversalSetupFinds,
  type UniversalSetupFinishInput,
  type UniversalSetupFinishResult,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { listApiModels, resolveApiEndpoint } from "../apiChat/vendors.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UniversalBots from "./UniversalBots.ts";

/**
 * A first start with nothing connected: what this computer already has that a click can switch
 * on, and the model that click chose, for Chat and for the starter bot.
 */
export class UniversalSetup extends Context.Service<
  UniversalSetup,
  {
    readonly finds: () => Effect.Effect<UniversalSetupFinds, UniversalError>;
    readonly finish: (
      input: UniversalSetupFinishInput,
    ) => Effect.Effect<UniversalSetupFinishResult, UniversalError>;
  }
>()("t3/universal/UniversalSetup") {}

/** Ollama answers at once when it's running; a first screen shouldn't wait on one that isn't. */
const OLLAMA_WAIT_MS = 2000;
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

const isUniversalError = Schema.is(UniversalError);
const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
  isUniversalError(cause)
    ? cause
    : new UniversalError({ category: "storage", operation, message, cause });

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const bots = yield* UniversalBots.UniversalBots;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A stand-in can answer elsewhere in tests; people use Ollama's usual address.
  const ollamaUrl = yield* Config.String("UNIVERSALKI_OLLAMA_URL").pipe(
    Config.withDefault(DEFAULT_OLLAMA_URL),
  );

  /** On PATH, or where OpenCode's own installer puts it, which a desktop's PATH may not have. */
  const findOpenCode = Effect.gen(function* () {
    const onPath = yield* resolveCommandPath("opencode").pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    if (onPath) return onPath;
    const env = yield* HostProcess.Environment;
    const platform = yield* HostProcess.Platform;
    const home = env.HOME || env.USERPROFILE;
    if (!home) return null;
    const candidates =
      platform === "win32" ? ["opencode.exe", "opencode.cmd", "opencode"] : ["opencode"];
    for (const binary of candidates) {
      const installed = path.join(home, ".opencode", "bin", binary);
      if (yield* fs.exists(installed).pipe(Effect.orElseSucceed(() => false))) {
        return installed;
      }
    }
    return null;
  });

  const findOllama = Effect.tryPromise({
    try: (signal) =>
      listApiModels(
        resolveApiEndpoint({ vendor: "ollama", baseUrl: ollamaUrl }),
        fetch,
        AbortSignal.any([signal, AbortSignal.timeout(OLLAMA_WAIT_MS)]),
      ),
    catch: (cause) =>
      new UniversalError({
        category: "unsupported",
        operation: "setup-finds",
        message: "Ollama couldn't be reached.",
        cause,
      }),
  }).pipe(
    Effect.map((result) => ({
      running: result.status === "ready",
      baseUrl: ollamaUrl,
      models: result.status === "ready" ? result.models.map((model) => model.id) : [],
    })),
    Effect.orElseSucceed(() => ({ running: false, baseUrl: ollamaUrl, models: [] })),
  );

  const finds = Effect.fn("UniversalSetup.finds")(
    function* () {
      const [opencodePath, ollama] = yield* Effect.all([findOpenCode, findOllama], {
        concurrency: "unbounded",
      });
      return { opencodePath, ollama };
    },
    Effect.mapError(asUniversalError("setup-finds", "This computer couldn't be checked.")),
  );

  const finish = Effect.fn("UniversalSetup.finish")(
    function* (input: UniversalSetupFinishInput) {
      yield* settings.updateSettings({ universalChatModelSelection: input.modelSelection });
      return { starterBotId: yield* bots.adoptStarterModel(input.modelSelection) };
    },
    Effect.mapError(asUniversalError("setup-finish", "This model couldn't be set up. Try again.")),
  );

  return UniversalSetup.of({ finds, finish });
});

export const layer = Layer.effect(UniversalSetup, make);
