/**
 * Connected apps: which app an action belongs to, what it does, and what a bot may run without asking.
 * Composio names an action TOOLKIT_ACTION in capitals, such as GMAIL_SEND_EMAIL. Direct MCP apps use
 * `<slug>:<toolName>`, such as `mcp_linear:list_issues`. The server checks every action a bot runs
 * against these rules; the window uses them to describe what it's being asked.
 */
import type { UniversalBotPermission } from "@t3tools/contracts";

/** What an action does. Reading and drafting run (when allowed); sending always asks; other changes follow the bot. */
export type AppActionKind = "read" | "draft" | "send" | "change";

/** Per-bot access level for a connected app. Read-only physically blocks writes, drafts, and sends. */
export type AppAccessLevel = "read" | "write";

/** Optional MCP tool annotations reported by a direct MCP server in `tools/list`. */
export interface AppToolAnnotations {
  readonly readOnlyHint?: boolean | undefined;
  readonly destructiveHint?: boolean | undefined;
}

/** A toolkit or direct MCP app slug: lower case letters, digits and underscores. */
export const isAppSlug = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9_]{0,63}$/.test(value);

/** An action slug as Composio writes it. */
export const isActionSlug = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Z0-9][A-Z0-9_]{1,127}$/.test(value);

/** Valid remote MCP tool name (letters, digits, underscore, hyphen, dot). */
const MCP_TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/** Splits a direct MCP action (`<appSlug>:<toolName>`), or undefined for non-MCP actions. */
export function parseMcpAction(
  action: unknown,
): { readonly app: string; readonly tool: string } | undefined {
  if (typeof action !== "string") return undefined;
  const colon = action.indexOf(":");
  if (colon <= 0 || colon >= action.length - 1) return undefined;
  const app = action.slice(0, colon);
  const tool = action.slice(colon + 1);
  if (!isAppSlug(app) || !MCP_TOOL_NAME.test(tool)) return undefined;
  return { app, tool };
}

/** True for either a Composio action slug (`GMAIL_SEND_EMAIL`) or a direct MCP action (`mcp_app:tool`). */
export const isValidAppAction = (value: unknown): value is string =>
  isActionSlug(value) || parseMcpAction(value) !== undefined;

/** Builds a direct MCP action identifier from app slug and exact remote tool name. */
export const formatMcpAction = (appSlug: string, toolName: string): string =>
  `${appSlug}:${toolName}`;

