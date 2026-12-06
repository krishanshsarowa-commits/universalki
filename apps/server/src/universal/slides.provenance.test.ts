import { expect, test } from "vite-plus/test";
import {
  auditDeck,
  DECK_DIMENSIONS,
  deckToHtml,
  evaluateDeck,
  lintDeck,
  normalizeSourceUrl,
  parseDeckInput,
  presentationBriefToPrompt,
  provenanceNote,
} from "@t3tools/shared/universal/slides";

test("serializes a presentation brief deterministically for the agent", () => {
  expect(
    presentationBriefToPrompt({
      topic: "Quarterly product review",
      audience: "Executive team",
      style: "professional",
      aspectRatio: "16:9",
      workflow: "guided",
      recipeId: "executive-board-update",
    }),
  ).toBe(
    [
      "Presentation brief:",
      "- Topic: Quarterly product review",
      "- Audience: Executive team",
      "- Objective: Not specified",
      "- Slide count: Auto",
      "- Style: professional",
      "- Aspect ratio: 16:9",
      "- Workflow: guided",
      "- Recipe: executive-board-update (Executive Board Update)",
      "- Recommended theme: boardroom",
      "- Recipe narrative: Executive summary -> KPI scorecard -> Progress -> Risks -> Strategic choices -> Next-quarter priorities -> Decisions needed",
    ].join("\n"),
  );
});

test("normalizes stable IDs and preserves paired chart labels through provenance parsing", () => {
  const deck = parseDeckInput({
    title: "Evidence-backed deck",
    sources: [{ id: "1", title: "Primary study", url: "https://example.com/study" }],
    slides: [
      {
        title: "Finding",
        layout: "chart",
        source_ids: ["1"],
        chart: {
          type: "bar",
          labels: ["Valid", "Discarded", "Final"],
          data: [10, "not-a-number", 30],
        },
        data_class: "scenario",
        scenario_label: "Illustrative parsing fixture",
      },
    ],
  });

  expect(deck).not.toBeNull();
  expect(deck!.aspectRatio).toBe("16:9");
  expect(deck!.slides[0]!.id).toBe("s01");
  expect(deck!.slides[0]!.chart).toEqual({
    type: "bar",
    labels: ["Valid", "Final"],
    data: [10, 30],
  });
  expect(auditDeck(deck!)).toEqual({ errors: [], warnings: [] });
});

test("preserves selected deck metadata while accepting legacy decks", () => {
  const selected = parseDeckInput({
    title: "Selected recipe",
    aspect_ratio: "4:3",
    recipe_id: "academic-review",
    slides: [{ title: "Opening" }],
  });
  const legacy = parseDeckInput({ title: "Legacy", slides: [{ title: "Opening" }] });

  expect(selected).toMatchObject({ aspectRatio: "4:3", recipeId: "academic-review" });
  expect(legacy).toMatchObject({ aspectRatio: "16:9" });
});

test("blocks unresolved citations and unlabelled scenarios before rendering", () => {
  const deck = parseDeckInput({
    title: "Audit failure",
    slides: [
      { title: "Unknown source", data_class: "sourced", source_ids: ["404"] },
      { title: "Forecast", data_class: "scenario" },
    ],
  });

  expect(deck).not.toBeNull();
  const audit = auditDeck(deck!);
  expect(audit.errors.join(" ")).toContain("unknown source ID");
  expect(audit.errors.join(" ")).toContain("scenario_label");
});

test("blocks layouts that would silently fall back in the rendered deck", () => {
  const deck = parseDeckInput({
    title: "Renderability failure",
    slides: [
      { title: "Photo", layout: "image-left" },
      { title: "Trend", layout: "chart" },
      { title: "Metric", layout: "stat" },
    ],
  });

  expect(deck).not.toBeNull();
  const errors = auditDeck(deck!).errors.join(" ");
  expect(errors).toContain("no valid image");
  expect(errors).toContain("no valid chart data");
  expect(errors).toContain("no stat value");
});

test("renders compact citation footnotes and full source URLs in speaker notes", () => {
  const deck = parseDeckInput({
    title: "Cited deck",
    sources: [{ id: "1", title: "Primary study", url: "https://example.com/study" }],
    slides: [
      { title: "Evidence", body: "Supported claim.", data_class: "sourced", source_ids: ["1"] },
    ],
  });

  expect(deck).not.toBeNull();
  expect(deckToHtml(deck!)).toContain("[1] Primary study");
  expect(provenanceNote(deck!, deck!.slides[0]!)).toContain("https://example.com/study");
});

