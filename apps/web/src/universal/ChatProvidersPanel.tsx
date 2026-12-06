import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { UNIVERSAL_API_DRIVER_KIND } from "@t3tools/client-runtime/provider-clients";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type ProviderInstanceConfig,
  type UniversalApiVendor,
} from "@t3tools/contracts";
import { useState, type FormEvent } from "react";

import { PROVIDER_STATUS_STYLES } from "../components/settings/providerStatus";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import {
  mergeEnvironmentSettings,
  useClientSettings,
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
  useUpdateEnvironmentSettings,
} from "../hooks/useSettings";
import { cn } from "../lib/utils";
import {
  chatProviderInstanceEntries,
  providerInstanceEntriesFor,
  resolveChatModelSelection,
} from "../providerInstances";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { primaryServerProvidersAtom } from "../state/server";
import { fieldClass } from "./fieldClass";
import { UniversalModelPicker } from "./UniversalModelPicker";

const SERVICES: ReadonlyArray<{
  readonly value: UniversalApiVendor;
  readonly label: string;
  readonly needsKey: boolean;
  readonly needsUrl: "no" | "optional" | "yes";
}> = [
  { value: "openai", label: "OpenAI", needsKey: true, needsUrl: "no" },
  { value: "anthropic", label: "Anthropic", needsKey: true, needsUrl: "no" },
  { value: "google", label: "Google Gemini", needsKey: true, needsUrl: "no" },
  { value: "openrouter", label: "OpenRouter", needsKey: true, needsUrl: "no" },
  { value: "mistral", label: "Mistral", needsKey: true, needsUrl: "no" },
  { value: "nvidia", label: "NVIDIA", needsKey: true, needsUrl: "no" },
  { value: "ollama", label: "Ollama (on this computer)", needsKey: false, needsUrl: "optional" },
  { value: "custom", label: "Other OpenAI-compatible service", needsKey: false, needsUrl: "yes" },
];

const KEY_VARIABLE = "UNIVERSALKI_API_KEY";
const BRAVE_VARIABLE = "UNIVERSALKI_BRAVE_SEARCH_KEY";

function statusText(entry: { status: string; message?: string | undefined } | undefined): string {
  if (!entry) return "Checking…";
  if (entry.message) return entry.message;
  return entry.status === "ready" ? "Connected" : "Checking…";
}

