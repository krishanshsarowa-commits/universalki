import type {
  ScheduledTask,
  ScheduledTaskUpsertSchedule,
  UniversalBotAutomationSaveInput,
} from "@t3tools/contracts";
import { botIdOfProject, isBotProjectId } from "@t3tools/shared/universal/chatWorkspace";

import type { PhoneBot } from "../bots/botsModel";

// A bot's automations on the phone. The draft, its checks and the schedule words are the PC's
// (apps/web/src/universal/bots/automationModel.ts), so both say and save the same thing. The model
// and permission come from the bot on the PC; the phone never chooses them.

export type AutomationWhen = "daily" | "interval" | "once";
export type AutomationTarget = "new-thread" | "main-chat" | "keep";

export interface AutomationDraft {
  readonly botId: string;
  readonly title: string;
  readonly prompt: string;
  readonly when: AutomationWhen;
  readonly timeOfDay: string;
  /** Sunday is 0. All seven means every day. Kept sorted. */
  readonly weekdays: ReadonlyArray<number>;
  readonly every: string;
  readonly everyUnit: "minutes" | "hours";
  /** An ISO time, as the phone's date and time pickers give it; empty until chosen. */
  readonly runAt: string;
  readonly target: AutomationTarget;
}

export const ALL_WEEKDAYS: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6];
export const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export const WEEKDAY_FULL_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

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

/** A saved automation as a draft. Null for one started by a web address: that stays on the PC. */
export function automationDraftFromTask(
  task: ScheduledTask,
  botId: string,
): AutomationDraft | null {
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
        weekdays: schedule.weekdays?.length
          ? [...new Set(schedule.weekdays)].sort((a, b) => a - b)
          : ALL_WEEKDAYS,
      };
    case "interval": {
      const minutes = Math.max(1, Math.round(schedule.everyMs / 60_000));
      return minutes % 60 === 0
        ? { ...base, when: "interval", every: String(minutes / 60), everyUnit: "hours" }
        : { ...base, when: "interval", every: String(minutes), everyUnit: "minutes" };
    }
    case "once":
      return { ...base, when: "once", runAt: schedule.runAt };
    case "webhook":
      return null;
  }
}

const everyMs = (draft: AutomationDraft): number =>
  Math.round(Number(draft.every) * (draft.everyUnit === "hours" ? 3_600_000 : 60_000));

/** Why this can't be saved yet, in the PC's words. Null when it can. */
export function automationDraftProblem(draft: AutomationDraft): string | null {
  if (!draft.botId) return "Choose a bot.";
  if (!draft.title.trim()) return "Give it a name.";
  if (!draft.prompt.trim()) return "Say what it should do.";
  if (draft.when === "daily") {
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(draft.timeOfDay)) return "Choose a time.";
    if (draft.weekdays.length === 0) return "Choose at least one day.";
  }
  if (draft.when === "interval") {
    const every = Number(draft.every);
    if (!Number.isFinite(every) || every <= 0) return "Say how often, as a number.";
    if (everyMs(draft) < 60_000) return "It can run once a minute at most.";
  }
  if (draft.when === "once" && Number.isNaN(new Date(draft.runAt).getTime())) {
    return "Choose a date and time.";
  }
  return null;
}

export function automationSchedule(draft: AutomationDraft): ScheduledTaskUpsertSchedule {
  switch (draft.when) {
    case "daily":
      return {
        type: "fixed_time",
        timeOfDay: draft.timeOfDay,
        ...(draft.weekdays.length === 7 ? {} : { weekdays: [...draft.weekdays] }),
      };
    case "interval":
      return { type: "interval", everyMs: everyMs(draft) };
    case "once":
      return { type: "once", runAt: new Date(draft.runAt).toISOString() };
  }
}