test("shares 4:3 canvas dimensions across HTML and print", () => {
  const deck = parseDeckInput({
    title: "Classic canvas",
    aspect_ratio: "4:3",
    slides: [{ title: "Opening" }],
  });

  expect(deck).not.toBeNull();
  expect(DECK_DIMENSIONS[deck!.aspectRatio]).toEqual({ width: 10, height: 7.5 });
  expect(deckToHtml(deck!)).toContain("aspect-ratio: 10 / 7.5");
  expect(deckToHtml(deck!)).toContain("@page { size: 10in 7.5in; margin: 0; }");
});

test("rejects executable data images and reports bullet overflow without deleting content", () => {
  const deck = parseDeckInput({
    title: "Unsafe deck",
    slides: [
      {
        title: "Payload",
        layout: "image-left",
        image: { url: 'data:image/png;base64,x" onerror="alert(1)' },
        bullets: ["1", "2", "3", "4", "5", "6"],
      },
    ],
  });
  expect(deck).not.toBeNull();
  expect(deck!.slides[0]!.image).toBeUndefined();
  expect(deck!.slides[0]!.bullets).toHaveLength(6);
  expect(auditDeck(deck!).errors.join(" ")).toContain("supports at most 5");
});

test("grounds declared sources in the trusted conversation ledger", () => {
  const deck = parseDeckInput({
    title: "Ledger check",
    sources: [{ id: "1", title: "Claimed report", url: "https://example.com/report" }],
    slides: [
      { title: "Finding", body: "Claim", bullets: ["Supporting detail"], source_ids: ["1"] },
    ],
  });
  expect(deck).not.toBeNull();
  expect(auditDeck(deck!, new Set()).errors.join(" ")).toContain("trusted research");
  expect(
    auditDeck(deck!, new Set([normalizeSourceUrl("https://example.com/report")!])).errors,
  ).toEqual([]);
});

test("scores unsourced claims as ungrounded and enforces one-third layout variety", () => {
  const unsourced = parseDeckInput({
    title: "Claims",
    slides: [{ title: "Claim", body: "Unsupported." }],
  });
  const monotone = parseDeckInput({
    title: "Monotone",
    slides: [
      { title: "Break", layout: "statement" },
      ...Array.from({ length: 5 }, (_, index) => ({
        title: `Bullet ${index + 1}`,
        layout: "bullets",
      })),
    ],
  });
  expect(evaluateDeck(unsourced!).dimensions.provenance).toBe(0);
  expect(lintDeck(monotone!).join(" ")).toContain("at least 2");
});

test("rejects title-only and underdeveloped slides before design scoring", () => {
  const thin = parseDeckInput({
    title: "Thin deck",
    slides: [
      { title: "Empty", layout: "statement" },
      { title: "Too little", layout: "bullets", bullets: ["One detail"] },
    ],
  });
  const noVisuals = parseDeckInput({
    title: "Text-only deck",
    slides: Array.from({ length: 6 }, (_, index) => ({
      title: `Slide ${index + 1}`,
      layout: index % 2 ? "statement" : "bullets",
      body: "A complete supporting sentence.",
      bullets: index % 2 ? undefined : ["A second supporting detail."],
    })),
  });

  expect(auditDeck(thin!).errors.join(" ")).toContain("has only a title");
  expect(auditDeck(thin!).errors.join(" ")).toContain("underdeveloped");
  expect(
    evaluateDeck(parseDeckInput({ title: "Empty", slides: [{ title: "Only title" }] })!).dimensions
      .provenance,
  ).toBe(0);
  expect(lintDeck(noVisuals!).join(" ")).toContain("image or chart");
});

test("renders negative bars from a zero baseline and rejects negative pie slices", () => {
  const bar = parseDeckInput({
    title: "Signed values",
    slides: [
      {
        title: "Change",
        layout: "chart",
        chart: { type: "bar", labels: ["Loss", "Gain"], data: [-4, 6] },
      },
    ],
  });
  const pie = parseDeckInput({
    title: "Invalid pie",
    slides: [
      {
        title: "Share",
        layout: "chart",
        chart: { type: "pie", labels: ["A", "B"], data: [-1, 2] },
      },
    ],
  });
  expect(deckToHtml(bar!)).not.toContain('height="-');
  expect(auditDeck(pie!).errors.join(" ")).toContain("pie chart with negative values");
});
