import { UNIVERSAL_API_DRIVER_KIND } from "@t3tools/client-runtime/provider-clients";
import type { ModelSelection, ProviderInstanceId, ServerProviderModel } from "@t3tools/contracts";

import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";
import { pickFreeModel } from "../startModel";

/** A connected provider a council bot can use, with the models it offers. */
export interface CouncilProvider {
  readonly key: string;
  readonly label: string;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: string;
  readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "name" | "isCustom">>;
}

/** After the first free model, these give a council a second maker's view on OpenCode. */
const OTHER_FREE_MODELS = [
  "opencode/glm-5.3-flash-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/beam-free",
];

/**
 * What counts as one provider: an agent by its kind (two Claude accounts are one), and an API key
 * by its service. An "Other OpenAI-compatible" key counts by its address.
 */
export function councilProviderKey(
  entry: Pick<ProviderInstanceEntry, "driverKind" | "instanceId">,
  instanceConfig: unknown,
): string {
  if (entry.driverKind !== UNIVERSAL_API_DRIVER_KIND) return `agent:${entry.driverKind}`;
  const config =
    instanceConfig !== null && typeof instanceConfig === "object"
      ? (instanceConfig as Record<string, unknown>)
      : {};
  const vendor = typeof config["vendor"] === "string" ? config["vendor"] : "openai";
  if (vendor !== "custom") return `api:${vendor}`;
  const address = typeof config["baseUrl"] === "string" ? config["baseUrl"] : "";
  return `api:custom:${address.trim().replace(/\/+$/, "").toLowerCase()}`;
}

/** The providers ready to answer, one per provider, in the order the app lists them. */
export function councilProviders(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  providerInstances: Readonly<Record<string, { readonly config?: unknown } | undefined>>,
): ReadonlyArray<CouncilProvider> {
  const seen = new Set<string>();
  const found: Array<CouncilProvider> = [];
  for (const entry of entries) {
    if (!isProviderInstancePickerReady(entry) || entry.models.length === 0) continue;
    const key = councilProviderKey(entry, providerInstances[entry.instanceId]?.config);
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({
      key,
      label: entry.displayName,
      instanceId: entry.instanceId,
      driverKind: entry.driverKind,
      models: entry.models,
    });
  }
  return found;
}

const firstModel = (provider: CouncilProvider): string | null =>
  provider.driverKind === "opencode"
    ? pickFreeModel(provider.models)
    : (provider.models.find((model) => !model.isCustom)?.slug ?? provider.models[0]?.slug ?? null);

const otherModel = (provider: CouncilProvider, taken: string): string | null => {
  const others = provider.models.filter((model) => model.slug !== taken);
  if (provider.driverKind === "opencode") {
    const preferred = OTHER_FREE_MODELS.find((slug) => others.some((model) => model.slug === slug));
    if (preferred) return preferred;
    const free = others.find((model) => /free/i.test(`${model.slug} ${model.name}`));
    if (free) return free.slug;
  }
  return (others.find((model) => !model.isCustom) ?? others[0])?.slug ?? null;
};

/**
 * Models for the lead and its two teammates: three providers when there are three, the lead's
 * first. With two, the third bot takes a second model on one of them. Null with fewer than two.
 */
export function councilSelections(
  providers: ReadonlyArray<CouncilProvider>,
  preferredInstanceId: ProviderInstanceId | null,
): readonly [ModelSelection, ModelSelection, ModelSelection] | null {
  const ordered = providers.toSorted(
    (a, b) =>
      Number(b.instanceId === preferredInstanceId) - Number(a.instanceId === preferredInstanceId),
  );
  const picks = ordered.flatMap((provider) => {
    const model = firstModel(provider);
    return model ? [{ provider, model }] : [];
  });
  if (picks.length < 2) return null;
  const selection = (pick: { provider: CouncilProvider; model: string }): ModelSelection => ({
    instanceId: pick.provider.instanceId,
    model: pick.model,
  });
  if (picks.length >= 3) return [selection(picks[0]!), selection(picks[1]!), selection(picks[2]!)];
  const [lead, second] = [picks[0]!, picks[1]!];
  const third =
    [lead, second].flatMap((pick) => {
      const model = otherModel(pick.provider, pick.model);
      return model ? [{ provider: pick.provider, model }] : [];
    })[0] ?? lead;
  return [selection(lead), selection(second), selection(third)];
}

/** How many different providers some chosen models are on. */
export function distinctCouncilProviders(
  selections: ReadonlyArray<ModelSelection>,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  providerInstances: Readonly<Record<string, { readonly config?: unknown } | undefined>>,
): number {
  return new Set(
    selections.map((selection) => {
      const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
      return entry
        ? councilProviderKey(entry, providerInstances[entry.instanceId]?.config)
        : `unknown:${selection.instanceId}`;
    }),
  ).size;
}

/** What to tell someone who can't make a council yet. */
export function councilMissing(providers: ReadonlyArray<CouncilProvider>): string {
  const need =
    "A council needs AI models from at least two different providers, so its bots can disagree.";
  const add =
    "Add another: an API key (such as OpenAI, Anthropic or Google Gemini), or a signed-in account such as Claude or Codex.";
  if (providers.length === 0) return `${need} Nothing is connected yet. ${add}`;
  return `${need} You have ${providers.map((provider) => provider.label).join(" and ")}. ${add}`;
}

/** One line per bot, for the council's shared instructions. */
export function councilModelsLine(
  seats: ReadonlyArray<{ readonly name: string; readonly selection: ModelSelection }>,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): string {
  return seats
    .map(({ name, selection }) => {
      const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
      const model =
        entry?.models.find((candidate) => candidate.slug === selection.model)?.name ??
        selection.model;
      return `${name} uses ${model}${entry ? `, through ${entry.displayName}` : ""}.`;
    })
    .join(" ");
}
