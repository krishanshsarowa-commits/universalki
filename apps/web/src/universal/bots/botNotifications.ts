/** A bot says this when a scheduled check found nothing worth interrupting anyone for. */
const QUIET_REPLY = "NOTHING NEW";

export const isQuietBotReply = (text: string | undefined): boolean => text?.trim() === QUIET_REPLY;

export type BotNotificationReason =
  | "completion"
  | "approval"
  | "input"
  | "request"
  | "limited"
  | "failed";

export function botNotificationTitle(name: string | undefined, reason: BotNotificationReason) {
  const bot = name ?? "Your bot";
  switch (reason) {
    case "completion":
      return `${bot} finished`;
    case "approval":
      return `${bot} needs your approval`;
    case "limited":
      return `${bot} reached a usage limit`;
    case "failed":
      return `${bot} couldn't finish`;
    case "input":
    case "request":
      return `${bot} needs an answer`;
  }
}

/** A bot that's in a channel is named along with it, since its thread there isn't what opens. */
export function channelBotNotificationTitle(
  botName: string | undefined,
  channelName: string | undefined,
  reason: BotNotificationReason,
) {
  const title = botNotificationTitle(botName, reason);
  return channelName ? `${title} in ${channelName}` : title;
}

const BODY_LENGTH = 160;

/** The latest thing it said, on one line, or the thread's title if it hasn't said anything yet. */
export function botNotificationBody(reply: string | undefined, threadTitle: string): string {
  const text = (reply ?? "").replace(/\s+/g, " ").trim();
  if (!text) return threadTitle;
  return text.length > BODY_LENGTH ? `${text.slice(0, BODY_LENGTH - 1).trimEnd()}…` : text;
}
