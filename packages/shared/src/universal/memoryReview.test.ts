import { describe, expect, it } from "vite-plus/test";

import {
  learnedNotesSections,
  type LearnedNote,
  MAX_NOTES,
  MAX_REVIEW_OPS,
  memoryReviewPrompt,
  NOTE_MAX,
  planReviewChanges,
  readReviewAnswer,
  REVIEW_EVERY_RUNS,
  REVIEW_QUIET_MS,
  reviewDue,
  reviewTranscript,
  siteOf,
} from "./memoryReview.ts";

const NOW = Date.UTC(2026, 10, 28, 12);

describe("reviewDue", () => {
  const base = {
    runs: 0,
    steps: 0,
    lastFinishedMs: NOW,
    nowMs: NOW,
    quietMs: REVIEW_QUIET_MS,
    busy: false,
  };

  it("reviews after many runs, or once quiet after enough happened", () => {
    expect(reviewDue({ ...base, runs: REVIEW_EVERY_RUNS })).toBe(true);
    expect(reviewDue({ ...base, runs: 3 })).toBe(false);
    expect(reviewDue({ ...base, runs: 3, lastFinishedMs: NOW - REVIEW_QUIET_MS })).toBe(true);
    expect(reviewDue({ ...base, runs: 1, steps: 6, lastFinishedMs: NOW - REVIEW_QUIET_MS })).toBe(
      true,
    );
  });

  it("leaves a short chat, a busy thread, and one with nothing new", () => {
    expect(reviewDue({ ...base, runs: 2, steps: 1, lastFinishedMs: NOW - REVIEW_QUIET_MS })).toBe(
      false,
    );
    expect(reviewDue({ ...base, runs: REVIEW_EVERY_RUNS, busy: true })).toBe(false);
    expect(reviewDue({ ...base, lastFinishedMs: 0 })).toBe(false);
  });
});

describe("siteOf", () => {
  it("names a website from an address or a host", () => {
    expect(siteOf("https://www.store.steampowered.com/specials?x=1")).toBe(
      "store.steampowered.com",
    );
    expect(siteOf("store.steampowered.com")).toBe("store.steampowered.com");
    expect(siteOf("http://localhost:8123/shop")).toBe("localhost");
    expect(siteOf("not a site")).toBeNull();
    expect(siteOf("")).toBeNull();
  });
});

describe("reviewTranscript", () => {
  it("says who said what, and the bot's steps, oldest first", () => {
    const text = reviewTranscript([
      [
        { type: "user_message", text: "Find the cheapest flight to Goa" },
        {
          type: "mcp_tool_call",
          toolName: "preview_open",
          input: { url: "https://flights.example/goa" },
        },
        { type: "assistant_message", text: "The cheapest is ₹4,200 on Friday." },
      ],
    ]);
    expect(text).toBe(
      [
        "Person: Find the cheapest flight to Goa",
        `Bot's step: Used preview_open: {"url":"https://flights.example/goa"}`,
        "Bot: The cheapest is ₹4,200 on Friday.",
      ].join("\n"),
    );
  });
});

describe("memoryReviewPrompt", () => {
  it("lists the notes with ids, marks the person's own, and asks for lines", () => {
    const prompt = memoryReviewPrompt({
      botName: "Nova",
      notes: [
        { id: "3", text: "Prefers rupees.", site: null, origin: "review" },
        { id: "5", text: "Lives in Pune.", site: null, origin: "you" },
        {
          id: "7",
          text: "Deals are under Specials.",
          site: "store.steampowered.com",
          origin: "review",
        },
      ],
      ownNotes: "Started a price list.",
      transcript: "Person: hi",
    });
    expect(prompt).toContain("n3: Prefers rupees.");
    expect(prompt).toContain("n5 (yours): Lives in Pune.");
    expect(prompt).toContain("n7 [store.steampowered.com]: Deals are under Specials.");
    expect(prompt).toContain(
      "ADD site <the website's address, such as shop.example.com> | <note about that website>",
    );
    expect(prompt).toContain("<own_file>\nStarted a price list.\n</own_file>");
  });
});

