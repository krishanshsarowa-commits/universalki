import type {
  EnvironmentId,
  ModelSelection,
  UniversalBotAvatar,
  UniversalBotPermission,
  UniversalBotPreview,
  UniversalChannel,
  UniversalChannelMessage,
  UniversalRecord,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  deriveBotExpressionFromThreads,
  type BotExpression,
} from "@t3tools/shared/universal/botMascot";
import { botProjectId, isBotId, isChannelThreadId } from "@t3tools/shared/universal/chatWorkspace";
import { channelLeadOf, channelMentionRanges } from "@t3tools/shared/universal/channels";

/** A bot as the phone shows it. */
export interface PhoneBot {
  readonly id: string;
  readonly name: string;
  readonly avatar: UniversalBotAvatar;
  readonly instructions: string;
  readonly projectId: string;
  readonly modelSelection: ModelSelection | null;
  readonly model: string | null;
  readonly thinkingLabel: string | null;
  readonly permissionId: UniversalBotPermission;
  readonly permission: string;
  readonly memoryEnabled: boolean;
  readonly notificationsEnabled: boolean;
  readonly apps: ReadonlyArray<string>;
  readonly inboxAccess: boolean;
  readonly createdAt: number;
}

export const DEFAULT_BOT_AVATAR: UniversalBotAvatar = { kind: "preset", id: "star" };

const PERMISSION_LABELS: Readonly<Record<string, string>> = {
  "approval-required": "Supervised",
  "auto-accept-edits": "Auto-accept edits",
  "full-access": "Full access",
};

const REASONING_OPTION_IDS = new Set(["reasoningEffort", "effort", "variant", "thinking"]);

/** Human-readable thinking level extracted from a saved ModelSelection's options. */
export function thinkingLabelFromSelection(
  selection: ModelSelection | null | undefined,
): string | null {
  const options = selection?.options;
  if (!Array.isArray(options)) return null;
  const match = options.find((option) => REASONING_OPTION_IDS.has(option.id));
  if (!match) return null;
  if (typeof match.value === "boolean") return match.value ? "Thinking on" : "Thinking off";
  if (typeof match.value !== "string") return null;
  const trimmed = match.value.trim();
  if (!trimmed || trimmed.toLowerCase() === "default") return null;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** The same reading as the PC's `botFromRecord`, for both display and editing on the phone. */
export function botFromRecord(record: UniversalRecord): PhoneBot | undefined {
  if (record.kind !== "bot" || !isBotId(record.id)) return undefined;
  const avatar = record.data["avatar"] as UniversalBotAvatar | undefined;
  const rawSelection = record.data["modelSelection"] as ModelSelection | null | undefined;
  const modelSelection =
    rawSelection &&
    typeof rawSelection.instanceId === "string" &&
    typeof rawSelection.model === "string"
      ? rawSelection
      : null;
  const rawPermission = record.data["permission"];
  const permissionId: UniversalBotPermission =
    rawPermission === "approval-required" || rawPermission === "auto-accept-edits"
      ? rawPermission
      : "full-access";
  return {
    id: record.id,
    name: record.title,
    avatar: avatar?.kind === "preset" || avatar?.kind === "image" ? avatar : DEFAULT_BOT_AVATAR,
    instructions: String(record.data["instructions"] ?? ""),
    projectId: botProjectId(record.id),
    modelSelection,
    model: modelSelection?.model ?? null,
    thinkingLabel: thinkingLabelFromSelection(modelSelection),
    permissionId,
    permission: PERMISSION_LABELS[permissionId] ?? "Full access",
    memoryEnabled: record.data["memoryEnabled"] !== false,
    notificationsEnabled: record.data["notificationsEnabled"] !== false,
    apps: Array.isArray(record.data["apps"])
      ? (record.data["apps"] as ReadonlyArray<unknown>).filter(
          (app): app is string => typeof app === "string",
        )
      : [],
    inboxAccess: record.data["inboxAccess"] === true,
    createdAt: record.createdAt,
  };
}

/** What a bot or channel is doing that the list should show. */
export type BotActivity = "waiting" | "working" | null;

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running"]);

/**
 * "Waiting" when it needs you (an approval, a question, a plan to review, a helper to allow);
 * "working" while its run is generating. Read from the run itself: the shared
 * `isThreadWorking` also counts a thread that is merely idle.
 */
export function threadActivity(thread: EnvironmentThreadShell): BotActivity {
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.interactionMode === "plan" && thread.hasActionableProposedPlan)
  ) {
    return "waiting";
  }
  const run = thread.latestRun;
  return run !== null && ACTIVE_RUN.has(run.status) && run.turnEnded !== true ? "working" : null;
}

const strongest = (activities: ReadonlyArray<BotActivity>): BotActivity =>
  activities.includes("waiting") ? "waiting" : activities.includes("working") ? "working" : null;

