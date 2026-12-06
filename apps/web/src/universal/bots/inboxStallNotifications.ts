import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, UniversalInboxItem } from "@t3tools/contracts";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { getClientSettings } from "../../hooks/useSettings";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { hasDesktopNotifications } from "../../threadNotifications";
import { universalInboxLive, universalListOnce } from "../state";

/**
 * A bot that went silent mid-work shows as working forever, so the server's watchdog puts it in the
 * Inbox and this says so on the desktop, once per stalled run, when it's found.
 */
export function startInboxStallNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let stopInbox = () => {};

  const notify = async (environmentId: EnvironmentId, item: UniversalInboxItem) => {
    const mode = getClientSettings().botNotificationMode;
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    const bots = await runAtomCommand(
      registry,
      universalListOnce,
      { environmentId, input: { kind: "bot", limit: 200 } },
      { label: "universal:bots-for-notification", reportFailure: false, reportDefect: false },
    );
    const bot =
      bots._tag === "Success" ? bots.value.find((record) => record.id === item.botId) : undefined;
    if (bot?.data["notificationsEnabled"] === false) return;
    const notification = new Notification(`${bot?.title ?? "Your bot"} seems stuck`, {
      body: item.retried
        ? "It went silent, so its automation was stopped and started again."
        : "It went silent while working. Open the Inbox to stop it or look.",
      tag: item.key,
      silent: true,
    });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      void router.navigate({ to: "/bots/inbox" });
    });
  };

  const watch = (environmentId: EnvironmentId | null) => {
    stopInbox();
    stopInbox = () => {};
    if (environmentId === null) return;
    const told = new Set<string>();
    // Stalls already listed when the window starts were told about when they happened: the watchdog
    // runs in the app's server, so none can appear while the app is closed. A retried stall stays
    // listed for 30 days, and mustn't come back as a notification at every start.
    let first = true;
    stopInbox = registry.subscribe(
      universalInboxLive({ environmentId, input: {} }),
      (result) => {
        const items = AsyncResult.getOrElse(result, () => null)?.items;
        if (!items) return;
        const quiet = first;
        first = false;
        for (const item of items) {
          if (item.kind !== "stalled" || item.seen || told.has(item.key)) continue;
          told.add(item.key);
          if (!quiet) void notify(environmentId, item).catch(() => undefined);
        }
      },
      { immediate: true },
    );
  };

  const stopPrimary = registry.subscribe(primaryEnvironmentIdAtom, watch, { immediate: true });
  return () => {
    stopPrimary();
    stopInbox();
  };
}
