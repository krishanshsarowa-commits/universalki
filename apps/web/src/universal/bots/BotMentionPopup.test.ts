import { ThreadId, type UniversalBotHandoff } from "@t3tools/contracts";
import { assert, describe, it } from "vite-plus/test";

import { applyBotMention, botMentionQueryAt, filterBotMentions } from "./BotMentionPopup";
import type { Bot } from "./botModel";
import { formatHandoffBadgeText } from "./ThreadHandoffStrip";

const makeBot = (id: string, name: string, handle: string): Bot => ({
  id,
  name,
  handle,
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

describe("BotMentionPopup helpers", () => {
  const nova = makeBot("bot-1", "Nova", "nova");
  const writer = makeBot("bot-2", "Release Writer", "writer");
  const bots = [nova, writer];

  it("detects @mention queries at the caret and skips emails", () => {
    assert.deepEqual(botMentionQueryAt("Hello @wr", 9), { start: 6, query: "wr" });
    assert.deepEqual(botMentionQueryAt("@", 1), { start: 0, query: "" });
    assert.isNull(botMentionQueryAt("alice@example", 13));
  });

  it("filters bots by handle or display name and respects exclusion", () => {
    assert.deepEqual(
      filterBotMentions(bots, "wr").map((bot) => bot.handle),
      ["writer"],
    );
    assert.deepEqual(
      filterBotMentions(bots, "release").map((bot) => bot.handle),
      ["writer"],
    );
    assert.deepEqual(
      filterBotMentions(bots, "", "bot-1").map((bot) => bot.handle),
      ["writer"],
    );
  });

  it("applies the chosen @handle with a trailing space", () => {
    const query = botMentionQueryAt("Please ask @wr to help", 14)!;
    const applied = applyBotMention("Please ask @wr to help", query, 14, "writer");
    assert.equal(applied.text, "Please ask @writer to help");
    assert.equal(applied.caret, 19);
  });
});

describe("ThreadHandoffStrip badge copy", () => {
  const base: UniversalBotHandoff = {
    id: "handoff-1",
    kind: "handoff",
    fromThreadId: ThreadId.make("universal-bot:1"),
    fromBotId: "bot-1",
    toBotId: "bot-2",
    toBotName: "Writer",
    toBotHandle: "writer",
    toThreadId: ThreadId.make("universal-bot:2"),
    rootHandoffId: "handoff-1",
    depth: 1,
    status: "working",
    prompt: "Draft notes",
    resultSummary: null,
    createdAt: 100,
    completedAt: null,
  };

  it("formats working, completed, failed, and mention states cleanly", () => {
    assert.deepEqual(formatHandoffBadgeText(base), {
      label: "Handed off to @writer (hop 1/4)",
      detail: "Working...",
    });
    assert.deepEqual(
      formatHandoffBadgeText({
        ...base,
        kind: "mention",
        depth: 0,
        status: "completed",
        resultSummary: "Draft saved.",
      }),
      {
        label: "Pinged @writer",
        detail: "Draft saved.",
      },
    );
    assert.deepEqual(
      formatHandoffBadgeText({
        ...base,
        status: "failed",
        resultSummary: "No model configured.",
      }),
      {
        label: "Handed off to @writer (hop 1/4)",
        detail: "No model configured.",
      },
    );
  });
});
