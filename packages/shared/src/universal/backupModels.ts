/**
 * Backup models for bots: when a bot's model hits a usage limit or its service is down, the bot
 * carries on with the next model on its list, and goes back to its own once the limit has reset.
 * This file holds the rules only: which failures count, how long a model rests, which model a bot
 * uses now, what to suggest, and what the bot is told. Nothing here depends on where it runs.
 */

/** A bot keeps at most this many backups, tried in order. */
export const MAX_BACKUP_MODELS = 3;

/** A model that failed rests at least this long, even when its service names an earlier reset. */
export const MIN_REST_MS = 10 * 60 * 1000;

/** Added to a reset time a service gives, so the first try after it isn't too early. */
export const RESET_GRACE_MS = 30 * 1000;

/** A reset further away than this is treated as unknown, and the minimum rest applies. */
const MAX_TRUSTED_RESET_MS = 7 * 24 * 60 * 60 * 1000;

export interface BotModelSelection {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: unknown;
}

/** The part of a provider failure (OrchestrationV2ProviderFailure) these rules read. */
export interface ProviderFailureLike {
  readonly class: string;
  readonly message: string;
  readonly code?: string | null;
  readonly resetAt?: string | null;
}

export type ModelRestReason = "usage-limit" | "rate-limit" | "unavailable";

export interface ModelRest {
  readonly reason: ModelRestReason;
  /** When the model may be tried again, in epoch milliseconds. */
  readonly untilMs: number;
}

/**
 * Words services use for a limit or an outage. OpenCode's own texts (2.2.7) are listed first;
 * the API-key texts are UniversalKi's own (`apiChat/wire.ts`), which name the service's words too.
 */
const LIMIT_PATTERNS: ReadonlyArray<readonly [RegExp, ModelRestReason]> = [
  [/FreeUsageLimitError|free usage limit reached/i, "usage-limit"],
  [/\busage limit reached\b|\busage limits? (?:exceeded|hit)\b/i, "usage-limit"],
  [/\bquota (?:exhausted|exceeded)\b|insufficient_quota|QuotaExceeded/i, "usage-limit"],
  [/\bout of (?:credits?|usage)\b|\bcredit balance is too low\b|BudgetLimitError/i, "usage-limit"],
  [
    /\brate[ -]?limit(?:ed| exceeded| reached)?\b|\btoo many requests\b|\bis limiting requests\b/i,
    "rate-limit",
  ],
  [
    /\boverloaded\b|\btemporarily unavailable\b|\bservice unavailable\b|\b(?:502|503|529)\b/i,
    "unavailable",
  ],
];

/**
 * Failures that switching models can't help or that the person must fix: a bad key, a refusal,
 * a request too long for the model, or a stop someone asked for. These never count as a limit,
 * even when a limit word appears in them.
 */
const NOT_A_LIMIT =
  /\b(?:invalid|rejected|expired|missing) (?:api )?key\b|\bunauthori[sz]ed\b|\bcontext (?:window|length)\b|\btoo long\b|\binterrupted\b|\bcancell?ed by\b/i;

/** "Resets at 2026-11-28T14:20:00Z" or "Retry after 2m 30s", in milliseconds from `nowMs`. */
function resetFromText(message: string, nowMs: number): number | null {
  const at = /resets? at ([0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9:.]+(?:Z|[+-][0-9:]+)?)/i.exec(message);
  if (at) {
    const parsed = Date.parse(at[1]!);
    if (Number.isFinite(parsed)) return parsed;
  }
  const after = /retry after ((?:\d+(?:\.\d+)?\s*(?:ms|s|m|h|seconds?|minutes?|hours?)\s*)+)/i.exec(
    message,
  );
  if (after) {
    let total = 0;
    for (const part of after[1]!.matchAll(
      /(\d+(?:\.\d+)?)\s*(ms|s|m|h|seconds?|minutes?|hours?)/gi,
    )) {
      const value = Number(part[1]);
      const unit = part[2]!.toLowerCase();
      total +=
        unit === "ms"
          ? value
          : unit.startsWith("h")
            ? value * 3_600_000
            : unit === "m" || unit.startsWith("min")
              ? value * 60_000
              : value * 1_000;
    }
    if (total > 0) return nowMs + total;
  }
  return null;
}

/**
 * Whether a failed run ran into a limit or an outage that another model could get past, and how
 * long its model should rest. Null for every other failure.
 */
