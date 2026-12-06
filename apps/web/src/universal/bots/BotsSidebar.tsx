import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { UniversalChannel } from "@t3tools/contracts";
import { deriveBotExpressionFromThreads } from "@t3tools/shared/universal/botMascot";
import {
  deriveBotStatusFromThreads,
  deriveThreadStatus,
} from "@t3tools/shared/universal/botStatus";
import {
  botIdOfProject,
  channelIdOfThread,
  isChannelThreadId,
} from "@t3tools/shared/universal/chatWorkspace";
import { AsyncResult } from "effect/reactivity";
import {
  BlocksIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  CompassIcon,
  EllipsisIcon,
  InboxIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  UsersRoundIcon,
} from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";

import { resolveSidebarThreadStatus } from "../../components/Sidebar.logic";
import { SidebarChromeHeader } from "../../components/sidebar/SidebarChrome";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { SidebarContent, SidebarFooter } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { isElectron } from "../../env";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { chatProviderInstanceEntries, starterModelSelection } from "../../providerInstances";
import { useThreadShell, useVisibleThreadShells } from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  primaryServerProvidersAtom,
  primaryServerSettingsAtom,
  serverEnvironment,
} from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { resolveThreadRouteRef } from "../../threadRoutes";
import { ModeSwitcher } from "../ModeSwitcher";
import { universalBotDesignerEnsure, universalBotRemoveThread } from "../state";
import { BotAvatar } from "./BotAvatar";
import { BotDialog, DeleteBot } from "./BotDialog";
import { useFactoryRequests } from "./BotFactoryRequestCard";
import { botListRows, shortActivityTime, type Bot, type BotListRow } from "./botModel";
import { BotAvatarStatusFrame, BotStatusBadge, BotStatusDot } from "./BotStatusDot";
import { ChannelAvatars } from "./ChannelAvatars";
import { ChannelDialog, DeleteChannel } from "./ChannelDialog";
import { channelMembers, channelPreview, sidebarRows } from "./channelModel";
import { failureMessage } from "./failureMessage";
import { useAppRequests } from "./useAppRequests";
import { useBotPreviews, useBots } from "./useBots";
import { needsYouCount } from "./inboxModel";
import { useInbox } from "./useInbox";
import { useChannels } from "./useChannels";

/** Grey on the selected row's darker background needs more weight to stay readable (4.5:1). */
const quietText = (active: boolean): string =>
  active ? "text-accent-foreground/75" : "text-muted-foreground";

type Shell = ReturnType<typeof useVisibleThreadShells>[number];

/**
 * A row's link holds only its name, so what it's called matches what it shows. Its invisible layer
 * covers the row, so the whole row still opens it, and the focus ring is drawn around the row.
 */
const rowLinkClass =
  "min-w-0 truncate rounded-lg after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring";
const rowActionsClass =
  "absolute top-1.5 right-1.5 z-10 flex size-6 cursor-pointer items-center justify-center rounded opacity-0 hover:bg-background/60 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-hover/bot:opacity-100 aria-expanded:opacity-100";

function ThreadStatus({
  thread,
  hasPendingAppRequests = false,
}: {
  thread: Shell | undefined;
  hasPendingAppRequests?: boolean;
}) {
  if (!thread && !hasPendingAppRequests) return null;
  const legacy = thread ? resolveSidebarThreadStatus(thread) : null;
  const derived = deriveThreadStatus(thread, { hasPendingAppRequests });
  const status =
    derived === "needs-you" || legacy === "approval" || legacy === "input"
      ? "needs-you"
      : derived === "working" || legacy === "working"
        ? "working"
        : derived;
  if (status === "needs-you" || status === "failed") {
    return <BotStatusBadge status={status} />;
  }
  if (status === "working") {
    return <BotStatusDot status="working" size="xs" />;
  }
  return null;
}

