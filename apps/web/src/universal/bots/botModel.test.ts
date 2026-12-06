import { assert, describe, it } from "@effect/vitest";
import type { UniversalRecord } from "@t3tools/contracts";

import {
  botFromRecord,
  botListRows,
  DEFAULT_BOT_AVATAR,
  formatTokens,
  shortActivityTime,
  threadsOfBot,
  type Bot,
  type BotThread,
} from "./botModel";
import { BOT_CHARACTERS, botCharacterUrl } from "./botAvatars";

const hash = (letter: string) => letter.repeat(32);

const record = (overrides: Partial<UniversalRecord> = {}): UniversalRecord => ({
  id: `bot-${hash("a")}`,
  kind: "bot",
  threadId: null,
  title: "Comet",
  data: {
    avatar: { kind: "preset", id: "comet" },
    instructions: "Be bold.",
    modelSelection: null,
    permission: "approval-required",
    mainThreadId: "universal-bot:main",
  },
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
});

const bot = (letter: string, createdAt = 1000): Bot => ({
  ...botFromRecord(record({ id: `bot-${hash(letter)}`, title: letter.toUpperCase(), createdAt }))!,
});

const thread = (id: string, botLetter: string, overrides: Partial<BotThread> = {}): BotThread => ({
  id,
  projectId: `universal-project:bot-${hash(botLetter)}`,
  title: `Title of ${id}`,
  createdAt: "2026-11-01T00:00:00.000Z",
  latestUserMessageAt: null,
  archivedAt: null,
  lineage: { parentThreadId: null },
  ...overrides,
});

describe("reading a saved bot", () => {
  it("reads every field", () => {
    const parsed = botFromRecord(record());
    assert.equal(parsed?.name, "Comet");
    assert.equal(parsed?.permission, "approval-required");
    assert.equal(parsed?.mainThreadId, "universal-bot:main");
    assert.equal(parsed?.projectId, `universal-project:bot-${hash("a")}`);
    assert.isTrue(parsed?.memoryEnabled);
  });

  it("reads backup models as saved, and tells a list never set from an empty one", () => {
    const main = { instanceId: "opencode", model: "hy4-flash-free" };
    const beam = { instanceId: "opencode", model: "beam-free" };
    const withList = botFromRecord(
      record({
        data: { ...record().data, modelSelection: main, backupModels: [beam, main, "junk"] },
      }),
    );
    assert.deepEqual(withList?.backupModels as unknown, [beam]);
    assert.deepEqual(
      botFromRecord(record({ data: { ...record().data, backupModels: [] } }))?.backupModels,
      [],
    );
    assert.isNull(botFromRecord(record())?.backupModels);
  });

  it("checks that tasks are finished unless switched off", () => {
    assert.isTrue(botFromRecord(record())?.finishCheck);
    assert.isFalse(
      botFromRecord(record({ data: { ...record().data, finishCheck: false } }))?.finishCheck,
    );
  });

  it("ignores records that aren't bots, or have an id the server couldn't have made", () => {
    assert.isUndefined(botFromRecord(record({ kind: "memory" })));
    assert.isUndefined(botFromRecord(record({ id: "../../secret" })));
  });

  it("falls back sensibly on missing or unknown details", () => {
    const parsed = botFromRecord(
      record({ data: { avatar: { kind: "hologram" }, permission: "x" } }),
    );
    assert.deepEqual(parsed?.avatar, DEFAULT_BOT_AVATAR);
    assert.equal(parsed?.permission, "full-access");
    assert.isNull(parsed?.mainThreadId);
    assert.isNull(parsed?.modelSelection);
    assert.equal(parsed?.instructions, "");
  });

  it("respects notes being turned off", () => {
    assert.isFalse(botFromRecord(record({ data: { memoryEnabled: false } }))?.memoryEnabled);
  });

  it("reads per-app access levels and ignores unknown apps or values", () => {
    const parsed = botFromRecord(
      record({
        data: {
          ...record().data,
          apps: ["gmail", "mcp_shop"],
          appAccess: { gmail: "read", mcp_shop: "write", unused: "read", bogus: "admin" },
        },
      }),
    );
    assert.deepEqual(parsed?.apps, ["gmail", "mcp_shop"]);
    assert.deepEqual(parsed?.appAccess, { gmail: "read", mcp_shop: "write" });
  });

  it("derives a lowercase handle from the name when unset and respects a valid saved handle", () => {
    assert.equal(botFromRecord(record({ title: "Morning Brief" }))?.handle, "morning-brief");
    assert.equal(
      botFromRecord(record({ data: { ...record().data, handle: "writer_1" } }))?.handle,
      "writer_1",
    );
  });
});

