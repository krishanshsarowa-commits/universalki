/**
 * The finish check: after a bot's run ends, whether the request was done, and if not, sending the
 * bot back to work. A free wording check comes first; a small checker model decides the rest.
 * These are the rules only; nothing here depends on where it runs.
 */
import {
  type BotModelSelection,
  isFreeModel,
  type ProviderLike,
  restUntil,
  sameModel,
} from "./backupModels.ts";
import { describeStep, isToolStep, type RunItem } from "./skillDrafts.ts";

/** A request is sent back at most this many times, for any reason. */
export const MAX_CARRY_ONS = 3;
/** Of those, at most this many on the reply's wording alone. */
export const MAX_WORDING_CARRY_ONS = 2;
/** The checker reads at most this many of the run's last steps. */
export const CHECK_STEPS = 40;

const REQUEST_MAX = 2_000;
const REPLY_MAX = 4_000;
const MISSING_MAX = 300;
/** At most this many earlier replies, each clipped to this many characters. */
const EARLIER_MAX = 5;
const EARLIER_REPLY_MAX = 600;

/** The reply's last sentence, where a bot says what it's about to do. */
function lastSentence(reply: string): string {
  const trimmed = reply.trim();
  const parts = trimmed.split(/(?<=[.!?…])\s+|\n+/);
  return (parts.at(-1) ?? "").trim();
}

/** Words that wait for the person, or for later: never a reason to carry on now. */
const WAITS =
  /\b(?:once you|if you|when you|after you|unless you|let me know|your (?:approval|permission|confirmation|go-ahead|answer|choice)|tomorrow|later|next (?:week|month|time)|in (?:an? |a few )?(?:hour|minute|day)s?)\b/i;

/** "Shall I continue?", "Do you want me to go on with the rest?", "Should I proceed?" */
const ASKS_TO_GO_ON =
  /^(?:(?:shall|should|can|may) i|(?:do you )?want me to|would you like me to)\s+(?:continue|keep going|go on|carry on|proceed|move on)\b[^?]*\?$/i;

/** "Next, I'll run the tests.", "Now let me check the file.", "I'm going to fix it now." */
const ANNOUNCES_A_STEP =
  /^(?:(?:next|now|then|first|ok(?:ay)?),?\s+)?(?:i['’]ll|i will|let me|i['’]m going to|i am going to)\s+(?:now\s+|next\s+|then\s+)?(?:run|re-?run|check|fix|update|write|create|add|build|install|open|read|look|search|test|try|edit|download|fetch|save|finish|continue|go through|start|apply|compare|collect|gather|scan)\b[^?]*$/i;

/**
 * A reply that stops just before its own next step: it asks whether to carry on, or announces what
 * it does next and ends there. Anything that waits for the person or for later doesn't count.
 */
export function stopsBeforeNextStep(reply: string): boolean {
  const tail = lastSentence(reply);
  if (!tail || WAITS.test(tail)) return false;
  return ASKS_TO_GO_ON.test(tail) || ANNOUNCES_A_STEP.test(tail);
}

