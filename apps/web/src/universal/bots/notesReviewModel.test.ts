import type { UniversalNoteReview } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { reviewSummary } from "./notesReviewModel";

const review = (overrides: Partial<UniversalNoteReview>): UniversalNoteReview => ({
  reviewId: "review:1",
  botId: "bot-1",
  threadId: ThreadId.make("universal-bot:nova"),
  runId: "run-1",
  status: "applied",
  added: [],
  changed: [],
  forgotten: [],
  skill: null,
  at: 0,
  ...overrides,
});

describe("reviewSummary", () => {
  it("counts what changed, leaving out what didn't", () => {
    const note = { text: "Prefers rupees.", site: null };
    expect(
      reviewSummary(
        "Nova",
        review({ added: [note, note], changed: [{ before: "a", after: "b" }] }),
      ),
    ).toBe("Nova updated its notes: 2 added, 1 changed.");
    expect(reviewSummary("Nova", review({ forgotten: [note] }))).toBe(
      "Nova updated its notes: 1 forgotten.",
    );
  });

  it("says when changes were undone, and when only a skill is suggested", () => {
    expect(reviewSummary("Nova", review({ status: "undone" }))).toBe(
      "Nova's note changes were undone.",
    );
    expect(
      reviewSummary(
        "Nova",
        review({ status: "none", skill: { name: "Price checks", why: "It worked each time." } }),
      ),
    ).toBe("Nova thinks how it did this is worth saving as a skill: It worked each time.");
  });
});