function BotThreadRow({
  environmentId,
  bot,
  thread,
  active,
  automationsHere,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  thread: Shell;
  active: boolean;
  /** Automations that post to this thread, which go with it. */
  automationsHere: number;
  onDeleted: () => void;
}) {
  const navigate = useNavigate();
  const isMain = thread.id === bot.mainThreadId;
  const label = isMain ? "Main chat" : thread.title;
  const [state, setState] = useState<"view" | "rename" | "delete">("view");
  const [title, setTitle] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const remove = useAtomCommand(universalBotRemoveThread, { reportFailure: false });
  const saveTitle = async (event: FormEvent) => {
    event.preventDefault();
    const next = title.trim();
    setState("view");
    if (!next || next === thread.title) {
      setTitle(thread.title);
      return;
    }
    const result = await rename({ environmentId, input: { threadId: thread.id, title: next } });
    if (result._tag === "Failure") {
      setTitle(thread.title);
      toastManager.add({ type: "error", title: "This thread couldn't be renamed. Try again." });
    }
  };
  const confirmDelete = async () => {
    if (busy) return;
    setBusy(true);
    const result = await remove({
      environmentId,
      input: { botId: bot.id, threadId: thread.id },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureMessage(result.cause, "This thread couldn't be deleted. Try again."),
      });
      return;
    }
    setState("view");
    onDeleted();
    if (active) void navigate({ to: "/bots/$botId", params: { botId: bot.id } });
  };
  if (state === "rename") {
    return (
      <form className="py-0.5" onSubmit={(event) => void saveTitle(event)}>
        <input
          autoFocus
          aria-label="Thread name"
          className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring"
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={(event) => void saveTitle(event)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setTitle(thread.title);
              setState("view");
            }
          }}
        />
      </form>
    );
  }
  if (state === "delete") {
    return (
      <div className="rounded-md bg-accent/60 p-2 text-xs" role="group" aria-label="Delete thread">
        <p className="mb-2">
          Delete {isMain ? "the main chat" : "this thread"}? Its messages can't be recovered.{" "}
          {bot.name}'s notes and files stay.
          {automationsHere > 0
            ? ` ${automationsHere === 1 ? "The automation" : `The ${automationsHere} automations`} that ${automationsHere === 1 ? "posts" : "post"} here will be deleted too.`
            : ""}
        </p>
        <div className="flex gap-2">
          <Button
            size="xs"
            variant="destructive"
            disabled={busy}
            onClick={() => void confirmDelete()}
          >
            Delete
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => setState("view")}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "group/thread flex min-h-7 items-center rounded-md hover:bg-accent/60",
        active && "bg-accent/70 font-medium",
      )}
    >
      <Link
        to="/$environmentId/$threadId"
        params={{ environmentId, threadId: thread.id }}
        {...(active ? { "aria-current": "page" as const } : {})}
        className="flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-md pl-2 text-xs focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="truncate">{label}</span>
        <span className="ml-auto flex shrink-0">
          <ThreadStatus thread={thread} />
        </span>
      </Link>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Actions for ${label}`}
              className="mr-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded opacity-0 hover:bg-background/60 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-hover/thread:opacity-100 aria-expanded:opacity-100"
            />
          }
        >
          <EllipsisIcon className="size-3.5" aria-hidden />
        </MenuTrigger>
        <MenuPopup side="bottom" align="end">
          {isMain ? null : <MenuItem onClick={() => setState("rename")}>Rename</MenuItem>}
          <MenuItem variant="destructive" onClick={() => setState("delete")}>
            Delete
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function BotRow({
  environmentId,
  row,
  active,
  activeThreadId,
  nowMs,
  automationThreads,
  hasPendingAppRequests,
  onEdit,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  row: BotListRow<Shell>;
  active: boolean;
  activeThreadId: string | null;
  nowMs: number;
  automationThreads: ReadonlyArray<string | null>;
  hasPendingAppRequests: boolean;
  onEdit: (bot: Bot) => void;
  onDeleted: () => void;
}) {
  const { bot, threads, latestThread } = row;
  const botStatus = deriveBotStatusFromThreads(threads, { hasPendingAppRequests });
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const details = useId();
  if (deleting) {
    return (
      <div className="rounded-lg bg-accent/60 p-2.5" role="group" aria-label={`Delete ${bot.name}`}>
        <DeleteBot
          environmentId={environmentId}
          bot={bot}
          startConfirming
          onCancel={() => setDeleting(false)}
          onDeleted={() => {
            onDeleted();
            if (active) void navigate({ to: "/bots" });
          }}
        />
      </div>
    );
  }
  return (
    <div>
      <div
        className={cn(
          "group/bot relative flex items-center gap-2.5 rounded-lg p-2 hover:bg-accent/60",
          active && "bg-accent text-accent-foreground",
        )}
      >
        <BotAvatarStatusFrame status={botStatus}>
          <BotAvatar
            avatar={bot.avatar}
            size={40}
            expression={deriveBotExpressionFromThreads(threads, { nowMs, allowSleeping: true })}
          />
        </BotAvatarStatusFrame>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <Link
              {...(latestThread
                ? {
                    to: "/$environmentId/$threadId" as const,
                    params: { environmentId, threadId: latestThread.id },
                  }
                : { to: "/bots/$botId" as const, params: { botId: bot.id } })}
              aria-label={bot.name}
              aria-describedby={`${details}-time ${details}-preview ${details}-status`}
              {...(active ? { "aria-current": "page" as const } : {})}
              className={cn(rowLinkClass, "text-sm font-medium")}
            >
              {bot.name}
            </Link>
            <span
              id={`${details}-time`}
              className={cn(
                "ml-auto shrink-0 text-xs group-hover/bot:invisible",
                quietText(active),
              )}
            >
              {shortActivityTime(row.lastActive, nowMs)}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span id={`${details}-preview`} className={cn("truncate text-xs", quietText(active))}>
              {row.preview}
            </span>
            <span id={`${details}-status`} className="ml-auto flex shrink-0">
              {botStatus === "needs-you" || botStatus === "failed" ? (
                <BotStatusBadge status={botStatus} />
              ) : botStatus === "working" ? (
                <BotStatusDot status="working" size="xs" />
              ) : null}
            </span>
          </span>
        </span>
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                aria-label={`Actions for ${bot.name}`}
                className={rowActionsClass}
              />
            }
          >
            <EllipsisIcon className="size-4" aria-hidden />
          </MenuTrigger>
          <MenuPopup side="bottom" align="end">
            <MenuItem
              onClick={() => void navigate({ to: "/bots/$botId", params: { botId: bot.id } })}
            >
              New thread
            </MenuItem>
            <MenuItem onClick={() => onEdit(bot)}>Bot settings</MenuItem>
            <MenuItem variant="destructive" onClick={() => setDeleting(true)}>
              Delete
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {active && threads.length > 0 ? (
        <ul aria-label={`Threads with ${bot.name}`} className="mt-0.5 ml-12 mb-1 space-y-0.5">
          {threads.map((thread) => (
            <li key={thread.id}>
              <BotThreadRow
                environmentId={environmentId}
                bot={bot}
                thread={thread}
                active={thread.id === activeThreadId}
                automationsHere={automationThreads.filter((id) => id === thread.id).length}
                onDeleted={onDeleted}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A channel in the list, reading like a bot's row: who's here, what was said last. */
function ChannelRow({
  environmentId,
  channel,
  bots,
  active,
  nowMs,
  lastActive,
  onEdit,
}: {
  environmentId: EnvironmentId;
  channel: UniversalChannel;
  bots: ReadonlyArray<Bot>;
  active: boolean;
  nowMs: number;
  lastActive: number;
  onEdit: (channel: UniversalChannel) => void;
}) {
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const details = useId();
  const working = useThreadShell(
    channel.active ? scopeThreadRef(environmentId, channel.active.threadId) : null,
  );
  if (deleting) {
    return (
      <div
        className="rounded-lg bg-accent/60 p-2.5"
        role="group"
        aria-label={`Delete ${channel.name}`}
      >
        <DeleteChannel
          environmentId={environmentId}
          channel={channel}
          startConfirming
          onCancel={() => setDeleting(false)}
          onDeleted={() => {
            if (active) void navigate({ to: "/bots" });
          }}
        />
      </div>
    );
  }
  return (
    <div
      className={cn(
        "group/bot relative flex items-center gap-2.5 rounded-lg p-2 hover:bg-accent/60",
        active && "bg-accent text-accent-foreground",
      )}
    >
      <ChannelAvatars members={channelMembers(channel, bots)} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <Link
            to="/bots/channels/$channelId"
            params={{ channelId: channel.id }}
            aria-label={`${channel.name}, channel`}
            aria-describedby={`${details}-time ${details}-preview ${details}-status`}
            {...(active ? { "aria-current": "page" as const } : {})}
            className={cn(rowLinkClass, "text-sm font-medium")}
          >
            {channel.name}
          </Link>
          <span
            id={`${details}-time`}
            className={cn("ml-auto shrink-0 text-xs group-hover/bot:invisible", quietText(active))}
          >
            {shortActivityTime(lastActive, nowMs)}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span id={`${details}-preview`} className={cn("truncate text-xs", quietText(active))}>
            {channelPreview(channel)}
          </span>
          <span id={`${details}-status`} className="ml-auto flex shrink-0">
            {working ? (
              <ThreadStatus thread={working} />
            ) : channel.paused ? (
              <span className="shrink-0 text-xs text-warning">Paused</span>
            ) : null}
          </span>
        </span>
      </span>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Actions for ${channel.name}`}
              className={rowActionsClass}
            />
          }
        >
          <EllipsisIcon className="size-4" aria-hidden />
        </MenuTrigger>
        <MenuPopup side="bottom" align="end">
          <MenuItem onClick={() => onEdit(channel)}>Channel settings</MenuItem>
          <MenuItem variant="destructive" onClick={() => setDeleting(true)}>
            Delete
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function BotsSidebarList({ environmentId }: { environmentId: EnvironmentId }) {
  const navigate = useNavigate();
  const threads = useVisibleThreadShells();
  const { bots, failed: botsFailed, refresh, retry: retryBots } = useBots(environmentId);
  const { channels } = useChannels(environmentId);
  const appRequests = useAppRequests(environmentId);
  const factoryRequests = useFactoryRequests(environmentId);
  const botsNeedingAppApproval = new Set([
    ...appRequests.map((request) => request.botId),
    ...factoryRequests
      .filter((request) => request.status === "pending")
      .map((request) => request.designerBotId),
  ]);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const serverSettings = useAtomValue(primaryServerSettingsAtom);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const ensureDesigner = useAtomCommand(universalBotDesignerEnsure, { reportFailure: false });
  const [openingDesigner, setOpeningDesigner] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [editing, setEditing] = useState<Bot | null>(null);
  const [editingChannel, setEditingChannel] = useState<UniversalChannel | null>(null);
  const openDesigner = async () => {
    if (openingDesigner) return;
    setOpeningDesigner(true);
    const entries = chatProviderInstanceEntries(providers, settings);
    const modelSelection =
      starterModelSelection(entries, settings.universalChatModelSelection, true) ?? null;
    const result = await ensureDesigner({
      environmentId,
      input: { modelSelection },
    });
    setOpeningDesigner(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: failureMessage(result.cause, "The Bot Designer couldn't be opened. Try again."),
      });
      return;
    }
    refresh();
    const designerId = result.value.id;
    const existingRow = botListRows(bots, threads, "").find((row) => row.bot.id === designerId);
    if (existingRow?.latestThread) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: existingRow.latestThread.id },
      });
      return;
    }
    void navigate({ to: "/bots/$botId", params: { botId: designerId } });
  };
  const routeBotId = useParams({ strict: false, select: (params) => params.botId ?? null });
  const threadRef = useParams({
    strict: false,
    select: (params) => resolveThreadRouteRef(params),
  });
  const activeShell = useThreadShell(threadRef);
  // A bot's working thread is opened from its channel, so the channel stays the one selected.
  const activeBotId =
    routeBotId ??
    (isChannelThreadId(threadRef?.threadId) ? null : botIdOfProject(activeShell?.projectId)) ??
    null;
  const routeChannelId = useParams({ strict: false, select: (params) => params.channelId ?? null });
  const activeChannelId = routeChannelId ?? channelIdOfThread(threadRef?.threadId) ?? null;
  // A rough clock is enough: only the "today" and "this week" labels depend on it.
  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the labels right in a window left open overnight.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const previews = useBotPreviews(environmentId);
  const rows = sidebarRows(botListRows(bots, threads, query, previews), channels, query);
  const automations = useAtomValue(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const automationThreads = (AsyncResult.getOrElse(automations, () => null)?.tasks ?? []).map(
    (task) => task.threadId,
  );
  return (
    <>
      <div className="shrink-0 space-y-1 px-2 pb-2">
        <InboxLink environmentId={environmentId} />
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="flex min-h-8 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setCreating(true)}
          >
            <PlusIcon className="size-3.5 shrink-0" aria-hidden />
            New bot
          </button>
          <button
            type="button"
            disabled={openingDesigner}
            className="flex min-h-8 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
            onClick={() => void openDesigner()}
          >
            <CompassIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
            Design a bot
          </button>
        </div>
        <button
          type="button"
          className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => setCreatingChannel(true)}
        >
          <UsersRoundIcon className="size-4" aria-hidden />
          New channel
        </button>
        <label className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground focus-within:outline-2 focus-within:outline-ring">
          <SearchIcon className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">Search bots and channels</span>
          <input
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
            placeholder="Search bots and channels"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      <SidebarContent className="min-h-0 flex-1 overflow-y-auto">
        <nav aria-label="Bots" className="space-y-0.5 px-2 pb-3">
          {rows.map((entry) =>
            entry.kind === "channel" ? (
              <ChannelRow
                key={entry.channel.id}
                environmentId={environmentId}
                channel={entry.channel}
                bots={bots}
                active={entry.channel.id === activeChannelId}
                nowMs={nowMs}
                lastActive={entry.lastActive}
                onEdit={setEditingChannel}
              />
            ) : (
              <BotRow
                key={entry.row.bot.id}
                environmentId={environmentId}
                row={entry.row}
                active={entry.row.bot.id === activeBotId}
                activeThreadId={threadRef?.threadId ?? null}
                nowMs={nowMs}
                automationThreads={automationThreads}
                hasPendingAppRequests={botsNeedingAppApproval.has(entry.row.bot.id)}
                onEdit={setEditing}
                onDeleted={refresh}
              />
            ),
          )}
          {botsFailed ? (
            <div role="alert" className="space-y-2 rounded-lg border p-3 text-center text-xs">
              <p className="text-destructive">Some of your bots couldn't be loaded.</p>
              <Button type="button" size="xs" variant="outline" onClick={() => retryBots()}>
                Try again
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <p className="px-2 py-4 text-center text-sm text-muted-foreground">
              {bots.length ? "Nothing matches your search." : "Your bots will appear here."}
            </p>
          ) : null}
        </nav>
      </SidebarContent>
      {creating ? (
        <BotDialog
          environmentId={environmentId}
          open={creating}
          onOpenChange={setCreating}
          onSaved={refresh}
        />
      ) : null}
      {creatingChannel ? (
        <ChannelDialog environmentId={environmentId} onClose={() => setCreatingChannel(false)} />
      ) : null}
      {editingChannel ? (
        <ChannelDialog
          key={editingChannel.id}
          environmentId={environmentId}
          channel={editingChannel}
          onClose={() => setEditingChannel(null)}
        />
      ) : null}
      {editing ? (
        <BotDialog
          key={editing.id}
          environmentId={environmentId}
          bot={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          onSaved={refresh}
        />
      ) : null}
    </>
  );
}

