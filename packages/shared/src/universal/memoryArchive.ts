/**
 * Bot memory archive rotation and 40-run activity log formatting.
 * Rotation and log-capping rules adapted from rohit3a/t3code (MIT, BotMemoryUpkeepService.ts).
 */
import * as DateTime from "effect/DateTime";

export const BOT_MEMORY_ARCHIVE_FILE = "memory/archive.md";
export const BOT_RUN_LOG_FILE = "memory/RUN-LOG.md";
/** Active MEMORY.md budget in UTF-8 bytes; older entries rotate into memory/archive.md. */
export const BOT_MEMORY_BYTE_BUDGET = 4_096;
/** Maximum recent runs kept per bot in the database and RUN-LOG.md. */
export const BOT_RUN_LOG_LIMIT = 40;

const textEncoder = new TextEncoder();

export const utf8ByteLength = (value: string): number => textEncoder.encode(value).length;

const normalizeEntryKey = (value: string): string =>
  value
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const isBulletLine = (line: string): boolean => /^\s*[-*+]\s+\S/.test(line);
const isHeadingLine = (line: string): boolean => /^\s*#{1,6}\s+/.test(line);

const collapseBlankLines = (lines: ReadonlyArray<string>): string => {
  const result: string[] = [];
  for (const line of lines) {
    if (line.trim() === "" && (result.length === 0 || result.at(-1)?.trim() === "")) {
      continue;
    }
    result.push(line);
  }
  while (result.length > 0 && result.at(-1)?.trim() === "") result.pop();
  return result.length === 0 ? "" : `${result.join("\n")}\n`;
};

export interface MemoryArchivePlan {
  readonly active: string;
  readonly archivedLines: ReadonlyArray<string>;
}

/**
 * When MEMORY.md exceeds `byteBudget`, rotates the oldest entries out of MEMORY.md into
 * `archivedLines` while preserving headings and the newest notes.
 * First removes oldest markdown bullet lines; if prose paragraphs still exceed the budget,
 * removes oldest non-heading lines from top down while keeping at least the newest line.
 */
export function planMemoryArchive(
  content: string,
  byteBudget: number = BOT_MEMORY_BYTE_BUDGET,
): MemoryArchivePlan {
  if (utf8ByteLength(content) <= byteBudget) {
    return { active: content, archivedLines: [] };
  }
  const lines = content.replaceAll("\r\n", "\n").split("\n");
  const removed = new Set<number>();

  const buildRemaining = () => collapseBlankLines(lines.filter((_, index) => !removed.has(index)));

  // Pass 1: rotate oldest markdown bullets first (preserves headings and prose structure).
  let next = content;
  for (let index = 0; index < lines.length; index += 1) {
    if (utf8ByteLength(next) <= byteBudget) break;
    const line = lines[index] ?? "";
    if (!isBulletLine(line)) continue;
    removed.add(index);
    next = buildRemaining();
  }

  // Pass 2: if still over budget, rotate oldest non-heading non-empty lines, leaving at least one.
  if (utf8ByteLength(next) > byteBudget) {
    const removableIndexes: number[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      if (removed.has(index)) continue;
      const line = lines[index] ?? "";
      if (line.trim() === "" || isHeadingLine(line)) continue;
      removableIndexes.push(index);
    }
    for (let i = 0; i < removableIndexes.length - 1; i += 1) {
      if (utf8ByteLength(next) <= byteBudget) break;
      removed.add(removableIndexes[i]!);
      next = buildRemaining();
    }
  }

  if (removed.size === 0) {
    return { active: content, archivedLines: [] };
  }
  const archivedLines = lines.filter((_, index) => removed.has(index));
  return { active: next, archivedLines };
}

/** Appends archived lines to `memory/archive.md`, deduplicating against lines already archived. */
export function appendMemoryArchive(
  existingArchive: string,
  archivedLines: ReadonlyArray<string>,
  archivedAtIso: string,
): string {
  const existingKeys = new Set(
    existingArchive
      .replaceAll("\r\n", "\n")
      .split("\n")
      .map(normalizeEntryKey)
      .filter((key) => key.length > 0),
  );
  const additions: string[] = [];
  for (const rawLine of archivedLines) {
    const line = rawLine.trim();
    const key = normalizeEntryKey(line);
    if (!key || existingKeys.has(key)) continue;
    existingKeys.add(key);
    additions.push(isBulletLine(line) ? line : `- ${line}`);
  }
  if (additions.length === 0) return existingArchive;
  const heading = `## Archived ${archivedAtIso}`;
  const block = [heading, ...additions].join("\n");
  const base = existingArchive.trimEnd();
  if (!base) {
    return `# Memory archive\n\n${block}\n`;
  }
  return `${base}\n\n${block}\n`;
}

export interface BotRunLogRecord {
  readonly runId: string;
  readonly threadId: string;
  readonly title: string;
  readonly status: "completed" | "failed";
  readonly summary: string;
  readonly finishedAt: number;
}

export function compactRunLogSummary(text: string, maxChars = 240): string {
  const single = text.replace(/\s+/g, " ").trim();
  if (!single) return "(no summary)";
  const chars = Array.from(single);
  return chars.length <= maxChars ? single : `${chars.slice(0, maxChars - 1).join("")}…`;
}

/** Formats up to 40 recent bot runs (newest first) into `memory/RUN-LOG.md`. */
export function formatRunLogMarkdown(entries: ReadonlyArray<BotRunLogRecord>): string {
  const kept = entries.slice(0, BOT_RUN_LOG_LIMIT);
  if (kept.length === 0) {
    return "# Recent runs\n\nNo completed runs yet.\n";
  }
  const lines = [
    "# Recent runs",
    "",
    ...kept.map((entry) => {
      const when = DateTime.formatIso(DateTime.makeUnsafe(entry.finishedAt))
        .slice(0, 16)
        .replace("T", " ");
      const status = entry.status === "failed" ? "failed" : "done";
      const title = compactRunLogSummary(entry.title, 100);
      const summary = compactRunLogSummary(entry.summary, 220);
      return `- ${when} UTC | ${status} | ${title}: ${summary}`;
    }),
    "",
  ];
  return lines.join("\n");
}

/** Prefills a new automation's title and prompt from one of a bot's skills. */
export function skillAutomationPrefill(skill: {
  readonly name: string;
  readonly description: string;
}): { readonly title: string; readonly prompt: string } {
  const words = skill.name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1));
  const title = (words.join(" ") || "Run skill").slice(0, 120);
  const desc = skill.description.trim();
  const prompt = desc
    ? `Follow your "${skill.name}" skill (skills/${skill.name}/SKILL.md). ${desc}`
    : `Follow your "${skill.name}" skill (skills/${skill.name}/SKILL.md) and report what you find.`;
  return { title, prompt };
}
