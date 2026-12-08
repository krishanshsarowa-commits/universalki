import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import { AsyncResult } from "effect/reactivity";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { resolveSidebarThreadStatus } from "../../components/Sidebar.logic";
import { ScheduledRelativeLabel } from "../../components/settings/ScheduledRelativeLabel";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { useVisibleThreadShells } from "../../state/entities";
import { useEnvironmentHttpBaseUrl } from "../../state/environments";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { AutomationDialog } from "./AutomationDialog";
import {
  automationLatestThread,
  automationWhenLabel,
  botAutomations,
  lastRunAgo,
} from "./automationModel";
import { BotAvatar } from "./BotAvatar";
import type { Bot } from "./botModel";
import { BotsPageShell } from "./BotsPage";
import { failureMessage } from "./failureMessage";
import { useBots } from "./useBots";

type Shell = ReturnType<typeof useVisibleThreadShells>[number];

function lastRunWords(task: ScheduledTask, thread: Shell | undefined): string | null {
  if (task.lastRunStatus === "running") return "Starting";
  if (task.lastRunStatus === "failed") return "Couldn't start";
  if (!thread) return null;
  const status = resolveSidebarThreadStatus(thread);
  if (status === "approval" || status === "input") return "Needs you";
  if (status === "working") return "Working";
  if (thread.latestRun?.status === "failed") return "Failed";
  if (thread.latestRun?.status === "completed") return "Finished";
  return null;
}

function WebhookAddress({
  environmentId,
  task,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask;
}) {
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  if (!task.webhook) return null;
  const { address, copyable } = webhookAddress(task.webhook, httpBaseUrl);
  return (
    <div className="mt-1 flex items-center gap-2">
      <code className="min-w-0 rounded bg-muted px-1.5 py-0.5 text-xs break-all">{address}</code>
      {copyable ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(address).then(
              () => toastManager.add({ type: "success", title: "Address copied." }),
              () => toastManager.add({ type: "error", title: "The address couldn't be copied." }),
            );
          }}
        >
          Copy
        </Button>
      ) : null}
    </div>
  );
}