/** One conversation with a bot, as its page lists it. */
export interface BotConversation {
  readonly threadId: string;
  readonly title: string;
  readonly text: string;
  readonly activity: BotActivity;
  readonly lastActive: number;
}

const time = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);

function previewText(preview: UniversalBotPreview | undefined, fallback: string): string {
  if (!preview) return fallback;
  const text = preview.text.replace(/\s+/g, " ").trim();
  return preview.role === "user" ? `You: ${text}` : text;
}

/** A bot's own conversations (not its turns in channels), newest first. */
export function botConversations(
  bot: Pick<PhoneBot, "projectId">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  previews: ReadonlyMap<string, UniversalBotPreview>,
): ReadonlyArray<BotConversation> {
  return threads
    .filter(
      (thread) =>
        thread.projectId === bot.projectId &&
        thread.archivedAt === null &&
        !isChannelThreadId(thread.id),
    )
    .map((thread) => {
      const preview = previews.get(thread.id);
      return {
        threadId: thread.id,
        title: thread.title,
        text: previewText(preview, ""),
        activity: threadActivity(thread),
        lastActive: Math.max(time(preview?.updatedAt), time(thread.updatedAt)),
      };
    })
    .sort((left, right) => right.lastActive - left.lastActive);
}

/** One row of the Bots tab: a bot, or a channel of several bots. */
export interface BotsTabRow {
  readonly kind: "bot" | "channel";
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly name: string;
  readonly avatars: ReadonlyArray<UniversalBotAvatar>;
  readonly text: string;
  readonly activity: BotActivity;
  readonly expression?: BotExpression;
  readonly lastActive: number;
  readonly memberCount?: number;
}

/** Who wrote a channel message, as the phone shows it. */
export function channelAuthor(
  message: Pick<UniversalChannelMessage, "author">,
  bots: ReadonlyMap<string, Pick<PhoneBot, "name" | "avatar">>,
): { readonly name: string; readonly avatar: UniversalBotAvatar | null; readonly person: boolean } {
  const author = message.author;
  if (author.type === "person") return { name: "You", avatar: null, person: true };
  if (author.type === "app") return { name: "UniversalKi", avatar: null, person: false };
  const bot = bots.get(author.botId);
  return {
    name: bot?.name ?? author.name,
    avatar: bot?.avatar ?? DEFAULT_BOT_AVATAR,
    person: false,
  };
}

function channelText(
  channel: UniversalChannel,
  bots: ReadonlyMap<string, Pick<PhoneBot, "name" | "avatar">>,
): string {
  if (channel.paused) return "Paused: the bots are waiting for you to let them carry on";
  const message = channel.lastMessage;
  if (!message) return "No messages yet";
  const text = message.text.replace(/\s+/g, " ").trim();
  return `${channelAuthor(message, bots).name}: ${text}`;
}

/** The Bots tab: every bot and channel, newest first, matching the search. */
export function botsTabRows(input: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<PhoneBot>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly previews: ReadonlyMap<string, UniversalBotPreview>;
  readonly channels: ReadonlyArray<UniversalChannel>;
  readonly query?: string;
}): ReadonlyArray<BotsTabRow> {
  const botsById = new Map(input.bots.map((bot) => [bot.id, bot]));
  const threads = input.threads.filter((thread) => thread.environmentId === input.environmentId);
  const rows: BotsTabRow[] = [];
  for (const bot of input.bots) {
    const botThreads = threads.filter(
      (thread) =>
        thread.projectId === bot.projectId &&
        thread.archivedAt === null &&
        !isChannelThreadId(thread.id),
    );
    const conversations = botConversations(bot, botThreads, input.previews);
    const latest = conversations[0];
    rows.push({
      kind: "bot",
      key: `${input.environmentId}:bot:${bot.id}`,
      environmentId: input.environmentId,
      id: bot.id,
      name: bot.name,
      avatars: [bot.avatar],
      text: latest ? latest.text || latest.title : "No conversations yet",
      activity: strongest(conversations.map((conversation) => conversation.activity)),
      expression: deriveBotExpressionFromThreads(botThreads, { allowSleeping: true }),
      lastActive: latest?.lastActive || bot.createdAt,
    });
  }
  for (const channel of input.channels) {
    rows.push({
      kind: "channel",
      key: `${input.environmentId}:channel:${channel.id}`,
      environmentId: input.environmentId,
      id: channel.id,
      name: channel.name,
      avatars: channel.memberIds.flatMap((id) => botsById.get(id)?.avatar ?? []).slice(0, 3),
      text: channelText(channel, botsById),
      activity: channel.paused ? "waiting" : channel.active !== null ? "working" : null,
      expression: channel.paused ? "waiting" : channel.active !== null ? "working" : "idle",
      lastActive: channel.lastMessage?.createdAt ?? channel.createdAt,
      memberCount: channel.memberIds.length,
    });
  }
  const query = input.query?.trim().toLowerCase() ?? "";
  return rows
    .filter(
      (row) =>
        query === "" ||
        row.name.toLowerCase().includes(query) ||
        row.text.toLowerCase().includes(query),
    )
    .sort((left, right) => right.lastActive - left.lastActive);
}

