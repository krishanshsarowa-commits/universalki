import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { UNIVERSAL_API_DRIVER_KIND } from "@t3tools/client-runtime/provider-clients";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type EnvironmentId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useContext, useEffect, useId, useState } from "react";

import { Button } from "../components/ui/button";
import { usePersistEnvironmentProviderInstanceMutation } from "../hooks/useSettings";
import { turnedOnInstance } from "../onboarding/welcomePage.logic";
import {
  primaryServerConfigAtom,
  primaryServerProvidersAtom,
  serverEnvironment,
} from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { finishWhenReady } from "./freeStart";
import {
  agentsToSignIn,
  OPENCODE_INSTALL_COMMAND,
  pickFreeModel,
  shouldOfferFreeStart,
} from "./startModel";
import { universalSetupFinds } from "./state";

const OPENCODE_INSTANCE = ProviderInstanceId.make("opencode");
const OLLAMA_INSTANCE = ProviderInstanceId.make("api-ollama");
/** "Nothing connected" must hold this long before the panel shows, so start-up can't flash it. */
const OFFER_SETTLE_MS = 1500;

function ConnectButtons() {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      <Button render={<Link to="/settings/chat-providers" />} size="sm">
        Add an API key
      </Button>
      <Button render={<Link to="/settings/providers" />} size="sm" variant="outline">
        Connect an account
      </Button>
    </div>
  );
}

/**
 * Where Chat and a bot's start page say a provider is needed. With nothing connected at all, it
 * also offers what this computer already has, or a free start with OpenCode.
 */
export function StartPanel({
  environmentId,
  intro,
}: {
  environmentId: EnvironmentId;
  intro: string;
}) {
  const config = useAtomValue(primaryServerConfigAtom);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const [started, setStarted] = useState(false);
  const [settled, setSettled] = useState(false);
  const offer = shouldOfferFreeStart(config ? providers : null, config?.settings.providerInstances);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the panel waits until "nothing connected" has held for a moment, so a passing state at start-up doesn't flash it.
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(offer), offer ? OFFER_SETTLE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [offer]);
  // Once a setup has started, the panel stays until the model is ready, though the agent it
  // switched on is then "being checked".
  if (!(offer && settled) && !started) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 text-center" role="status">
        <p className="mb-3 text-sm">{intro}</p>
        <ConnectButtons />
      </div>
    );
  }
  return (
    <FreeStart environmentId={environmentId} intro={intro} onStarted={() => setStarted(true)} />
  );
}

