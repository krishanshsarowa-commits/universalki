/*
 * Pure @handle, cross-mode @mention, bounded context excerpt, and bot handoff chain rules.
 *
 * Adapted in part from rohit3a/t3code (feat/bots-v1, MIT license):
 * - apps/server/src/bots/BotHandoffService.ts (mention regex, active cycle graph search)
 * - apps/server/src/bots/BotMentionContext.ts (bounded recent-message excerpting)
 */

export const BOT_HANDLE_PATTERN = /^[a-z0-9][a-z0-9-_]{0,31}$/;
export const MAX_BOT_HANDLE_LENGTH = 32;
/** Maximum allowed handoff hops in a single chain (hops 1..4 allowed; 5th hop refused). */
export const MAX_HANDOFF_DEPTH = 4;
/** Bounded excerpt sent when a user @mentions a bot from another conversation. */
export const MAX_MENTION_EXCERPT_MESSAGES = 4;
export const MAX_MENTION_EXCERPT_CHARS = 240;

/**
 * Normalizes a candidate bot handle (trimming whitespace and leading `@` signs).
 * Returns null if the candidate is empty or does not match `BOT_HANDLE_PATTERN`.
 */
export function normalizeBotHandle(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^@+/, "").toLowerCase();
  if (!cleaned || !BOT_HANDLE_PATTERN.test(cleaned)) return null;
  return cleaned;
}

/**
 * Derives a valid lowercase handle base from a bot's display name.
 * Falls back to `"bot"` when the name has no ASCII alphanumeric characters.
 */
export function slugifyBotHandle(name: string): string {
  const collapsed = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-_]+$/, "")
    .slice(0, MAX_BOT_HANDLE_LENGTH);
  return collapsed.length > 0 && BOT_HANDLE_PATTERN.test(collapsed) ? collapsed : "bot";
}

/**
 * Picks a unique lowercase `@handle` for a bot name, appending `-2`, `-3`, ... on collision.
 */
export function deriveBotHandle(name: string, takenHandles: ReadonlySet<string>): string {
  const base = slugifyBotHandle(name);
  if (!takenHandles.has(base)) return base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const tag = `-${suffix}`;
    const candidate = `${base.slice(0, MAX_BOT_HANDLE_LENGTH - tag.length)}${tag}`;
    if (!takenHandles.has(candidate)) return candidate;
  }
  return `${base.slice(0, MAX_BOT_HANDLE_LENGTH - 6)}-extra`;
}

export interface HandleCandidateBot {
  readonly id: string;
  readonly name: string;
  readonly handle?: string | null | undefined;
  readonly createdAt?: number | undefined;
}

/**
 * Deterministically resolves a unique `@handle` for every bot.
 * Saved valid handles take precedence (oldest bot wins any tie); missing handles are derived.
 */
export function resolveBotHandles(
  bots: ReadonlyArray<HandleCandidateBot>,
): ReadonlyMap<string, string> {
  const ordered = [...bots].sort((a, b) => {
    const timeDiff = (a.createdAt ?? 0) - (b.createdAt ?? 0);
    return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
  });
  const taken = new Set<string>();
  const resolved = new Map<string, string>();
  const needsDerived: Array<HandleCandidateBot> = [];

  for (const bot of ordered) {
    const explicit = normalizeBotHandle(bot.handle);
    if (explicit !== null && !taken.has(explicit)) {
      taken.add(explicit);
      resolved.set(bot.id, explicit);
    } else {
      needsDerived.push(bot);
    }
  }

  for (const bot of needsDerived) {
    const handle = deriveBotHandle(bot.name, taken);
    taken.add(handle);
    resolved.set(bot.id, handle);
  }

  return resolved;
}