/** A reply that ends by asking the person something, other than whether to carry on. */
export function asksThePerson(reply: string): boolean {
  const tail = lastSentence(reply);
  return tail.endsWith("?") && !ASKS_TO_GO_ON.test(tail);
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;

/** What the checker model is asked. It answers with one line of JSON. */
export function finishCheckPrompt(input: {
  readonly request: string;
  readonly items: ReadonlyArray<RunItem>;
  readonly reply: string;
  /** The bot's earlier replies to the same request, oldest first, when it was sent back before. */
  readonly earlier?: ReadonlyArray<string>;
  /**
   * json (the default) for a model asked directly. line for a provider whose text generation wraps
   * the answer in JSON of its own, where a JSON answer inside it would be refused.
   */
  readonly answer?: "json" | "line";
}): string {
  const steps = input.items.filter((item) => isToolStep(item.type)).map(describeStep);
  const shown = steps.slice(-CHECK_STEPS);
  return [
    "You check whether an AI bot finished what the person asked. You don't do the work and you don't talk to the person.",
    input.answer === "line"
      ? 'Answer in one line: the verdict (done, continue, person or blocked), then " | ", then what is still to do in one short sentence, or nothing. For example: continue | Save the prices to a file.'
      : 'Answer with one JSON object only: {"verdict": "done" | "continue" | "person" | "blocked", "missing": "what is still to do, in one short sentence, or empty"}.',
    "- done: the request is complete, or the reply gives what was asked for.",
    "- continue: the bot stopped partway and could carry on by itself. Say what's missing.",
    "- person: the bot needs an answer, a choice, a login or an approval from the person.",
    "- blocked: something the bot can't get past stops it, such as a missing file, a refused login or a failing service.",
    "",
    "<request>",
    clip(input.request.trim() || "(not recorded)", REQUEST_MAX),
    "</request>",
    ...(input.earlier && input.earlier.length > 0
      ? [
          "",
          "<earlier_replies>",
          "The bot was sent back to this request before. What it said each time, oldest first:",
          ...input.earlier
            .slice(-EARLIER_MAX)
            .map((text) => `- ${clip(text.replaceAll(/\s+/g, " ").trim(), EARLIER_REPLY_MAX)}`),
          "</earlier_replies>",
        ]
      : []),
    "",
    `<steps total="${steps.length}"${steps.length > shown.length ? ` shown="last ${shown.length}"` : ""}>`,
    ...(shown.length ? shown.map((step) => `- ${step}`) : ["(none)"]),
    "</steps>",
    "",
    "<reply>",
    clip(input.reply.trim() || "(empty)", REPLY_MAX),
    "</reply>",
  ].join("\n");
}

export type FinishVerdict = "done" | "continue" | "person" | "blocked";

/** "nothing", "none" or "n/a" in place of what's missing means nothing is. */
const NOTHING = /^(?:nothing|none|n\/?a|-+|—)\.?$/i;
const missingText = (value: string): string => {
  const flat = value.replaceAll(/\s+/g, " ").trim();
  return NOTHING.test(flat) ? "" : flat.slice(0, MISSING_MAX);
};

/** The checker's answer, or null when it can't be read. */
export function readFinishVerdict(
  text: string,
): { readonly verdict: FinishVerdict; readonly missing: string } | null {
  // The line form: "continue | Save the prices to a file."
  const line = /^\s*(done|continue|person|blocked)\b\s*(?:\|\s*(.*))?$/i.exec(text.trim());
  if (line && !text.includes("{")) {
    return {
      verdict: line[1]!.toLowerCase() as FinishVerdict,
      missing: missingText(line[2] ?? ""),
    };
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { verdict, missing } = parsed as { verdict?: unknown; missing?: unknown };
  if (verdict !== "done" && verdict !== "continue" && verdict !== "person" && verdict !== "blocked")
    return null;
  return { verdict, missing: typeof missing === "string" ? missingText(missing) : "" };
}

/** Added for a provider that wants its answer in the "transcription" field of its own JSON. */
export const CHECKER_TRANSCRIPTION_NOTE =
  'Reply with only a JSON object whose "transcription" field holds that one line as a string.';

/** What the bot is told when it's sent back to work. The person reads it too. */
export function finishCarryOnText(input: {
  readonly missing: string | null;
  readonly attempt: number;
}): string {
  const what = input.missing
    ? `The task isn't finished yet: ${input.missing.replace(/[.\s]+$/, "")}.`
    : "You stopped before your next step.";
  return `[UniversalKi] ${what} Carry on from where you stopped and finish it in this reply, without starting again. (Check ${input.attempt} of ${MAX_CARRY_ONS}.)`;
}

const OPENCODE_DRIVER = "opencode";

/**
 * The model that runs the checks. A chosen one is used while it can run and isn't resting. With
 * none chosen (null), a free OpenCode model other than the one the bots use most, so the checks
 * don't eat that model's free allowance. Null when nothing suits; then only the wording check runs.
 */
export function chooseCheckerModel(input: {
  readonly chosen: BotModelSelection | null;
  readonly providers: ReadonlyArray<ProviderLike>;
  readonly botModels: ReadonlyArray<BotModelSelection>;
  readonly rests: ReadonlyMap<string, number>;
}): BotModelSelection | null {
  const usable = (instanceId: string) =>
    input.providers.some(
      (provider) =>
        provider.instanceId === instanceId &&
        provider.enabled &&
        (provider.status === "ready" || provider.status === "warning"),
    );
  if (input.chosen !== null) {
    return usable(input.chosen.instanceId) && restUntil(input.rests, input.chosen) === null
      ? input.chosen
      : null;
  }
  const counts = new Map<string, { selection: BotModelSelection; count: number }>();
  for (const model of input.botModels) {
    const key = `${model.instanceId}\u0000${model.model}`;
    const seen = counts.get(key);
    counts.set(key, { selection: model, count: (seen?.count ?? 0) + 1 });
  }
  const mostUsed = [...counts.values()].sort((a, b) => b.count - a.count)[0]?.selection ?? null;
  for (const provider of input.providers) {
    if (provider.driver !== OPENCODE_DRIVER || !usable(provider.instanceId)) continue;
    for (const model of provider.models) {
      if (model.isLegacy || !isFreeModel(model)) continue;
      const candidate = { instanceId: provider.instanceId, model: model.slug };
      if (mostUsed !== null && sameModel(candidate, mostUsed)) continue;
      if (restUntil(input.rests, candidate) !== null) continue;
      return candidate;
    }
  }
  return null;
}
