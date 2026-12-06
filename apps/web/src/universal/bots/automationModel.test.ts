import type { ScheduledTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ALL_WEEKDAYS,
  automationDraftFromTask,
  automationDraftProblem,
  automationLatestThread,
  automationSchedule,
  automationWhenLabel,
  botAutomations,
  emptyAutomationDraft,
  lastRunAgo,
} from "./automationModel";

const botProject = `universal-project:bot-${"a".repeat(32)}`;
const task = (fields: Partial<ScheduledTask>) =>
  ({
    id: "scheduled-task:one",
    title: "News",
    prompt: "Tell me the news.",
    projectId: botProject,
    threadId: null,
    lastRunAt: null,
    schedule: { type: "interval", everyMs: 60_000 },
    ...fields,
  }) as ScheduledTask;
const draft = { ...emptyAutomationDraft("bot"), title: "News", prompt: "Tell me." };

describe("automationDraftProblem", () => {
  it("asks for what's missing", () => {
    expect(automationDraftProblem({ ...draft, botId: "" })).toContain("bot");
    expect(automationDraftProblem({ ...draft, title: "  " })).toContain("name");
    expect(automationDraftProblem({ ...draft, prompt: "" })).toContain("should do");
    expect(automationDraftProblem(draft)).toBeNull();
  });

  it("checks daily runs", () => {
    expect(automationDraftProblem({ ...draft, timeOfDay: "" })).toContain("time");
    expect(automationDraftProblem({ ...draft, timeOfDay: "25:00" })).toContain("time");
    expect(automationDraftProblem({ ...draft, weekdays: new Set() })).toContain("day");
  });

  it("checks how often", () => {
    const interval = { ...draft, when: "interval" as const };
    expect(automationDraftProblem({ ...interval, every: "soon" })).toContain("number");
    expect(automationDraftProblem({ ...interval, every: "0" })).toContain("number");
    expect(automationDraftProblem({ ...interval, every: "0.5" })).toContain("once a minute");
    expect(automationDraftProblem({ ...interval, every: "1" })).toBeNull();
    expect(automationDraftProblem({ ...interval, every: "0.5", everyUnit: "hours" })).toBeNull();
  });

  it("checks a one-off time", () => {
    const once = { ...draft, when: "once" as const };
    expect(automationDraftProblem({ ...once, runAt: "" })).toContain("date");
    expect(automationDraftProblem({ ...once, runAt: "2027-01-05T09:30" })).toBeNull();
  });

  it("has nothing more to ask of a webhook", () => {
    expect(automationDraftProblem({ ...draft, when: "webhook" })).toBeNull();
  });
});

describe("automationSchedule", () => {
  it("leaves the days out when it's every day", () => {
    expect(automationSchedule(draft)).toEqual({ type: "fixed_time", timeOfDay: "09:00" });
  });

  it("keeps chosen days in order", () => {
    expect(automationSchedule({ ...draft, weekdays: new Set([5, 1, 3]) })).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
      weekdays: [1, 3, 5],
    });
  });

  it("turns how often into milliseconds", () => {
    const interval = { ...draft, when: "interval" as const, every: "2" };
    expect(automationSchedule(interval)).toEqual({ type: "interval", everyMs: 120_000 });
    expect(automationSchedule({ ...interval, everyUnit: "hours" })).toEqual({
      type: "interval",
      everyMs: 7_200_000,
    });
  });

  it("reads a one-off time in this computer's time zone", () => {
    expect(automationSchedule({ ...draft, when: "once", runAt: "2027-01-05T09:30" })).toEqual({
      type: "once",
      runAt: new Date(2027, 0, 5, 9, 30).toISOString(),
    });
  });

  it("asks for no signature check on a webhook", () => {
    expect(automationSchedule({ ...draft, when: "webhook" })).toEqual({ type: "webhook" });
  });
});