const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```/g;
const BOT_MENTION_RE = /(^|[^A-Za-z0-9_@])@([a-z0-9][a-z0-9-_]{0,31})(?![a-z0-9-_])/gi;

/**
 * Extracts unique lowercase bot handles mentioned as `@handle` in user text.
 * Skips email addresses (`user@domain.com`), double `@@`, and fenced code blocks.
 */
export function extractBotMentions(text: string): ReadonlyArray<string> {
  if (!text.includes("@")) return [];
  const scannable = text.replace(FENCED_CODE_BLOCK_RE, " ");
  const seen = new Set<string>();
  const handles: Array<string> = [];
  for (const match of scannable.matchAll(BOT_MENTION_RE)) {
    const raw = match[2];
    if (!raw) continue;
    const normalized = raw.toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      handles.push(normalized);
    }
  }
  return handles;
}

const INTERNAL_XML_BLOCKS_RE =
  /<(universal_handoff|universal_mention|t3_context|your_notes|saved_memory|your_skills)\b[^>]*>[\s\S]*?<\/\1>/gi;

/** Strips internal system/context markers and collapses whitespace to one compact line. */
export function stripInternalMarkers(text: string): string {
  return text.replace(INTERNAL_XML_BLOCKS_RE, " ").replace(/\s+/g, " ").trim();
}

export interface MentionSourceMessage {
  readonly role: string;
  readonly text: string;
}

export interface MentionExcerptEntry {
  readonly role: "user" | "assistant";
  readonly text: string;
}

/**
 * Builds a bounded excerpt of recent conversation turns for a cross-mode `@mention`.
 * Keeps at most `maxMessages` (default 4) non-empty messages, each capped at `maxChars` (default 240).
 */
export function buildMentionExcerpt(
  messages: ReadonlyArray<MentionSourceMessage>,
  options?: {
    readonly maxMessages?: number | undefined;
    readonly maxChars?: number | undefined;
  },
): ReadonlyArray<MentionExcerptEntry> {
  const maxMessages = Math.max(0, options?.maxMessages ?? MAX_MENTION_EXCERPT_MESSAGES);
  const maxChars = Math.max(20, options?.maxChars ?? MAX_MENTION_EXCERPT_CHARS);
  if (maxMessages === 0) return [];
  const cleaned: Array<MentionExcerptEntry> = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const text = stripInternalMarkers(message.text);
    if (!text) continue;
    const clipped = text.length > maxChars ? `${text.slice(0, maxChars - 3).trimEnd()}...` : text;
    cleaned.push({ role: message.role, text: clipped });
  }
  return cleaned.slice(-maxMessages);
}

export function formatMentionPrompt(input: {
  readonly sourceMode: "bots" | "chat" | "build";
  readonly sourceTitle: string;
  readonly sourceThreadId: string;
  readonly userMessage: string;
  readonly excerpt: ReadonlyArray<MentionExcerptEntry>;
}): string {
  const modeLabel =
    input.sourceMode === "build" ? "Build" : input.sourceMode === "chat" ? "Chat" : "Bots";
  const lines: Array<string> = [
    `You were mentioned from a ${modeLabel} conversation ("${input.sourceTitle.trim() || "Untitled"}", thread ${input.sourceThreadId}).`,
  ];
  if (input.excerpt.length > 0) {
    lines.push("", "Recent context (bounded excerpt):");
    for (const entry of input.excerpt) {
      const speaker = entry.role === "user" ? "User" : "Assistant";
      lines.push(`- ${speaker}: ${entry.text}`);
    }
  }
  lines.push("", "Message for you:", input.userMessage.trim());
  return lines.join("\n");
}

export function formatHandoffPrompt(input: {
  readonly fromBotName: string;
  readonly fromBotHandle: string;
  readonly fromThreadId: string;
  readonly depth: number;
  readonly prompt: string;
}): string {
  return [
    `Handoff from ${input.fromBotName} (@${input.fromBotHandle}, thread ${input.fromThreadId}, hop ${input.depth} of ${MAX_HANDOFF_DEPTH}).`,
    "Complete the request below in your own workspace using your own permissions. Your final reply will be summarized back to the calling bot.",
    "",
    input.prompt.trim(),
  ].join("\n");
}

export function formatHandoffReturnMessage(input: {
  readonly toBotName: string;
  readonly toBotHandle: string;
  readonly toThreadId: string;
  readonly status: "completed" | "failed";
  readonly summary: string;
}): string {
  const outcome =
    input.status === "completed"
      ? `${input.toBotName} (@${input.toBotHandle}) finished your handoff (thread ${input.toThreadId}).`
      : `${input.toBotName} (@${input.toBotHandle}) could not finish your handoff (thread ${input.toThreadId}).`;
  return [
    outcome,
    "",
    input.status === "completed" ? "Result summary:" : "Failure details:",
    input.summary.trim() || "(no details returned)",
    "",
    "Continue with your task using this result.",
  ].join("\n");
}

export interface ActiveHandoffEdge {
  readonly fromBotId: string | null;
  readonly toBotId: string;
}

export type HandoffChainValidation =
  | { readonly ok: true; readonly depth: number }
  | {
      readonly ok: false;
      readonly code: "self" | "cycle" | "depth";
      readonly message: string;
    };

/**
 * Validates a bot-to-bot handoff before creating it:
 * 1. Rejects self-handoff (`fromBotId === toBotId`).
 * 2. Enforces `MAX_HANDOFF_DEPTH = 4` (hops 1..4 allowed; 5th hop refused).
 * 3. Rejects active cycles (`A -> ... -> B -> A`) across currently pending/working handoffs.
 */
export function validateHandoffChain(input: {
  readonly fromBotId: string;
  readonly toBotId: string;
  readonly parentDepth: number;
  readonly activeEdges: ReadonlyArray<ActiveHandoffEdge>;
}): HandoffChainValidation {
  if (input.fromBotId === input.toBotId) {
    return {
      ok: false,
      code: "self",
      message: "A bot cannot hand off work to itself.",
    };
  }
  const depth = Math.max(0, input.parentDepth) + 1;
  if (depth > MAX_HANDOFF_DEPTH) {
    return {
      ok: false,
      code: "depth",
      message: `Handoff chain limit reached (${MAX_HANDOFF_DEPTH} hops maximum). Complete this step or answer directly instead.`,
    };
  }
  // Check whether `fromBotId` is already reachable from `toBotId` via active handoffs.
  const adjacency = new Map<string, Array<string>>();
  for (const edge of input.activeEdges) {
    if (!edge.fromBotId) continue;
    const list = adjacency.get(edge.fromBotId);
    if (list) list.push(edge.toBotId);
    else adjacency.set(edge.fromBotId, [edge.toBotId]);
  }
  const visited = new Set<string>([input.toBotId]);
  const queue: Array<string> = [input.toBotId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === input.fromBotId) {
        return {
          ok: false,
          code: "cycle",
          message: "This handoff would form an active loop between bots.",
        };
      }
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return { ok: true, depth };
}
