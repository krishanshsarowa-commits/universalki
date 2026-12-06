import type { UniversalInboxItem, UniversalInboxSection } from "@t3tools/contracts";

export const INBOX_SECTIONS: ReadonlyArray<{
  readonly section: UniversalInboxSection;
  readonly title: string;
  readonly empty: string;
}> = [
  { section: "needs-you", title: "Needs you", empty: "Nothing is waiting for you." },
  { section: "problem", title: "Problems", empty: "Nothing has gone wrong." },
  { section: "done", title: "Done", empty: "Finished work from the last 30 days will show here." },
];

/** Items of one section, newest first, as the server sent them. */
export const inboxSection = (
  items: ReadonlyArray<UniversalInboxItem>,
  section: UniversalInboxSection,
): ReadonlyArray<UniversalInboxItem> => items.filter((item) => item.section === section);

/** What the sidebar counts: everything waiting for an answer. */
export const needsYouCount = (items: ReadonlyArray<UniversalInboxItem>): number =>
  items.filter((item) => item.section === "needs-you").length;

export const unseenCount = (items: ReadonlyArray<UniversalInboxItem>): number =>
  items.filter((item) => !item.seen).length;

export function silentFor(silentSince: number, nowMs: number): string {
  const minutes = Math.max(1, Math.floor((nowMs - silentSince) / 60_000));
  if (minutes < 60) return `Silent for ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `Silent for ${hours} h ${minutes % 60} min`;
}

export function inboxAgo(at: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Where "Open" goes for an item. */
export type InboxTarget =
  | { readonly to: "thread"; readonly threadId: string }
  | { readonly to: "channel"; readonly channelId: string }
  | { readonly to: "automations" }
  | null;

export function inboxTarget(item: UniversalInboxItem): InboxTarget {
  if (item.kind === "automation-failed") return { to: "automations" };
  if (item.kind === "channel" || item.kind === "channel-paused") {
    return item.channelId ? { to: "channel", channelId: item.channelId } : null;
  }
  // A bot asking from its channel working thread is answered where the channel shows its cards.
  if (item.channelId && item.kind === "app-request")
    return { to: "channel", channelId: item.channelId };
  return item.threadId ? { to: "thread", threadId: item.threadId } : null;
}
