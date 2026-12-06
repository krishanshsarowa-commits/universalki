export interface DiffLine {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
}

/** Beyond this many line pairs the diff just shows the old text out and the new text in. */
const MAX_CELLS = 4_000_000;

/** What would change between two versions of a skill, line by line, the way most diffs read. */
export function lineDiff(before: string, after: string): ReadonlyArray<DiffLine> {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (a.length * b.length > MAX_CELLS) {
    return [
      ...a.map((text) => ({ kind: "removed" as const, text })),
      ...b.map((text) => ({ kind: "added" as const, text })),
    ];
  }
  // Longest common subsequence, filled from the end so it can be walked from the start.
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        a[i] === b[j]
          ? lengths[(i + 1) * width + j + 1]! + 1
          : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
  }
  const lines: Array<DiffLine> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i]! });
      i += 1;
      j += 1;
    } else if (lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!) {
      lines.push({ kind: "removed", text: a[i]! });
      i += 1;
    } else {
      lines.push({ kind: "added", text: b[j]! });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) lines.push({ kind: "removed", text: a[i]! });
  for (; j < b.length; j += 1) lines.push({ kind: "added", text: b[j]! });
  return lines;
}

export type DiffRow = DiffLine | { readonly kind: "skipped"; readonly count: number };

/** Long unchanged stretches fold away, keeping a little context around each change. */
export function foldUnchanged(lines: ReadonlyArray<DiffLine>, context = 2): ReadonlyArray<DiffRow> {
  const near = lines.map((_, index) =>
    lines
      .slice(Math.max(0, index - context), index + context + 1)
      .some((line) => line.kind !== "same"),
  );
  const rows: Array<DiffRow> = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (line.kind === "same" && !near[index]) {
      skipped += 1;
      return;
    }
    if (skipped > 0) rows.push({ kind: "skipped", count: skipped });
    skipped = 0;
    rows.push(line);
  });
  if (skipped > 0) rows.push({ kind: "skipped", count: skipped });
  return rows;
}