/** "now", "5m", "3h", "Yesterday", "4 days", then a date. */
export function formatSince(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 2) return "Yesterday";
  if (days < 7) return `${days} days`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** A new conversation's title from its first message, as the PC names one (`chatTitleFromMessage`). */
export function conversationTitle(message: string): string {
  const firstLine = message.trim().split("\n")[0]?.trim() ?? "";
  if (firstLine.length <= 80) return firstLine || "New chat";
  const cut = firstLine.slice(0, 80);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** Messages read again replace the copies already shown; the list stays oldest first. */
export function mergeChannelMessages(
  known: ReadonlyArray<UniversalChannelMessage>,
  incoming: ReadonlyArray<UniversalChannelMessage>,
): ReadonlyArray<UniversalChannelMessage> {
  const bySeq = new Map(known.map((message) => [message.seq, message]));
  for (const message of incoming) bySeq.set(message.seq, message);
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq);
}

/** A channel's bots, lead first, which is also the order they answer in (the PC's `channelMembers`). */
export function channelMembers(
  channel: Pick<UniversalChannel, "memberIds" | "leadId">,
  bots: ReadonlyArray<PhoneBot>,
): ReadonlyArray<PhoneBot> {
  return [...channel.memberIds]
    .sort((a, b) => Number(b === channel.leadId) - Number(a === channel.leadId))
    .flatMap((id) => bots.find((bot) => bot.id === id) ?? []);
}

/**
 * What the box to type in says, so nobody has to guess who will answer. The PC's words
 * (`channelComposerHint`), except that a channel's members are changed on the PC.
 */
export function channelComposerHint(
  channel: Pick<UniversalChannel, "name" | "leadId" | "replyMode">,
  members: ReadonlyArray<Pick<PhoneBot, "id" | "name">>,
): string {
  if (members.length === 0) return "Add a bot to this channel on your PC";
  switch (channel.replyMode) {
    case "everyone":
      return `Message ${channel.name}. Everyone answers`;
    case "mentions":
      return `Message ${channel.name}. @mention who should answer`;
    default: {
      const lead = channelLeadOf(members, channel.leadId);
      return `Message ${channel.name}. ${lead?.name ?? "The lead"} answers, or @mention someone`;
    }
  }
}

/** Who answers after the bot replying now, so a wait doesn't look like the others were skipped. */
export function channelNext(
  channel: Pick<UniversalChannel, "queue">,
  bots: ReadonlyMap<string, Pick<PhoneBot, "name">>,
): string | null {
  const names = channel.queue.flatMap((id) => bots.get(id)?.name ?? []);
  return names.length > 0 ? `Next: ${names.join(", ")}` : null;
}

/** A piece of a message, which stands out when it's a mention. */
export interface MessagePart {
  readonly start: number;
  readonly text: string;
  readonly mention: boolean;
}

/** A message split around its mentions, as the PC shows it (`messageParts`). */
export function messageParts(
  text: string,
  members: ReadonlyArray<Pick<PhoneBot, "id" | "name">>,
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

/** A mention being typed: where its `@` is, and what follows it so far. */
export interface MentionQuery {
  readonly start: number;
  readonly query: string;
}

/** The mention being typed at the caret, if there is one. A name can have spaces in it. (The PC's `mentionQueryAt`.) */
export function mentionQueryAt(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) return null;
  if (at > 0 && /[\p{L}\p{N}\p{M}_@]/u.test(before.charAt(at - 1))) return null;
  const query = before.slice(at + 1);
  if (query.includes("\n") || query.length > 60) return null;
  return { start: at, query };
}

/** Someone a mention could mean: a bot, or everyone. */
export interface MentionOption {
  readonly name: string;
  readonly bot: PhoneBot | null;
}

/** Who the mention being typed could mean, best matches first. (The PC's `mentionOptions`.) */
export function mentionOptions(
  query: string,
  members: ReadonlyArray<PhoneBot>,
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

/** Puts a chosen name in place of what was typed, and says where the caret goes. (The PC's `applyMention`.) */
export function applyMention(
  text: string,
  mention: MentionQuery,
  caret: number,
  name: string,
): { readonly text: string; readonly caret: number } {
  const before = `${text.slice(0, mention.start)}@${name} `;
  return { text: `${before}${text.slice(caret)}`, caret: before.length };
}

/** How a bot's own browser is named on the phone: whose it is, on which PC, in whose profile. */
export interface BotBrowserOwner {
  readonly title: string;
  readonly subtitle: string;
  /** Who "has control" when the bot is steering. */
  readonly agentName: string;
}

export function botBrowserOwner(botName: string, pcLabel: string): BotBrowserOwner {
  return {
    title: `${botName}'s browser`,
    subtitle: `${pcLabel} · ${botName}'s own browser profile`,
    agentName: botName,
  };
}
