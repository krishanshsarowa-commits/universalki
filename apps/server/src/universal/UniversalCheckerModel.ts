/**
 * The bots' checker model, shared by the finish check and the memory review: which model it is
 * right now (the setting, or a free one the bots use least), and asking it once with no tools.
 */
import {
  type ModelSelection,
  type ServerProvider,
  type UniversalApiVendor,
} from "@t3tools/contracts";
import { activeRests } from "@t3tools/shared/universal/backupModels";
import { chooseCheckerModel } from "@t3tools/shared/universal/finishCheck";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { resolveApiEndpoint, UNIVERSAL_API_KEY_ENV } from "../apiChat/vendors.ts";
import { streamChat } from "../apiChat/wire.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { selectionOf } from "./UniversalModelChoice.ts";
import * as UniversalStore from "./UniversalStore.ts";

export interface CheckerPrompt {
  /** The system line for an API key's model. */
  readonly system: string;
  /** What an API key's model is asked. */
  readonly api: string;
  /** What a provider is asked; its answer comes back in the "transcription" field of its JSON. */
  readonly provider: string;
}

export const makeCheckerModel = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const settingsService = yield* ServerSettings.ServerSettingsService;

  /** The checker right now, or null when there's none (then only free checks run). */
  const choose = Effect.fn("UniversalCheckerModel.choose")(function* (now: number) {
    const providers: ReadonlyArray<ServerProvider> = yield* providerRegistry.getProviders.pipe(
      Effect.orElseSucceed((): ReadonlyArray<ServerProvider> => []),
    );
    const settings = yield* settingsService.getSettings;
    const rests = yield* sql<{
      readonly instanceId: string;
      readonly model: string;
      readonly untilMs: number;
    }>`
      SELECT instance_id AS "instanceId", model, until_ms AS "untilMs" FROM universal_model_rests WHERE until_ms > ${now}
    `.pipe(
      Effect.map((found) => activeRests(found, now)),
      Effect.orElseSucceed(() => new Map<string, number>()),
    );
    const bots = yield* store
      .list({ kind: "bot", limit: 200 })
      .pipe(Effect.orElseSucceed(() => []));
    return selectionOf(
      chooseCheckerModel({
        chosen: selectionOf(settings.universalCheckerModelSelection),
        providers,
        botModels: bots.flatMap((bot) => {
          const model = selectionOf(bot.data["modelSelection"]);
          return model === null ? [] : [model];
        }),
        rests,
      }),
    );
  });

  /** Through an API key, once, with no tools; or through the provider's own text generation. */
  const ask = Effect.fn("UniversalCheckerModel.ask")(function* (
    selection: ModelSelection,
    folder: string,
    prompt: CheckerPrompt,
  ) {
    const settings = yield* settingsService.getSettings;
    const known = settings.providerInstances[selection.instanceId];
    if (known?.driver === "universalApi") {
      const config = (known.config ?? {}) as { vendor?: unknown; baseUrl?: unknown };
      // Read as plain values, the way Save as a skill reads them: a saved key arrives as text here.
      const environment = (known.environment ?? []) as ReadonlyArray<unknown>;
      const apiKey = environment.find(
        (variable): variable is { name: string; value: string } =>
          typeof variable === "object" &&
          variable !== null &&
          (variable as { name?: unknown }).name === UNIVERSAL_API_KEY_ENV &&
          typeof (variable as { value?: unknown }).value === "string",
      )?.value;
      const endpoint = resolveApiEndpoint({
        vendor: (typeof config.vendor === "string"
          ? config.vendor
          : "openai") as UniversalApiVendor,
        baseUrl: typeof config.baseUrl === "string" ? config.baseUrl : undefined,
        apiKey,
      });
      return yield* Effect.tryPromise({
        try: async (signal) => {
          let text = "";
          for await (const event of streamChat(
            endpoint,
            {
              model: selection.model,
              system: prompt.system,
              messages: [{ role: "user", parts: [{ type: "text", text: prompt.api }] }],
              tools: [],
            },
            signal,
          )) {
            if (event.type === "text") text += event.text;
          }
          return text;
        },
        catch: () => "The checker model didn't answer.",
      });
    }
    const instance = yield* instances.getInstance(selection.instanceId);
    if (!instance) return yield* Effect.fail("The checker model isn't connected.");
    const result = yield* instance.textGeneration.generateTranscriptionPostProcessing({
      cwd: folder,
      prompt: prompt.provider,
      modelSelection: selection,
    });
    return result.transcription;
  });

  return { choose, ask };
});