/** What `universal.bot.saveAutomation` gets. An edit keeps the automation paused or active. */
export function automationSaveInput(
  draft: AutomationDraft,
  saved: Pick<ScheduledTask, "id" | "enabled"> | null,
  requestId: string,
): UniversalBotAutomationSaveInput {
  return {
    botId: draft.botId,
    ...(saved ? { id: saved.id } : { requestId }),
    title: draft.title.trim(),
    prompt: draft.prompt.trim(),
    enabled: saved ? saved.enabled : true,
    schedule: automationSchedule(draft),
    target: draft.target,
  } as UniversalBotAutomationSaveInput;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const pad = (value: number) => String(value).padStart(2, "0");

/** A time as the phone shows it: "00:12" on a 24-hour phone, "12:12 AM" on a 12-hour one. */
export function clockLabel(hours: number, minutes: number, is24Hour: boolean): string {
  if (is24Hour) return `${pad(hours)}:${pad(minutes)}`;
  return `${hours % 12 === 0 ? 12 : hours % 12}:${pad(minutes)} ${hours < 12 ? "AM" : "PM"}`;
}

/** The PC's 24-hour "HH:MM" as the phone shows it. */
export function timeOfDayLabel(timeOfDay: string, is24Hour: boolean): string {
  const [hours, minutes] = timeOfDay.split(":").map(Number);
  if (hours === undefined || minutes === undefined || Number.isNaN(hours + minutes)) {
    return timeOfDay;
  }
  return clockLabel(hours, minutes, is24Hour);
}

const clock = (date: Date, is24Hour: boolean) =>
  clockLabel(date.getHours(), date.getMinutes(), is24Hour);

export function daysLabel(weekdays: ReadonlyArray<number>): string {
  const sorted = [...weekdays].sort((a, b) => a - b);
  if (sorted.length === 0 || sorted.length === 7) return "Every day";
  if (sorted.length === 5 && sorted.every((day) => day >= 1 && day <= 5)) return "Weekdays";
  return sorted.map((day) => WEEKDAY_NAMES[day]).join(", ");
}

/** When it runs, as the PC's Automations page says it, with times in the phone's own clock form. */
export function automationWhenLabel(schedule: ScheduledTask["schedule"], is24Hour = true): string {
  switch (schedule.type) {
    case "webhook":
      return "When a web address is called";
    case "once": {
      const at = new Date(schedule.runAt);
      return `Once, ${WEEKDAY_NAMES[at.getDay()]} ${at.getDate()} ${MONTH_NAMES[at.getMonth()]} at ${clock(at, is24Hour)}`;
    }
    case "interval": {
      const minutes = schedule.everyMs / 60_000;
      if (minutes % 60 === 0) {
        return minutes === 60 ? "Every hour" : `Every ${plural(minutes / 60, "hour")}`;
      }
      return minutes === 1 ? "Every minute" : `Every ${plural(Math.round(minutes), "minute")}`;
    }
    case "fixed_time":
      return `${daysLabel(schedule.weekdays ?? [])} at ${timeOfDayLabel(schedule.timeOfDay, is24Hour)}`;
  }
}

const calendarDay = (date: Date) =>
  Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

/** "Next run today at 09:00", "tomorrow at…", "Friday at…"; nothing while paused. */
export function nextRunLabel(
  task: Pick<ScheduledTask, "enabled" | "nextRunAt">,
  now: number,
  is24Hour = true,
): string {
  if (!task.enabled || task.nextRunAt === null) return "";
  const next = new Date(task.nextRunAt);
  const remaining = next.getTime() - now;
  if (!Number.isFinite(remaining)) return "";
  if (remaining <= 0) return "Next run due now";
  if (remaining < 3_600_000) {
    const minutes = Math.max(1, Math.round(remaining / 60_000));
    return `Next run in ${plural(minutes, "minute")}`;
  }
  const days = calendarDay(next) - calendarDay(new Date(now));
  const at = clock(next, is24Hour);
  if (days === 0) return `Next run today at ${at}`;
  if (days === 1) return `Next run tomorrow at ${at}`;
  if (days < 7) return `Next run ${WEEKDAY_FULL_NAMES[next.getDay()]} at ${at}`;
  return `Next run ${next.getDate()} ${MONTH_NAMES[next.getMonth()]} at ${at}`;
}

/** One automation as the phone lists it. */
export interface AutomationRow {
  readonly task: ScheduledTask;
  readonly bot: PhoneBot | null;
  /** Started by a web address: set up on the PC, only paused or resumed here. */
  readonly webAddress: boolean;
  readonly summary: string;
}

/** The bots' automations on one PC, active ones first. Build's scheduled tasks stay in Settings. */
export function automationRows(
  tasks: ReadonlyArray<ScheduledTask>,
  bots: ReadonlyArray<PhoneBot>,
  is24Hour = true,
): ReadonlyArray<AutomationRow> {
  return tasks
    .filter((task) => isBotProjectId(task.projectId))
    .map((task) => {
      const botId = botIdOfProject(task.projectId);
      const bot = bots.find((candidate) => candidate.id === botId) ?? null;
      return {
        task,
        bot,
        webAddress: task.schedule.type === "webhook",
        summary: `${bot?.name ?? "A removed bot"} · ${automationWhenLabel(task.schedule, is24Hour)}`,
      };
    })
    .sort(
      (left, right) =>
        Number(right.task.enabled) - Number(left.task.enabled) ||
        left.task.title.localeCompare(right.task.title),
    );
}

/** "1 active · 1 paused", for the row on the Bots page. */
export function automationCounts(rows: ReadonlyArray<AutomationRow>): string {
  if (rows.length === 0) return "None yet";
  const active = rows.filter((row) => row.task.enabled).length;
  const paused = rows.length - active;
  return [active > 0 ? `${active} active` : "", paused > 0 ? `${paused} paused` : ""]
    .filter(Boolean)
    .join(" · ");
}

/** Where results go. "Keep" exists only for a saved automation that already has a conversation. */
export function automationTargets(
  botName: string,
  savedHasConversation: boolean,
): ReadonlyArray<{ readonly id: AutomationTarget; readonly label: string }> {
  return [
    { id: "new-thread", label: "A new conversation each time" },
    { id: "main-chat", label: `${botName}'s main chat` },
    ...(savedHasConversation
      ? [{ id: "keep" as const, label: "The conversation it was set up in" }]
      : []),
  ];
}

/** What the bot may do while it runs with nobody watching. */
export function permissionNote(bot: Pick<PhoneBot, "name" | "permission">): string {
  switch (bot.permission) {
    case "Supervised":
      return `Runs as ${bot.name}, which asks before running commands or changing files. Those questions wait for you in Waiting.`;
    case "Auto-accept edits":
      return `Runs as ${bot.name}, which changes files without asking but asks before running commands. Those questions wait for you in Waiting.`;
    default:
      return `Runs as ${bot.name}, which has full access: it runs commands and changes files without asking.`;
  }
}

/**
 * Why a save didn't happen. When the PC answered, its reason is shown as it is (a time that has
 * passed, for example); when the answer never came, the draft stays and a retry reuses its request,
 * so it can't make a second copy.
 */
export function saveFailureText(cause: unknown): string {
  const error = cause as { readonly _tag?: unknown; readonly message?: unknown } | null;
  if (error && error._tag === "UniversalError" && typeof error.message === "string") {
    return `Your PC says: ${error.message}`;
  }
  return "Your PC didn't get this. Your changes are still here, and saving again won't make a second copy.";
}

/** Where a schedule's times come from: the PC's own clock and time zone. */
export const pcTimesLabel = (label: string, timeZone: string | undefined) =>
  `${label} · times are the PC's${timeZone ? ` (${timeZone})` : ""}`;