function AutomationRow({
  environmentId,
  task,
  bot,
  threads,
  nowMs,
  onEdit,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask;
  bot: Bot | undefined;
  threads: ReadonlyArray<Shell>;
  nowMs: number;
  onEdit: () => void;
}) {
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const rotate = useAtomCommand(serverEnvironment.rotateScheduledTaskWebhookToken, {
    reportFailure: false,
  });
  const [confirming, setConfirming] = useState(false);
  const report = (cause: Parameters<typeof failureMessage>[0], title: string) => {
    toastManager.add({ type: "error", title: failureMessage(cause, title) });
  };
  const latest = automationLatestThread(task, threads);
  const lastRun = lastRunWords(task, latest);
  const name = bot?.name ?? "A deleted bot";

  if (confirming) {
    return (
      <li className="rounded-lg border p-3" role="group" aria-label={`Delete ${task.title}`}>
        <p className="mb-2 text-sm">
          Delete “{task.title}”? It stops at once. Threads it already made stay.
        </p>
        <div className="flex gap-2">
          <Button
            size="xs"
            variant="destructive"
            onClick={() => {
              void remove({ environmentId, input: { id: task.id } }).then((result) => {
                if (result._tag === "Failure") {
                  report(result.cause, "This automation couldn't be deleted. Try again.");
                }
              });
            }}
          >
            Delete
          </Button>
          <Button size="xs" variant="outline" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="flex items-start gap-3 rounded-lg border p-3" aria-label={task.title}>
      {bot ? <BotAvatar avatar={bot.avatar} size={36} className="shrink-0" /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h2 className="truncate text-sm font-medium">{task.title}</h2>
          {task.createdBy === "agent" ? (
            <span className="shrink-0 rounded bg-muted px-1.5 text-xs text-muted-foreground">
              Set up by {name}
            </span>
          ) : null}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {name} · {automationWhenLabel(task.schedule)}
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
          {task.lastRunAt ? (
            <>
              {` · Last run ${lastRunAgo(task.lastRunAt, nowMs)}`}
              {lastRun ? `, ${lastRun.toLowerCase()}` : ""}
            </>
          ) : null}
        </p>
        {task.lastRunStatus === "failed" && task.lastRunError ? (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {/* The technical detail is for the log. What helps here is what to do about it. */}
            The last run couldn't start. Check that {name}'s model is still connected, then try Run
            now.
          </p>
        ) : null}
        {task.schedule.type === "webhook" ? (
          <WebhookAddress environmentId={environmentId} task={task} />
        ) : null}
      </div>
      <Switch
        aria-label={`${task.title} is on`}
        checked={task.enabled}
        onCheckedChange={(enabled) => {
          void toggle({ environmentId, input: { id: task.id, enabled } }).then((result) => {
            if (result._tag === "Failure") {
              report(result.cause, "This automation couldn't be changed. Try again.");
            }
          });
        }}
      />
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Actions for ${task.title}`}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            />
          }
        >
          <EllipsisIcon className="size-4" aria-hidden />
        </MenuTrigger>
        <MenuPopup side="bottom" align="end">
          {task.schedule.type === "webhook" ? null : (
            <MenuItem
              onClick={() => {
                void runNow({ environmentId, input: { id: task.id } }).then((result) => {
                  if (result._tag === "Failure") {
                    report(result.cause, "This automation couldn't start. Try again.");
                  }
                });
              }}
            >
              Run now
            </MenuItem>
          )}
          {latest ? (
            <MenuItem
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId: latest.id }}
                />
              }
            >
              Open latest run
            </MenuItem>
          ) : null}
          {bot ? <MenuItem onClick={onEdit}>Edit</MenuItem> : null}
          {task.schedule.type === "webhook" ? (
            <MenuItem
              onClick={() => {
                void rotate({ environmentId, input: { id: task.id } }).then((result) => {
                  if (result._tag === "Failure") {
                    report(result.cause, "The address couldn't be changed. Try again.");
                  } else {
                    toastManager.add({
                      type: "success",
                      title: "Address changed. The old one no longer works.",
                    });
                  }
                });
              }}
            >
              Change address
            </MenuItem>
          ) : null}
          <MenuItem variant="destructive" onClick={() => setConfirming(true)}>
            Delete
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}

function AutomationsList({ environmentId }: { environmentId: EnvironmentId }) {
  const { bots, loaded } = useBots(environmentId);
  const threads = useVisibleThreadShells();
  const live = useAtomValue(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
  const tasks = botAutomations(AsyncResult.getOrElse(live, () => null)?.tasks ?? []);
  const [dialog, setDialog] = useState<{ readonly task?: ScheduledTask } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps "Last run 5m ago" true while the page stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // A row can change just after the last tick, and its run began after that tick.
  const clock = Math.max(
    nowMs,
    ...tasks.flatMap((task) => (task.lastRunAt ? [Date.parse(task.lastRunAt)] : [])),
  );
  return (
    <>
      <header className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 data-universal-heading className="text-2xl font-semibold tracking-tight">
            Automations
          </h1>
          <p className="text-sm text-muted-foreground">
            Work your bots do by themselves, while UniversalKi is running.
          </p>
        </div>
        <Button disabled={bots.length === 0} onClick={() => setDialog({})}>
          <PlusIcon className="size-4" aria-hidden />
          New automation
        </Button>
      </header>
      {tasks.length > 0 ? (
        <ul aria-label="Automations" className="space-y-2">
          {tasks.map((task) => (
            <AutomationRow
              key={task.id}
              environmentId={environmentId}
              task={task}
              bot={bots.find((bot) => bot.id === botIdOfProject(task.projectId))}
              threads={threads}
              nowMs={clock}
              onEdit={() => setDialog({ task })}
            />
          ))}
        </ul>
      ) : (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <p className="font-medium text-foreground">No automations yet</p>
          <p className="mt-1">
            {!loaded || bots.length > 0
              ? "Make one here, or just ask a bot: “Every morning at 9, tell me the news.”"
              : "Make a bot first, then come back."}
          </p>
        </div>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        Nothing runs while UniversalKi isn't running, so turn on Start at login if you rely on
        these. A daily run missed by up to 12 hours runs once when it next starts. Web addresses
        work from this computer only.
      </p>
      {dialog ? (
        <AutomationDialog
          environmentId={environmentId}
          bots={bots}
          task={dialog.task}
          firstAutomation={!tasks.some((candidate) => candidate.enabled)}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  );
}

export function AutomationsPage() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <BotsPageShell label="Automations" reading>
      {environmentId ? (
        <AutomationsList environmentId={environmentId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </BotsPageShell>
  );
}