function AddApiKeyForm({ environmentId }: { environmentId: EnvironmentId }) {
  const settings = useEnvironmentSettings(environmentId);
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const [vendor, setVendor] = useState<UniversalApiVendor>("openai");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const service = SERVICES.find((entry) => entry.value === vendor) ?? SERVICES[0]!;
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const existing = settings.providerInstances ?? {};
    let id = `api-${vendor}`;
    for (let suffix = 2; id in existing; suffix += 1) id = `api-${vendor}-${suffix}`;
    const instance: ProviderInstanceConfig = {
      driver: UNIVERSAL_API_DRIVER_KIND,
      enabled: true,
      displayName: service.label.replace(" (on this computer)", ""),
      config: { vendor, ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}) },
      ...(apiKey.trim()
        ? { environment: [{ name: KEY_VARIABLE, value: apiKey.trim(), sensitive: true }] }
        : {}),
    };
    const result = await persist({
      operation: "create",
      instanceId: ProviderInstanceId.make(id),
      instance,
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: "This connection could not be saved. Try again." });
      return;
    }
    setApiKey("");
    setBaseUrl("");
  };
  return (
    <form
      className="space-y-3 rounded-xl border border-border bg-card p-4"
      onSubmit={(event) => void add(event)}
    >
      <h3 className="text-sm font-medium">Add an API key</h3>
      <label className="block space-y-1 text-sm">
        <span>Service</span>
        <select
          className={fieldClass}
          value={vendor}
          onChange={(event) => setVendor(event.target.value as UniversalApiVendor)}
        >
          {SERVICES.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
      </label>
      {service.needsKey || vendor === "custom" ? (
        <label className="block space-y-1 text-sm">
          <span>{service.needsKey ? "API key" : "API key (if the service needs one)"}</span>
          <input
            className={fieldClass}
            type="password"
            autoComplete="off"
            required={service.needsKey}
            placeholder="Paste API key"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
        </label>
      ) : null}
      {service.needsUrl !== "no" ? (
        <label className="block space-y-1 text-sm">
          <span>{service.needsUrl === "yes" ? "API URL" : "API URL (optional)"}</span>
          <input
            className={fieldClass}
            type="url"
            required={service.needsUrl === "yes"}
            placeholder={
              vendor === "ollama" ? "http://localhost:11434/v1" : "https://example.com/v1"
            }
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </label>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Keys stay in a private file on this computer and are sent only to that service, which
          bills you for usage.
        </p>
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

function ApiKeyRow({
  environmentId,
  instanceId,
  instance,
  entry,
}: {
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
  instance: ProviderInstanceConfig;
  entry: { status: string; message?: string | undefined } | undefined;
}) {
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [braveKey, setBraveKey] = useState("");
  const statusKey =
    entry?.status === "ready" ? "ready" : entry?.status === "error" ? "error" : "warning";
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const replaced = new Map((instance.environment ?? []).map((item) => [item.name, item]));
    if (apiKey.trim()) {
      replaced.set(KEY_VARIABLE, { name: KEY_VARIABLE, value: apiKey.trim(), sensitive: true });
    }
    if (braveKey.trim()) {
      replaced.set(BRAVE_VARIABLE, {
        name: BRAVE_VARIABLE,
        value: braveKey.trim(),
        sensitive: true,
      });
    }
    const result = await persist({
      operation: "upsert",
      instanceId,
      instance: { ...instance, environment: [...replaced.values()] },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: "This key could not be saved. Try again." });
      return;
    }
    setApiKey("");
    setBraveKey("");
    setEditing(false);
  };
  const remove = async () => {
    const result = await persist({ operation: "remove", instanceId });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "This connection could not be removed. Try again.",
      });
    }
  };
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn("size-2 shrink-0 rounded-full", PROVIDER_STATUS_STYLES[statusKey].dot)}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{instance.displayName ?? String(instanceId)}</p>
          <p className="text-xs text-muted-foreground">{statusText(entry)}</p>
        </div>
        <Button
          size="xs"
          variant="outline"
          onClick={() => setEditing(!editing)}
          aria-expanded={editing}
        >
          {editing ? "Close" : "Edit"}
        </Button>
        {confirmRemove ? (
          <>
            <Button size="xs" variant="destructive" onClick={() => void remove()}>
              Remove
            </Button>
            <Button size="xs" variant="outline" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button size="xs" variant="outline" onClick={() => setConfirmRemove(true)}>
            Remove…
          </Button>
        )}
      </div>
      {editing ? (
        <form className="space-y-3" onSubmit={(event) => void save(event)}>
          <label className="block space-y-1 text-sm">
            <span>Replace the API key</span>
            <input
              className={fieldClass}
              type="password"
              autoComplete="off"
              placeholder="Leave empty to keep the current key"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Brave Search key (optional)</span>
            <input
              className={fieldClass}
              type="password"
              autoComplete="off"
              placeholder="Web search works without one; a key makes it more reliable"
              value={braveKey}
              onChange={(event) => setBraveKey(event.target.value)}
            />
          </label>
          <Button type="submit" size="sm">
            Save
          </Button>
        </form>
      ) : null}
    </li>
  );
}

