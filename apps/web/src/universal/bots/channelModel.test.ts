import type { UniversalChannel, UniversalChannelMessage } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { Bot, BotListRow, BotThread } from "./botModel";
import {
  applyMention,
  channelComposerHint,
  channelMembers,
  channelPreview,
  channelStatusLine,
  mentionOptions,
  mentionQueryAt,
  mergeChannelMessages,
  messageParts,
  sidebarRows,
} from "./channelModel";

const bot = (id: string, name: string): Bot => ({
  id,
  name,
  handle: name.toLowerCase(),
  avatar: { kind: "preset", id: "star" },
  instructions: "",
  modelSelection: null,
  backupModels: null,
  permission: "full-access",
  mainThreadId: null,
  projectId: `universal-project:${id}`,
  memoryEnabled: true,
  notificationsEnabled: true,
  apps: [],
  appAccess: {},
  inboxAccess: false,
  finishCheck: true,
  createdAt: 1,
});
const nova = bot("bot-nova", "Nova");
const orbit = bot("bot-orbit", "Orbit");
const bots = [nova, orbit];

const message = (
  seq: number,
  author: UniversalChannelMessage["author"],
  text: string,
): UniversalChannelMessage => ({
  id: `m${seq}`,
  seq,
  author,
  text,
  createdAt: seq,
});

const channel = (overrides: Partial<UniversalChannel> = {}): UniversalChannel => ({
  id: "channel-a",
  name: "Launch team",
  memberIds: ["bot-nova", "bot-orbit"],
  leadId: "bot-nova",
  replyMode: "lead",
  instructions: "",
  notificationsEnabled: true,
  createdAt: 100,
  lastSeq: 0,
  lastMessage: null,
  active: null,
  queue: [],
  paused: false,
  ...overrides,
});

describe("channelMembers", () => {
  it("lists the bots that still exist", () => {
    expect(channelMembers(channel({ memberIds: ["bot-orbit", "bot-gone"] }), bots)).toEqual([
      orbit,
    ]);
  });

  it("lists the lead first, whatever order they were added in", () => {
    expect(
      channelMembers(channel({ memberIds: ["bot-orbit", "bot-nova"], leadId: "bot-nova" }), bots),
    ).toEqual([nova, orbit]);
  });
});

describe("channelComposerHint", () => {
  it("says who answers, in each mode", () => {
    expect(channelComposerHint(channel(), bots)).toBe(
      "Message Launch team. Nova answers, or @mention someone",
    );
    expect(channelComposerHint(channel({ replyMode: "everyone" }), bots)).toBe(
      "Message Launch team. Everyone answers",
    );
    expect(channelComposerHint(channel({ replyMode: "mentions" }), bots)).toBe(
      "Message Launch team. @mention who should answer",
    );
  });

  it("says what to do when nobody is left", () => {
    expect(channelComposerHint(channel({ memberIds: [] }), bots)).toContain("Add a bot");
  });
});

describe("channelStatusLine", () => {
  const active = { botId: "bot-nova", threadId: "t" as never, promptId: "p" };

  it("is empty with nothing happening", () => {
    expect(channelStatusLine(channel(), bots)).toBeNull();
  });

  it("says who's working and who's next", () => {
    expect(channelStatusLine(channel({ active }), bots)).toBe("Nova is working");
    expect(channelStatusLine(channel({ active, queue: ["bot-orbit"] }), bots)).toBe(
      "Nova is working. Next: Orbit",
    );
    expect(channelStatusLine(channel({ queue: ["bot-orbit"] }), bots)).toBe("Next: Orbit");
  });

  it("doesn't name a bot that's gone", () => {
    expect(channelStatusLine(channel({ active: { ...active, botId: "bot-gone" } }), bots)).toBe(
      "A bot is working",
    );
    expect(channelStatusLine(channel({ queue: ["bot-gone"] }), bots)).toBeNull();
  });

  it("says who it's waiting on, since a bot waiting for you isn't working", () => {
    expect(channelStatusLine(channel({ active }), bots, "approval")).toBe(
      "Nova needs your approval",
    );
    expect(channelStatusLine(channel({ active, queue: ["bot-orbit"] }), bots, "answer")).toBe(
      "Nova needs an answer. Next: Orbit",
    );
  });

  it("says when it has paused", () => {
    expect(channelStatusLine(channel({ paused: true, queue: ["bot-orbit"] }), bots)).toBe("Paused");
  });
});