describe("a bot's threads", () => {
  const main = bot("a");
  const withMain = { ...main, mainThreadId: "main" };

  it("puts the main chat first and the rest newest first", () => {
    const threads = [
      thread("old", "a", { latestUserMessageAt: "2026-11-02T00:00:00.000Z" }),
      thread("main", "a", { latestUserMessageAt: "2026-11-01T00:00:00.000Z" }),
      thread("new", "a", { latestUserMessageAt: "2026-11-03T00:00:00.000Z" }),
    ];
    assert.deepEqual(
      threadsOfBot(withMain, threads).map((item) => item.id),
      ["main", "new", "old"],
    );
  });

  it("leaves out other bots' threads, subtasks and archived threads", () => {
    const threads = [
      thread("mine", "a"),
      thread("theirs", "b"),
      thread("child", "a", { lineage: { parentThreadId: "mine" } }),
      thread("archived", "a", { archivedAt: "2026-11-02T00:00:00.000Z" }),
    ];
    assert.deepEqual(
      threadsOfBot(withMain, threads).map((item) => item.id),
      ["mine"],
    );
  });

  it("leaves out the thread it works in for a channel, which belongs to the channel", () => {
    const threads = [
      thread("mine", "a"),
      thread(`universal-bot:channel-${hash("c")}:bot-${hash("a")}`, "a"),
    ];
    assert.deepEqual(
      threadsOfBot(withMain, threads).map((item) => item.id),
      ["mine"],
    );
  });
});

