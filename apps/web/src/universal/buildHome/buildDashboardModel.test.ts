import type { UsageProviderKind } from "@t3tools/contracts";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";

import {
  addDays,
  dashboardSections,
  dayClock,
  formatMoney,
  formatTokens,
  limitSections,
  projectLimit,
  type ActivitySection,
  type LimitSection,
  type SpendSection,
  type TokensSection,
  type UsageSection,
} from "./buildDashboardModel";

const DAY = 86_400_000;
// Thursday 19 November 2026, 15:00 UTC.
const NOW = Date.parse("2026-11-19T15:00:00Z");

function day(
  date: string,
  providers: Partial<Record<UsageProviderKind, [tokens: number, cost: number]>>,
): DailyTotals {
  const byProvider = new Map(
    Object.entries(providers).map(([kind, [totalTokens, costUsd]]) => [
      kind as UsageProviderKind,
      { totalTokens, costUsd },
    ]),
  );
  return {
    day: date,
    totalTokens: [...byProvider.values()].reduce((sum, v) => sum + v.totalTokens, 0),
    costUsd: [...byProvider.values()].reduce((sum, v) => sum + v.costUsd, 0),
    byProvider,
  };
}

/** A pool with one weekly window, shaped like collectLimitPools' output for what the model reads. */
function weeklyPool(driver: string, usedPercent: number, resetsAt: number): LimitPool {
  const window = {
    id: "weekly",
    kind: "weekly",
    label: "Weekly",
    usedPercent,
    resetsAt: new Date(resetsAt).toISOString(),
    windowDurationMins: 7 * 24 * 60,
  };
  return {
    driver,
    accounts: [],
    windows: [
      {
        id: "weekly",
        kind: "weekly",
        label: "Weekly",
        members: [{ account: {}, window, refillPercent: usedPercent }],
        columns: [],
        usedPercent,
        remainingPercent: 100 - usedPercent,
        pace: null,
        resets: [{ member: {}, at: resetsAt, restoresPercent: usedPercent }],
      },
    ],
  } as unknown as LimitPool;
}

describe("projectLimit", () => {
  const windowMs = 7 * DAY;
  const resetsAt = NOW + 2 * DAY;
  it("projects what is left at the reset at the pace so far", () => {
    expect(projectLimit({ usedPercent: 36, elapsed: 5 / 7, resetsAt, windowMs })).toEqual({
      kind: "left",
      percent: 50,
    });
  });
  it("says when a fast pace runs out before the reset", () => {
    const projection = projectLimit({ usedPercent: 60, elapsed: 0.5, resetsAt, windowMs });
    expect(projection?.kind).toBe("runsOut");
    const start = resetsAt - windowMs;
    expect(projection).toEqual({ kind: "runsOut", at: start + windowMs * (100 / 120) });
  });
  it("makes no guess in the window's first moments or without a reset time", () => {
    expect(projectLimit({ usedPercent: 3, elapsed: 0.01, resetsAt, windowMs })).toBeNull();
    expect(projectLimit({ usedPercent: 30, elapsed: 0.5, resetsAt: null, windowMs })).toBeNull();
  });
});

describe("limitSections", () => {
  const clock = dayClock("UTC");
  // Resets Saturday 21 November 04:59, so the window started Saturday 14 November 04:59.
  const resetsAt = Date.parse("2026-11-21T04:59:00Z");
  const daily = new Map(
    [
      day("2026-11-14", { claude: [900, 1] }),
      day("2026-11-16", { claude: [2600, 3], codex: [5000, 0] }),
      day("2026-11-19", { claude: [1400, 1] }),
    ].map((totals) => [totals.day, totals]),
  );
  const [claude] = limitSections([weeklyPool("claudeAgent", 36, resetsAt)], daily, NOW, clock);

  it("names the provider and keeps what is left", () => {
    expect(claude?.name).toBe("Claude");
    expect(claude?.remainingPercent).toBe(64);
    expect(claude?.resetsAt).toBe(resetsAt);
  });
  it("covers the window's seven days with that provider's tokens only", () => {
    expect(claude?.days.map((bar) => `${bar.label} ${bar.day}`)).toEqual([
      "Sat 2026-11-14",
      "Sun 2026-11-15",
      "Mon 2026-11-16",
      "Tue 2026-11-17",
      "Wed 2026-11-18",
      "Thu 2026-11-19",
      "Fri 2026-11-20",
    ]);
    expect(claude?.days[2]?.tokens).toBe(2600);
  });
  it("draws days still to come at the average so far, and puts NOW in today", () => {
    expect(claude?.days[6]).toMatchObject({ future: true, tokens: (900 + 2600 + 1400) / 6 });
    expect(claude?.now).toBeCloseTo(5 + 15 / 24, 5);
  });
  it("skips providers without a weekly window", () => {
    const pool = weeklyPool("codex", 20, resetsAt);
    const session = {
      ...pool,
      windows: pool.windows.map((w) => ({ ...w, kind: "session" })),
    } as unknown as LimitPool;
    expect(limitSections([session], daily, NOW, clock)).toEqual([]);
  });
});