describe("channelPreview", () => {
  it("says who a message came from, on one line", () => {
    expect(channelPreview(channel())).toBe("No messages yet");
    expect(
      channelPreview(channel({ lastMessage: message(1, { type: "person" }, "Hi\n  there") })),
    ).toBe("You: Hi there");
    expect(
      channelPreview(
        channel({
          lastMessage: message(1, { type: "bot", botId: "bot-nova", name: "Nova" }, "Hello"),
        }),
      ),
    ).toBe("Nova: Hello");
    expect(channelPreview(channel({ lastMessage: message(1, { type: "app" }, "Paused") }))).toBe(
      "Paused",
    );
  });
});

describe("sidebarRows", () => {
  const row = (lastActive: number): BotListRow<BotThread> => ({
    bot: nova,
    threads: [],
    latestThread: undefined,
    lastActive,
    preview: "",
  });

  it("makes one list, newest activity first", () => {
    const rows = sidebarRows(
      [row(50), row(300)],
      [
        channel({ id: "quiet", createdAt: 100 }),
        channel({ id: "busy", lastMessage: message(1, { type: "person" }, "Hi") }),
      ],
      "",
    );
    expect(rows.map((entry) => [entry.kind, entry.lastActive])).toEqual([
      ["bot", 300],
      ["channel", 100],
      ["bot", 50],
      ["channel", 1],
    ]);
  });

  it("searches channels by name", () => {
    const rows = sidebarRows(
      [],
      [channel({ name: "Launch team" }), channel({ id: "b", name: "Other" })],
      "  LAUNCH ",
    );
    expect(rows).toHaveLength(1);
  });
});

describe("mergeChannelMessages", () => {
  it("keeps order, without doubles, with the newer copy winning", () => {
    const merged = mergeChannelMessages(
      [message(2, { type: "person" }, "old two"), message(3, { type: "person" }, "three")],
      [message(1, { type: "person" }, "one"), message(2, { type: "person" }, "new two")],
    );
    expect(merged.map((entry) => entry.text)).toEqual(["one", "new two", "three"]);
  });
});

describe("messageParts", () => {
  const members = [
    { id: "bot-nova", name: "Nova" },
    { id: "bot-orbit", name: "Orbit" },
  ];

  it("splits around mentions", () => {
    expect(messageParts("Hi @Nova and @everyone!", members)).toEqual([
      { start: 0, text: "Hi ", mention: false },
      { start: 3, text: "@Nova", mention: true },
      { start: 8, text: " and ", mention: false },
      { start: 13, text: "@everyone", mention: true },
      { start: 22, text: "!", mention: false },
    ]);
  });

  it("leaves everything else alone", () => {
    expect(messageParts("me@Nova.test `@Orbit`", members)).toEqual([
      { start: 0, text: "me@Nova.test `@Orbit`", mention: false },
    ]);
    expect(messageParts("", members)).toEqual([]);
  });
});

describe("mentionQueryAt", () => {
  it("finds the mention being typed", () => {
    expect(mentionQueryAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQueryAt("hi @No", 6)).toEqual({ start: 3, query: "No" });
    expect(mentionQueryAt("hi @Code Rev", 12)).toEqual({ start: 3, query: "Code Rev" });
  });

  it("only looks before the caret", () => {
    expect(mentionQueryAt("hi @Nova", 2)).toBeNull();
    expect(mentionQueryAt("hi @Nova", 5)).toEqual({ start: 3, query: "N" });
  });

  it("leaves addresses and finished lines alone", () => {
    expect(mentionQueryAt("me@No", 5)).toBeNull();
    expect(mentionQueryAt("@Nova\nand", 9)).toBeNull();
    expect(mentionQueryAt("no at here", 10)).toBeNull();
    expect(mentionQueryAt(`@${"x".repeat(61)}`, 62)).toBeNull();
  });
});

describe("mentionOptions", () => {
  it("offers everyone in the channel and @everyone", () => {
    expect(mentionOptions("", bots).map((option) => option.name)).toEqual([
      "Nova",
      "Orbit",
      "everyone",
    ]);
  });

  it("puts names that start with what's typed first", () => {
    const list = [bot("a", "Arnova"), nova];
    expect(mentionOptions("nova", list).map((option) => option.name)).toEqual(["Nova", "Arnova"]);
    expect(mentionOptions("ev", bots).map((option) => option.name)).toEqual(["everyone"]);
    expect(mentionOptions("zzz", bots)).toEqual([]);
  });
});

describe("applyMention", () => {
  it("replaces what was typed, keeps the rest, and places the caret after it", () => {
    const text = "hi @No and more";
    expect(applyMention(text, { start: 3, query: "No" }, 6, "Nova")).toEqual({
      text: "hi @Nova  and more",
      caret: 9,
    });
  });
});