describe("readReviewAnswer", () => {
  it("reads each kind of line, and skips what it can't read", () => {
    const answer = readReviewAnswer(
      [
        "ADD | The person wants prices in rupees.",
        "- ADD site https://www.store.steampowered.com/x | Specials are sorted by discount.",
        "CHANGE n3 | Prefers short replies.",
        "FORGET n9",
        "SKILL | Steam price checks | The person corrected how regional prices are read.",
        "ADD site not-a-site | ignored",
        "ADD site Pixel Games Store (localhost:41319) | Prices show after choosing a region.",
        "something else",
        "NONE",
      ].join("\n"),
    );
    expect(answer.ops).toEqual([
      { type: "add", site: null, text: "The person wants prices in rupees." },
      { type: "add", site: "store.steampowered.com", text: "Specials are sorted by discount." },
      { type: "change", id: "3", text: "Prefers short replies." },
      { type: "forget", id: "9" },
      { type: "add", site: "localhost", text: "Prices show after choosing a region." },
    ]);
    expect(answer.skill).toEqual({
      name: "Steam price checks",
      why: "The person corrected how regional prices are read.",
    });
  });

  it("keeps at most the allowed number of changes", () => {
    const many = Array.from(
      { length: MAX_REVIEW_OPS + 5 },
      (_, index) => `ADD | Note ${index}`,
    ).join("\n");
    expect(readReviewAnswer(many).ops).toHaveLength(MAX_REVIEW_OPS);
  });
});

describe("planReviewChanges", () => {
  const notes: ReadonlyArray<LearnedNote> = [
    { id: "1", text: "Prefers rupees.", site: null, origin: "review" },
    { id: "2", text: "Lives in Pune.", site: null, origin: "you" },
    {
      id: "3",
      text: "Deals are under Specials.",
      site: "store.steampowered.com",
      origin: "review",
    },
  ];

  it("never touches the person's own notes", () => {
    const planned = planReviewChanges(notes, [
      { type: "change", id: "2", text: "Lives in Mumbai." },
      { type: "forget", id: "2" },
    ]);
    expect(planned).toEqual({ adds: [], changes: [], forgets: [] });
  });

  it("changes, forgets, and adds, but no near-copies", () => {
    const planned = planReviewChanges(notes, [
      { type: "change", id: "1", text: "Prefers prices in rupees, with tax." },
      { type: "forget", id: "3" },
      { type: "add", text: "prefers RUPEES", site: null },
      { type: "add", text: "Lives in Pune!", site: null },
      {
        type: "add",
        text: "Search results need a reload to sort.",
        site: "store.steampowered.com",
      },
      { type: "add", text: "x".repeat(NOTE_MAX + 50), site: null },
    ]);
    expect(planned.changes).toEqual([
      { id: "1", before: "Prefers rupees.", after: "Prefers prices in rupees, with tax." },
    ]);
    expect(planned.forgets.map((note) => note.id)).toEqual(["3"]);
    expect(planned.adds).toEqual([
      { text: "prefers RUPEES", site: null },
      { text: "Search results need a reload to sort.", site: "store.steampowered.com" },
      { text: "x".repeat(NOTE_MAX), site: null },
    ]);
  });

  it("stops adding at the limit", () => {
    const full = Array.from({ length: MAX_NOTES }, (_, index) => ({
      id: String(index),
      text: `Fact ${index}`,
      site: null,
      origin: "review" as const,
    }));
    expect(planReviewChanges(full, [{ type: "add", text: "One more", site: null }]).adds).toEqual(
      [],
    );
  });
});

describe("learnedNotesSections", () => {
  it("writes learned notes, and site notes grouped by website", () => {
    const text = learnedNotesSections([
      { id: "1", text: "Prefers rupees.", site: null, origin: "review" },
      {
        id: "2",
        text: "Deals are under Specials.",
        site: "store.steampowered.com",
        origin: "review",
      },
      { id: "3", text: "Sorting needs a reload.", site: "store.steampowered.com", origin: "you" },
    ]).join("\n");
    expect(text).toContain("## What you've learned");
    expect(text).toContain("<learned_notes>\n- Prefers rupees.\n</learned_notes>");
    expect(text).toContain("## Websites");
    expect(text).toContain(
      "store.steampowered.com:\n- Deals are under Specials.\n- Sorting needs a reload.",
    );
    expect(learnedNotesSections([])).toEqual([]);
  });
});