function PanelContent({ environmentId }: { environmentId: EnvironmentId }) {
  const serverSettings = useEnvironmentSettings(environmentId);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const apiInstances = Object.entries(settings.providerInstances ?? {}).filter(
    ([, instance]) => instance.driver === UNIVERSAL_API_DRIVER_KIND,
  );
  const accounts = providerInstanceEntriesFor(providers, settings, null).filter(
    (entry) => entry.enabled,
  );
  const excluded = new Set<string>(settings.universalChatExcludedInstances ?? []);
  const chatEntries = chatProviderInstanceEntries(providers, settings);
  const selection = resolveChatModelSelection(
    providers,
    chatEntries,
    settings.universalChatModelSelection,
  );
  const statusFor = (instanceId: string) => {
    const provider = providers.find((entry) => entry.instanceId === instanceId);
    return provider
      ? { status: provider.status, ...(provider.message ? { message: provider.message } : {}) }
      : undefined;
  };
  return (
    <>
      <SettingsSection title="API keys" variant="plain">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            UniversalKi Chat connects to these services directly. This is separate from UniversalKi
            Build, so a limit on one doesn't stop the other.
          </p>
          {apiInstances.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {apiInstances.map(([instanceId, instance]) => (
                <ApiKeyRow
                  key={instanceId}
                  environmentId={environmentId}
                  instanceId={ProviderInstanceId.make(instanceId)}
                  instance={instance}
                  entry={statusFor(instanceId)}
                />
              ))}
            </ul>
          ) : null}
          <AddApiKeyForm environmentId={environmentId} />
        </div>
      </SettingsSection>
      <SettingsSection title="Signed-in accounts" variant="plain">
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Choose which of your accounts Chat can use. Sign in and manage them under{" "}
            <Link className="underline" to="/settings/providers">
              Build providers
            </Link>
            .
          </p>
          {accounts.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {accounts.map((entry) => (
                <li key={entry.instanceId} className="flex items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{entry.displayName}</p>
                    <p className="text-xs text-muted-foreground">
                      {entry.status === "ready" ? "Connected" : "Not connected"}
                    </p>
                  </div>
                  <Switch
                    aria-label={`Use ${entry.displayName} in Chat`}
                    checked={!excluded.has(entry.instanceId)}
                    onCheckedChange={(checked) =>
                      updateSettings({
                        universalChatExcludedInstances: checked
                          ? ([...excluded].filter(
                              (id) => id !== entry.instanceId,
                            ) as Array<ProviderInstanceId>)
                          : ([...excluded, entry.instanceId] as Array<ProviderInstanceId>),
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No signed-in accounts yet.</p>
          )}
        </div>
      </SettingsSection>
      <SettingsSection title="Default model" variant="plain">
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            New chats start with this model and thinking level. You can change it for any chat.
          </p>
          {selection ? (
            <UniversalModelPicker
              environmentId={environmentId}
              providers={providers}
              settings={settings}
              entries={chatEntries}
              selection={selection}
              popupAlign="end"
              onChange={(next) => updateSettings({ universalChatModelSelection: next })}
            />
          ) : (
            <span className="text-sm text-muted-foreground">Connect a provider first.</span>
          )}
        </div>
      </SettingsSection>
      <SettingsSection title="Bots' checker model" variant="plain">
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            After a bot replies, this model checks whether the task is finished. If it isn't,
            UniversalKi sends the bot back to finish it.{" "}
            {settings.universalCheckerModelSelection
              ? "Each check is one short extra request."
              : "Now automatic: a free OpenCode model other than the one your bots use most."}
          </p>
          {settings.universalCheckerModelSelection ? (
            <>
              <UniversalModelPicker
                environmentId={environmentId}
                providers={providers}
                settings={settings}
                entries={chatEntries}
                selection={settings.universalCheckerModelSelection}
                popupAlign="end"
                onChange={(next) => updateSettings({ universalCheckerModelSelection: next })}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => updateSettings({ universalCheckerModelSelection: null })}
              >
                Use automatic
              </Button>
            </>
          ) : selection ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => updateSettings({ universalCheckerModelSelection: selection })}
            >
              Choose a model
            </Button>
          ) : null}
        </div>
      </SettingsSection>
    </>
  );
}

export function ChatProvidersPanel() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <SettingsPageContainer>
      {environmentId ? (
        <PanelContent environmentId={environmentId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </SettingsPageContainer>
  );
}
