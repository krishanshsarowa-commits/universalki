import type { UsageProviderKind } from "@t3tools/contracts";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { elapsedShare, type LimitPool } from "@t3tools/shared/usageLimits";

/** Days of daily usage the dashboard reads: 20 weeks, for the activity grid. */
export const DASHBOARD_DAYS = 140;
const DAY_MS = 86_400_000;
const ACTIVITY_WEEKS = 20;
const USAGE_DAYS = 14;

/** Warm colours that stay apart on Orange Galaxy's dark glass. */
const PROVIDER_LOOK: Record<UsageProviderKind, { readonly label: string; readonly color: string }> =
  {
    claude: { label: "Claude", color: "#f0851c" },
    codex: { label: "Codex", color: "#efe6da" },
    opencode: { label: "OpenCode", color: "#ffc35a" },
    cursor: { label: "Cursor", color: "#b9b2a8" },
    grok: { label: "Grok", color: "#d9c7b4" },
    antigravity: { label: "Antigravity", color: "#c9a3ff" },
    pi: { label: "Pi", color: "#ff9fb0" },
    muse: { label: "Muse", color: "#e6d27a" },
  };

/** Activity squares from no use to the busiest days. */
export const ACTIVITY_LEVELS = [
  "#ffd9b814",
  "#5a2c0d",
  "#8f430c",
  "#c95c10",
  "#f08a1c",
  "#ffbe5c",
] as const;

/** Bars for all providers together, when no limit is reported. */
export const FREE_COLOR = "#ffc35a";

/** Which usage provider's tokens belong to a limit pool's driver. */
const DRIVER_PROVIDER: Record<string, UsageProviderKind> = {
  claudeAgent: "claude",
  codex: "codex",
  opencode: "opencode",
  cursor: "cursor",
  grok: "grok",
  antigravity: "antigravity",
};

export interface DayBar {
  readonly day: string;
  readonly label: string;
  readonly tokens: number;
  /** A day still to come in the window, drawn at the average so far. */
  readonly future: boolean;
}

export type Projection =
  | { readonly kind: "left"; readonly percent: number }
  | { readonly kind: "runsOut"; readonly at: number };

export interface LimitSection {
  readonly kind: "limit";
  readonly key: string;
  readonly name: string;
  readonly color: string;
  readonly remainingPercent: number;
  readonly resetsAt: number | null;
  readonly projection: Projection | null;
  readonly days: readonly DayBar[];
  /** Where NOW sits along the days, from 0 to the number of days. */
  readonly now: number | null;
}

export interface TokensSection {
  readonly kind: "tokens";
  readonly total: number;
  readonly days: readonly DayBar[];
}

export interface SpendSection {
  readonly kind: "spend";
  readonly costUsd: number;
  readonly monthLabel: string;
  /** Every token this month came from OpenCode and nothing cost money. */
  readonly freeModelsOnly: boolean;
}

export interface ActivityCell {
  readonly day: string;
  readonly tokens: number;
  /** 0 for no use, 1 to 5 by how busy the day was. */
  readonly level: number;
  readonly today: boolean;
}

export interface ActivitySection {
  readonly kind: "activity";
  readonly total: number;
  /** Columns of weeks, each Sunday to Saturday; days still to come are null. */
  readonly weeks: ReadonlyArray<ReadonlyArray<ActivityCell | null>>;
  readonly months: ReadonlyArray<{ readonly week: number; readonly label: string }>;
}

export interface UsageSeries {
  readonly provider: UsageProviderKind | "other";
  readonly label: string;
  readonly color: string;
  readonly total: number;
  readonly values: readonly number[];
}

export interface UsageSection {
  readonly kind: "usage";
  readonly days: readonly string[];
  readonly series: readonly UsageSeries[];
  readonly spendThisMonth: number;
}

export type DashboardSection =
  | LimitSection
  | TokensSection
  | SpendSection
  | ActivitySection
  | UsageSection;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A calendar day key ("2026-11-19") moved by whole days. Calendar maths, so clock changes can't skip a day. */
export function addDays(day: string, days: number): string {
  const at = Date.parse(`${day}T12:00:00Z`) + days * DAY_MS;
  return new Date(at).toISOString().slice(0, 10);
}

const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** Calendar days in one time zone, as the usage summary counts them. */
export function dayClock(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const read = (ms: number) =>
    Object.fromEntries(parts.formatToParts(ms).map((part) => [part.type, part.value]));
  return {
    key: (ms: number) => {
      const p = read(ms);
      return `${p.year}-${p.month}-${p.day}`;
    },
    /** How much of its own day has passed at `ms`, from 0 to 1. */
    dayFraction: (ms: number) => {
      const p = read(ms);
      return (Number(p.hour) * 60 + Number(p.minute)) / 1440;
    },
  };
}

type Clock = ReturnType<typeof dayClock>;
const weekdayLabel = (day: string) => WEEKDAYS[weekdayOf(day)]!;

