import { UNIVERSAL_API_DRIVER_KIND } from "@t3tools/client-runtime/provider-clients";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts";

import { getOnboardingProviderState } from "../onboarding/providerReadiness.logic";

type ProviderInstances = Readonly<Record<string, { readonly driver: string }>>;

/**
 * The first-start panel is for a profile with nothing to talk to: no API key or local service
 * saved, and no agent that's ready or still being checked. Anything connected keeps today's card.
 */
export function shouldOfferFreeStart(
  providers: ReadonlyArray<ServerProvider> | null,
  providerInstances: ProviderInstances | undefined,
): boolean {
  if (providers === null || providers.length === 0) return false;
  if (Object.values(providerInstances ?? {}).some((i) => i.driver === UNIVERSAL_API_DRIVER_KIND)) {
    return false;
  }
  return providers.every((provider) => {
    if (provider.driver === UNIVERSAL_API_DRIVER_KIND) return false;
    const state = getOnboardingProviderState(provider);
    return state !== "ready" && state !== "checking";
  });
}

const AGENT_NAMES: Readonly<Record<string, string>> = { claudeAgent: "Claude", codex: "Codex" };

/** Accounts on this computer that only need a sign-in to be used. */
export function agentsToSignIn(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<{ readonly instanceId: string; readonly name: string }> {
  return providers.flatMap((provider) => {
    const name = AGENT_NAMES[provider.driver];
    if (name === undefined || !provider.enabled || !provider.installed) return [];
    return provider.auth.status === "unauthenticated"
      ? [{ instanceId: provider.instanceId, name }]
      : [];
  });
}

/** Free OpenCode models that answered well in UniversalKi's own runs, best first. */
const PREFERRED_FREE_MODELS = ["opencode/deepseek-v4.1-flash-free", "opencode/beam-free"];

/** The free model a first start uses: a preferred one, else any free one, else the first. */
export function pickFreeModel(
  models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "name">>,
): string | null {
  for (const slug of PREFERRED_FREE_MODELS) {
    if (models.some((model) => model.slug === slug)) return slug;
  }
  const free = models.find((model) => /free/i.test(`${model.slug} ${model.name}`));
  return free?.slug ?? models[0]?.slug ?? null;
}

/** The install step shown when nothing is on this computer. The app never runs it. */
export const OPENCODE_INSTALL_COMMAND = "curl -fsSL https://opencode.ai/install | bash";
