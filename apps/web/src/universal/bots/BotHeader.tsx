import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import type { BotExpression } from "@t3tools/shared/universal/botMascot";
import { deriveBotStatusFromThreads } from "@t3tools/shared/universal/botStatus";
import { ArrowLeftIcon, GlobeIcon, MessageSquarePlusIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { useVisibleThreadShells } from "../../state/entities";
import { BotAvatar } from "./BotAvatar";
import { BotDialog } from "./BotDialog";
import { threadsOfBot, type Bot } from "./botModel";
import { BotAvatarStatusFrame, BotStatusBadge } from "./BotStatusDot";
import { useBots } from "./useBots";

/** The bot's picture and name, at the start of the header above its thread. */
export function BotHeaderIdentity({ bot, expression }: { bot: Bot; expression?: BotExpression }) {
  const threads = useVisibleThreadShells();
  const status = deriveBotStatusFromThreads(threadsOfBot(bot, threads));
  return (
    <span className="flex max-w-[45%] min-w-0 shrink-0 items-center gap-1.5 text-sm font-medium">
      <BotAvatarStatusFrame status={status}>
        <BotAvatar
          avatar={bot.avatar}
          size={26}
          className="shrink-0"
          {...(expression ? { expression } : {})}
        />
      </BotAvatarStatusFrame>
      <span className="truncate">{bot.name}</span>
      {status !== "idle" ? <BotStatusBadge status={status} /> : null}
    </span>
  );
}

/** Where a bot's working thread leads back to. Its conversation is in the channel. */
export function ChannelThreadHeaderActions({
  channelId,
  onOpenBrowser,
}: {
  channelId: string;
  onOpenBrowser?: () => void;
}) {
  const navigate = useNavigate();
  return (
    <span className="flex shrink-0 items-center gap-1">
      {onOpenBrowser ? <BrowserButton onOpen={onOpenBrowser} /> : null}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => void navigate({ to: "/bots/channels/$channelId", params: { channelId } })}
      >
        <ArrowLeftIcon aria-hidden />
        Back to channel
      </Button>
    </span>
  );
}

/** In place of the box to type in: this thread isn't a conversation of its own. */
export function ChannelThreadNote({ name, channelId }: { name: string; channelId: string }) {
  const navigate = useNavigate();
  return (
    <div className="flex flex-wrap items-center gap-2 p-3 text-sm text-muted-foreground">
      <span className="min-w-0 flex-1">
        This is how {name} worked in a channel. To reply, go back to the channel.
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void navigate({ to: "/bots/channels/$channelId", params: { channelId } })}
      >
        Back to channel
      </Button>
    </div>
  );
}

/** Opens the bot's own browser beside the conversation, for watching it or signing in for it. */
function BrowserButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button type="button" size="sm" variant="ghost" onClick={onOpen}>
      <GlobeIcon aria-hidden />
      Browser
    </Button>
  );
}

export function BotHeaderActions({
  environmentId,
  bot,
  onOpenBrowser,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  onOpenBrowser?: () => void;
}) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const { refresh } = useBots(environmentId);
  return (
    <span className="flex shrink-0 items-center gap-1">
      {onOpenBrowser ? <BrowserButton onOpen={onOpenBrowser} /> : null}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => void navigate({ to: "/bots/$botId", params: { botId: bot.id } })}
      >
        <MessageSquarePlusIcon aria-hidden />
        New thread
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Bot settings"
        onClick={() => setEditing(true)}
      >
        <SettingsIcon aria-hidden />
      </Button>
      {editing ? (
        <BotDialog
          key={bot.id}
          environmentId={environmentId}
          bot={bot}
          open={editing}
          onOpenChange={setEditing}
          onSaved={refresh}
        />
      ) : null}
    </span>
  );
}