describe("the sidebar list", () => {
  it("sorts by newest activity, like a messaging app", () => {
    const bots = [bot("a", Date.parse("2026-10-01")), bot("b", Date.parse("2026-10-02"))];
    const threads = [thread("from-a", "a")];
    const previews = new Map([
      [
        "from-a",
        { role: "assistant" as const, text: "Latest", updatedAt: "2026-11-05T00:00:00.000Z" },
      ],
    ]);
    const rows = botListRows(bots, threads, "", previews);
    assert.deepEqual(
      rows.map((row) => row.bot.name),
      ["A", "B"],
    );
    assert.equal(rows[0]?.preview, "Latest");
    assert.equal(rows[1]?.preview, "No messages yet");
  });

  it("shows the latest message on one line, says when it's yours, and falls back to the title", () => {
    const rows = botListRows(
      [bot("a"), bot("b"), bot("c")],
      [thread("from-a", "a"), thread("from-b", "b"), thread("from-c", "c")],
      "",
      new Map([
        [
          "from-a",
          {
            role: "assistant" as const,
            text: "  First line\n\nsecond   line ",
            updatedAt: "2026-11-03T00:00:00.000Z",
          },
        ],
        [
          "from-b",
          { role: "user" as const, text: "My question", updatedAt: "2026-11-02T00:00:00.000Z" },
        ],
      ]),
    );
    assert.deepEqual(
      rows.map((row) => row.preview),
      ["First line second line", "You: My question", "Title of from-c"],
    );
  });

  it("moves a bot up when it replies, not only when it's sent a message", () => {
    const rows = botListRows(
      [bot("a"), bot("b")],
      [
        thread("from-a", "a", { latestUserMessageAt: "2026-11-01T00:00:00.000Z" }),
        thread("from-b", "b", { latestUserMessageAt: "2026-11-02T00:00:00.000Z" }),
      ],
      "",
      new Map([
        [
          "from-a",
          { role: "assistant" as const, text: "Done", updatedAt: "2026-11-05T00:00:00.000Z" },
        ],
      ]),
    );
    assert.equal(rows[0]?.bot.name, "A");
  });

  it("ranks a bot with no messages by when it was made", () => {
    const rows = botListRows(
      [bot("a", Date.parse("2026-10-01")), bot("b", Date.parse("2026-12-01"))],
      [thread("from-a", "a", { latestUserMessageAt: "2026-11-05T00:00:00.000Z" })],
      "",
    );
    assert.equal(rows[0]?.bot.name, "B");
  });

  it("opens the thread used most recently, which isn't always the main chat", () => {
    const main = { ...bot("a"), mainThreadId: "main" };
    const rows = botListRows(
      [main],
      [
        thread("main", "a", { latestUserMessageAt: "2026-11-01T00:00:00.000Z" }),
        thread("side", "a", { latestUserMessageAt: "2026-11-05T00:00:00.000Z" }),
      ],
      "",
    );
    assert.equal(rows[0]?.latestThread?.id, "side");
    assert.equal(rows[0]?.threads[0]?.id, "main");
  });

  it("shows the thread title until a message can be read", () => {
    const rows = botListRows([bot("a")], [thread("t", "a")], "");
    assert.equal(rows[0]?.preview, "Title of t");
  });

  it("searches names without caring about case or spaces", () => {
    const rows = botListRows([bot("a"), bot("b")], [], "  B ");
    assert.deepEqual(
      rows.map((row) => row.bot.name),
      ["B"],
    );
  });
});

describe("how times read", () => {
  const now = new Date(2026, 10, 6, 15, 0).getTime();

  it("shows the time for today, the day for this week and the date for older", () => {
    assert.match(shortActivityTime(new Date(2026, 10, 6, 9, 5).getTime(), now), /9:05/);
    assert.equal(
      shortActivityTime(new Date(2026, 10, 3, 9, 5).getTime(), now),
      new Date(2026, 10, 3).toLocaleDateString(undefined, { weekday: "short" }),
    );
    assert.equal(
      shortActivityTime(new Date(2026, 9, 3, 9, 5).getTime(), now),
      new Date(2026, 9, 3).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
  });
});

describe("usage and pictures", () => {
  it("shortens large token counts", () => {
    assert.equal(formatTokens(950), "950");
    assert.equal(formatTokens(1_500), "1.5K");
    assert.equal(formatTokens(2_500_000), "2.5M");
  });

  it("has a picture for every character, and falls back on an unknown one", () => {
    assert.equal(new Set(BOT_CHARACTERS.map((character) => character.id)).size, 12);
    for (const character of BOT_CHARACTERS) assert.isNotEmpty(character.url);
    assert.equal(botCharacterUrl("not-a-character"), BOT_CHARACTERS[0].url);
    assert.equal(botCharacterUrl("comet"), BOT_CHARACTERS.find((c) => c.id === "comet")?.url);
  });
});

describe("a bot's notification choice", () => {
  const record = (data: Record<string, unknown>) =>
    ({
      id: `bot-${"a".repeat(32)}`,
      kind: "bot",
      threadId: null,
      title: "Comet",
      data,
      createdAt: 0,
      updatedAt: 0,
    }) as UniversalRecord;

  it("is on for a bot saved before the choice existed", () => {
    assert.isTrue(botFromRecord(record({}))?.notificationsEnabled);
  });

  it("reads what was chosen", () => {
    assert.isFalse(botFromRecord(record({ notificationsEnabled: false }))?.notificationsEnabled);
    assert.isTrue(botFromRecord(record({ notificationsEnabled: true }))?.notificationsEnabled);
  });
});
