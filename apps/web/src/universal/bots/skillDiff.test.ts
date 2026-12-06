import { describe, expect, it } from "vite-plus/test";

import { foldUnchanged, lineDiff } from "./skillDiff";

describe("what an update would change", () => {
  it("marks kept, removed and added lines in order", () => {
    expect(
      lineDiff(
        "1. Open the page.\n2. Find the price.",
        "1. Open the page in the browser.\n2. Find the price.\n3. Note it.",
      ),
    ).toEqual([
      { kind: "removed", text: "1. Open the page." },
      { kind: "added", text: "1. Open the page in the browser." },
      { kind: "same", text: "2. Find the price." },
      { kind: "added", text: "3. Note it." },
    ]);
  });

  it("finds nothing to change in the same text", () => {
    expect(lineDiff("a\nb", "a\nb").every((line) => line.kind === "same")).toBe(true);
  });

  it("folds long unchanged stretches, keeping context around changes", () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n");
    const after = before.replace("line 10", "line ten");
    const rows = foldUnchanged(lineDiff(before, after));
    expect(rows[0]).toEqual({ kind: "skipped", count: 8 });
    expect(
      rows.filter((row) => row.kind !== "skipped").map((row) => ("text" in row ? row.text : "")),
    ).toEqual(["line 8", "line 9", "line 10", "line ten", "line 11", "line 12"]);
    expect(rows.at(-1)).toEqual({ kind: "skipped", count: 7 });
  });
});
