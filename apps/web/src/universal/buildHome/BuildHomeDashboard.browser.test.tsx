import type { UsageProviderKind } from "@t3tools/contracts";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { DashboardPanelBody } from "./BuildHomeDashboard";
import { addDays, dashboardSections } from "./buildDashboardModel";

const NOW = Date.parse("2026-11-19T15:00:00Z");
const DAY = 86_400_000;

function days(
  count: number,
  providers: Partial<Record<UsageProviderKind, [number, number]>>,
): DailyTotals[] {
  return Array.from({ length: count }, (_, i) => {
    const byProvider = new Map(
      Object.entries(providers).map(([kind, [totalTokens, costUsd]]) => [
        kind as UsageProviderKind,
        { totalTokens, costUsd },
      ]),
    );
    return {
      day: addDays("2026-11-19", -i),
      totalTokens: [...byProvider.values()].reduce((sum, v) => sum + v.totalTokens, 0),
      costUsd: [...byProvider.values()].reduce((sum, v) => sum + v.costUsd, 0),
      byProvider,
    };
  });
}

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

it("shows weekly limits, activity and usage, with summaries for screen readers, and hides on request", async () => {
  const sections = dashboardSections({
    daily: days(140, { claude: [1_200_000, 3], codex: [800_000, 0] }),
    pools: [
      weeklyPool("claudeAgent", 36, NOW + 1.5 * DAY),
      weeklyPool("codex", 59, NOW + 3.5 * DAY),
    ],
    now: NOW,
    timeZone: "UTC",
  });
  const onHide = vi.fn();
  await using screen = await render(
    <DashboardPanelBody sections={sections} hour12={false} onHide={onHide} />,
  );

  await expect.element(screen.getByRole("heading", { name: "Claude · weekly" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Codex · weekly" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Activity" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Usage" })).toBeVisible();
  await expect
    .element(screen.getByText(/^Claude weekly limit: 64% left, about \d+% left at reset/))
    .toBeInTheDocument();
  await expect
    .element(screen.getByText(/^Codex weekly limit: 41% left, runs out /))
    .toBeInTheDocument();
  await expect.element(screen.getByText("Claude tokens per day this week")).toBeInTheDocument();
  await expect.element(screen.getByText("Tokens per week, last 20 weeks")).toBeInTheDocument();

  await screen.getByRole("button", { name: "Hide the usage dashboard" }).click();
  expect(onHide).toHaveBeenCalledOnce();
});

it("without limits, shows tokens this week and the free-models note", async () => {
  const sections = dashboardSections({
    daily: days(30, { opencode: [300_000, 0] }),
    pools: [],
    now: NOW,
    timeZone: "UTC",
  });
  await using screen = await render(
    <DashboardPanelBody sections={sections} hour12={false} onHide={() => {}} />,
  );

  await expect.element(screen.getByRole("heading", { name: "Tokens this week" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Spend this month" })).toBeVisible();
  await expect.element(screen.getByText(/ran on OpenCode's free models/)).toBeVisible();
  await expect.element(screen.getByText("2.1M tokens in the last 7 days.")).toBeInTheDocument();
});
