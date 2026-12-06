import type {
  ModelSelection,
  UniversalBotAvatar,
  UniversalBotPermission,
  UniversalRecord,
} from "@t3tools/contracts";
import { cleanBackupModels } from "@t3tools/shared/universal/backupModels";
import { normalizeBotHandle, slugifyBotHandle } from "@t3tools/shared/universal/botHandles";
import { botProjectId, isBotId, isChannelThreadId } from "@t3tools/shared/universal/chatWorkspace";
import { cleanAppAccess, type AppAccessLevel } from "@t3tools/shared/universal/connectedApps";

export interface Bot {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly avatar: UniversalBotAvatar;
  readonly instructions: string;
  readonly modelSelection: ModelSelection | null;
  /** Models to carry on with, in order, when the main one hits a limit. Null when never set. */
  readonly backupModels: ReadonlyArray<ModelSelection> | null;
  readonly permission: UniversalBotPermission;
  readonly mainThreadId: string | null;
  readonly projectId: string;
  readonly memoryEnabled: boolean;
  readonly notificationsEnabled: boolean;
  /** The connected apps switched on for this bot, by Composio toolkit or direct MCP slug. */
  readonly apps: ReadonlyArray<string>;
  /** Per-app access level (`"read"` blocks writes/sends on the server; omitted defaults to `"write"` for upgraded bots). */
  readonly appAccess: Readonly<Record<string, AppAccessLevel>>;
  /** Whether it may read the Inbox, one line per item, for briefs. Off unless switched on. */
  readonly inboxAccess: boolean;
  /** Whether UniversalKi sends it back when it stops before a task is done. On unless switched off. */
  readonly finishCheck: boolean;
  readonly createdAt: number;
}

export const DEFAULT_BOT_AVATAR: UniversalBotAvatar = { kind: "preset", id: "star" };

export const BOT_PERMISSIONS: ReadonlyArray<{
  readonly id: UniversalBotPermission;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "full-access",
    label: "Full access",
    description: "Works on your whole computer without asking.",
  },
  {
    id: "auto-accept-edits",
    label: "Auto-accept edits",
    description: "Changes files on its own, and asks before running commands.",
  },
  {
    id: "approval-required",
    label: "Ask for approval",
    description: "Asks before running commands or changing files.",
  },
];

/** Tolerant, because a saved record could come from a newer or older version of the app. */
export function botFromRecord(record: UniversalRecord): Bot | undefined {
  if (record.kind !== "bot" || !isBotId(record.id)) return undefined;
  const avatar = record.data["avatar"] as UniversalBotAvatar | undefined;
  const permission = record.data["permission"];
  const mainThreadId = record.data["mainThreadId"];
  const apps = Array.isArray(record.data["apps"])
    ? (record.data["apps"] as ReadonlyArray<unknown>).filter(
        (app): app is string => typeof app === "string",
      )
    : [];
  const handle =
    normalizeBotHandle(typeof record.data["handle"] === "string" ? record.data["handle"] : null) ??
    slugifyBotHandle(record.title);
  return {
    id: record.id,
    name: record.title,
    handle,
    avatar: avatar?.kind === "preset" || avatar?.kind === "image" ? avatar : DEFAULT_BOT_AVATAR,
    instructions: String(record.data["instructions"] ?? ""),
    modelSelection: (record.data["modelSelection"] as ModelSelection | null | undefined) ?? null,
    backupModels: Array.isArray(record.data["backupModels"])
      ? (cleanBackupModels(
          record.data["backupModels"],
          (record.data["modelSelection"] as ModelSelection | null | undefined) ?? null,
        ) as ReadonlyArray<ModelSelection>)
      : null,
    permission:
      permission === "approval-required" || permission === "auto-accept-edits"
        ? permission
        : "full-access",
    mainThreadId: typeof mainThreadId === "string" ? mainThreadId : null,
    projectId: botProjectId(record.id),
    memoryEnabled: record.data["memoryEnabled"] !== false,
    notificationsEnabled: record.data["notificationsEnabled"] !== false,
    apps,
    appAccess: cleanAppAccess(apps, record.data["appAccess"]),
    inboxAccess: record.data["inboxAccess"] === true,
    finishCheck: record.data["finishCheck"] !== false,
    createdAt: record.createdAt,
  };
}

