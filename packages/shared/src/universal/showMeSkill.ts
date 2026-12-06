// Pure Show Me redaction and skill-draft formatting helpers for UniversalKi bots.
import type {
  PreviewAutomationWorkflowResult,
  PreviewAutomationWorkflowStep,
} from "@t3tools/contracts";

import { BOT_SKILL_BODY_MAX, BOT_SKILL_DESCRIPTION_MAX, botSkillNameFrom } from "./botSkills.ts";

export const SHOW_ME_PLACEHOLDERS = {
  password: "<password>",
  otp: "<code/otp>",
  secret: "<secret>",
} as const;

export type SensitiveFieldKind = keyof typeof SHOW_ME_PLACEHOLDERS;

const PASSWORD_AUTOCOMPLETE = new Set(["current-password", "new-password"]);
const OTP_AUTOCOMPLETE = new Set(["one-time-code"]);
const SECRET_AUTOCOMPLETE = new Set([
  "cc-number",
  "cc-csc",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
]);

const PASSWORD_FIELD_PATTERN = /\b(?:password|passwd|passcode|passphrase|pwd)\b/i;
const OTP_FIELD_PATTERN =
  /\b(?:otp|totp|2fa|mfa|one[-_\s]?time(?:[-_\s]?code)?|two[-_\s]?factor|verification[-_\s]?code|security[-_\s]?code|auth[-_\s]?code|pin[-_\s]?code)\b/i;
const SECRET_FIELD_PATTERN =
  /\b(?:secret|token|api[-_\s]?key|apikey|access[-_\s]?key|private[-_\s]?key|cc[-_\s]?number|cc[-_\s]?csc|card[-_\s]?number|cvv|cvc)\b/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<RegExp> = [
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

const CARD_CANDIDATE_PATTERN = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;

const passesLuhn = (digits: string): boolean => {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (!Number.isInteger(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
};

export function containsCreditCardNumber(value: string): boolean {
  for (const match of value.matchAll(CARD_CANDIDATE_PATTERN)) {
    const digits = match[0].replaceAll(/[^0-9]/g, "");
    if (passesLuhn(digits)) return true;
  }
  return false;
}

export function classifySensitiveField(markers: {
  readonly type?: string | undefined;
  readonly autocomplete?: string | undefined;
  readonly values?: ReadonlyArray<string | undefined> | undefined;
}): SensitiveFieldKind | null {
  const type = markers.type?.trim().toLowerCase() ?? "";
  if (type === "password") return "password";
  const tokens = (markers.autocomplete ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.some((token) => PASSWORD_AUTOCOMPLETE.has(token))) return "password";
  if (tokens.some((token) => OTP_AUTOCOMPLETE.has(token))) return "otp";
  if (tokens.some((token) => SECRET_AUTOCOMPLETE.has(token))) return "secret";

  const texts = (markers.values ?? []).filter(
    (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
  );
  if (texts.some((text) => PASSWORD_FIELD_PATTERN.test(text))) return "password";
  if (texts.some((text) => OTP_FIELD_PATTERN.test(text))) return "otp";
  if (texts.some((text) => SECRET_FIELD_PATTERN.test(text))) return "secret";
  return null;
}

/** Replaces API keys, bearer tokens, private keys, and Luhn-valid card numbers with `<secret>`. */
export function redactSensitiveValue(value: string): string {
  if (
    value === SHOW_ME_PLACEHOLDERS.password ||
    value === SHOW_ME_PLACEHOLDERS.otp ||
    value === SHOW_ME_PLACEHOLDERS.secret
  ) {
    return value;
  }
  if (SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value))) {
    return SHOW_ME_PLACEHOLDERS.secret;
  }
  if (containsCreditCardNumber(value)) {
    return SHOW_ME_PLACEHOLDERS.secret;
  }
  return value;
}

export function redactWorkflowInputValue(
  value: string,
  markers: {
    readonly type?: string | undefined;
    readonly autocomplete?: string | undefined;
    readonly values?: ReadonlyArray<string | undefined> | undefined;
  },
): string {
  const fieldKind = classifySensitiveField(markers);
  if (fieldKind !== null) return SHOW_ME_PLACEHOLDERS[fieldKind];
  return redactSensitiveValue(value);
}

const inlineCode = (value: string): string => {
  const longestRun = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const delimiter = "`".repeat(longestRun + 1);
  const padding = /^[ `]|[ `]$/.test(value) ? " " : "";
  return `${delimiter}${padding}${value}${padding}${delimiter}`;
};

const stepLabel = (step: PreviewAutomationWorkflowStep): string => {
  const label = step.ariaLabel ?? step.placeholder ?? step.dataTestId ?? step.role ?? step.selector;
  return label === undefined ? "the control" : inlineCode(label);
};

const locatorHint = (step: PreviewAutomationWorkflowStep): string => {
  const parts: Array<string> = [];
  if (step.role && step.ariaLabel) {
    parts.push(`role=${step.role}, name=${JSON.stringify(step.ariaLabel)}`);
  }
  if (step.selector) {
    parts.push(`locator: ${inlineCode(step.selector)}`);
  }
  return parts.length > 0 ? ` (${parts.join("; ")})` : "";
};

export function formatShowMeSteps(
  steps: ReadonlyArray<PreviewAutomationWorkflowStep>,
  startUrl: string,
): ReadonlyArray<string> {
  const lines: Array<string> = [];
  let stepNumber = 1;
  const trimmedStart = startUrl.trim();
  const firstIsSameNavigate =
    steps[0]?.action === "navigate" && steps[0].url.trim() === trimmedStart;
  if (trimmedStart && trimmedStart !== "about:blank" && !firstIsSameNavigate) {
    lines.push(`${stepNumber}. Open ${inlineCode(trimmedStart)}`);
    stepNumber += 1;
  }
  for (const step of steps) {
    switch (step.action) {
      case "navigate":
        lines.push(`${stepNumber}. Open ${inlineCode(step.url)}`);
        break;
      case "click":
        lines.push(`${stepNumber}. Click ${stepLabel(step)}${locatorHint(step)}`);
        break;
      case "input":
        if (step.checked !== undefined) {
          lines.push(
            `${stepNumber}. Set ${stepLabel(step)} to ${step.checked ? "checked" : "unchecked"}${locatorHint(step)}`,
          );
        } else {
          const safeValue =
            step.value === undefined
              ? undefined
              : redactWorkflowInputValue(step.value, {
                  values: [step.ariaLabel, step.placeholder, step.dataTestId, step.selector],
                });
          lines.push(
            `${stepNumber}. Type ${safeValue !== undefined ? inlineCode(safeValue) : "the value"} in ${stepLabel(step)}${locatorHint(step)}`,
          );
        }
        break;
      case "submit":
        lines.push(`${stepNumber}. Submit ${stepLabel(step)}${locatorHint(step)}`);
        break;
    }
    stepNumber += 1;
  }
  return lines;
}

const siteNameFromUrl = (rawUrl: string): string | null => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.replace(/^www\./i, "");
    return host || null;
  } catch {
    return null;
  }
};

