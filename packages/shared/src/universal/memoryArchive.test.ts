import { assert, describe, it } from "@effect/vitest";

import {
  appendMemoryArchive,
  BOT_MEMORY_BYTE_BUDGET,
  BOT_RUN_LOG_LIMIT,
  compactRunLogSummary,
  formatRunLogMarkdown,
  planMemoryArchive,
  skillAutomationPrefill,
  utf8ByteLength,
} from "./memoryArchive.ts";

describe("memoryArchive", () => {
  it("leaves MEMORY.md untouched when within the 4 KB budget", () => {
    const content = "# Notes\n\n- Prefers concise answers.\n- Lives in Bengaluru.\n";
    const plan = planMemoryArchive(content);
    assert.equal(plan.active, content);
    assert.deepEqual(plan.archivedLines, []);
  });

  it("rotates oldest bullets into archive until active MEMORY.md fits 4 KB", () => {
    const bullets = Array.from(
      { length: 80 },
      (_, i) => `- Note ${String(i + 1).padStart(2, "0")}: ${"details ".repeat(10)}`,
    );
    const content = `# Notes\n\n${bullets.join("\n")}\n`;
    assert.isAbove(utf8ByteLength(content), BOT_MEMORY_BYTE_BUDGET);

    const plan = planMemoryArchive(content);
    assert.isAtMost(utf8ByteLength(plan.active), BOT_MEMORY_BYTE_BUDGET);
    assert.isAbove(plan.archivedLines.length, 0);
    assert.include(plan.active, "# Notes");
    assert.include(plan.active, "Note 80:");
    assert.include(plan.archivedLines[0]!, "Note 01:");

    // Running again on the active portion is a no-op.
    const second = planMemoryArchive(plan.active);
    assert.deepEqual(second.archivedLines, []);
  });

  it("rotates oldest plain paragraphs when MEMORY.md has no bullet lists", () => {
    const paragraphs = Array.from(
      { length: 40 },
      (_, i) => `Paragraph ${i + 1}: ${"long note text ".repeat(12)}`,
    );
    const content = `# Notes\n\n${paragraphs.join("\n\n")}\n`;
    const plan = planMemoryArchive(content, 1024);
    assert.isAtMost(utf8ByteLength(plan.active), 1024);
    assert.include(plan.active, "Paragraph 40:");
    assert.include(plan.archivedLines[0]!, "Paragraph 1:");
  });

  it("appends archived entries once and skips duplicates", () => {
    const first = appendMemoryArchive(
      "",
      ["- Old preference A", "Plain note B"],
      "2026-11-30T08:00:00Z",
    );
    assert.include(first, "# Memory archive");
    assert.include(first, "## Archived 2026-11-30T08:00:00Z");
    assert.include(first, "- Old preference A");
    assert.include(first, "- Plain note B");

    const second = appendMemoryArchive(
      first,
      ["- Old preference A", "- Fresh note C"],
      "2026-11-30T09:00:00Z",
    );
    assert.equal(second.split("Old preference A").length - 1, 1);
    assert.include(second, "## Archived 2026-11-30T09:00:00Z");
    assert.include(second, "- Fresh note C");
  });

  it("formats at most 40 recent runs into markdown", () => {
    const entries = Array.from({ length: 45 }, (_, i) => ({
      runId: `run-${i}`,
      threadId: `thread-${i}`,
      title: `Task ${i}`,
      status: (i % 5 === 0 ? "failed" : "completed") as "completed" | "failed",
      summary: `Summary   for\nrun ${i}`,
      finishedAt: Date.UTC(2026, 10, 30, 10, i),
    }));
    const md = formatRunLogMarkdown(entries);
    const bulletCount = md.split("\n").filter((line) => line.startsWith("- ")).length;
    assert.equal(bulletCount, BOT_RUN_LOG_LIMIT);
    assert.include(md, "failed | Task 0: Summary for run 0");
    assert.include(md, "done | Task 1: Summary for run 1");
    assert.notInclude(md, "Task 44");
    assert.equal(compactRunLogSummary("   "), "(no summary)");
  });

  it("builds automation prefill from a skill without em dashes", () => {
    const prefill = skillAutomationPrefill({
      name: "steam-sale-scan",
      description: "Check Steam discounts for wishlist games.",
    });
    assert.equal(prefill.title, "Steam Sale Scan");
    assert.include(prefill.prompt, "skills/steam-sale-scan/SKILL.md");
    assert.include(prefill.prompt, "Check Steam discounts");
    assert.notInclude(prefill.prompt, "—");
  });
});
