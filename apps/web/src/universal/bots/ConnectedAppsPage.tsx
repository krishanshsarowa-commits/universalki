import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalApp,
  UniversalAppsCatalogItem,
  UniversalAppsStatus,
  UniversalMcpApp,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { ExternalLinkIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState, type FormEvent } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { toastManager } from "../../components/ui/toast";
import { ensureLocalApi } from "../../localApi";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  universalAppsCatalog,
  universalAppsConnect,
  universalAppsDisconnect,
  universalAppsMcpAdd,
  universalAppsMcpRemove,
  universalAppsMcpTest,
  universalAppsRemoveKey,
  universalAppsSetKey,
  universalAppsStatus,
} from "../state";
import { BotsPageShell } from "./BotsPage";
import { accountStatusWords, activeAccountIds, isAccountActive } from "./connectedAppsModel";
import { failureMessage } from "./failureMessage";

const COMPOSIO_DASHBOARD = "https://dashboard.composio.dev";
/** How long the page keeps checking for a sign-in to finish. */
const SIGN_IN_WAIT_MS = 10 * 60 * 1000;
const SIGN_IN_CHECK_MS = 3000;

const openOutside = (url: string) =>
  ensureLocalApi()
    .shell.openExternal(url)
    .catch(() => {
      toastManager.add({ type: "error", title: "That page couldn't be opened in your browser." });
    });

function KeyForm({
  environmentId,
  onSaved,
}: {
  environmentId: EnvironmentId;
  onSaved: () => void;
}) {
  const save = useAtomCommand(universalAppsSetKey, { reportFailure: false });
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const fieldId = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!key.trim() || busy) return;
    setBusy(true);
    setProblem("");
    const result = await save({ environmentId, input: { key: key.trim() } });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Your Composio key couldn't be saved."));
      return;
    }
    setKey("");
    onSaved();
  };
  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="space-y-3 rounded-lg border bg-card p-4 text-sm"
    >
      <h2 className="font-medium">Add your Composio project key</h2>
      <p className="text-muted-foreground">
        Composio connects your bots to apps such as Gmail, Slack and GitHub. It's a separate service
        with its own account and terms. UniversalKi uses your own Composio project, so your
        connections stay yours.
      </p>
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>
          Open the{" "}
          <button
            type="button"
            className="inline-flex items-center gap-1 underline underline-offset-2"
            onClick={() => void openOutside(COMPOSIO_DASHBOARD)}
          >
            Composio dashboard
            <ExternalLinkIcon className="size-3" aria-hidden />
          </button>
          , sign in, and choose or create a project.
        </li>
        <li>Open its Settings, then API Keys, and copy a project key. It starts with ak_.</li>
        <li>Paste it here.</li>
      </ol>
      <div className="space-y-1">
        <label htmlFor={fieldId} className="font-medium">
          Composio project key
        </label>
        <Input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="ak_…"
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        It's kept in this computer's UniversalKi data, readable only by you, and never shown to your
        bots.
      </p>
      {problem ? (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      ) : null}
      <Button type="submit" disabled={!key.trim() || busy}>
        {busy ? "Checking…" : "Save key"}
      </Button>
    </form>
  );
}

