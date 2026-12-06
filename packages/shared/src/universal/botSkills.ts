/**
 * A bot's skills are how-to notes in its own folder, as `skills/<name>/SKILL.md`, the format other
 * agents use. Both the app and the bot can write them, so reading tolerates what it finds.
 */
export const BOT_SKILLS_FOLDER = "skills";
export const BOT_SKILL_FILE = "SKILL.md";
export const BOT_SKILL_NAME_MAX = 64;
export const BOT_SKILL_DESCRIPTION_MAX = 1_024;
export const BOT_SKILL_BODY_MAX = 256_000;
const INDEX_MAX_SKILLS = 30;
const INDEX_MAX_CHARS = 4_000;

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Also what keeps a name from leaving the skills folder, so only names like this are ever used. */
export const isBotSkillName = (name: unknown): name is string =>
  typeof name === "string" && name.length <= BOT_SKILL_NAME_MAX && SKILL_NAME.test(name);

/** "Daily Brief!" becomes "daily-brief". Empty when nothing usable is left. */
export function botSkillNameFrom(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, BOT_SKILL_NAME_MAX)
    .replace(/-+$/g, "");
}

export interface ParsedBotSkill {
  readonly name: string | undefined;
  readonly description: string;
  readonly body: string;
}

const unquote = (raw: string): string => {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "string" ? parsed : value.slice(1, -1);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
};

/** Top-level `key: value` pairs, including `>` and `|` blocks. Anything else in the header is ignored. */
function readHeader(header: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  const lines = header.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[index] ?? "");
    if (!match) continue;
    const key = match[1]!;
    const value = match[2]!.trim();
    const block = /^([>|])[-+]?\d*$/.exec(value);
    if (!block) {
      fields.set(key, unquote(value));
      continue;
    }
    const parts: Array<string> = [];
    while (/^(?:[ \t]+.*|)$/.test(lines[index + 1] ?? "x")) {
      index += 1;
      parts.push((lines[index] ?? "").trim());
    }
    fields.set(key, parts.join(block[1] === ">" ? " " : "\n").trim());
  }
  return fields;
}

export function parseBotSkill(text: string): ParsedBotSkill {
  const withoutMark = text.startsWith("﻿") ? text.slice(1) : text;
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/.exec(withoutMark);
  if (!match) return { name: undefined, description: "", body: withoutMark.trim() };
  const fields = readHeader(match[1] ?? "");
  const name = fields.get("name");
  return {
    name: name ? name : undefined,
    description: (fields.get("description") ?? "").replace(/\s+/g, " ").trim(),
    body: withoutMark.slice(match[0].length).trim(),
  };
}

export function formatBotSkill(skill: {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}): string {
  // JSON strings are valid YAML, so a colon or quote in the description can't break the header.
  const description = JSON.stringify(skill.description.replace(/\s+/g, " ").trim());
  return `---\nname: ${skill.name}\ndescription: ${description}\n---\n\n${skill.body.trim()}\n`;
}

/** What a bot is told it can read. Bounded, because this goes into every one of its turns. */
export function botSkillIndex(
  skills: ReadonlyArray<{ readonly name: string; readonly description: string }>,
): string {
  const lines: Array<string> = [];
  let used = 0;
  for (const skill of skills.slice(0, INDEX_MAX_SKILLS)) {
    const line = `- ${skill.name}: ${skill.description || "(no description)"} (${BOT_SKILLS_FOLDER}/${skill.name}/${BOT_SKILL_FILE})`;
    if (used + line.length > INDEX_MAX_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }
  const left = skills.length - lines.length;
  if (left > 0) {
    lines.push(`- ${left} more ${left === 1 ? "is" : "are"} in ${BOT_SKILLS_FOLDER}/.`);
  }
  return lines.join("\n");
}