function tokensOn(
  daily: ReadonlyMap<string, DailyTotals>,
  day: string,
  provider?: UsageProviderKind,
) {
  const totals = daily.get(day);
  if (!totals) return 0;
  return provider === undefined
    ? totals.totalTokens
    : (totals.byProvider.get(provider)?.totalTokens ?? 0);
}

/** Seven calendar days from `firstDay`; days after today are drawn at the average so far. */
function weekBars(
  daily: ReadonlyMap<string, DailyTotals>,
  firstDay: string,
  today: string,
  provider?: UsageProviderKind,
): DayBar[] {
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(firstDay, i);
    return {
      day,
      label: weekdayLabel(day),
      tokens: tokensOn(daily, day, provider),
      future: day > today,
    };
  });
  const past = days.filter((bar) => !bar.future);
  const average =
    past.length === 0 ? 0 : past.reduce((sum, bar) => sum + bar.tokens, 0) / past.length;
  return days.map((bar) => (bar.future ? { ...bar, tokens: average } : bar));
}

/**
 * Where a weekly limit is heading: at the pace so far, either the share left at the reset, or when
 * it runs out first. No projection in the window's first 2%, where one request would swing it.
 */
export function projectLimit(input: {
  readonly usedPercent: number;
  readonly elapsed: number | null;
  readonly resetsAt: number | null;
  readonly windowMs: number | null;
}): Projection | null {
  const { usedPercent, elapsed, resetsAt, windowMs } = input;
  if (elapsed === null || elapsed < 0.02 || resetsAt === null || windowMs === null) return null;
  const projectedUsed = usedPercent / elapsed;
  if (projectedUsed < 100) return { kind: "left", percent: Math.round(100 - projectedUsed) };
  const start = resetsAt - windowMs;
  return { kind: "runsOut", at: start + windowMs * (100 / projectedUsed) };
}

/** One section per provider with a weekly limit, soonest reset first. */
export function limitSections(
  pools: readonly LimitPool[],
  daily: ReadonlyMap<string, DailyTotals>,
  now: number,
  clock: Clock,
): LimitSection[] {
  const sections: LimitSection[] = [];
  for (const pool of pools) {
    const window = pool.windows.find((candidate) => candidate.kind === "weekly");
    if (!window) continue;
    const timed = window.members.flatMap((member) => {
      const share = elapsedShare(member.window, now);
      const minutes = member.window.windowDurationMins;
      return share === null || minutes === undefined ? [] : [{ share, windowMs: minutes * 60_000 }];
    });
    const elapsed =
      timed.length === 0 ? null : timed.reduce((sum, t) => sum + t.share, 0) / timed.length;
    const resetsAt = window.resets[0]?.at ?? null;
    const windowMs = timed[0]?.windowMs ?? 7 * DAY_MS;
    const provider = DRIVER_PROVIDER[pool.driver];
    const look = provider ? PROVIDER_LOOK[provider] : { label: window.label, color: "#ffc35a" };
    const today = clock.key(now);
    const days = weekBars(daily, clock.key((resetsAt ?? now + DAY_MS) - windowMs), today, provider);
    const todayIndex = days.findIndex((bar) => bar.day === today);
    sections.push({
      kind: "limit",
      key: `${pool.driver}:${window.id}`,
      name: look.label,
      color: look.color,
      remainingPercent: Math.max(0, Math.min(100, window.remainingPercent)),
      resetsAt,
      projection: projectLimit({ usedPercent: window.usedPercent, elapsed, resetsAt, windowMs }),
      days,
      now: todayIndex < 0 ? null : todayIndex + clock.dayFraction(now),
    });
  }
  return sections.sort((a, b) => (a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity));
}

/** Tokens over the last seven days, ending today. */
export function tokensSection(
  daily: ReadonlyMap<string, DailyTotals>,
  now: number,
  clock: Clock,
): TokensSection | null {
  const today = clock.key(now);
  const days = weekBars(daily, addDays(today, -6), today);
  const total = days.reduce((sum, bar) => sum + bar.tokens, 0);
  return total > 0 ? { kind: "tokens", total, days } : null;
}

function monthDays(daily: ReadonlyMap<string, DailyTotals>, now: number, clock: Clock) {
  const first = `${clock.key(now).slice(0, 8)}01`;
  const today = clock.key(now);
  return [...daily.values()].filter((totals) => totals.day >= first && totals.day <= today);
}

/** Money spent this calendar month, where prices are known. */
export function spendSection(
  daily: ReadonlyMap<string, DailyTotals>,
  now: number,
  clock: Clock,
): SpendSection | null {
  const days = monthDays(daily, now, clock);
  const tokens = days.reduce((sum, totals) => sum + totals.totalTokens, 0);
  if (tokens === 0) return null;
  const costUsd = days.reduce((sum, totals) => sum + totals.costUsd, 0);
  const providers = new Set(
    days.flatMap((totals) =>
      [...totals.byProvider].filter(([, v]) => v.totalTokens > 0).map(([kind]) => kind),
    ),
  );
  return {
    kind: "spend",
    costUsd,
    monthLabel: LONG_MONTHS[Number(clock.key(now).slice(5, 7)) - 1]!,
    freeModelsOnly: costUsd === 0 && providers.size === 1 && providers.has("opencode"),
  };
}