describe("dashboardSections", () => {
  const days = (count: number, providers: Partial<Record<UsageProviderKind, [number, number]>>) =>
    Array.from({ length: count }, (_, i) => day(addDays("2026-11-19", -i), providers));

  it("shows two weekly limits, soonest reset first, then activity and usage", () => {
    const sections = dashboardSections({
      daily: days(30, { claude: [1000, 2], codex: [800, 0] }),
      pools: [weeklyPool("codex", 59, NOW + 4 * DAY), weeklyPool("claudeAgent", 36, NOW + 2 * DAY)],
      now: NOW,
      timeZone: "UTC",
    });
    expect(sections.map((s) => (s.kind === "limit" ? `limit:${s.name}` : s.kind))).toEqual([
      "limit:Claude",
      "limit:Codex",
      "activity",
      "usage",
    ]);
  });

  it("without limits, shows tokens this week and spend this month, noting free models", () => {
    const sections = dashboardSections({
      daily: days(30, { opencode: [500, 0] }),
      pools: [],
      now: NOW,
      timeZone: "UTC",
    });
    const tokens = sections[0] as TokensSection;
    const spend = sections[1] as SpendSection;
    expect(tokens.kind).toBe("tokens");
    expect(tokens.total).toBe(3500);
    expect(tokens.days.at(-1)?.day).toBe("2026-11-19");
    expect(spend).toMatchObject({
      kind: "spend",
      costUsd: 0,
      monthLabel: "November",
      freeModelsOnly: true,
    });
  });

  it("counts spend from the first of the month only", () => {
    const sections = dashboardSections({
      daily: days(30, { claude: [100, 1.5] }),
      pools: [],
      now: NOW,
      timeZone: "UTC",
    });
    const spend = sections.find((s) => s.kind === "spend") as SpendSection;
    expect(spend.costUsd).toBeCloseTo(19 * 1.5, 5);
    expect(spend.freeModelsOnly).toBe(false);
  });

  it("shows nothing at all with no usage and no limits", () => {
    expect(dashboardSections({ daily: [], pools: [], now: NOW, timeZone: "UTC" })).toEqual([]);
  });

  it("lays out 20 weeks, Sunday to Saturday, with today marked and later days empty", () => {
    const sections = dashboardSections({
      daily: days(140, { claude: [100, 0] }),
      pools: [],
      now: NOW,
      timeZone: "UTC",
    });
    const activity = sections.find((s) => s.kind === "activity") as ActivitySection;
    expect(activity.weeks).toHaveLength(20);
    const lastWeek = activity.weeks.at(-1)!;
    expect(lastWeek[4]).toMatchObject({ day: "2026-11-19", today: true });
    expect(lastWeek[5]).toBeNull();
    expect(activity.weeks[0]![0]?.day).toBe("2026-07-05");
    expect(activity.months.map((m) => m.label)).toEqual(["Aug", "Sep", "Oct", "Nov"]);
    expect(
      activity.weeks.flat().every((cell) => cell === null || (cell.level >= 0 && cell.level <= 5)),
    ).toBe(true);
  });

  it("stacks the three busiest providers and folds the rest together", () => {
    const sections = dashboardSections({
      daily: days(14, {
        claude: [400, 1],
        codex: [300, 0],
        opencode: [200, 0],
        cursor: [100, 0],
        grok: [50, 0],
      }),
      pools: [],
      now: NOW,
      timeZone: "UTC",
    });
    const usage = sections.find((s) => s.kind === "usage") as UsageSection;
    expect(usage.days).toHaveLength(14);
    expect(usage.days.at(-1)).toBe("2026-11-19");
    expect(usage.series.map((s) => `${s.label} ${s.total}`)).toEqual([
      "Claude 5600",
      "Codex 4200",
      "OpenCode 2800",
      "Others 2100",
    ]);
  });
});

describe("one weekly limit", () => {
  it("pairs it with spend this month", () => {
    const sections = dashboardSections({
      daily: [day("2026-11-18", { claude: [100, 4] })],
      pools: [weeklyPool("claudeAgent", 10, NOW + 3 * DAY)],
      now: NOW,
      timeZone: "UTC",
    });
    expect((sections[0] as LimitSection).kind).toBe("limit");
    expect((sections[1] as SpendSection).costUsd).toBe(4);
  });
});

describe("formatting", () => {
  it("writes tokens and money briefly", () => {
    expect(formatTokens(2_400_000)).toBe("2.4M");
    expect(formatTokens(1_900_000_000)).toBe("1.9B");
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(12.4)).toBe("$12.40");
    expect(formatMoney(214.2)).toBe("$214");
    expect(formatMoney(3100)).toBe("$3.1K");
  });
  it("moves days by the calendar across a month end", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-08", -1)).toBe("2026-03-07");
  });
});