export interface BotThread {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly latestUserMessageAt: string | null;
  readonly archivedAt: string | null;
  readonly lineage: { readonly parentThreadId: string | null };
}

export interface BotPreview {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly updatedAt: string;
}

const NO_PREVIEWS: ReadonlyMap<string, BotPreview> = new Map();

const threadActivity = (
  thread: BotThread,
  previews: ReadonlyMap<string, BotPreview> = NO_PREVIEWS,
): number => {
  const preview = previews.get(thread.id);
  const sent = Date.parse(thread.latestUserMessageAt ?? thread.createdAt);
  return preview ? Math.max(sent, Date.parse(preview.updatedAt)) : sent;
};

/** One line, however the message was written. Your own messages say so, as messaging apps do. */
export function previewLine(preview: BotPreview): string {
  const text = preview.text.replaceAll(/\s+/g, " ").trim();
  return preview.role === "user" ? `You: ${text}` : text;
}

/**
 * A bot's threads: its main chat first, then the rest, newest first. Subtasks stay out of sight, and
 * so does the private thread a bot works in for each channel, which belongs to the channel.
 */
export function threadsOfBot<Thread extends BotThread>(
  bot: Bot,
  threads: ReadonlyArray<Thread>,
): ReadonlyArray<Thread> {
  return threads
    .filter(
      (thread) =>
        thread.projectId === bot.projectId &&
        thread.lineage.parentThreadId === null &&
        thread.archivedAt === null &&
        !isChannelThreadId(thread.id),
    )
    .toSorted((a, b) => {
      if (a.id === bot.mainThreadId) return -1;
      if (b.id === bot.mainThreadId) return 1;
      return threadActivity(b) - threadActivity(a);
    });
}

export interface BotListRow<Thread> {
  readonly bot: Bot;
  readonly threads: ReadonlyArray<Thread>;
  /** The thread to open: the one used most recently. */
  readonly latestThread: Thread | undefined;
  readonly lastActive: number;
  readonly preview: string;
}

/** The sidebar list, newest activity first, like a messaging app. */
export function botListRows<Thread extends BotThread>(
  bots: ReadonlyArray<Bot>,
  threads: ReadonlyArray<Thread>,
  query: string,
  previews: ReadonlyMap<string, BotPreview> = NO_PREVIEWS,
): ReadonlyArray<BotListRow<Thread>> {
  const needle = query.trim().toLowerCase();
  return bots
    .filter((bot) => needle === "" || bot.name.toLowerCase().includes(needle))
    .map((bot): BotListRow<Thread> => {
      const own = threadsOfBot(bot, threads);
      const latestThread = own.toSorted(
        (a, b) => threadActivity(b, previews) - threadActivity(a, previews),
      )[0];
      const preview = latestThread ? previews.get(latestThread.id) : undefined;
      return {
        bot,
        threads: own,
        latestThread,
        lastActive: latestThread ? threadActivity(latestThread, previews) : bot.createdAt,
        preview: preview ? previewLine(preview) : (latestThread?.title ?? "No messages yet"),
      };
    })
    .toSorted((a, b) => b.lastActive - a.lastActive);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Today shows the time, this week the day, and anything older the date. */
export function shortActivityTime(activeAt: number, nowMs: number): string {
  const active = new Date(activeAt);
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  if (activeAt >= today.getTime()) {
    return active.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  if (activeAt >= today.getTime() - 6 * DAY_MS) {
    return active.toLocaleDateString(undefined, { weekday: "short" });
  }
  return active.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const formatTokens = (count: number): string =>
  count >= 1_000_000
    ? `${(count / 1_000_000).toFixed(1)}M`
    : count >= 1_000
      ? `${(count / 1_000).toFixed(1)}K`
      : String(count);
