import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { AppRegistry, AppState } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { threadEnvironment } from "../../state/threads";
import { workspaceConnections } from "../../state/workspace";
import type { WaitingItem } from "../waiting/waitingModel";
import {
  refreshBriefOffer,
  setAsideSkillOffer,
  universalAppsDecide,
  universalBriefDecide,
  universalChannelContinue,
  waitingItemsAtom,
} from "../waiting/waitingState";
import { alertChanges, alertFor, statusLine } from "./alertsModel";
import { appScheme, backgroundModule, STAY_CONNECTED_TASK } from "./backgroundModule";

// With "Keep UniversalKi connected" on, the native service runs this file's headless task, which
// keeps the app's JavaScript (and so its connection to the PC) running with the app closed. While
// it runs, every new decision in Waiting becomes an alert, and the alerts' buttons decide here,
// through the same commands as the Waiting cards.

const DONE_SHOWN_MS = 7_000;
const WAIT_FOR_ITEM_MS = 15_000;

interface Note {
  readonly title: string;
  readonly text: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Carries out one button press, and says what it did; null when the PC didn't get it. */
async function decide(item: WaitingItem, button: string): Promise<Note | null> {
  const options = { label: "alert decision", reportFailure: false, reportDefect: true };
  const environmentId = item.environmentId;
  const subject = item.where && !item.where.startsWith("in ") ? item.where : item.who;
  const action = item.action;
  const ok = (result: { readonly _tag: string }) => result._tag === "Success";
  switch (action.kind) {
    case "approval": {
      const accept = button === "approve";
      const result = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.respondToApproval,
        {
          environmentId,
          input: {
            threadId: ThreadId.make(action.threadId),
            requestId: RuntimeRequestId.make(action.requestId),
            decision: accept ? "accept" : "decline",
          },
        },
        options,
      );
      if (!ok(result)) return null;
      return accept
        ? { title: "Approved.", text: `${subject} carries on.` }
        : { title: "Refused.", text: `${subject} won't go ahead with it.` };
    }
    case "app-send": {
      const approve = button === "approve";
      const result = await runAtomCommand(
        appAtomRegistry,
        universalAppsDecide,
        { environmentId, input: { id: action.requestId, approve } },
        options,
      );
      if (!ok(result)) return null;
      return approve
        ? {
            title: action.sends ? "Sent." : "Approved.",
            text: `${action.botName} ${action.sends ? "sends it" : "makes the change"} now.`,
          }
        : {
            title: "Declined.",
            text: `${action.botName} won't ${action.sends ? "send it" : "make the change"}.`,
          };
    }
    case "channel-paused": {
      const result = await runAtomCommand(
        appAtomRegistry,
        universalChannelContinue,
        { environmentId, input: { id: action.channelId } },
        options,
      );
      return ok(result) ? { title: "Carrying on.", text: `The bots in ${item.who} go on.` } : null;
    }
    case "brief": {
      const accept = button === "brief-on";
      const result = await runAtomCommand(
        appAtomRegistry,
        universalBriefDecide,
        { environmentId, input: { accept } },
        options,
      );
      if (!ok(result)) return null;
      refreshBriefOffer(environmentId);
      return accept
        ? {
            title: "Switched on.",
            text: `${action.botName} writes it at 08:00 each day while UniversalKi is running.`,
          }
        : { title: "No brief.", text: "You won't be asked again." };
    }
    case "skill":
      setAsideSkillOffer(action.offerKey);
      return { title: "Set aside.", text: "This offer won't show on this phone again." };
    case "open":
      return null;
  }
}

let stopWatching: (() => void) | null = null;

/** Starts turning Waiting into alerts. Safe to call more than once. */
export function startAlerts(): void {
  const native = backgroundModule;
  if (native === null || stopWatching !== null) return;
  const scheme = appScheme();
  let seen: ReadonlySet<string> = new Set();
  let items: ReadonlyArray<WaitingItem> = [];
  // A decision made from an alert leaves Waiting at once; its note stays until this time.
  const noteUntil = new Map<string, number>();

  const updateStatus = () => {
    const pcs = appAtomRegistry
      .get(workspaceConnections.environmentsAtom)
      .filter((environment) => environment.isEnabled)
      .map((environment) => ({
        label: environment.environmentLabel,
        connected: environment.connectionState === "connected",
      }));
    const line = statusLine(pcs, items.length);
    native.updateStatus(line.title, line.text);
  };

  const refresh = () => {
    items = appAtomRegistry.get(waitingItemsAtom);
    const changes = alertChanges({ seen, items, appOnScreen: AppState.currentState === "active" });
    const now = Date.now();
    for (const key of changes.cancel) {
      if ((noteUntil.get(key) ?? 0) <= now) native.cancelAlert(key);
    }
    for (const item of changes.show) {
      const alert = alertFor(item, scheme);
      native.showAlert(
        alert.key,
        alert.title,
        alert.text,
        alert.sub,
        alert.buttons,
        alert.link,
        alert.at,
      );
    }
    seen = changes.seen;
    updateStatus();
  };

  const findItem = async (key: string): Promise<WaitingItem | undefined> => {
    // After a restart the list fills in a moment after the button press arrives.
    for (let waited = 0; waited <= WAIT_FOR_ITEM_MS; waited += 500) {
      const item = appAtomRegistry.get(waitingItemsAtom).find((entry) => entry.key === key);
      if (item) return item;
      await sleep(500);
    }
    return undefined;
  };

  const answer = async (key: string, button: string) => {
    const item = await findItem(key);
    if (!item) {
      native.showDone(key, "Already decided", "It isn't waiting any more.");
      return;
    }
    const note = await decide(item, button);
    if (note) {
      noteUntil.set(key, Date.now() + DONE_SHOWN_MS);
      native.showDone(key, note.title, note.text);
      return;
    }
    // Still waiting: put the alert back, saying the answer didn't arrive.
    const alert = alertFor(item, scheme);
    native.showAlert(
      alert.key,
      alert.title,
      alert.text,
      "Your PC didn't get that answer. Try again.",
      alert.buttons,
      alert.link,
      alert.at,
    );
  };

  const unsubscribeItems = appAtomRegistry.subscribe(waitingItemsAtom, refresh);
  const unsubscribeConnections = appAtomRegistry.subscribe(
    workspaceConnections.environmentsAtom,
    updateStatus,
  );
  const actions = native.addListener("onAlertAction", ({ key, action }) => {
    void answer(key, action);
  });
  for (const pending of native.takePendingActions()) void answer(pending.key, pending.action);
  refresh();

  stopWatching = () => {
    unsubscribeItems();
    unsubscribeConnections();
    actions.remove();
    stopWatching = null;
  };
}

let finishTask: (() => void) | null = null;

/**
 * The task the native service runs. It never finishes on its own: finishing it is how the switch
 * turns the background connection off.
 */
export function registerAlertsTask(): void {
  if (backgroundModule === null) return;
  AppRegistry.registerHeadlessTask(
    STAY_CONNECTED_TASK,
    () => () =>
      new Promise<void>((resolve) => {
        startAlerts();
        finishTask = resolve;
      }),
  );
}

/** "Keep UniversalKi connected" on: the service starts, and its task starts the alerts. */
export function turnAlertsOn(): void {
  backgroundModule?.setEnabled(true);
}

/** Off: no more alerts, the task ends and the service stops. */
export function turnAlertsOff(): void {
  stopWatching?.();
  finishTask?.();
  finishTask = null;
  backgroundModule?.setEnabled(false);
}