export function limitFromFailure(failure: ProviderFailureLike, nowMs: number): ModelRest | null {
  const text = `${failure.message} ${failure.code ?? ""}`;
  let reason: ModelRestReason | null = null;
  if (failure.class === "usage_limit") reason = "usage-limit";
  else if (failure.class === "validation_error" || failure.class === "permission_error")
    return null;
  else if (!NOT_A_LIMIT.test(text)) {
    reason = LIMIT_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  }
  if (reason === null) return null;
  const given = failure.resetAt ? Date.parse(failure.resetAt) : NaN;
  const named = Number.isFinite(given) ? given : resetFromText(failure.message, nowMs);
  const trusted =
    named !== null && named > nowMs && named - nowMs <= MAX_TRUSTED_RESET_MS ? named : null;
  const untilMs = Math.max(nowMs + MIN_REST_MS, trusted === null ? 0 : trusted + RESET_GRACE_MS);
  return { reason, untilMs };
}

export const sameModel = (a: BotModelSelection, b: BotModelSelection): boolean =>
  a.instanceId === b.instanceId && a.model === b.model;

const restKey = (selection: BotModelSelection) => `${selection.instanceId}\u0000${selection.model}`;

/** Rests by model, keeping only the ones still running at `nowMs`. */
export function activeRests(
  rows: ReadonlyArray<{
    readonly instanceId: string;
    readonly model: string;
    readonly untilMs: number;
  }>,
  nowMs: number,
): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) {
    if (row.untilMs <= nowMs) continue;
    const key = restKey(row);
    out.set(key, Math.max(out.get(key) ?? 0, row.untilMs));
  }
  return out;
}

export const restUntil = (
  rests: ReadonlyMap<string, number>,
  selection: BotModelSelection,
): number | null => rests.get(restKey(selection)) ?? null;

/** A bot's backups as saved: well-formed, not its main model, each model once, at most three. */
export function cleanBackupModels(
  raw: unknown,
  main: BotModelSelection | null,
): ReadonlyArray<BotModelSelection> {
  if (!Array.isArray(raw)) return [];
  const out: BotModelSelection[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_BACKUP_MODELS) break;
    if (typeof entry !== "object" || entry === null) continue;
    const { instanceId, model, options } = entry as Record<string, unknown>;
    if (typeof instanceId !== "string" || typeof model !== "string") continue;
    if (!instanceId.trim() || !model.trim()) continue;
    const selection: BotModelSelection =
      options === undefined ? { instanceId, model } : { instanceId, model, options };
    if (main !== null && sameModel(selection, main)) continue;
    if (out.some((kept) => sameModel(kept, selection))) continue;
    out.push(selection);
  }
  return out;
}

export type BotModelChoice =
  | { readonly type: "main"; readonly selection: BotModelSelection }
  | {
      readonly type: "backup";
      readonly selection: BotModelSelection;
      /** When the main model may be tried again. */
      readonly mainRestsUntil: number;
    }
  /** Every model is resting; the earliest may be tried at `untilMs`. */
  | { readonly type: "waiting"; readonly selection: BotModelSelection; readonly untilMs: number };

/**
 * The model a bot uses for its next run: its own unless that one is resting, then the first backup
 * that isn't resting and can run now. `canRun` says whether a model's provider is switched on and
 * signed in; a main model always counts, so a bot never silently changes without a reason.
 */
export function chooseBotModel(input: {
  readonly main: BotModelSelection;
  readonly backups: ReadonlyArray<BotModelSelection>;
  readonly rests: ReadonlyMap<string, number>;
  readonly canRun: (selection: BotModelSelection) => boolean;
}): BotModelChoice {
  const mainRest = restUntil(input.rests, input.main);
  if (mainRest === null) return { type: "main", selection: input.main };
  for (const backup of input.backups) {
    if (sameModel(backup, input.main)) continue;
    if (restUntil(input.rests, backup) !== null || !input.canRun(backup)) continue;
    return { type: "backup", selection: backup, mainRestsUntil: mainRest };
  }
  let earliest: { selection: BotModelSelection; untilMs: number } = {
    selection: input.main,
    untilMs: mainRest,
  };
  for (const backup of input.backups) {
    if (!input.canRun(backup)) continue;
    const until = restUntil(input.rests, backup);
    if (until !== null && until < earliest.untilMs)
      earliest = { selection: backup, untilMs: until };
  }
  return { type: "waiting", ...earliest };
}

/** The part of a provider (ServerProvider) the suggestion reads. */
export interface ProviderLike {
  readonly instanceId: string;
  readonly driver: string;
  readonly enabled: boolean;
  readonly status: string;
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly isDefault?: boolean | undefined;
    readonly isLegacy?: boolean | undefined;
  }>;
}

/**
 * Free models end their name with "Free" (OpenCode: "Beam Free", `beam-free`; OpenRouter: `x:free`).
 * "Free" elsewhere means something else, as in `tool-free-model`, a model without tools.
 */