function FreeStart({
  environmentId,
  intro,
  onStarted,
}: {
  environmentId: EnvironmentId;
  intro: string;
  onStarted: () => void;
}) {
  const headingId = useId();
  const config = useAtomValue(primaryServerConfigAtom);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const findsAtom = universalSetupFinds({ environmentId, input: {} });
  const findsResult = useAtomValue(findsAtom);
  const checkAgain = useAtomRefresh(findsAtom);
  const finds = AsyncResult.getOrElse(findsResult, () => null);
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const registry = useContext(RegistryContext);
  const [target, setTarget] = useState<ProviderInstanceId | null>(null);
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(false);
  const waiting = target !== null;

  const begin = async (instanceId: ProviderInstanceId, instance: ProviderInstanceConfig) => {
    setProblem("");
    onStarted();
    const result = await persist({ operation: "upsert", instanceId, instance });
    if (result._tag === "Failure") {
      setProblem("It couldn't be switched on. Try again.");
      return;
    }
    setTarget(instanceId);
    // It carries on if this panel goes: Chat picks the agent by itself once it's ready.
    finishWhenReady({
      registry,
      environmentId,
      instanceId,
      pickModel: (provider) =>
        instanceId === OPENCODE_INSTANCE
          ? pickFreeModel(provider.models)
          : (provider.models[0]?.slug ?? null),
      onProblem: (message) => {
        setTarget(null);
        setProblem(message);
      },
    });
    void refreshProviders({ environmentId, input: { instanceId } });
  };

  const startOpenCode = () => {
    const current = config?.settings.providerInstances[OPENCODE_INSTANCE] ?? {
      driver: ProviderDriverKind.make("opencode"),
    };
    const settings = (current.config ?? {}) as Record<string, unknown>;
    void begin(
      OPENCODE_INSTANCE,
      turnedOnInstance({
        ...current,
        displayName: current.displayName ?? "OpenCode",
        // Its own installer puts it in ~/.opencode/bin, which a desktop's PATH may not have.
        config: {
          ...settings,
          ...(finds?.opencodePath && !settings["binaryPath"]
            ? { binaryPath: finds.opencodePath }
            : {}),
        },
      }),
    );
  };
  const startOllama = () => {
    void begin(OLLAMA_INSTANCE, {
      driver: UNIVERSAL_API_DRIVER_KIND,
      enabled: true,
      displayName: "Ollama",
      config: { vendor: "ollama", baseUrl: finds?.ollama.baseUrl ?? "http://127.0.0.1:11434" },
    });
  };
  const copy = () => {
    void navigator.clipboard?.writeText(OPENCODE_INSTALL_COMMAND).then(
      () => setCopied(true),
      () => undefined,
    );
  };

  const signIns = agentsToSignIn(providers);
  const ollamaModels = finds?.ollama.running ? finds.ollama.models.length : 0;
  const foundSomething = Boolean(finds?.opencodePath) || ollamaModels > 0;

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-xl border border-border bg-card p-5 text-left text-sm"
    >
      <div>
        <h2 id={headingId} className="text-base font-semibold">
          Get started
        </h2>
        <p className="mt-1 text-foreground/80">{intro}</p>
      </div>
      {waiting ? (
        <p role="status">
          {target === OPENCODE_INSTANCE
            ? "Starting OpenCode. Its free models can take half a minute or more to appear."
            : "Connecting to Ollama…"}
        </p>
      ) : finds === null ? (
        <p role="status" className="text-muted-foreground">
          Looking for AI tools on this computer…
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Found on this computer">
          {finds.opencodePath ? (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <span>OpenCode is on this computer, with free models.</span>
              <Button size="sm" onClick={startOpenCode}>
                Start free with OpenCode
              </Button>
            </li>
          ) : null}
          {ollamaModels > 0 ? (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <span>
                Ollama is running here, with {ollamaModels}{" "}
                {ollamaModels === 1 ? "model" : "models"}.
              </span>
              <Button size="sm" onClick={startOllama}>
                Use Ollama
              </Button>
            </li>
          ) : null}
          {signIns.map((agent) => (
            <li
              key={agent.instanceId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <span>{agent.name} is on this computer but isn't signed in.</span>
              <Button render={<Link to="/settings/providers" />} size="sm" variant="outline">
                Sign in
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!waiting && finds !== null && !foundSomething ? (
        <div className="space-y-2 rounded-lg border p-3">
          <h3 className="font-medium">Start free with OpenCode</h3>
          <p className="text-foreground/80">
            OpenCode gives you free AI models with no account and no key. Install it from a terminal
            with this command, then press Check again. UniversalKi doesn't install anything itself.
          </p>
          <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 text-xs">
            <code>{OPENCODE_INSTALL_COMMAND}</code>
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? "Copied" : "Copy the command"}
            </Button>
            <Button size="sm" onClick={() => checkAgain()}>
              Check again
            </Button>
          </div>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Free models are slower and less capable, and have usage limits. Some free services may keep
        what you send, so don't use them for anything private. Add a key later for better models.
      </p>
      <div className="space-y-2 border-t pt-3 text-center">
        <p className="text-xs text-muted-foreground">Have a key or an account?</p>
        <ConnectButtons />
      </div>
    </section>
  );
}
