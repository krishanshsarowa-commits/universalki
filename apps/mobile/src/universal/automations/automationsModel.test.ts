import type { ScheduledTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { PhoneBot } from "../bots/botsModel";
import {
  automationCounts,
  automationDraftFromTask,
  automationDraftProblem,
  automationRows,
  automationSaveInput,
  automationTargets,
  automationWhenLabel,
  clockLabel,
  emptyAutomationDraft,
  nextRunLabel,
  pcTimesLabel,
  permissionNote,
  saveFailureText,
  timeOfDayLabel,
} from "./automationsModel";

const SCOUT_ID = "bot-0123456789abcdef0123456789abcdef";
const NOVA_ID = "bot-fedcba9876543210fedcba9876543210";

const bot = (id: string, name: string, permission: string): PhoneBot => ({
  id,
  name,
  avatar: { kind: "preset", id: "star" },
  instructions: "",
  projectId: `universal-project:${id}`,
  modelSelection: null,
  model: "opencode/hy4-flash-free",
  thinkingLabel: null,
  permissionId: permission === "Supervised" ? "approval-required" : "full-access",
  permission,
  memoryEnabled: true,
  notificationsEnabled: true,
  apps: [],
  inboxAccess: false,
  createdAt: 1,
});
const scout = bot(SCOUT_ID, "Scout", "Supervised");
const nova = bot(NOVA_ID, "Nova", "Full access");

const task = (overrides: Partial<ScheduledTask>): ScheduledTask =>
  ({
    id: "task-1",
    title: "Weekly notes",
    prompt: "Summarize what changed in the project notes.",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 3, 5] },
    projectId: `universal-project:${SCOUT_ID}`,
    threadId: "universal-bot:abc",
    nextRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
    ...overrides,
  }) as unknown as ScheduledTask;

// The mockup's clock: Friday 20 November 2026, 08:24, on this machine's own time.
const NOW = new Date(2026, 10, 20, 8, 24).getTime();
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 10, day, hours, minutes).toISOString();