/** 20 weeks of days, Sunday to Saturday, shaded by quintiles of the busy days. */
export function activitySection(
  daily: ReadonlyMap<string, DailyTotals>,
  now: number,
  clock: Clock,
): ActivitySection | null {
  const today = clock.key(now);
  const firstDay = addDays(today, -weekdayOf(today) - (ACTIVITY_WEEKS - 1) * 7);
  const cells: Array<{ day: string; tokens: number } | null> = Array.from(
    { length: ACTIVITY_WEEKS * 7 },
    (_, i) => {
      const day = addDays(firstDay, i);
      return day > today ? null : { day, tokens: tokensOn(daily, day) };
    },
  );
  const busy = cells
    .flatMap((cell) => (cell && cell.tokens > 0 ? [cell.tokens] : []))
    .sort((a, b) => a - b);
  if (busy.length === 0) return null;
  const cut = (q: number) => busy[Math.min(busy.length - 1, Math.floor(q * busy.length))]!;
  const cuts = [cut(0.2), cut(0.4), cut(0.6), cut(0.8)];
  const level = (tokens: number) => (tokens <= 0 ? 0 : 1 + cuts.filter((c) => tokens > c).length);
  const weeks = Array.from({ length: ACTIVITY_WEEKS }, (_, w) =>
    cells.slice(w * 7, w * 7 + 7).map((cell) =>
      cell === null
        ? null
        : {
            day: cell.day,
            tokens: cell.tokens,
            level: level(cell.tokens),
            today: cell.day === today,
          },
    ),
  );
  const months: Array<{ week: number; label: string }> = [];
  cells.forEach((cell, i) => {
    if (cell && cell.day.endsWith("-01"))
      months.push({ week: Math.floor(i / 7), label: MONTHS[Number(cell.day.slice(5, 7)) - 1]! });
  });
  const total = cells.reduce((sum, cell) => sum + (cell?.tokens ?? 0), 0);
  return { kind: "activity", total, weeks, months };
}

/** Two weeks of daily tokens by provider: the three busiest, then the rest together. */
export function usageSection(
  daily: ReadonlyMap<string, DailyTotals>,
  now: number,
  clock: Clock,
): UsageSection | null {
  const today = clock.key(now);
  const days = Array.from({ length: USAGE_DAYS }, (_, i) => addDays(today, i - (USAGE_DAYS - 1)));
  const totals = new Map<UsageProviderKind, number>();
  for (const day of days)
    for (const [kind, value] of daily.get(day)?.byProvider ?? [])
      totals.set(kind, (totals.get(kind) ?? 0) + value.totalTokens);
  const ranked = [...totals].filter(([, total]) => total > 0).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) return null;
  const shown = ranked.slice(0, 3);
  const series: UsageSeries[] = shown.map(([kind, total]) => ({
    provider: kind,
    label: PROVIDER_LOOK[kind].label,
    color: PROVIDER_LOOK[kind].color,
    total,
    values: days.map((day) => tokensOn(daily, day, kind)),
  }));
  const rest = ranked.slice(3);
  if (rest.length > 0) {
    series.push({
      provider: "other",
      label: "Others",
      color: "#8f8a85",
      total: rest.reduce((sum, [, total]) => sum + total, 0),
      values: days.map((day) => rest.reduce((sum, [kind]) => sum + tokensOn(daily, day, kind), 0)),
    });
  }
  const spendThisMonth = monthDays(daily, now, clock).reduce((sum, d) => sum + d.costUsd, 0);
  return { kind: "usage", days, series, spendThisMonth };
}

/**
 * The panel, top to bottom: the weekly limits (two at most); without them, tokens this week and
 * spend this month; then activity and usage. Sections with nothing to show are left out.
 */
export function dashboardSections(input: {
  readonly daily: readonly DailyTotals[];
  readonly pools: readonly LimitPool[];
  readonly now: number;
  readonly timeZone: string;
}): DashboardSection[] {
  const clock = dayClock(input.timeZone);
  const daily = new Map(input.daily.map((totals) => [totals.day, totals]));
  const limits = limitSections(input.pools, daily, input.now, clock).slice(0, 2);
  const top: Array<DashboardSection | null> =
    limits.length >= 2
      ? limits
      : limits.length === 1
        ? [limits[0]!, spendSection(daily, input.now, clock)]
        : [tokensSection(daily, input.now, clock), spendSection(daily, input.now, clock)];
  return [
    ...top,
    activitySection(daily, input.now, clock),
    usageSection(daily, input.now, clock),
  ].filter((section): section is DashboardSection => section !== null);
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** 2.4M, 640M, 1.9B. */
export function formatTokens(tokens: number): string {
  return compact.format(Math.round(tokens));
}

/** $0.00, $12.40, $214, $3.1K. */
export function formatMoney(usd: number): string {
  if (usd >= 1000) return `$${compact.format(usd)}`;
  return `$${usd.toFixed(usd >= 100 ? 0 : 2)}`;
}
