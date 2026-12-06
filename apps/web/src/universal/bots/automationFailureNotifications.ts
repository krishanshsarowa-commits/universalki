import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { getClientSettings } from "../../hooks/useSettings";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { hasDesktopNotifications } from "../../threadNotifications";
import { universalListOnce } from "../state";
import { botAutomations } from "./automationModel";

const lastRunKey = (task: ScheduledTask) => `${task.lastRunAt ?? ""}:${task.lastRunStatus}`;

/**
 * A run that started is watched through its thread. One that couldn't start has no thread, and with
 * the window closed nobody would ever find out, so these say so themselves.
 */
export function startAutomationFailureNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let stopTasks = () => {};

  const notify = async (environmentId: EnvironmentId, task: ScheduledTask) => {
    const mode = getClientSettings().botNotificationMode;
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    const botId = botIdOfProject(task.projectId);
    const bots = await runAtomCommand(
      registry,
      universalListOnce,
      { environmentId, input: { kind: "bot", limit: 200 } },
      { label: "universal:bots-for-notification", reportFailure: false, reportDefect: false },
    );
    const bot = bots._tag === "Success" ? bots.value.find((record) => record.id === botId) : null;
    if (bot?.data["notificationsEnabled"] === false) return;
    const notification = new Notification(
      `${bot?.title ?? "Your bot"}'s automation couldn't start`,
      {
        body: task.title,
        tag: `automation-failed:${task.id}`,
        silent: true,
      },
    );
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      void router.navigate({ to: "/bots/automations" });
    });
  };

  const watch = (environmentId: EnvironmentId | null) => {
    stopTasks();
    stopTasks = () => {};
    if (environmentId === null) return;
    // The first list is only what happened before this session started.
    let known: Map<string, string> | null = null;
    stopTasks = registry.subscribe(
      serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
      (result) => {
        const tasks = AsyncResult.getOrElse(result, () => null)?.tasks;
        if (!tasks) return;
        const automations = botAutomations(tasks);
        const previous = known;
        known = new Map(automations.map((task) => [String(task.id), lastRunKey(task)]));
        if (previous === null) return;
        for (const task of automations) {
          if (task.lastRunStatus !== "failed") continue;
          if (previous.get(task.id) === lastRunKey(task)) continue;
          void notify(environmentId, task).catch(() => undefined);
        }
      },
      { immediate: true },
    );
  };

  const stopPrimary = registry.subscribe(primaryEnvironmentIdAtom, watch, { immediate: true });
  return () => {
    stopPrimary();
    stopTasks();
  };
}