describe("bot automations on the phone", () => {
  it("lists only the bots' automations, active first, as the PC words them", () => {
    const rows = automationRows(
      [
        task({ id: "paused" as never, title: "Alpha", enabled: false }),
        task({}),
        task({ id: "build" as never, projectId: "project-build" as never }),
        task({
          id: "hook" as never,
          title: "Project update",
          projectId: `universal-project:${NOVA_ID}` as never,
          schedule: { type: "webhook", signature: null } as never,
        }),
      ],
      [scout, nova],
    );
    expect(rows.map((row) => [row.task.title, row.summary, row.webAddress])).toEqual([
      ["Project update", "Nova · When a web address is called", true],
      ["Weekly notes", "Scout · Mon, Wed, Fri at 09:00", false],
      ["Alpha", "Scout · Mon, Wed, Fri at 09:00", false],
    ]);
    expect(automationCounts(rows)).toBe("2 active · 1 paused");
    expect(automationCounts([])).toBe("None yet");
  });

  it("says when it runs and when it runs next, by the mockup's clock", () => {
    expect(automationWhenLabel({ type: "interval", everyMs: 3 * 3_600_000 })).toBe("Every 3 hours");
    expect(automationWhenLabel({ type: "interval", everyMs: 60_000 })).toBe("Every minute");
    expect(automationWhenLabel({ type: "fixed_time", timeOfDay: "07:30" })).toBe(
      "Every day at 07:30",
    );
    expect(
      automationWhenLabel({ type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] }),
    ).toBe("Weekdays at 07:30");
    expect(automationWhenLabel({ type: "once", runAt: at(21, 10) })).toBe(
      "Once, Sat 21 Nov at 10:00",
    );
    expect(nextRunLabel({ enabled: true, nextRunAt: at(20, 9) }, NOW)).toBe(
      "Next run in 36 minutes",
    );
    expect(nextRunLabel({ enabled: true, nextRunAt: at(20, 11, 24) }, NOW)).toBe(
      "Next run today at 11:24",
    );
    expect(nextRunLabel({ enabled: true, nextRunAt: at(21, 9) }, NOW)).toBe(
      "Next run tomorrow at 09:00",
    );
    expect(nextRunLabel({ enabled: true, nextRunAt: at(23, 9) }, NOW)).toBe(
      "Next run Monday at 09:00",
    );
    expect(nextRunLabel({ enabled: false, nextRunAt: at(23, 9) }, NOW)).toBe("");
  });

  it("shows times in the phone's own 12-hour form when the phone uses it", () => {
    // The owner's test: a phone on 12-hour time at 00:03, wanting a run at 00:12.
    expect(timeOfDayLabel("00:12", false)).toBe("12:12 AM");
    expect(timeOfDayLabel("12:12", false)).toBe("12:12 PM");
    expect(timeOfDayLabel("13:05", false)).toBe("1:05 PM");
    expect(timeOfDayLabel("07:30", true)).toBe("07:30");
    expect(clockLabel(9, 0, false)).toBe("9:00 AM");
    expect(
      automationWhenLabel({ type: "fixed_time", timeOfDay: "00:12", weekdays: [6] }, false),
    ).toBe("Sat at 12:12 AM");
    expect(automationWhenLabel({ type: "once", runAt: at(21, 10) }, false)).toBe(
      "Once, Sat 21 Nov at 10:00 AM",
    );
    expect(nextRunLabel({ enabled: true, nextRunAt: at(21, 0, 12) }, NOW, false)).toBe(
      "Next run tomorrow at 12:12 AM",
    );
    expect(
      automationRows(
        [task({ schedule: { type: "fixed_time", timeOfDay: "21:00" } })],
        [scout],
        false,
      )[0]?.summary,
    ).toBe("Scout · Every day at 9:00 PM");
  });

  it("opens a saved automation as the PC does, and leaves web-address ones to the PC", () => {
    expect(automationDraftFromTask(task({}), SCOUT_ID)).toMatchObject({
      when: "daily",
      weekdays: [1, 3, 5],
      target: "keep",
    });
    expect(
      automationDraftFromTask(
        task({ threadId: null, schedule: { type: "interval", everyMs: 2 * 3_600_000 } }),
        SCOUT_ID,
      ),
    ).toMatchObject({ when: "interval", every: "2", everyUnit: "hours", target: "new-thread" });
    expect(
      automationDraftFromTask(
        task({ schedule: { type: "webhook", signature: null } as never }),
        SCOUT_ID,
      ),
    ).toBeNull();
  });

  it("checks a draft with the PC's words", () => {
    const draft = { ...emptyAutomationDraft(SCOUT_ID), title: "Inbox sweep", prompt: "Read it." };
    expect(automationDraftProblem(draft)).toBeNull();
    expect(automationDraftProblem({ ...draft, title: " " })).toBe("Give it a name.");
    expect(automationDraftProblem({ ...draft, weekdays: [] })).toBe("Choose at least one day.");
    expect(
      automationDraftProblem({ ...draft, when: "interval", every: "30", everyUnit: "minutes" }),
    ).toBeNull();
    expect(automationDraftProblem({ ...draft, when: "interval", every: "0.5" })).toBe(
      "It can run once a minute at most.",
    );
    expect(automationDraftProblem({ ...draft, when: "once", runAt: "" })).toBe(
      "Choose a date and time.",
    );
  });

  it("saves new ones with a request id, and keeps an edited one paused", () => {
    const draft = {
      ...emptyAutomationDraft(SCOUT_ID),
      title: " Inbox sweep ",
      prompt: "Read it.",
      when: "interval" as const,
      every: "3",
      everyUnit: "hours" as const,
    };
    expect(automationSaveInput(draft, null, "request-1")).toEqual({
      botId: SCOUT_ID,
      requestId: "request-1",
      title: "Inbox sweep",
      prompt: "Read it.",
      enabled: true,
      schedule: { type: "interval", everyMs: 3 * 3_600_000 },
      target: "new-thread",
    });
    const edit = automationSaveInput(
      { ...draft, when: "daily", weekdays: [0, 1, 2, 3, 4, 5, 6] },
      { id: "task-1" as never, enabled: false },
      "unused",
    );
    expect(edit).toMatchObject({ id: "task-1", enabled: false, schedule: { type: "fixed_time" } });
    expect(edit).not.toHaveProperty("requestId");
    expect((edit.schedule as { weekdays?: unknown }).weekdays).toBeUndefined();
  });

  it("offers 'the conversation it was set up in' only for a saved one that has it", () => {
    expect(automationTargets("Scout", false).map((target) => target.label)).toEqual([
      "A new conversation each time",
      "Scout's main chat",
    ]);
    expect(automationTargets("Scout", true).at(-1)?.id).toBe("keep");
  });

  it("says what the bot may do unattended, and why a save failed", () => {
    expect(permissionNote(scout)).toMatch(/asks before running commands/);
    expect(permissionNote(nova)).toMatch(/full access/);
    expect(saveFailureText({ _tag: "UniversalError", message: "That time has passed." })).toBe(
      "Your PC says: That time has passed.",
    );
    expect(saveFailureText(new Error("socket closed"))).toMatch(/changes are still here/);
    expect(pcTimesLabel("dev-workstation", "America/New_York")).toBe(
      "dev-workstation · times are the PC's (America/New_York)",
    );
  });
});
