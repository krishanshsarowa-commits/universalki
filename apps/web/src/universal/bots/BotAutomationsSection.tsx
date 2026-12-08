import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { ScheduledRelativeLabel } from "../../components/settings/ScheduledRelativeLabel";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { AutomationDialog } from "./AutomationDialog";
import { automationWhenLabel, lastRunAgo, type AutomationDraft } from "./automationModel";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";

export type AutomationPrefill = Partial<Pick<AutomationDraft, "title" | "prompt">>;

/** A bot's own automations inside Bot settings, with toggle, Run now, Edit, Delete, and New. */
export function BotAutomationsSection({
  environmentId,
  bot,
  allBots,
  prefill,
  onClearPrefill,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  allBots: ReadonlyArray<Bot>;
  /** Non-null when the user clicked "New automation" on one of this bot's skills. */
  prefill: AutomationPrefill | null;
  onClearPrefill: () => void;
}) {
  const atom = serverEnvironment.scheduledTasksLive({ environmentId, input: {} });
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ScheduledTask | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [nowMs] = useState(() => Date.now());

  const tasks = (AsyncResult.getOrElse(result, () => null)?.tasks ?? []).filter(
    (task) => botIdOfProject(task.projectId) === bot.id,
  );
  const allBotTaskCount = (AsyncResult.getOrElse(result, () => null)?.tasks ?? []).filter(
    (task) => botIdOfProject(task.projectId) !== undefined,
  ).length;
  const loaded = AsyncResult.isSuccess(result);
  const failed = AsyncResult.isFailure(result);

  const report = (cause: Parameters<typeof failureMessage>[0], fallback: string) => {
    toastManager.add({ type: "error", title: failureMessage(cause, fallback) });
  };

  const botsForDialog = allBots.some((candidate) => candidate.id === bot.id)
    ? allBots
    : [bot, ...allBots];

  return (
    <section className="space-y-2" aria-label="Automations">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Automations</h3>
        <Button type="button" size="xs" variant="outline" onClick={() => setCreating(true)}>
          New automation
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Scheduled jobs for {bot.name}. They run while UniversalKi is open.
      </p>
      {failed ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <span>This bot's automations couldn't be loaded.</span>
          <Button type="button" size="xs" variant="outline" onClick={() => retry()}>
            Try again
          </Button>
        </div>
      ) : !loaded ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading automations…
        </p>
      ) : tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No automations for {bot.name} yet.</p>
      ) : (
        <ul aria-label={`${bot.name}'s automations`} className="space-y-1.5">
          {tasks.map((task) =>
            deletingId === task.id ? (
              <li
                key={task.id}
                role="group"
                aria-label={`Delete ${task.title}`}
                className="rounded-lg bg-accent/60 p-2 text-sm"
              >
                <p className="mb-2">
                  Delete "{task.title}"? It stops at once. Threads it already made stay.
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    onClick={() => {
                      void remove({ environmentId, input: { id: task.id } }).then((res) => {
                        setDeletingId(null);
                        if (res._tag === "Failure") {
                          report(res.cause, "This automation couldn't be deleted. Try again.");
                        }
                      });
                    }}
                  >
                    Delete
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setDeletingId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </li>
            ) : (
              <li
                key={task.id}
                aria-label={task.title}
                className="space-y-1.5 rounded-lg border p-2.5 text-sm"
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{task.title}</div>
                    <p className="text-xs text-muted-foreground">
                      {automationWhenLabel(task.schedule)}
                      {` · ${task.runCount} ${task.runCount === 1 ? "run" : "runs"}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {!task.enabled ? (
                        "Paused"
                      ) : task.nextRunAt ? (
                        <>
                          Next run <ScheduledRelativeLabel value={task.nextRunAt} />
                        </>
                      ) : task.schedule.type === "once" && task.lastRunAt ? (
                        "Done"
                      ) : task.schedule.type === "webhook" ? (
                        "Waiting to be called"
                      ) : (
                        "Not scheduled"
                      )}
                      {task.lastRunAt ? ` · Last run ${lastRunAgo(task.lastRunAt, nowMs)}` : ""}
                    </p>
                  </div>
                  <Switch
                    aria-label={`${task.title} is on`}
                    checked={task.enabled}
                    onCheckedChange={(enabled) => {
                      void toggle({ environmentId, input: { id: task.id, enabled } }).then(
                        (res) => {
                          if (res._tag === "Failure") {
                            report(res.cause, "This automation couldn't be changed. Try again.");
                          }
                        },
                      );
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {task.schedule.type === "webhook" ? null : (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void runNow({ environmentId, input: { id: task.id } }).then((res) => {
                          if (res._tag === "Failure") {
                            report(res.cause, "This automation couldn't start. Try again.");
                          }
                        });
                      }}
                    >
                      Run now
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setEditing(task)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setDeletingId(task.id)}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      {creating || prefill !== null ? (
        <AutomationDialog
          key={prefill?.title ?? "new"}
          environmentId={environmentId}
          bots={botsForDialog}
          initialBotId={bot.id}
          {...(prefill ? { initialDraft: prefill } : {})}
          firstAutomation={allBotTaskCount === 0}
          onClose={() => {
            setCreating(false);
            onClearPrefill();
          }}
        />
      ) : null}
      {editing ? (
        <AutomationDialog
          key={editing.id}
          environmentId={environmentId}
          bots={botsForDialog}
          task={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}