describe("automationDraftFromTask", () => {
  it("survives being opened and saved unchanged", () => {
    for (const schedule of [
      { type: "fixed_time", timeOfDay: "07:15" },
      { type: "fixed_time", timeOfDay: "07:15", weekdays: [1, 2] },
      { type: "interval", everyMs: 90 * 60_000 },
      { type: "interval", everyMs: 3 * 3_600_000 },
      { type: "once", runAt: new Date(2027, 0, 5, 9, 30).toISOString() },
    ] as const) {
      const opened = automationDraftFromTask(task({ schedule }), "bot");
      expect(automationDraftProblem(opened)).toBeNull();
      expect(automationSchedule(opened)).toEqual(schedule);
    }
  });

  it("opens every day as all seven", () => {
    const opened = automationDraftFromTask(
      task({ schedule: { type: "fixed_time", timeOfDay: "07:15" } }),
      "bot",
    );
    expect(opened.weekdays).toBe(ALL_WEEKDAYS);
  });

  it("keeps the thread it's bound to unless someone changes it", () => {
    expect(automationDraftFromTask(task({}), "bot").target).toBe("new-thread");
    expect(
      automationDraftFromTask(task({ threadId: "universal-bot:x" as never }), "bot").target,
    ).toBe("keep");
  });
});

describe("automationWhenLabel", () => {
  it("says it in words", () => {
    const label = (schedule: ScheduledTask["schedule"]) => automationWhenLabel(schedule);
    expect(label({ type: "fixed_time", timeOfDay: "09:00" })).toBe("Every day at 09:00");
    expect(label({ type: "fixed_time", timeOfDay: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe(
      "Every day at 09:00",
    );
    expect(label({ type: "fixed_time", timeOfDay: "09:00", weekdays: [5, 4, 3, 2, 1] })).toBe(
      "Weekdays at 09:00",
    );
    expect(label({ type: "fixed_time", timeOfDay: "09:00", weekdays: [6, 1] })).toBe(
      "Mon, Sat at 09:00",
    );
    expect(label({ type: "interval", everyMs: 60_000 })).toBe("Every minute");
    expect(label({ type: "interval", everyMs: 900_000 })).toBe("Every 15 minutes");
    expect(label({ type: "interval", everyMs: 3_600_000 })).toBe("Every hour");
    expect(label({ type: "interval", everyMs: 7_200_000 })).toBe("Every 2 hours");
    expect(label({ type: "webhook", signature: null })).toContain("web address");
    expect(label({ type: "once", runAt: "2027-01-05T09:30:00.000Z" })).toMatch(/^Once, /);
  });
});

describe("botAutomations", () => {
  it("leaves Build's tasks and chats out", () => {
    const tasks = [
      task({ id: "a" as never }),
      task({ id: "b" as never, projectId: "project-build" as never }),
      task({ id: "c" as never, projectId: `universal-project:chat-${"a".repeat(32)}` as never }),
    ];
    expect(botAutomations(tasks).map((entry) => entry.id)).toEqual(["a"]);
  });
});

describe("lastRunAgo", () => {
  const now = Date.parse("2026-11-07T12:00:00.000Z");
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

  it("never says a run that already began is still to come", () => {
    expect(lastRunAgo(at(-0.5), now)).toBe("just now");
    expect(lastRunAgo(at(0), now)).toBe("just now");
  });

  it("counts up", () => {
    expect(lastRunAgo(at(5), now)).toBe("5m ago");
    expect(lastRunAgo(at(59), now)).toBe("59m ago");
    expect(lastRunAgo(at(60), now)).toBe("1h ago");
    expect(lastRunAgo(at(60 * 24), now)).toBe("1d ago");
  });
});

describe("automationLatestThread", () => {
  const thread = (id: string, fields: Partial<{ title: string; createdAt: string }> = {}) => ({
    id,
    projectId: botProject,
    title: "News",
    createdAt: "2026-11-07T09:00:01.000Z",
    ...fields,
  });

  it("is the thread it posts to, when it has one", () => {
    const bound = task({ threadId: "t2" as never, lastRunAt: "2026-11-07T09:00:00.000Z" });
    expect(automationLatestThread(bound, [thread("t1"), thread("t2")])?.id).toBe("t2");
  });

  it("is the newest with its title since the run began, otherwise", () => {
    const unbound = task({ lastRunAt: "2026-11-07T09:00:00.000Z" });
    const threads = [
      thread("older", { createdAt: "2026-11-06T09:00:01.000Z" }),
      thread("run"),
      thread("other", { title: "Something else" }),
    ];
    expect(automationLatestThread(unbound, threads)?.id).toBe("run");
  });

  it("is nothing before the first run, or if its thread was deleted", () => {
    expect(automationLatestThread(task({}), [thread("t1")])).toBeUndefined();
    expect(
      automationLatestThread(task({ lastRunAt: "2026-11-07T09:00:00.000Z" }), []),
    ).toBeUndefined();
  });
});