function AppRow({
  environmentId,
  app,
  onChanged,
  onReconnect,
}: {
  environmentId: EnvironmentId;
  app: UniversalApp;
  onChanged: () => void;
  onReconnect: (app: UniversalApp, label: string | null) => void;
}) {
  const disconnect = useAtomCommand(universalAppsDisconnect, { reportFailure: false });
  const [busy, setBusy] = useState<string | null>(null);
  const remove = async (accountId: string, name: string) => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      `Disconnect ${name} from ${app.name}? Bots using ${app.name} lose this account. You can connect it again later.`,
    );
    if (!confirmed) return;
    setBusy(accountId);
    const result = await disconnect({ environmentId, input: { app: app.slug, accountId } });
    setBusy(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureMessage(result.cause, "This account couldn't be disconnected."),
      });
      return;
    }
    onChanged();
  };
  return (
    <li className="rounded-lg border bg-card p-3 text-sm">
      <p className="font-medium">{app.name}</p>
      <ul className="mt-1 space-y-1" aria-label={`${app.name} accounts`}>
        {app.accounts.map((account) => {
          const name = account.label ?? "This account";
          return (
            <li key={account.id} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">
                {account.label ?? "Account"}
                <span className="ml-2 text-muted-foreground">
                  {accountStatusWords(account.status)}
                </span>
              </span>
              {isAccountActive(account) ? null : (
                <Button size="xs" variant="outline" onClick={() => onReconnect(app, account.label)}>
                  Sign in again
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                disabled={busy === account.id}
                onClick={() => void remove(account.id, name)}
              >
                Disconnect
              </Button>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

interface SignIn {
  readonly app: string;
  readonly name: string;
  readonly url: string;
  /** Accounts that were already working, so a new one can be noticed. */
  readonly before: ReadonlyArray<string>;
}

function SignInWait({
  signIn,
  status,
  onCheck,
  onDone,
}: {
  signIn: SignIn;
  status: UniversalAppsStatus;
  onCheck: () => void;
  onDone: () => void;
}) {
  const app = status.apps.find((candidate) => candidate.slug === signIn.app);
  const finished = activeAccountIds(app).some((id) => !signIn.before.includes(id));
  const check = useEffectEvent(onCheck);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in finishes in another program, so this page asks Composio until it has.
  useEffect(() => {
    if (finished) return;
    let checks = 0;
    const timer = window.setInterval(() => {
      checks += 1;
      if (checks * SIGN_IN_CHECK_MS > SIGN_IN_WAIT_MS) {
        window.clearInterval(timer);
        return;
      }
      check();
    }, SIGN_IN_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [finished]);
  return (
    <div role="status" className="rounded-lg border border-primary/40 bg-card p-3 text-sm">
      {finished ? (
        <>
          <p className="font-medium">{signIn.name} is connected.</p>
          <p className="mt-0.5 text-muted-foreground">
            Switch it on for a bot in that bot's settings, under Connected apps.
          </p>
          <Button size="sm" className="mt-2" onClick={onDone}>
            Done
          </Button>
        </>
      ) : (
        <>
          <p className="font-medium">Finish signing in to {signIn.name} in your web browser.</p>
          <p className="mt-0.5 text-muted-foreground">
            This page updates by itself when you're done.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void openOutside(signIn.url)}>
              Open the sign-in page again
            </Button>
            <Button size="sm" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function ConnectApp({
  environmentId,
  status,
  labelFor,
  onStarted,
}: {
  environmentId: EnvironmentId;
  status: UniversalAppsStatus;
  labelFor: { readonly slug: string; readonly name: string; readonly label: string } | null;
  onStarted: (signIn: SignIn) => void;
}) {
  const catalog = useAtomCommand(universalAppsCatalog, { reportFailure: false });
  const connect = useAtomCommand(universalAppsConnect, { reportFailure: false });
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ReadonlyArray<UniversalAppsCatalogItem> | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<{ slug: string; name: string; label: string } | null>(
    labelFor,
  );
  const searchId = useId();
  const labelId = useId();
  // A label is needed only beside an account that already works.
  const needsLabel =
    asking !== null &&
    activeAccountIds(status.apps.find((app) => app.slug === asking.slug)).length > 0;

  const find = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    const result = await catalog({ environmentId, input: { search: search.trim() } });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Composio's list of apps couldn't be read."));
      return;
    }
    setResults(result.value.apps);
  };

  const start = async (slug: string, name: string, label: string | undefined) => {
    setBusy(true);
    setProblem("");
    const before = activeAccountIds(status.apps.find((app) => app.slug === slug));
    const result = await connect({
      environmentId,
      input: { app: slug, ...(label ? { label } : {}) },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, `${name} couldn't be connected.`));
      return;
    }
    setAsking(null);
    onStarted({ app: slug, name, url: result.value.url, before });
    void openOutside(result.value.url);
  };

  const choose = (item: UniversalAppsCatalogItem) => {
    const existing = status.apps.find((app) => app.slug === item.slug);
    // A second account needs a label, so the two are told apart.
    if (activeAccountIds(existing).length > 0) {
      setAsking({ slug: item.slug, name: item.name, label: "" });
      return;
    }
    void start(item.slug, item.name, undefined);
  };

  return (
    <section aria-labelledby={`${searchId}-heading`} className="space-y-3">
      <h2 id={`${searchId}-heading`} className="font-medium">
        Connect an app
      </h2>
      <form onSubmit={(event) => void find(event)} className="flex gap-2">
        <label htmlFor={searchId} className="sr-only">
          Search Composio's apps
        </label>
        <Input
          id={searchId}
          placeholder="Search apps, such as Gmail or Slack"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy}>
          <SearchIcon className="size-4" aria-hidden />
          Search
        </Button>
      </form>
      {asking ? (
        <form
          className="space-y-2 rounded-lg border bg-card p-3 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            if (asking.label.trim() || !needsLabel) {
              void start(asking.slug, asking.name, asking.label.trim() || undefined);
            }
          }}
        >
          <label htmlFor={labelId} className="font-medium">
            A label for this {asking.name} account
          </label>
          <p className="text-muted-foreground">
            Such as work or personal, so your bots can tell the accounts apart.
          </p>
          <Input
            id={labelId}
            maxLength={40}
            value={asking.label}
            onChange={(event) => setAsking({ ...asking, label: event.target.value })}
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={(needsLabel && !asking.label.trim()) || busy}>
              Continue
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {results === null ? null : results.length === 0 ? (
        <p className="text-sm text-muted-foreground">No apps match that search.</p>
      ) : (
        <ul aria-label="Apps to connect" className="space-y-2">
          {results.map((item) => (
            <li
              key={item.slug}
              className="flex items-start gap-3 rounded-lg border bg-card p-3 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.name}</p>
                {item.description ? (
                  <p className="line-clamp-2 text-muted-foreground">{item.description}</p>
                ) : null}
              </div>
              <Button size="sm" disabled={busy} onClick={() => choose(item)}>
                Connect
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DirectMcpAppsSection({
  environmentId,
  mcpApps,
  onChanged,
}: {
  environmentId: EnvironmentId;
  mcpApps: ReadonlyArray<UniversalMcpApp>;
  onChanged: () => void;
}) {
  const addMcp = useAtomCommand(universalAppsMcpAdd, { reportFailure: false });
  const testMcp = useAtomCommand(universalAppsMcpTest, { reportFailure: false });
  const removeMcp = useAtomCommand(universalAppsMcpRemove, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [authHeader, setAuthHeader] = useState("Authorization");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");

  const headingId = useId();
  const nameId = useId();
  const urlId = useId();
  const headerId = useId();
  const tokenId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !url.trim() || busy) return;
    setBusy(true);
    setProblem("");
    setNotice("");
    const result = await addMcp({
      environmentId,
      input: {
        name: name.trim(),
        url: url.trim(),
        ...(authHeader.trim() ? { authHeader: authHeader.trim() } : {}),
        ...(token.trim() ? { token: token.trim() } : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "This MCP app couldn't be connected."));
      return;
    }
    const added = result.value.app;
    setName("");
    setUrl("");
    setAuthHeader("Authorization");
    setToken("");
    setAdding(false);
    setNotice(
      `Connected ${added.name} (${added.toolCount} ${added.toolCount === 1 ? "tool" : "tools"}: ${added.readOnlyToolCount} read-only, ${added.writeToolCount} write/send).`,
    );
    onChanged();
  };

  const retest = async (app: UniversalMcpApp) => {
    setBusyId(app.id);
    setProblem("");
    setNotice("");
    const result = await testMcp({ environmentId, input: { id: app.id } });
    setBusyId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureMessage(result.cause, `${app.name} couldn't be reached.`),
      });
      return;
    }
    const info = result.value;
    setNotice(
      `${app.name} answered cleanly (${info.toolCount} ${info.toolCount === 1 ? "tool" : "tools"}: ${info.readOnlyToolCount} read-only, ${info.writeToolCount} write/send).`,
    );
    onChanged();
  };

  const remove = async (app: UniversalMcpApp) => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      `Remove ${app.name}? Its saved token will be erased from UniversalKi, and bots using it will lose access.`,
    );
    if (!confirmed) return;
    setBusyId(app.id);
    setProblem("");
    setNotice("");
    const result = await removeMcp({ environmentId, input: { id: app.id } });
    setBusyId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureMessage(result.cause, `${app.name} couldn't be removed.`),
      });
      return;
    }
    onChanged();
  };

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded-lg border bg-card p-4 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <h2 id={headingId} className="font-medium">
            Direct MCP apps
          </h2>
          <p className="text-muted-foreground">
            Connect any Streamable-HTTP MCP server directly with its URL and optional token, no
            Composio account required. Switch each app on per bot in Bot settings (Read-only by
            default).
          </p>
        </div>
        {adding ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setAdding(true);
              setProblem("");
              setNotice("");
            }}
          >
            <PlusIcon className="size-3.5" aria-hidden />
            Add MCP app
          </Button>
        )}
      </div>

      {notice ? (
        <p
          role="status"
          className="rounded-md border border-primary/30 bg-muted/40 px-3 py-2 text-xs"
        >
          {notice}
        </p>
      ) : null}

      {adding ? (
        <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-lg border p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor={nameId} className="font-medium">
                App name
              </label>
              <Input
                id={nameId}
                required
                maxLength={60}
                placeholder="Linear, Notion, or Local Shop"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={headerId} className="font-medium">
                Auth header
              </label>
              <Input
                id={headerId}
                maxLength={64}
                spellCheck={false}
                placeholder="Authorization or X-API-Key"
                value={authHeader}
                onChange={(event) => setAuthHeader(event.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor={urlId} className="font-medium">
              MCP server URL
            </label>
            <Input
              id={urlId}
              required
              type="url"
              spellCheck={false}
              placeholder="https://mcp.example.com/mcp or http://127.0.0.1:8787/mcp"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={tokenId} className="font-medium">
              Token (optional)
            </label>
            <Input
              id={tokenId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Bearer or header token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Sealed in UniversalKi's secret store on this computer and never shown again in the UI,
              logs, or bot prompts.
            </p>
          </div>
          {problem ? (
            <p role="alert" className="text-destructive">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={!name.trim() || !url.trim() || busy}>
              {busy ? "Testing…" : "Test & save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                setProblem("");
                setToken("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {mcpApps.length > 0 ? (
        <ul aria-label="Connected MCP apps" className="space-y-2">
          {mcpApps.map((app) => (
            <li
              key={app.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{app.name}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                    Direct MCP
                  </span>
                  {app.hasToken ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                      Token saved
                    </span>
                  ) : null}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">{app.url}</p>
                <p className="text-xs text-muted-foreground">
                  {app.toolCount} {app.toolCount === 1 ? "tool" : "tools"} ({app.readOnlyToolCount}{" "}
                  read-only · {app.writeToolCount} write/send)
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={busyId === app.id}
                  onClick={() => void retest(app)}
                >
                  {busyId === app.id ? "Testing…" : "Test"}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busyId === app.id}
                  onClick={() => void remove(app)}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : !adding ? (
        <p className="text-xs text-muted-foreground">
          No direct MCP apps connected yet. Click Add MCP app to connect a remote HTTPS or local MCP
          server.
        </p>
      ) : null}
    </section>
  );
}

function ConnectedAppsBody({ environmentId }: { environmentId: EnvironmentId }) {
  const atom = universalAppsStatus({ environmentId, input: {} });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const removeKey = useAtomCommand(universalAppsRemoveKey, { reportFailure: false });
  const status = AsyncResult.getOrElse(result, () => null);
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  const [relabel, setRelabel] = useState<{ slug: string; name: string; label: string } | null>(
    null,
  );

  const forget = async () => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      "Remove your Composio key from UniversalKi? Bots lose their Composio apps until you add it again. Your Composio project and direct MCP apps stay as they are.",
    );
    if (!confirmed) return;
    const removed = await removeKey({ environmentId, input: {} });
    if (removed._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureMessage(removed.cause, "Your Composio key couldn't be removed."),
      });
      return;
    }
    setSignIn(null);
    refresh();
  };

  const reconnect = (app: UniversalApp, label: string | null) => {
    setRelabel({ slug: app.slug, name: app.name, label: label ?? "" });
  };

  const composioApps = status ? status.apps.filter((app) => app.source !== "mcp") : [];
  const mcpApps = status?.mcpApps ?? [];

  return (
    <>
      <header className="mb-4">
        <h1 data-universal-heading className="text-2xl font-semibold tracking-tight">
          Connected apps
        </h1>
        <p className="text-sm text-muted-foreground">
          Let your bots read and work in apps through direct MCP URLs or Composio. Newly enabled
          apps start Read-only per bot, and anything that sends to someone else asks you first,
          every time.
        </p>
      </header>
      {status === null ? (
        result._tag === "Failure" ? (
          <p role="alert">Connected apps couldn't be read. Reconnect and try again.</p>
        ) : (
          <p role="status">Loading…</p>
        )
      ) : (
        <div className="space-y-6">
          <DirectMcpAppsSection
            environmentId={environmentId}
            mcpApps={mcpApps}
            onChanged={refresh}
          />
          {!status.configured ? (
            <KeyForm environmentId={environmentId} onSaved={refresh} />
          ) : (
            <div className="space-y-6">
              {status.problem ? (
                <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
                  {status.problem}
                </p>
              ) : null}
              {signIn ? (
                <SignInWait
                  key={signIn.url}
                  signIn={signIn}
                  status={status}
                  onCheck={refresh}
                  onDone={() => {
                    setSignIn(null);
                    refresh();
                  }}
                />
              ) : null}
              <section aria-label="Your connected apps" className="space-y-2">
                {composioApps.length > 0 ? (
                  <ul className="space-y-2">
                    {composioApps.map((app) => (
                      <AppRow
                        key={app.slug}
                        environmentId={environmentId}
                        app={app}
                        onChanged={refresh}
                        onReconnect={reconnect}
                      />
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                    <p className="font-medium text-foreground">No Composio apps connected yet</p>
                    <p className="mt-1">
                      Search for one below, then sign in to it in your browser.
                    </p>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  A bot uses only the apps switched on in its Bot settings. New bots have none.
                </p>
              </section>
              <ConnectApp
                key={relabel ? `${relabel.slug}:${relabel.label}` : "search"}
                environmentId={environmentId}
                status={status}
                labelFor={relabel}
                onStarted={(next) => {
                  setRelabel(null);
                  setSignIn(next);
                }}
              />
              <section className="space-y-2 border-t pt-4 text-sm">
                <h2 className="font-medium">Your Composio key</h2>
                <p className="text-muted-foreground">
                  Saved on this computer. Removing it turns Composio apps off in UniversalKi and
                  leaves your Composio project as it is.
                </p>
                <Button variant="outline" size="sm" onClick={() => void forget()}>
                  Remove key
                </Button>
              </section>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function ConnectedAppsPage() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <BotsPageShell label="Connected apps" reading>
      {environmentId ? (
        <ConnectedAppsBody environmentId={environmentId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </BotsPageShell>
  );
}
