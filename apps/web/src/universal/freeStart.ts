import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import { primaryServerProvidersAtom } from "../state/server";
import { failureMessage } from "./bots/failureMessage";
import { universalSetupFinish } from "./state";

/** OpenCode's models can take half a minute or more; past this something else is wrong. */
export const FREE_START_GIVE_UP_MS = 4 * 60 * 1000;

/**
 * Once the instance a first start switched on is ready with models, saves one for Chat and the
 * starter bot. This runs apart from the panel: Chat picks the first ready provider by itself, and
 * the panel goes the moment it does, before it could save anything.
 */
export function finishWhenReady(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly pickModel: (provider: ServerProvider) => string | null;
  readonly onProblem: (message: string) => void;
}): () => void {
  let done = false;
  let stopWatching: () => void = () => {};
  const stop = () => {
    done = true;
    window.clearTimeout(timer);
    stopWatching();
  };
  const timer = window.setTimeout(() => {
    if (done) return;
    const provider = input.registry
      .get(primaryServerProvidersAtom)
      .find((candidate) => candidate.instanceId === input.instanceId);
    stop();
    input.onProblem(
      provider?.message ??
        "It didn't start in time. Try again, or check it in Settings → Providers.",
    );
  }, FREE_START_GIVE_UP_MS);
  stopWatching = input.registry.subscribe(
    primaryServerProvidersAtom,
    (providers) => {
      if (done) return;
      const provider = providers.find((candidate) => candidate.instanceId === input.instanceId);
      if (provider?.status !== "ready" || provider.models.length === 0) return;
      const model = input.pickModel(provider);
      if (model === null) return;
      // Stopped from outside the callback, so the subscription isn't removed while it's running.
      queueMicrotask(stop);
      done = true;
      void runAtomCommand(
        input.registry,
        universalSetupFinish,
        {
          environmentId: input.environmentId,
          input: { modelSelection: { instanceId: input.instanceId, model } },
        },
        { label: "universal:setup-finish", reportFailure: false, reportDefect: false },
      ).then((result) => {
        if (result._tag === "Failure") {
          input.onProblem(
            failureMessage(result.cause, "This model couldn't be set up. Try again."),
          );
        }
      });
    },
    { immediate: true },
  );
  return stop;
}
