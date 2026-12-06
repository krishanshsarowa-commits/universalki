import type { WaitingItem, WaitingTarget } from "../waiting/waitingModel";

// What UniversalKi's alerts say when the app is closed: one per decision in Waiting, with the
// card's own words and buttons. Nothing here touches Android; alertsRuntime.ts posts them.

export interface AlertButtonSpec {
  readonly id: string;
  readonly label: string;
  /** Saying yes (send, approve, carry on, switch on) asks for the unlock; saying no doesn't. */
  readonly needsUnlock: boolean;
}

export interface AlertSpec {
  readonly key: string;
  /** Shown on the lock screen too. */
  readonly title: string;
  /** Shown once the phone is unlocked. */
  readonly text: string;
  readonly sub: string | null;
  readonly buttons: ReadonlyArray<AlertButtonSpec>;
  /** Where tapping the alert goes; null opens the app. */
  readonly link: string | null;
  readonly at: number;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const OPEN: AlertButtonSpec = { id: "open", label: "Open", needsUnlock: false };

/** "Scout wants to send with Gmail", "phone-test-project wants to run a command". */
export function alertTitle(item: WaitingItem): string {
  if (item.action.kind === "brief") return item.what;
  // "A helper wants to …" already says who; the project says where.
  if (item.what.startsWith("A helper")) return `${item.who}: ${lowerFirst(item.what)}`;
  return `${item.who} ${lowerFirst(item.what)}`;
}

function detailText(item: WaitingItem): string {
  const detail = item.detail;
  if (detail === null) return item.where ?? "";
  switch (detail.kind) {
    case "rows":
      return detail.rows.map(([label, value]) => `${label}: ${value}`).join(" · ");
    default:
      return detail.text;
  }
}

/** A conversation or channel as one of the app's own links. */
export function targetLink(
  scheme: string,
  environmentId: string,
  target: WaitingTarget | null,
): string | null {
  if (target === null) return null;
  const environment = encodeURIComponent(environmentId);
  return target.kind === "thread"
    ? `${scheme}://threads/${environment}/${encodeURIComponent(target.threadId)}`
    : `${scheme}://bots/${environment}/channels/${encodeURIComponent(target.channelId)}`;
}

/** The buttons an alert carries: the Waiting card's, with Open where there's a conversation. */
export function alertButtons(item: WaitingItem): ReadonlyArray<AlertButtonSpec> {
  const open = item.open ? [OPEN] : [];
  const action = item.action;
  switch (action.kind) {
    case "approval":
      return [
        { id: "approve", label: "Approve", needsUnlock: true },
        { id: "refuse", label: "Refuse", needsUnlock: false },
        ...open,
      ];
    case "app-send":
      return [
        { id: "approve", label: action.sends ? "Send" : "Approve", needsUnlock: true },
        { id: "decline", label: "Decline", needsUnlock: false },
        ...open,
      ];
    case "channel-paused":
      return [{ id: "carry-on", label: "Let them carry on", needsUnlock: true }, ...open];
    case "brief":
      return [
        { id: "brief-on", label: "Switch on", needsUnlock: true },
        { id: "brief-off", label: "No thanks", needsUnlock: false },
      ];
    case "skill":
      return [{ id: "not-now", label: "Not now", needsUnlock: false }, ...open];
    case "open":
      return [{ id: "open", label: action.label, needsUnlock: false }];
  }
}

export function alertFor(item: WaitingItem, scheme: string): AlertSpec {
  const text = detailText(item);
  return {
    key: item.key,
    title: alertTitle(item),
    text,
    sub: item.detail !== null && item.where && item.where !== text ? item.where : null,
    buttons: alertButtons(item),
    link: targetLink(scheme, item.environmentId, item.open),
    at: item.at,
  };
}

/**
 * Which alerts to post and which to take away. A decision gets one alert, the first time it's
 * seen while the app isn't on screen; one that appears while you're looking at the app is seen
 * already. An alert goes when its decision has been made anywhere.
 */
export function alertChanges(input: {
  readonly seen: ReadonlySet<string>;
  readonly items: ReadonlyArray<WaitingItem>;
  readonly appOnScreen: boolean;
}): {
  readonly show: ReadonlyArray<WaitingItem>;
  readonly cancel: ReadonlyArray<string>;
  readonly seen: ReadonlySet<string>;
} {
  const current = new Set(input.items.map((item) => item.key));
  return {
    show: input.appOnScreen ? [] : input.items.filter((item) => !input.seen.has(item.key)),
    cancel: [...input.seen].filter((key) => !current.has(key)),
    seen: current,
  };
}

/** A paired PC as the permanent notification needs it. */
export interface StatusPc {
  readonly label: string;
  readonly connected: boolean;
}

const waitingWords = (count: number) =>
  count === 0
    ? "Nothing waiting"
    : count === 1
      ? "1 decision waiting"
      : `${count} decisions waiting`;

/** The quiet notification shown while UniversalKi stays connected. */
export function statusLine(
  pcs: ReadonlyArray<StatusPc>,
  waiting: number,
): { readonly title: string; readonly text: string } {
  if (pcs.length === 0) return { title: "UniversalKi", text: "No PC paired yet" };
  const connected = pcs.filter((pc) => pc.connected);
  const away = pcs.filter((pc) => !pc.connected);
  if (connected.length === 0) {
    return {
      title: away.length === 1 ? `Can't reach ${away[0]!.label}` : "Can't reach your PCs",
      text: "Trying again. Alerts resume when the PC answers, at home or over Tailscale.",
    };
  }
  const title =
    connected.length === 1
      ? `Connected to ${connected[0]!.label}`
      : `Connected to ${connected.length} PCs`;
  const missing = away.length > 0 ? ` · can't reach ${away.map((pc) => pc.label).join(", ")}` : "";
  return { title, text: `${waitingWords(waiting)}${missing}` };
}