export const isFreeModel = (model: { readonly slug: string; readonly name: string }): boolean =>
  /(?:^|[\s:_/-])free$/i.test(model.slug.trim()) || /(?:^|\s)free$/i.test(model.name.trim());

/** UniversalKi's own provider for API keys (`UniversalApiDriver`). */
const API_KEY_DRIVER = "universalApi";

/**
 * A starting list of backups for a bot with `main`: free models first (they cost nothing, and
 * each has its own allowance), then a model from each API key, then one from each signed-in
 * account. Only providers that are on and working, never the main model, at most three.
 */
export function suggestBackupModels(
  main: BotModelSelection | null,
  providers: ReadonlyArray<ProviderLike>,
): ReadonlyArray<BotModelSelection> {
  const usable = providers.filter(
    (provider) => provider.enabled && provider.status !== "disabled" && provider.status !== "error",
  );
  const pick = (provider: ProviderLike): BotModelSelection | null => {
    const models = provider.models.filter(
      (model) =>
        !model.isLegacy &&
        (main === null || !sameModel({ instanceId: provider.instanceId, model: model.slug }, main)),
    );
    const model = models.find((candidate) => candidate.isDefault) ?? models[0];
    return model ? { instanceId: provider.instanceId, model: model.slug } : null;
  };
  const out: BotModelSelection[] = [];
  const add = (selection: BotModelSelection | null) => {
    if (selection === null || out.length >= MAX_BACKUP_MODELS) return;
    if (main !== null && sameModel(selection, main)) return;
    if (out.some((kept) => sameModel(kept, selection))) return;
    out.push(selection);
  };
  // Free models, in the provider's own order, the main model's provider first.
  const byMainFirst = [...usable].sort(
    (a, b) => Number(b.instanceId === main?.instanceId) - Number(a.instanceId === main?.instanceId),
  );
  for (const provider of byMainFirst) {
    for (const model of provider.models) {
      if (model.isLegacy || !isFreeModel(model)) continue;
      add({ instanceId: provider.instanceId, model: model.slug });
    }
  }
  for (const provider of usable) if (provider.driver === API_KEY_DRIVER) add(pick(provider));
  for (const provider of usable) {
    if (provider.driver === API_KEY_DRIVER) continue;
    if (provider.instanceId === main?.instanceId) continue;
    add(pick(provider));
  }
  return out;
}

/**
 * The model "Add a backup" adds: the first suggested one that isn't listed yet, else any other model
 * a working provider has. Null when there is nothing left to add.
 */
export function nextBackupCandidate(
  main: BotModelSelection | null,
  current: ReadonlyArray<BotModelSelection>,
  providers: ReadonlyArray<ProviderLike>,
): BotModelSelection | null {
  const taken = (selection: BotModelSelection) =>
    (main !== null && sameModel(selection, main)) ||
    current.some((kept) => sameModel(kept, selection));
  const suggested = suggestBackupModels(main, providers).find((candidate) => !taken(candidate));
  if (suggested) return suggested;
  for (const provider of providers) {
    if (!provider.enabled || provider.status === "disabled" || provider.status === "error")
      continue;
    for (const model of provider.models) {
      if (model.isLegacy) continue;
      const candidate = { instanceId: provider.instanceId, model: model.slug };
      if (!taken(candidate)) return candidate;
    }
  }
  return null;
}

const CLOCK = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** A time as the person's clock shows it, such as 14:20. */
export const clockTime = (ms: number): string => CLOCK.format(ms);

const why: Record<ModelRestReason, string> = {
  "usage-limit": "hit its usage limit",
  "rate-limit": "is limiting requests",
  unavailable: "isn't available right now",
};

/** What a bot is told when UniversalKi moves it to a backup. The person reads it too. */
export function backupCarryOnText(input: {
  readonly from: string;
  readonly to: string;
  readonly reason: ModelRestReason;
  /** When the bot's own model is back; null when the chat is going back to it now. */
  readonly mainRestsUntil: number | null;
}): string {
  const until =
    input.mainRestsUntil === null
      ? ", this bot's own model."
      : ` until about ${clockTime(input.mainRestsUntil)}.`;
  return [
    `[UniversalKi] ${input.from} ${why[input.reason]}, so this chat carries on with ${input.to}${until}`,
    "Carry on with the task from where it stopped. Don't start it again, and don't repeat work that's already done.",
  ].join(" ");
}

/** What a bot is told when every model rested and one is free again. */
export function waitedCarryOnText(input: { readonly model: string }): string {
  return `[UniversalKi] Every model this bot uses had reached a limit, so this chat waited. ${input.model} is available again. Carry on with the task from where it stopped. Don't start it again.`;
}
