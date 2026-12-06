import type { UniversalChannel, UniversalChannelMessage } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { channelNews } from "./channelNotifications";

const fromBot: UniversalChannelMessage = {
  id: "m2",
  seq: 2,
  author: { type: "bot", botId: "bot-a", name: "Nova" },
  text: "Done",
  createdAt: 2,
};
const fromPerson: UniversalChannelMessage = {
  id: "m1",
  seq: 1,
  author: { type: "person" },
  text: "Hello",
  createdAt: 1,
};
const channel = (overrides: Partial<UniversalChannel> = {}): UniversalChannel => ({
  id: "channel-a",
  name: "Launch team",
  memberIds: ["bot-a"],
  leadId: "bot-a",
  replyMode: "lead",
  instructions: "",
  notificationsEnabled: true,
  createdAt: 1,
  lastSeq: 2,
  lastMessage: fromBot,
  active: null,
  queue: [],
  paused: false,
  ...overrides,
});
const working = { botId: "bot-a", threadId: "t" as never, promptId: "p" };

describe("channelNews", () => {
  it("says nothing about what happened before watching began", () => {
    expect(channelNews(undefined, channel()).notify).toBe(false);
  });

  it("tells once when a busy channel goes quiet with something new", () => {
    const first = channelNews(
      { busy: false, paused: false, seq: 1 },
      channel({ active: working, lastSeq: 1, lastMessage: fromPerson }),
    );
    expect(first.notify).toBe(false);
    const done = channelNews(first.next, channel());
    expect(done.notify).toBe(true);
    expect(channelNews(done.next, channel()).notify).toBe(false);
  });

  it("waits while another bot's turn is coming, so a whole exchange is one notification", () => {
    const busy = { busy: true, paused: false, seq: 1 };
    expect(channelNews(busy, channel({ queue: ["bot-b"] })).notify).toBe(false);
    expect(channelNews(busy, channel({ active: working })).notify).toBe(false);
  });

  it("stays quiet when nothing new came of it, such as a bot that passed", () => {
    const busy = { busy: true, paused: false, seq: 1 };
    expect(channelNews(busy, channel({ lastSeq: 1, lastMessage: fromPerson })).notify).toBe(false);
  });

  it("stays quiet when the newest message is the person's own", () => {
    const busy = { busy: true, paused: false, seq: 1 };
    expect(channelNews(busy, channel({ lastSeq: 2, lastMessage: fromPerson })).notify).toBe(false);
  });

  it("says when bots have paused and are waiting for the person", () => {
    const busy = { busy: true, paused: false, seq: 1 };
    const paused = channel({
      paused: true,
      queue: ["bot-b"],
      lastMessage: { ...fromBot, author: { type: "app" } },
    });
    expect(channelNews(busy, paused).notify).toBe(true);
  });

  it("respects the channel's switch", () => {
    const busy = { busy: true, paused: false, seq: 1 };
    expect(channelNews(busy, channel({ notificationsEnabled: false })).notify).toBe(false);
  });
});
