import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, UniversalAppRequest } from "@t3tools/contracts";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { toastManager } from "../../components/ui/toast";
import { getClientSettings } from "../../hooks/useSettings";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../../threadNotifications";
import { universalAppRequestsLive } from "../state";
import { appRequestTitle, newAppRequests } from "./appRequestModel";

/** Tells the person when a bot is waiting for them before sending or changing something in an app. */
export function startAppRequestNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let stopRequests = () => {};
  /**
   * Requests not announced because their card was in front of the person. If the window then hides
   * while one still waits, it is announced then, so one that arrives just as the window closes isn't
   * missed.
   */
  const seenOnScreen = new Map<
    string,
    { environmentId: EnvironmentId; request: UniversalAppRequest }
  >();

  const open = (environmentId: EnvironmentId, request: UniversalAppRequest) =>
    request.channelId
      ? router.navigate({
          to: "/bots/channels/$channelId",
          params: { channelId: request.channelId },
        })
      : router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: request.threadId },
        });

  const notify = (environmentId: EnvironmentId, request: UniversalAppRequest) => {
    const mode = getClientSettings().botNotificationMode;
    if (mode === "off") return;
    const title = appRequestTitle(request);
    const body = "Approve or decline it in UniversalKi.";
    const focused = document.visibilityState === "visible" && document.hasFocus();
    const params = (router.state.matches.at(-1)?.params ?? {}) as {
      threadId?: string;
      channelId?: string;
    };
    const here = request.channelId
      ? params.channelId === request.channelId
      : params.threadId === request.threadId;
    // The card is already in front of them.
    if (focused && here) {
      seenOnScreen.set(request.id, { environmentId, request });
      return;
    }
    seenOnScreen.delete(request.id);
    if (hasNotificationSound(mode)) {
      void playNotificationSound("input", () =>
        hasNotificationSound(getClientSettings().botNotificationMode),
      );
    }
    if (focused) {
      if (!getClientSettings().inAppNotificationsEnabled) return;
      const toastId = toastManager.add({
        type: "warning",
        title,
        description: body,
        data: { hideCopyButton: true },
        actionProps: {
          children: "Open",
          onClick: () => {
            toastManager.close(toastId);
            void open(environmentId, request);
          },
        },
      });
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    const notification = new Notification(title, {
      body,
      tag: `app-request:${request.id}`,
      silent: true,
    });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      void open(environmentId, request);
    });
  };

  const watch = (environmentId: EnvironmentId | null) => {
    stopRequests();
    stopRequests = () => {};
    if (environmentId === null) return;
    let known: ReadonlySet<string> = new Set();
    stopRequests = registry.subscribe(
      universalAppRequestsLive({ environmentId, input: {} }),
      (result) => {
        const requests = AsyncResult.getOrElse(result, () => null)?.requests;
        if (!requests) return;
        const { fresh, ids } = newAppRequests(known, requests);
        known = ids;
        for (const id of seenOnScreen.keys()) if (!ids.has(id)) seenOnScreen.delete(id);
        for (const request of fresh) {
          try {
            notify(environmentId, request);
          } catch {
            // Some browsers expose Notification but reject desktop presentation.
          }
        }
      },
      { immediate: true },
    );
  };

  const announceSeenOnScreen = () => {
    const waiting = [...seenOnScreen.values()];
    seenOnScreen.clear();
    for (const { environmentId, request } of waiting) {
      try {
        notify(environmentId, request);
      } catch {
        // As above.
      }
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") announceSeenOnScreen();
  };
  document.addEventListener("visibilitychange", onVisibility);

  const stopPrimary = registry.subscribe(primaryEnvironmentIdAtom, watch, { immediate: true });
  return () => {
    stopPrimary();
    stopRequests();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
