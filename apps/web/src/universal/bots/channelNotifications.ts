import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, UniversalChannel } from "@t3tools/contracts";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { toastManager } from "../../components/ui/toast";
import { getClientSettings } from "../../hooks/useSettings";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../../threadNotifications";
import { universalChannelsLive } from "../state";
import { botNotificationBody } from "./botNotifications";
import { channelPreview } from "./channelModel";

export interface ChannelWatch {
  readonly busy: boolean;
  readonly paused: boolean;
  /** The newest message this person has been told about, or that was there when watching began. */
  readonly seq: number;
}

const isBusy = (channel: UniversalChannel): boolean =>
  channel.active !== null || (channel.queue.length > 0 && !channel.paused);

/**
 * Whether a channel has just gone quiet with something new from a bot, or has paused. Telling the
 * person once it's gone quiet means one notification for a whole exchange, rather than one per bot.
 */
export function channelNews(
  previous: ChannelWatch | undefined,
  channel: UniversalChannel,
): { readonly next: ChannelWatch; readonly notify: boolean } {
  const busy = isBusy(channel);
  // The first sight of a channel is only what happened before this session started.
  if (previous === undefined) {
    return { next: { busy, paused: channel.paused, seq: channel.lastSeq }, notify: false };
  }
  const settled = (previous.busy && !busy) || (!previous.paused && channel.paused);
  const fromBots = channel.lastMessage !== null && channel.lastMessage.author.type !== "person";
  const notify =
    settled && channel.lastSeq > previous.seq && fromBots && channel.notificationsEnabled;
  return {
    next: {
      busy,
      paused: channel.paused,
      seq: settled ? channel.lastSeq : previous.seq,
    },
    notify,
  };
}

/** Says when a channel has news, in the app or on the desktop, as a bot's own thread would. */
export function startChannelNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let stopChannels = () => {};

  const open = (channelId: string) =>
    router.navigate({ to: "/bots/channels/$channelId", params: { channelId } });

  const notify = (channel: UniversalChannel) => {
    const mode = getClientSettings().botNotificationMode;
    if (mode === "off") return;
    const title = channel.paused ? `${channel.name} paused` : channel.name;
    const body = botNotificationBody(channelPreview(channel), channel.name);
    const focused = document.visibilityState === "visible" && document.hasFocus();
    const active = (router.state.matches.at(-1)?.params ?? {}) as { channelId?: string };
    if (focused && active.channelId === channel.id) return;
    if (hasNotificationSound(mode)) {
      void playNotificationSound("completion", () =>
        hasNotificationSound(getClientSettings().botNotificationMode),
      );
    }
    if (focused) {
      if (!getClientSettings().inAppNotificationsEnabled) return;
      const toastId = toastManager.add({
        type: "success",
        title,
        description: body,
        data: { hideCopyButton: true },
        actionProps: {
          children: "Open channel",
          onClick: () => {
            toastManager.close(toastId);
            void open(channel.id);
          },
        },
      });
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    const notification = new Notification(title, {
      body,
      tag: `channel-news:${channel.id}`,
      silent: true,
    });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      void open(channel.id);
    });
  };

  const watch = (environmentId: EnvironmentId | null) => {
    stopChannels();
    stopChannels = () => {};
    if (environmentId === null) return;
    let known = new Map<string, ChannelWatch>();
    stopChannels = registry.subscribe(
      universalChannelsLive({ environmentId, input: {} }),
      (result) => {
        const channels = AsyncResult.getOrElse(result, () => null)?.channels;
        if (!channels) return;
        const next = new Map<string, ChannelWatch>();
        for (const channel of channels) {
          const news = channelNews(known.get(channel.id), channel);
          next.set(channel.id, news.next);
          if (!news.notify) continue;
          try {
            notify(channel);
          } catch {
            // Some browsers expose Notification but reject desktop presentation.
          }
        }
        known = next;
      },
      { immediate: true },
    );
  };

  const stopPrimary = registry.subscribe(primaryEnvironmentIdAtom, watch, { immediate: true });
  return () => {
    stopPrimary();
    stopChannels();
  };
}
