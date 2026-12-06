import type {
  EnvironmentId,
  ScheduledTask,
  UniversalBotAutomationSaveInput,
} from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import { TriangleAlertIcon } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { cn, randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { universalBotSaveAutomation } from "../state";
import { StartAtLoginOffer } from "./StartAtLoginOffer";
import {
  ALL_WEEKDAYS,
  automationDraftFromTask,
  automationDraftProblem,
  automationSchedule,
  emptyAutomationDraft,
  WEEKDAY_NAMES,
  type AutomationDraft,
  type AutomationTarget,
  type AutomationWhen,
} from "./automationModel";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";

const WHEN_OPTIONS: ReadonlyArray<{ readonly id: AutomationWhen; readonly label: string }> = [
  { id: "daily", label: "At a time of day" },
  { id: "interval", label: "Every so often" },
  { id: "once", label: "Once" },
  { id: "webhook", label: "When a web address is called" },
];

/** Who's watching matters more here than in a chat, so it's said where the choice is made. */
function PermissionNote({ bot }: { bot: Bot }) {
  if (bot.permission === "full-access") {
    return (
      <div
        role="note"
        className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
      >
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <p>
          This runs on its own with nobody watching, and {bot.name} can use your whole computer
          without asking. You can change that in its Bot settings.
        </p>
      </div>
    );
  }
  return (
    <p role="note" className="text-sm text-muted-foreground">
      When {bot.name} needs your approval, the run waits and you get a notification.
    </p>
  );
}

export function AutomationDialog({
  environmentId,
  bots,
  task,
  initialBotId,
  initialDraft,
  firstAutomation = false,
  onClose,
}: {
  environmentId: EnvironmentId;
  bots: ReadonlyArray<Bot>;
  /** The automation to edit. Leave out to make a new one. */
  task?: ScheduledTask | undefined;
  initialBotId?: string | undefined;
  /** Optional title/prompt prefill (for example from a bot's skill). */
  initialDraft?: Partial<Pick<AutomationDraft, "title" | "prompt">> | undefined;
  /** Making the first one also asks, in the same step, whether to start at login. */
  firstAutomation?: boolean;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AutomationDraft>(() =>
    task
      ? automationDraftFromTask(task, botIdOfProject(task.projectId) ?? "")
      : {
          ...emptyAutomationDraft(initialBotId ?? bots[0]?.id ?? ""),
          ...initialDraft,
        },
  );
  const update = (fields: Partial<AutomationDraft>) =>
    setDraft((current) => ({ ...current, ...fields }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);
  const requestId = useRef<string | null>(null);
  // Set apart from the field, so its name doesn't take in the names of every bot in the list.
  const botFieldId = useId();
  const save = useAtomCommand(universalBotSaveAutomation, { reportFailure: false });
  const bot = bots.find((candidate) => candidate.id === draft.botId);
  const blocked = automationDraftProblem(draft);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (blocked || busy) return;
    setBusy(true);
    setProblem("");
    // A retry after a dropped connection reuses the id, so it can't make a second one.
    if (!task) requestId.current ??= randomUUID();
    const input: UniversalBotAutomationSaveInput = {
      botId: draft.botId,
      ...(task ? { id: task.id } : { requestId: requestId.current ?? randomUUID() }),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      enabled: task?.enabled ?? true,
      // An address stays as it is when editing, with any signature check a bot set up for it.
      schedule:
        draft.when === "webhook" && task?.schedule.type === "webhook"
          ? task.schedule
          : automationSchedule(draft),
      target: draft.target,
    };
    const result = await save({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "This automation couldn't be saved. Try again."));
      return;
    }
    if (!task && firstAutomation) {
      setSaved(true);
      return;
    }
    onClose();
  };

  if (saved) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Automation saved</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <StartAtLoginOffer
              intro={`${draft.title.trim()} runs while UniversalKi is running.`}
              onDone={onClose}
              onNothingToAsk={onClose}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-xl">
        <form className="contents" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{task ? "Edit automation" : "New automation"}</DialogTitle>
            <DialogDescription>
              Something a bot does by itself, while UniversalKi is running.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-4">
              <div className="space-y-1 text-sm">
                <label htmlFor={botFieldId} className="block font-medium">
                  Bot
                </label>
                <select
                  id={botFieldId}
                  className={fieldClass}
                  value={draft.botId}
                  disabled={task !== undefined}
                  onChange={(event) => update({ botId: event.target.value })}
                >
                  {bots.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Name</span>
                <input
                  autoFocus={!task}
                  className={fieldClass}
                  value={draft.title}
                  maxLength={120}
                  placeholder="Morning news"
                  onChange={(event) => update({ title: event.target.value })}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">What should it do?</span>
                <textarea
                  className={cn(fieldClass, "min-h-24")}
                  value={draft.prompt}
                  maxLength={100_000}
                  placeholder="Find today's main news and give me five short points."
                  onChange={(event) => update({ prompt: event.target.value })}
                />
              </label>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">When</legend>
                <div className="grid gap-1 sm:grid-cols-2">
                  {WHEN_OPTIONS.map((option) => (
                    <label
                      key={option.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-sm",
                        draft.when === option.id ? "border-ring bg-accent/40" : "border-border",
                      )}
                    >
                      <input
                        type="radio"
                        name="automation-when"
                        checked={draft.when === option.id}
                        onChange={() => update({ when: option.id })}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
                {draft.when === "daily" ? (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-sm">
                      At
                      <input
                        type="time"
                        className={cn(fieldClass, "w-36")}
                        value={draft.timeOfDay}
                        onChange={(event) => update({ timeOfDay: event.target.value })}
                      />
                    </label>
                    <div role="group" aria-label="Days" className="flex flex-wrap gap-1">
                      {WEEKDAY_NAMES.map((name, day) => {
                        const on = draft.weekdays.has(day);
                        return (
                          <button
                            key={name}
                            type="button"
                            aria-pressed={on}
                            className={cn(
                              "cursor-pointer rounded-md border px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring",
                              on ? "border-ring bg-accent" : "border-border text-muted-foreground",
                            )}
                            onClick={() => {
                              const next = new Set(draft.weekdays);
                              if (on) next.delete(day);
                              else next.add(day);
                              update({ weekdays: next.size === 7 ? ALL_WEEKDAYS : next });
                            }}
                          >
                            {name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                {draft.when === "interval" ? (
                  <div className="flex items-center gap-2 text-sm">
                    <span>Every</span>
                    <input
                      aria-label="How often"
                      inputMode="decimal"
                      className={cn(fieldClass, "w-24")}
                      value={draft.every}
                      onChange={(event) => update({ every: event.target.value })}
                    />
                    <select
                      aria-label="Unit"
                      className={cn(fieldClass, "w-32")}
                      value={draft.everyUnit}
                      onChange={(event) =>
                        update({ everyUnit: event.target.value === "hours" ? "hours" : "minutes" })
                      }
                    >
                      <option value="minutes">minutes</option>
                      <option value="hours">hours</option>
                    </select>
                  </div>
                ) : null}
                {draft.when === "once" ? (
                  <label className="flex items-center gap-2 text-sm">
                    At
                    <input
                      type="datetime-local"
                      className={cn(fieldClass, "w-60")}
                      value={draft.runAt}
                      onChange={(event) => update({ runAt: event.target.value })}
                    />
                  </label>
                ) : null}
                {draft.when === "webhook" ? (
                  <p className="text-sm text-muted-foreground">
                    It gets its own web address, shown after you save. Anything that calls it starts
                    this bot, and what it sends reaches the bot as text that could try to trick it.
                    Use {"{{body}}"} in the instructions above to include what was sent.
                  </p>
                ) : null}
              </fieldset>
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">Where it posts</legend>
                {(
                  [
                    { id: "new-thread", label: "A new thread each time" },
                    { id: "main-chat", label: "The main chat" },
                    ...(task?.threadId
                      ? [{ id: "keep", label: "The thread it was set up in" } as const]
                      : []),
                  ] satisfies ReadonlyArray<{ id: AutomationTarget; label: string }>
                ).map((option) => (
                  <label key={option.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="automation-target"
                      checked={draft.target === option.id}
                      onChange={() => update({ target: option.id })}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
              {problem ? (
                <p role="alert" className="text-sm text-destructive">
                  {problem}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          {/* Outside the scrolling part, so it can't be scrolled out of view above the button. */}
          {bot ? (
            <div className="border-t px-6 py-3">
              <PermissionNote bot={bot} />
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || blocked !== null}>
              {task ? "Save" : "Create automation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
