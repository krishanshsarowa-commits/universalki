import { assert, it } from "@effect/vitest";

import { chatHistoryGroups, chatRequestForTool, chatTitleFromMessage } from "./chatHistory";

const hash = "0123456789abcdef0123456789abcdef";
const DAY = 24 * 60 * 60 * 1000;
const now = new Date(2026, 10, 4, 15, 0, 0).getTime();
const thread = (
  id: string,
  ageMs: number,
  overrides: Partial<{
    projectId: string;
    title: string;
    archivedAt: string | null;
    parentThreadId: string | null;
  }> = {},
) => ({
  id,
  projectId: overrides.projectId ?? `universal-project:chat-${hash}`,
  title: overrides.title ?? id,
  createdAt: new Date(now - ageMs).toISOString(),
  latestUserMessageAt: new Date(now - ageMs).toISOString(),
  archivedAt: overrides.archivedAt ?? null,
  lineage: { parentThreadId: overrides.parentThreadId ?? null },
});
const shape = (groups: ReadonlyArray<{ label: string; threads: ReadonlyArray<{ id: string }> }>) =>
  groups.map((group) => [group.label, group.threads.map((item) => item.id)]);

it("groups chats by date, newest first", () => {
  assert.deepEqual(
    shape(
      chatHistoryGroups(
        [
          thread("old", 40 * DAY),
          thread("week", 3 * DAY),
          thread("yesterday", 20 * 60 * 60 * 1000),
          thread("now", 1000),
          thread("earlier-today", 60 * 60 * 1000),
        ],
        now,
        "",
      ),
    ),
    [
      ["Today", ["now", "earlier-today"]],
      ["Yesterday", ["yesterday"]],
      ["Previous 7 days", ["week"]],
      ["Earlier", ["old"]],
    ],
  );
});

it("lists only top-level chats: not Build threads, Agent conversations, subtasks or archived ones", () => {
  assert.deepEqual(
    shape(
      chatHistoryGroups(
        [
          thread("slides", 1, { projectId: `universal-project:slides-${hash}` }),
          thread("research", 2, { projectId: `universal-project:research-${hash}` }),
          thread("build", 3, { projectId: "project-1" }),
          thread("agent", 4, { projectId: `universal-project:agent-${hash}` }),
          thread("subtask", 5, { parentThreadId: "research" }),
          thread("archived", 6, { archivedAt: new Date(now).toISOString() }),
        ],
        now,
        "",
      ),
    ),
    [["Today", ["slides", "research"]]],
  );
});

it("searches titles without regard to case", () => {
  const threads = [thread("a", 1, { title: "Trip to Goa" }), thread("b", 2, { title: "Budget" })];
  assert.deepEqual(shape(chatHistoryGroups(threads, now, "  goa ")), [["Today", ["a"]]]);
  assert.deepEqual(shape(chatHistoryGroups(threads, now, "nothing")), []);
});

it("names a chat after its first line, cut at a word", () => {
  assert.equal(chatTitleFromMessage("  who is winning  \nsecond line"), "who is winning");
  assert.equal(chatTitleFromMessage("   "), "New chat");
  const long = chatTitleFromMessage(`${"word ".repeat(30)}end`);
  assert.isAtMost(long.length, 81);
  assert.isTrue(long.endsWith("word…"));
});

it("puts the chosen tool in the message so every provider handles it the same way", () => {
  assert.deepEqual(chatRequestForTool("chat", " hello "), {
    purpose: "chat",
    firstMessage: "hello",
  });
  assert.deepEqual(chatRequestForTool("research", "tides"), {
    purpose: "research",
    firstMessage: "Research: tides",
  });
  assert.deepEqual(chatRequestForTool("slides-guided", "q3"), {
    purpose: "slides",
    workflow: "guided",
    firstMessage: "Slides: q3",
  });
  assert.deepEqual(chatRequestForTool("slides-fast", "q3"), {
    purpose: "slides",
    workflow: "fast",
    firstMessage: "Slides: q3",
  });
});
