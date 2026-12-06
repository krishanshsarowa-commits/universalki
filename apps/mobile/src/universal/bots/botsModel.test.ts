import type {
  EnvironmentId,
  UniversalBotPreview,
  UniversalChannel,
  UniversalRecord,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import {
  applyMention,
  botBrowserOwner,
  botConversations,
  botFromRecord,
  botsTabRows,
  channelAuthor,
  channelComposerHint,
  channelMembers,
  channelNext,
  conversationTitle,
  formatSince,
  mentionOptions,
  mentionQueryAt,
  mergeChannelMessages,
  messageParts,
  threadActivity,
  type PhoneBot,
} from "./botsModel";

const ENV = "env-1" as EnvironmentId;
const BOT_ID = "bot-0123456789abcdef0123456789abcdef";
const OTHER_ID = "bot-fedcba9876543210fedcba9876543210";
const PROJECT = `universal-project:${BOT_ID}`;

const record = (overrides: Partial<UniversalRecord> = {}): UniversalRecord =>
  ({
    id: BOT_ID,
    kind: "bot",
    threadId: null,
    title: "Researcher",
    data: {
      avatar: { kind: "preset", id: "nebula" },
      permission: "approval-required",
      modelSelection: { instanceId: "opencode", model: "opencode/hy4-flash-free" },
    },
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  }) as UniversalRecord;

const thread = (overrides: Record<string, unknown>): EnvironmentThreadShell =>
  ({
    environmentId: ENV,
    id: `universal-bot:${BOT_ID}-a`,
    projectId: PROJECT,
    title: "Solar panel prices",
    interactionMode: "default",
    latestRun: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    hasActionableProposedPlan: false,
    archivedAt: null,
    updatedAt: "2026-11-19T10:00:00.000Z",
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

const run = (status: string) => ({ runId: "r", status }) as EnvironmentThreadShell["latestRun"];

const bot = botFromRecord(record()) as PhoneBot;

describe("the phone's bots", () => {
  it("reads a bot record as the PC does", () => {
    expect(bot).toMatchObject({
      id: BOT_ID,
      name: "Researcher",
      avatar: { kind: "preset", id: "nebula" },
      projectId: PROJECT,
      model: "opencode/hy4-flash-free",
      permission: "Supervised",
    });
    expect(botFromRecord(record({ kind: "channel" } as never))).toBeUndefined();
    expect(botFromRecord(record({ data: {} }))?.avatar).toEqual({ kind: "preset", id: "star" });
    const thinkingBot = botFromRecord(
      record({
        data: {
          avatar: { kind: "preset", id: "star" },
          permission: "full-access",
          modelSelection: {
            instanceId: "codex",
            model: "gpt-6-astra",
            options: [{ id: "reasoningEffort", value: "high" }],
          },
        },
      }),
    );
    expect(thinkingBot?.thinkingLabel).toBe("High");
    expect(thinkingBot?.modelSelection?.options).toEqual([
      { id: "reasoningEffort", value: "high" },
    ]);
  });

  it("says when a bot needs you, and when it's working", () => {
    expect(threadActivity(thread({ hasPendingApprovals: true, latestRun: run("waiting") }))).toBe(
      "waiting",
    );
    expect(threadActivity(thread({ latestRun: run("running") }))).toBe("working");
    expect(threadActivity(thread({ latestRun: run("completed") }))).toBeNull();
    expect(threadActivity(thread({}))).toBeNull();
  });

  it("lists a bot's own conversations newest first, without its channel turns", () => {
    const previews = new Map<string, UniversalBotPreview>([
      [
        `universal-bot:${BOT_ID}-b`,
        {
          threadId: `universal-bot:${BOT_ID}-b`,
          role: "assistant",
          text: "Here are three that fit",
          updatedAt: "2026-11-19T12:00:00.000Z",
        },
      ],
    ]);
    const conversations = botConversations(
      bot,
      [
        thread({}),
        thread({ id: `universal-bot:${BOT_ID}-b`, title: "E-bikes" }),
        thread({ id: `universal-bot:channel-0123456789abcdef0123456789abcdef:${BOT_ID}` }),
        thread({ id: `universal-bot:${BOT_ID}-c`, archivedAt: "2026-11-19T00:00:00.000Z" }),
        thread({ id: "other", projectId: "universal-project:other" }),
      ],
      previews,
    );
    expect(conversations.map((c) => c.title)).toEqual(["E-bikes", "Solar panel prices"]);
    expect(conversations[0]?.text).toBe("Here are three that fit");
  });

  it("puts bots and channels in one list, newest first, and searches it", () => {
    const channel = {
      id: "channel-0123456789abcdef0123456789abcdef",
      name: "Morning team",
      memberIds: [BOT_ID, OTHER_ID],
      leadId: BOT_ID,
      createdAt: 500,
      lastSeq: 2,
      lastMessage: {
        id: "m2",
        seq: 2,
        author: { type: "bot", botId: BOT_ID, name: "Researcher" },
        text: "Dentist at 4",
        createdAt: Date.parse("2026-11-19T13:00:00.000Z"),
      },
      active: null,
      queue: [],
      paused: false,
    } as unknown as UniversalChannel;
    const rows = botsTabRows({
      environmentId: ENV,
      bots: [bot],
      threads: [thread({ latestRun: run("running") })],
      previews: new Map(),
      channels: [channel],
    });
    expect(rows.map((row) => [row.kind, row.name, row.activity])).toEqual([
      ["channel", "Morning team", null],
      ["bot", "Researcher", "working"],
    ]);
    expect(rows[0]?.text).toBe("Researcher: Dentist at 4");
    expect(rows[0]?.memberCount).toBe(2);
    expect(
      botsTabRows({
        environmentId: ENV,
        bots: [bot],
        threads: [],
        previews: new Map(),
        channels: [channel],
        query: "research",
      }).map((row) => row.name),
    ).toEqual(["Morning team", "Researcher"]);
  });

  it("names a channel message's author", () => {
    const bots = new Map([[BOT_ID, bot]]);
    expect(channelAuthor({ author: { type: "person" } }, bots).name).toBe("You");
    expect(
      channelAuthor({ author: { type: "bot", botId: BOT_ID, name: "Old name" } }, bots).name,
    ).toBe("Researcher");
    expect(
      channelAuthor({ author: { type: "bot", botId: OTHER_ID, name: "Deleted bot" } }, bots).name,
    ).toBe("Deleted bot");
  });

  it("names a new conversation from its first line, as the PC does", () => {
    expect(conversationTitle("Compare solar prices\nfor a 3 kW system")).toBe(
      "Compare solar prices",
    );
    expect(conversationTitle("   ")).toBe("New chat");
    expect(conversationTitle("word ".repeat(30)).endsWith("…")).toBe(true);
  });

  it("merges messages read again into the channel, oldest first", () => {
    const message = (seq: number, text: string) =>
      ({ id: `m${seq}`, seq, author: { type: "person" }, text, createdAt: seq }) as never;
    const merged = mergeChannelMessages(
      [message(1, "hi"), message(2, "draft")],
      [message(2, "final"), message(3, "next")],
    );
    expect(merged.map((m: { text: string }) => m.text)).toEqual(["hi", "final", "next"]);
  });

  it("says who answers in a channel, in the PC's words, lead first", () => {
    const scout = { ...bot, id: OTHER_ID, name: "Scout" };
    const nova = { ...bot, name: "Nova" };
    const channel = {
      name: "Morning team",
      memberIds: [OTHER_ID, BOT_ID],
      leadId: BOT_ID,
      replyMode: "lead",
      queue: [OTHER_ID],
    } as const;
    const members = channelMembers(channel, [scout, nova]);
    expect(members.map((member) => member.name)).toEqual(["Nova", "Scout"]);
    expect(channelComposerHint(channel, members)).toBe(
      "Message Morning team. Nova answers, or @mention someone",
    );
    expect(channelComposerHint({ ...channel, replyMode: "everyone" }, members)).toBe(
      "Message Morning team. Everyone answers",
    );
    expect(channelComposerHint({ ...channel, replyMode: "mentions" }, members)).toBe(
      "Message Morning team. @mention who should answer",
    );
    expect(channelComposerHint(channel, [])).toBe("Add a bot to this channel on your PC");
    expect(channelNext(channel, new Map([[OTHER_ID, scout]]))).toBe("Next: Scout");
    expect(channelNext({ queue: [] }, new Map())).toBeNull();
  });

  it("offers who to mention while an @ is typed, and puts the name in", () => {
    const scout = { ...bot, id: OTHER_ID, name: "Scout" };
    const nova = { ...bot, name: "Nova" };
    expect(mentionQueryAt("Hi @Sc", 6)).toEqual({ start: 3, query: "Sc" });
    expect(mentionQueryAt("mail@x", 6)).toBeNull();
    expect(mentionQueryAt("no mention", 10)).toBeNull();
    expect(mentionOptions("", [nova, scout]).map((option) => option.name)).toEqual([
      "Nova",
      "Scout",
      "everyone",
    ]);
    expect(mentionOptions("n", [nova, scout]).map((option) => option.name)).toEqual([
      "Nova",
      "everyone",
    ]);
    expect(mentionOptions("Scout ", [nova, scout])).toEqual([]);
    const mention = mentionQueryAt("Hi @Sc", 6)!;
    expect(applyMention("Hi @Sc", mention, 6, "Scout")).toEqual({ text: "Hi @Scout ", caret: 10 });
    expect(
      messageParts("Hi @Scout, and @everyone", [scout]).map((part) => [part.text, part.mention]),
    ).toEqual([
      ["Hi ", false],
      ["@Scout", true],
      [", and ", false],
      ["@everyone", true],
    ]);
  });

  it("says how long ago, briefly", () => {
    const now = Date.parse("2026-11-19T12:00:00.000Z");
    expect(formatSince(now - 30_000, now)).toBe("now");
    expect(formatSince(now - 18 * 60_000, now)).toBe("18m");
    expect(formatSince(now - 3 * 3_600_000, now)).toBe("3h");
    expect(formatSince(now - 30 * 3_600_000, now)).toBe("Yesterday");
    expect(formatSince(now - 4 * 86_400_000, now)).toBe("4 days");
  });

  it("names a bot's browser as its own, on its PC", () => {
    expect(botBrowserOwner("Scout", "dev-workstation")).toEqual({
      title: "Scout's browser",
      subtitle: "dev-workstation · Scout's own browser profile",
      agentName: "Scout",
    });
  });
});
