import type { UniversalChannel, UniversalChannelMessage } from "@t3tools/contracts";
import {
  channelLeadOf,
  channelMentionRanges,
  type ChannelMember,
} from "@t3tools/shared/universal/channels";

import type { Bot, BotListRow, BotThread } from "./botModel";

/**
 * Who a channel's members are now, lead first, which is also the order they answer in. A bot that's
 * been deleted has already left the list.
 */
export const channelMembers = (
  channel: UniversalChannel,
  bots: ReadonlyArray<Bot>,
): ReadonlyArray<Bot> =>
  channel.memberIds
    .toSorted((a, b) => Number(b === channel.leadId) - Number(a === channel.leadId))
    .flatMap((id) => bots.find((bot) => bot.id === id) ?? []);

export const asChannelMembers = (bots: ReadonlyArray<Bot>): ReadonlyArray<ChannelMember> =>
  bots.map((bot) => ({ id: bot.id, name: bot.name }));

export const CHANNEL_REPLY_MODES: ReadonlyArray<{
  readonly id: UniversalChannel["replyMode"];
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "lead",
    label: "The lead",
    description: "Plain messages go to the lead. @mention anyone else to reach them.",
  },
  {
    id: "everyone",
    label: "Everyone",
    description: "Every bot answers each message, one after another.",
  },
  {
    id: "mentions",
    label: "Mentions only",
    description: "A bot only answers when you @mention it.",
  },
];

/** What the box to type in says, so nobody has to guess who will answer. */
export function channelComposerHint(channel: UniversalChannel, bots: ReadonlyArray<Bot>): string {
  const members = channelMembers(channel, bots);
  if (members.length === 0) return "Add a bot to this channel in its settings";
  switch (channel.replyMode) {
    case "everyone":
      return `Message ${channel.name}. Everyone answers`;
    case "mentions":
      return `Message ${channel.name}. @mention who should answer`;
    default: {
      const lead = channelLeadOf(asChannelMembers(members), channel.leadId);
      return `Message ${channel.name}. ${lead?.name ?? "The lead"} answers, or @mention someone`;
    }
  }
}

/** A line saying what's happening, with who's next so a wait doesn't look like a hang. */
export function channelStatusLine(
  channel: UniversalChannel,
  bots: ReadonlyArray<Bot>,
  /** What the bot whose turn it is waits for, if anything. It isn't working while it waits for you. */
  waitingFor: "approval" | "answer" | null = null,
): string | null {
  const nameOf = (id: string) => bots.find((bot) => bot.id === id)?.name;
  const waiting = channel.queue.flatMap((id) => nameOf(id) ?? []);
  if (channel.paused) return "Paused";
  if (channel.active === null) return waiting.length > 0 ? `Next: ${waiting.join(", ")}` : null;
  const name = nameOf(channel.active.botId) ?? "A bot";
  const now =
    waitingFor === "approval"
      ? `${name} needs your approval`
      : waitingFor === "answer"
        ? `${name} needs an answer`
        : `${name} is working`;
  return waiting.length > 0 ? `${now}. Next: ${waiting.join(", ")}` : now;
}

/** One line for the list, saying who it came from. */
export function channelPreview(channel: UniversalChannel): string {
  const message = channel.lastMessage;
  if (!message) return "No messages yet";
  const text = message.text.replaceAll(/\s+/g, " ").trim();
  switch (message.author.type) {
    case "person":
      return `You: ${text}`;
    case "bot":
      return `${message.author.name}: ${text}`;
    default:
      return text;
  }
}

export type SidebarRow<Thread extends BotThread> =
  | { readonly kind: "bot"; readonly row: BotListRow<Thread>; readonly lastActive: number }
  | { readonly kind: "channel"; readonly channel: UniversalChannel; readonly lastActive: number };

const channelActivity = (channel: UniversalChannel): number =>
  channel.lastMessage?.createdAt ?? channel.createdAt;

/** One list of bots and channels, newest activity first, as a messaging app has. */
export function sidebarRows<Thread extends BotThread>(
  botRows: ReadonlyArray<BotListRow<Thread>>,
  channels: ReadonlyArray<UniversalChannel>,
  query: string,
): ReadonlyArray<SidebarRow<Thread>> {
  const needle = query.trim().toLowerCase();
  return [
    ...botRows.map((row): SidebarRow<Thread> => ({ kind: "bot", row, lastActive: row.lastActive })),
    ...channels
      .filter((channel) => needle === "" || channel.name.toLowerCase().includes(needle))
      .map((channel): SidebarRow<Thread> => ({
        kind: "channel",
        channel,
        lastActive: channelActivity(channel),
      })),
  ].toSorted((a, b) => b.lastActive - a.lastActive);
}

/** Merges a page into what's already loaded, in order, with a newer copy of a message winning. */
export function mergeChannelMessages(
  known: ReadonlyArray<UniversalChannelMessage>,
  incoming: ReadonlyArray<UniversalChannelMessage>,
): ReadonlyArray<UniversalChannelMessage> {
  const bySeq = new Map(known.map((message) => [message.seq, message]));
  for (const message of incoming) bySeq.set(message.seq, message);
  return [...bySeq.values()].toSorted((a, b) => a.seq - b.seq);
}

export interface MessagePart {
  readonly start: number;
  readonly text: string;
  readonly mention: boolean;
}

/** A message split around its mentions, so they can stand out. */
export function messageParts(
  text: string,
  members: ReadonlyArray<ChannelMember>,
): ReadonlyArray<MessagePart> {
  const parts: Array<MessagePart> = [];
  let position = 0;
  for (const range of channelMentionRanges(text, members)) {
    if (range.start > position) {
      parts.push({ start: position, text: text.slice(position, range.start), mention: false });
    }
    parts.push({ start: range.start, text: text.slice(range.start, range.end), mention: true });
    position = range.end;
  }
  if (position < text.length) {
    parts.push({ start: position, text: text.slice(position), mention: false });
  }
  return parts;
}

export interface MentionQuery {
  /** Where the `@` is. */
  readonly start: number;
  readonly query: string;
}

/** The mention being typed at the caret, if there is one. A name can have spaces in it. */
export function mentionQueryAt(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) return null;
  if (at > 0 && /[\p{L}\p{N}\p{M}_@]/u.test(before.charAt(at - 1))) return null;
  const query = before.slice(at + 1);
  if (query.includes("\n") || query.length > 60) return null;
  return { start: at, query };
}

export interface MentionOption {
  /** What goes in the message after the `@`. */
  readonly name: string;
  readonly bot: Bot | null;
}

/** Who the mention being typed could mean, best matches first. */
export function mentionOptions(
  query: string,
  members: ReadonlyArray<Bot>,
): ReadonlyArray<MentionOption> {
  const needle = query.toLowerCase();
  const all: ReadonlyArray<MentionOption> = [
    ...members.map((bot) => ({ name: bot.name, bot })),
    { name: "everyone", bot: null },
  ];
  return [
    ...all.filter((option) => option.name.toLowerCase().startsWith(needle)),
    ...all.filter((option) => {
      const name = option.name.toLowerCase();
      return !name.startsWith(needle) && name.includes(needle);
    }),
  ];
}

/** Puts a chosen name in place of what was typed, and says where the caret goes. */
export function applyMention(
  text: string,
  mention: MentionQuery,
  caret: number,
  name: string,
): { readonly text: string; readonly caret: number } {
  const before = `${text.slice(0, mention.start)}@${name} `;
  return { text: `${before}${text.slice(caret)}`, caret: before.length };
}