export interface ShowMeSkillDraft {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

/** Converts a Show Me browser recording into an editable UniversalKi skill draft. */
export function showMeDraftFromRecording(
  recording: Pick<PreviewAutomationWorkflowResult, "steps" | "startUrl">,
): ShowMeSkillDraft {
  const site =
    siteNameFromUrl(recording.startUrl) ??
    recording.steps.map((step) => siteNameFromUrl(step.url)).find((host) => host !== null) ??
    null;

  const baseName = site ? `${site.replaceAll(".", "-")}-workflow` : "browser-workflow";
  const name = botSkillNameFrom(baseName) || "browser-workflow";
  const rawDescription = site
    ? `Repeat this recorded browser workflow on ${site}`
    : "Repeat this recorded browser workflow";
  const description = rawDescription.slice(0, BOT_SKILL_DESCRIPTION_MAX);

  const lines = formatShowMeSteps(recording.steps, recording.startUrl);
  const bodyLines = [
    "Follow these browser steps using `preview_open` / `preview_navigate`, `preview_snapshot`, and `preview_act`.",
    'Never store or guess secrets: if a step contains `<password>`, `<code/otp>`, or `<secret>`, pause and ask the person (using `request_secret` with delivery `"browser"` for passwords).',
    "",
    ...(lines.length > 0 ? lines : ["1. Open the page and complete the task."]),
  ];
  const body = bodyLines.join("\n").slice(0, BOT_SKILL_BODY_MAX);

  return { name, description, body };
}
