import type { ScheduledTask, ScheduledTaskUpsertSchedule } from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";

export type AutomationWhen = "daily" | "interval" | "once" | "webhook";
export type AutomationTarget = "new-thread" | "main-chat" | "keep";

export interface AutomationDraft {
  readonly botId: string;
  readonly title: string;
  readonly prompt: string;
  readonly when: AutomationWhen;
  readonly timeOfDay: string;
  /** Sunday is 0. All seven means every day. */
  readonly weekdays: ReadonlySet<number>;
  readonly every: string;
  readonly everyUnit: "minutes" | "hours";
  /** As a `datetime-local` input holds it, in this computer's time zone. */
  readonly runAt: string;
  readonly target: AutomationTarget;
}

export const ALL_WEEKDAYS: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 6]);
export const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function emptyAutomationDraft(botId: string): AutomationDraft {
  return {
    botId,
    title: "",
    prompt: "",
    when: "daily",
    timeOfDay: "09:00",
    weekdays: ALL_WEEKDAYS,
    every: "60",
    everyUnit: "minutes",
    runAt: "",
    target: "new-thread",
  };
}

const toLocalInput = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export function automationDraftFromTask(task: ScheduledTask, botId: string): AutomationDraft {
  const schedule = task.schedule;
  const base = {
    ...emptyAutomationDraft(botId),
    title: task.title,
    prompt: task.prompt,
    target: task.threadId === null ? ("new-thread" as const) : ("keep" as const),
  };
  switch (schedule.type) {
    case "fixed_time":
      return {
        ...base,
        when: "daily",
        timeOfDay: schedule.timeOfDay,
        weekdays: schedule.weekdays?.length ? new Set(schedule.weekdays) : ALL_WEEKDAYS,
      };
    case "interval": {
      const minutes = Math.max(1, Math.round(schedule.everyMs / 60_000));
      return minutes % 60 === 0
        ? { ...base, when: "interval", every: String(minutes / 60), everyUnit: "hours" }
        : { ...base, when: "interval", every: String(minutes), everyUnit: "minutes" };
    }
    case "once":
      return { ...base, when: "once", runAt: toLocalInput(new Date(schedule.runAt)) };
    case "webhook":
      return { ...base, when: "webhook" };
  }
}

/** Why this can't be saved yet, in words to show beside the button. Null when it can. */
export function automationDraftProblem(draft: AutomationDraft): string | null {
  if (!draft.botId) return "Choose a bot.";
  if (!draft.title.trim()) return "Give it a name.";
  if (!draft.prompt.trim()) return "Say what it should do.";
  if (draft.when === "daily") {
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(draft.timeOfDay)) return "Choose a time.";
    if (draft.weekdays.size === 0) return "Choose at least one day.";
  }
  if (draft.when === "interval") {
    const every = Number(draft.every);
    if (!Number.isFinite(every) || every <= 0) return "Say how often, as a number.";
    if (everyMs(draft) < 60_000) return "It can run once a minute at most.";
  }
  if (draft.when === "once") {
    const runAt = new Date(draft.runAt);
    if (Number.isNaN(runAt.getTime())) return "Choose a date and time.";
    // A time skipped by a daylight saving change reads back as a different time.
    if (toLocalInput(runAt) !== draft.runAt) return "That time doesn't exist in your time zone.";
  }
  return null;
}

const everyMs = (draft: AutomationDraft): number =>
  Math.round(Number(draft.every) * (draft.everyUnit === "hours" ? 3_600_000 : 60_000));

export function automationSchedule(draft: AutomationDraft): ScheduledTaskUpsertSchedule {
  switch (draft.when) {
    case "daily":
      return {
        type: "fixed_time",
        timeOfDay: draft.timeOfDay,
        ...(draft.weekdays.size === 7 ? {} : { weekdays: [...draft.weekdays].toSorted() }),
      };
    case "interval":
      return { type: "interval", everyMs: everyMs(draft) };
    case "once":
      return { type: "once", runAt: new Date(draft.runAt).toISOString() };
    case "webhook":
      return { type: "webhook" };
  }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function automationWhenLabel(schedule: ScheduledTask["schedule"]): string {
  switch (schedule.type) {
    case "webhook":
      return "When its web address is called";
    case "once":
      return `Once, ${new Date(schedule.runAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}`;
    case "interval": {
      const minutes = schedule.everyMs / 60_000;
      if (minutes % 60 === 0) {
        return minutes === 60 ? "Every hour" : `Every ${plural(minutes / 60, "hour")}`;
      }
      return minutes === 1 ? "Every minute" : `Every ${plural(Math.round(minutes), "minute")}`;
    }
    case "fixed_time": {
      const days = schedule.weekdays ?? [];
      const sorted = days.toSorted();
      const label =
        days.length === 0 || days.length === 7
          ? "Every day"
          : days.length === 5 && sorted.every((day) => day >= 1 && day <= 5)
            ? "Weekdays"
            : sorted.map((day) => WEEKDAY_NAMES[day]).join(", ");
      return `${label} at ${schedule.timeOfDay}`;
    }
  }
}

/** Only a bot's. Build's scheduled tasks stay in Build. */
export const botAutomations = (tasks: ReadonlyArray<ScheduledTask>): ReadonlyArray<ScheduledTask> =>
  tasks.filter((task) => botIdOfProject(task.projectId) !== undefined);

export interface AutomationRunThread {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: string;
}

/**
 * The thread its latest run used: the one it posts to, or for one that starts a new thread each
 * time, the newest with its title since that run began.
 */
export function automationLatestThread<T extends AutomationRunThread>(
  task: ScheduledTask,
  threads: ReadonlyArray<T>,
): T | undefined {
  if (task.threadId !== null) return threads.find((thread) => thread.id === task.threadId);
  if (task.lastRunAt === null) return undefined;
  const startedAt = Date.parse(task.lastRunAt);
  return threads
    .filter(
      (thread) =>
        thread.projectId === task.projectId &&
        thread.title === task.title &&
        Date.parse(thread.createdAt) >= startedAt - 5_000,
    )
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

/** When a run began, in words. A moment ahead of the page's clock still reads as just now. */
export function lastRunAgo(startedAt: string, nowMs: number): string {
  const minutes = Math.floor((nowMs - Date.parse(startedAt)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