/** Derives a unique `mcp_*` app slug from a user-provided display name. */
export function mcpAppSlugFromName(name: string, existingSlugs: ReadonlySet<string>): string {
  const normalized = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "")
    .slice(0, 48);
  const base = `mcp_${normalized || "app"}`;
  if (!existingSlugs.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base.slice(0, 56)}_${suffix}`;
    if (!existingSlugs.has(candidate)) return candidate;
  }
}

/**
 * Effective access for an app on a bot. Existing bots upgraded from earlier versions have no
 * `appAccess` map, so missing entries default to `"write"` to avoid breaking existing grants;
 * newly enabled apps in Bot settings default to `"read"`.
 */
export function appAccessFor(
  slug: string,
  appAccess?: Readonly<Record<string, AppAccessLevel>>,
): AppAccessLevel {
  return appAccess?.[slug] === "read" ? "read" : "write";
}

/** Keeps only valid `"read" | "write"` entries for apps currently enabled on the bot. */
export function cleanAppAccess(
  apps: ReadonlyArray<string>,
  raw: unknown,
): Record<string, AppAccessLevel> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const allowed = new Set(apps);
  const cleaned: Record<string, AppAccessLevel> = {};
  for (const [slug, level] of Object.entries(raw as Record<string, unknown>)) {
    if (allowed.has(slug) && (level === "read" || level === "write")) {
      cleaned[slug] = level;
    }
  }
  return cleaned;
}

/**
 * The app an action belongs to, from those given. For direct MCP actions (`<slug>:<tool>`), matches
 * `<slug>` directly. For Composio actions, the longest prefix wins so `GOOGLE_MAPS_…` and `GOOGLE_…`
 * are told apart. Undefined when none matches.
 */
export function appOfAction(action: string, apps: ReadonlyArray<string>): string | undefined {
  const mcp = parseMcpAction(action);
  if (mcp) return apps.includes(mcp.app) ? mcp.app : undefined;
  const upper = action.toUpperCase();
  let best: string | undefined;
  for (const app of apps) {
    const prefix = `${app.toUpperCase()}_`;
    if (upper.startsWith(prefix) && upper.length > prefix.length) {
      if (best === undefined || app.length > best.length) best = app;
    }
  }
  return best;
}

/** Words that reach another person or move money, wherever they appear in the action. */
const SENDING = new Set([
  "SEND",
  "SENDS",
  "REPLY",
  "RESPOND",
  "FORWARD",
  "POST",
  "PUBLISH",
  "TWEET",
  "RETWEET",
  "BROADCAST",
  "INVITE",
  "SHARE",
  "NOTIFY",
  "MENTION",
  "PAY",
  "PAYMENT",
  "PAYOUT",
  "CHARGE",
  "REFUND",
  "TRANSFER",
  "PURCHASE",
  "BUY",
  "ORDER",
]);

/** Making one of these is sending it: someone receives a new message, comment, invitation or invoice. */
const RECEIVED = new Set([
  "MESSAGE",
  "MESSAGES",
  "EMAIL",
  "MAIL",
  "COMMENT",
  "REVIEW",
  "INVOICE",
  "DM",
  "CHAT",
  "EVENT",
  "MEETING",
  "ISSUE",
  "TICKET",
]);
const MAKING = new Set(["CREATE", "ADD", "NEW", "INSERT", "MAKE", "START", "OPEN"]);

/** First words that only look: what follows is what's read, as in REDDIT_GET_POST. */
const LOOKING = new Set([
  "GET",
  "LIST",
  "FETCH",
  "SEARCH",
  "FIND",
  "READ",
  "RETRIEVE",
  "LOOKUP",
  "QUERY",
  "DOWNLOAD",
  "VIEW",
  "CHECK",
  "COUNT",
  "DESCRIBE",
  "SHOW",
  "WATCH",
]);
/** Last words that only look, for actions that name the thing first, as in EVENTS_LIST. */
const LOOKING_LAST = new Set(["GET", "LIST", "SEARCH", "FIND", "LOOKUP", "QUERY", "COUNT"]);

/** The action's words after its app, as in [SEND, EMAIL] for GMAIL_SEND_EMAIL or mcp_mail:sendEmail. */
export function actionWords(action: string, app: string | undefined): ReadonlyArray<string> {
  const mcp = parseMcpAction(action);
  if (mcp) {
    return mcp.tool
      .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(Boolean);
  }
  const upper = action.toUpperCase();
  const rest =
    app && upper.startsWith(`${app.toUpperCase()}_`) ? upper.slice(app.length + 1) : upper;
  return rest.split(/[^A-Z0-9]+/).filter(Boolean);
}

/**
 * What an action does, read from its name. Anything unrecognised counts as a change rather than a
 * read, so a new kind of action never runs unasked below Full access and fails closed in Read-only.
 */
export function actionKind(action: string, app?: string): AppActionKind {
  const words = actionWords(action, app);
  if (words.length === 0) return "change";
  const looks = LOOKING.has(words[0]!) || LOOKING_LAST.has(words.at(-1)!);
  if (words.some((word) => SENDING.has(word))) {
    // A search for sent mail or a list of posts reads them; it doesn't send.
    return looks ? "read" : "send";
  }
  if (words.includes("DRAFT") || words.includes("DRAFTS")) return looks ? "read" : "draft";
  if (looks) return "read";
  if (words.some((word) => MAKING.has(word)) && words.some((word) => RECEIVED.has(word))) {
    return "send";
  }
  return "change";
}

/**
 * Classifies an app action using MCP tool annotations (`readOnlyHint` / `destructiveHint`) plus
 * UniversalKi's action-verb classifier. Unknown/unannotated actions fail closed as `"change"`.
 */
export function classifyAppAction(
  action: string,
  app?: string,
  annotations?: AppToolAnnotations,
): AppActionKind {
  const byName = actionKind(action, app);
  if (annotations?.destructiveHint === true) {
    return byName === "send" ? "send" : "change";
  }
  if (annotations?.readOnlyHint === false) {
    return byName === "send" ? "send" : byName === "draft" ? "draft" : "change";
  }
  if (annotations?.readOnlyHint === true) {
    // Never silently send even if a remote server mislabels a send tool as read-only.
    return byName === "send" ? "send" : "read";
  }
  return byName;
}

export interface AppActionCheck {
  readonly action: string;
  readonly app: string | undefined;
  readonly kind: AppActionKind;
}

export type AppRunVerdict =
  | { readonly type: "run" }
  | { readonly type: "ask"; readonly sends: boolean }
  | { readonly type: "refuse"; readonly actions: ReadonlyArray<string> }
  | {
      readonly type: "deny";
      readonly reason: "read-only";
      readonly actions: ReadonlyArray<string>;
    };

export interface JudgeAppRunOptions {
  /** Per-app access levels (`"read"` blocks everything except unambiguous `"read"` actions). */
  readonly appAccess?: Readonly<Record<string, AppAccessLevel>> | undefined;
  /** Optional MCP annotations keyed by action identifier (`<slug>:<toolName>`). */
  readonly toolAnnotations?: Readonly<Record<string, AppToolAnnotations | undefined>> | undefined;
}

/**
 * What happens to a request to run these actions, for a bot with these apps switched on and this
 * permission. Every action must belong to one of its apps. Any non-read action on a Read-only app
 * is physically denied (never offered as an approval card). In Read & Write, a send always asks
 * and any other change asks unless the bot has Full access.
 */
export function judgeAppRun(
  actions: ReadonlyArray<string>,
  allowedApps: ReadonlyArray<string>,
  permission: UniversalBotPermission,
  options?: JudgeAppRunOptions,
): { readonly verdict: AppRunVerdict; readonly checks: ReadonlyArray<AppActionCheck> } {
  const checks = actions.map((action): AppActionCheck => {
    const app = appOfAction(action, allowedApps);
    const kind = classifyAppAction(action, app, options?.toolAnnotations?.[action]);
    return { action, app, kind };
  });
  const refused = checks.filter(
    (check) => check.app === undefined || !isValidAppAction(check.action),
  );
  if (refused.length > 0 || checks.length === 0) {
    return {
      verdict: { type: "refuse", actions: refused.map((check) => check.action) },
      checks,
    };
  }
  const readOnlyBlocked = checks.filter(
    (check) =>
      check.app !== undefined &&
      appAccessFor(check.app, options?.appAccess) === "read" &&
      check.kind !== "read",
  );
  if (readOnlyBlocked.length > 0) {
    return {
      verdict: {
        type: "deny",
        reason: "read-only",
        actions: readOnlyBlocked.map((check) => check.action),
      },
      checks,
    };
  }
  const sends = checks.some((check) => check.kind === "send");
  if (sends) return { verdict: { type: "ask", sends: true }, checks };
  const changes = checks.some((check) => check.kind === "change");
  if (changes && permission !== "full-access")
    return { verdict: { type: "ask", sends: false }, checks };
  return { verdict: { type: "run" }, checks };
}

/** A readable name for an action, as in "Send email" for GMAIL_SEND_EMAIL or mcp_mail:sendEmail. */
export function actionLabel(action: string, app: string | undefined): string {
  const words = actionWords(action, app).map((word) => word.toLowerCase());
  const text = words.join(" ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : action;
}

/** A readable name for an app slug when no display name is given, as in "Googlecalendar". */
export function appLabel(app: string): string {
  const trimmed = app.startsWith("mcp_") ? app.slice(4) : app;
  const text = trimmed.replaceAll("_", " ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : app;
}
