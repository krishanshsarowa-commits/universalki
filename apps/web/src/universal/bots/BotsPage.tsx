import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useParams } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { ThemeBackdrop } from "../ThemeBackdrop";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { chatProviderInstanceEntries, starterModelSelection } from "../../providerInstances";
import { useVisibleThreadShells } from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { primaryServerProvidersAtom, primaryServerSettingsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalBotEnsureStarter } from "../state";
import { BotDialog } from "./BotDialog";
import { BotHome } from "./BotHome";
import { botListRows } from "./botModel";
import { BotLoadErrorCard, BotLoadingSkeleton, BotNotFoundCard } from "./BotPageState";
import { sidebarRows } from "./channelModel";
import { useBots } from "./useBots";
import { useChannels } from "./useChannels";

/** How long the starter bot waits for the providers to finish starting before it is made anyway. */
const STARTER_MODEL_WAIT_MS = 60_000;

export function BotsPageShell({
  children,
  label = "UniversalKi Bots",
  reading = false,
}: {
  children: React.ReactNode;
  label?: string;
  /** A page for reading, such as the Inbox: the theme may darken the sky behind it. */
  reading?: boolean;
}) {
  return (
    <SidebarInset
      data-uki-reading={reading || undefined}
      className="relative isolate h-dvh min-h-0 overflow-y-auto scrollbar-gutter-both"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <ThemeBackdrop />
      <main className="relative mx-auto w-full max-w-3xl px-5 py-8 sm:px-10" aria-label={label}>
        {children}
      </main>
    </SidebarInset>
  );
}

/** Opening Bots: makes the starter bot the first time, then goes to the most recent bot. */
function BotsLanding({ environmentId }: { environmentId: EnvironmentId }) {
  const { bots, loaded, failed: botsFailed, refresh, retry } = useBots(environmentId);
  const { channels, loaded: channelsLoaded, failed: channelsFailed } = useChannels(environmentId);
  const threads = useVisibleThreadShells();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const serverSettings = useAtomValue(primaryServerSettingsAtom);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const entries = chatProviderInstanceEntries(providers, settings);
  const ensureStarter = useAtomCommand(universalBotEnsureStarter, { reportFailure: false });
  const navigate = useNavigate();
  const [settled, setSettled] = useState(false);
  const [starterId, setStarterId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const started = useRef(false);
  const [waitedLongEnough, setWaitedLongEnough] = useState(false);
  // Right after launch the providers are still starting (OpenCode lists its models after about
  // 30 s), so the starter waits for the saved Bots model rather than a stand-in. Not when bots
  // already exist: the server makes the starter only once, so it answers at once.
  const starterModel = starterModelSelection(
    entries,
    settings.universalChatModelSelection,
    waitedLongEnough || (loaded && bots.length > 0),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops waiting for the providers after a minute, so Bots always opens.
  useEffect(() => {
    const timer = setTimeout(() => setWaitedLongEnough(true), STARTER_MODEL_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once, the first time Bots opens, once the starter's model can be chosen.
  useEffect(() => {
    if (started.current || starterModel === undefined) return;
    started.current = true;
    void ensureStarter({ environmentId, input: { modelSelection: starterModel } }).then(
      (result) => {
        setStarterId(result._tag === "Success" ? (result.value?.id ?? null) : null);
        setSettled(true);
      },
    );
  }, [ensureStarter, environmentId, starterModel]);

  // The server sends the list again once the starter bot is saved, a moment after it answers.
  const waitingForStarter = starterId !== null && !bots.some((bot) => bot.id === starterId);
  const first = sidebarRows(botListRows(bots, threads, ""), channels, "")[0];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaves this page as soon as there is a bot or channel to show.
  useEffect(() => {
    // Channels that can't be read don't keep anyone from their bots.
    if (!settled || !(channelsLoaded || channelsFailed) || !first) return;
    if (first.kind === "channel") {
      void navigate({
        to: "/bots/channels/$channelId",
        params: { channelId: first.channel.id },
        replace: true,
      });
      return;
    }
    void (first.row.latestThread
      ? navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: first.row.latestThread.id },
          replace: true,
        })
      : navigate({ to: "/bots/$botId", params: { botId: first.row.bot.id }, replace: true }));
  }, [channelsFailed, channelsLoaded, environmentId, first, navigate, settled]);

  if (botsFailed) {
    return (
      <BotLoadErrorCard message="Some of your bots couldn't be loaded." onRetry={() => retry()} />
    );
  }
  if (!settled || !loaded || waitingForStarter || first) {
    return <BotLoadingSkeleton message="Opening your bots…" />;
  }
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
      <h1 data-universal-heading className="text-3xl font-semibold tracking-tight">
        Make your first bot
      </h1>
      <p className="text-muted-foreground">
        A bot has its own name, picture, instructions and memory. You message it like a contact.
      </p>
      <Button type="button" onClick={() => setCreating(true)}>
        New bot
      </Button>
      {creating ? (
        <BotDialog
          environmentId={environmentId}
          open={creating}
          onOpenChange={setCreating}
          onSaved={refresh}
        />
      ) : null}
    </div>
  );
}

export function BotsLandingPage() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <BotsPageShell>
      {environmentId ? (
        <BotsLanding environmentId={environmentId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </BotsPageShell>
  );
}

/** How long a bot that isn't on the list yet, such as one made a moment ago, has to arrive. */
const NEW_BOT_GRACE_MS = 3000;

function BotPageBody({ environmentId, botId }: { environmentId: EnvironmentId; botId: string }) {
  const { bots, loaded, failed, refresh, retry } = useBots(environmentId);
  const navigate = useNavigate();
  const bot = bots.find((candidate) => candidate.id === botId);
  const shown = useRef<string | null>(null);
  const [missingBotId, setMissingBotId] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the bot was on the list, so its going away means it was deleted.
  useEffect(() => {
    if (bot) shown.current = bot.id;
  }, [bot]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a deleted bot leaves straight away; a direct/stale link waits briefly for a brand-new bot before showing Not found.
  useEffect(() => {
    if (!loaded || bot) return;
    if (shown.current === botId) {
      void navigate({ to: "/bots", replace: true });
      return;
    }
    const timer = window.setTimeout(() => setMissingBotId(botId), NEW_BOT_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [bot, botId, loaded, navigate]);
  if (failed && !bot) {
    return (
      <BotLoadErrorCard
        message="Some of this bot's details couldn't be loaded."
        onRetry={() => retry()}
        onBack={() => void navigate({ to: "/bots" })}
      />
    );
  }
  if (!bot) {
    if (missingBotId === botId) {
      return <BotNotFoundCard onBack={() => void navigate({ to: "/bots" })} />;
    }
    return <BotLoadingSkeleton message="Opening this bot's chat…" />;
  }
  return <BotHome key={bot.id} environmentId={environmentId} bot={bot} onChanged={refresh} />;
}

export function BotPage() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const botId = useParams({ strict: false, select: (params) => params.botId });
  return (
    <BotsPageShell>
      {environmentId && botId ? (
        <BotPageBody environmentId={environmentId} botId={botId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </BotsPageShell>
  );
}