/** Everything bots did and need, with how many are waiting for an answer. */
function InboxLink({ environmentId }: { environmentId: EnvironmentId }) {
  const { items } = useInbox(environmentId);
  const waiting = needsYouCount(items);
  return (
    <Link
      to="/bots/inbox"
      activeProps={{ "aria-current": "page", className: "bg-accent" }}
      className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
    >
      <InboxIcon className="size-4" aria-hidden />
      <span className="flex-1">Inbox</span>
      {waiting > 0 ? (
        <span className="rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
          {waiting}
          <span className="sr-only"> waiting for you</span>
        </span>
      ) : null}
    </Link>
  );
}

export function BotsSidebar() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <ModeSwitcher mode="bots" />
      {environmentId ? <BotsSidebarList environmentId={environmentId} /> : null}
      <SidebarFooter>
        <Link
          to="/bots/automations"
          activeProps={{ "aria-current": "page", className: "bg-accent" }}
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <CalendarClockIcon className="size-4" aria-hidden />
          Automations
        </Link>
        <Link
          to="/bots/apps"
          activeProps={{ "aria-current": "page", className: "bg-accent" }}
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <BlocksIcon className="size-4" aria-hidden />
          Connected apps
        </Link>
        <Link
          to="/usage"
          activeProps={{ "aria-current": "page", className: "bg-accent" }}
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChartNoAxesColumnIcon className="size-4" aria-hidden />
          Usage
        </Link>
        <Link
          to="/settings"
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <SettingsIcon className="size-4" aria-hidden />
          Settings
        </Link>
      </SidebarFooter>
    </>
  );
}
