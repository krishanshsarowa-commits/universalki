import { ThreadId, type UniversalInboxItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  inboxAgo,
  inboxSection,
  inboxTarget,
  needsYouCount,
  silentFor,
  unseenCount,
} from "./inboxModel";

const item = (overrides: Partial<UniversalInboxItem>): UniversalInboxItem => ({
  key: "done:run-1",
  section: "done",
  kind: "finished",
  botId: "bot-1",
  channelId: null,
  threadId: ThreadId.make("universal-bot:main"),
  runId: "run-1",
  requestId: null,
  title: "Nova",
  text: "Found 3 deals.",
  at: 0,
  silentSince: null,
  retried: false,
  seen: false,
  ...overrides,
});

describe("the Inbox model", () => {
  it("splits items into sections and counts what needs an answer", () => {
    const items = [
      item({ key: "a", section: "needs-you", kind: "approval" }),
      item({ key: "b", section: "problem", kind: "stalled", seen: true }),
      item({ key: "c" }),
      item({ key: "d", section: "needs-you", kind: "app-request", seen: true }),
    ];
    expect(inboxSection(items, "needs-you").map((entry) => entry.key)).toEqual(["a", "d"]);
    expect(needsYouCount(items)).toBe(2);
    expect(unseenCount(items)).toBe(2);
  });

  it("says how long a stalled bot has been silent, and how long ago things happened", () => {
    const now = 10 * 60 * 60_000;
    expect(silentFor(now - 12 * 60_000, now)).toBe("Silent for 12 min");
    expect(silentFor(now - 125 * 60_000, now)).toBe("Silent for 2 h 5 min");
    expect(silentFor(now, now)).toBe("Silent for 1 min");
    expect(inboxAgo(now - 30_000, now)).toBe("just now");
    expect(inboxAgo(now - 3 * 60 * 60_000, now)).toBe("3h ago");
  });

  it("opens the thread, the channel or the Automations page", () => {
    expect(inboxTarget(item({}))).toEqual({ to: "thread", threadId: "universal-bot:main" });
    expect(inboxTarget(item({ kind: "channel", channelId: "channel-1", threadId: null }))).toEqual({
      to: "channel",
      channelId: "channel-1",
    });
    expect(inboxTarget(item({ kind: "app-request", channelId: "channel-1" }))).toEqual({
      to: "channel",
      channelId: "channel-1",
    });
    expect(inboxTarget(item({ kind: "automation-failed", threadId: null }))).toEqual({
      to: "automations",
    });
  });
});
