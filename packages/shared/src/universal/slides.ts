// @effect-diagnostics preferSchemaOverJson:off -- Preserved standalone artifact format embeds escaped JSON for portable exports.
// AI Slides: deck schema + self-contained HTML presentation renderer.
// The model produces the deck JSON as create_slides tool input; this module
// turns it into a standalone HTML artifact (keyboard nav, slide counter,
// print-to-PDF via @media print : one slide per page).
//
// Design system: see src/agent/SLIDES_DESIGN.md. Four themes, five layouts,
// type-as-hero : the "designed" look comes from oversized typography, one
// strong accent per theme, and layout variety, not decoration.

export type SlideLayout =
  | "bullets"
  | "statement"
  | "stat"
  | "quote"
  | "two-col"
  | "image-left"
  | "image-right"
  | "full-bleed"
  | "chart";

export type ChartType = "bar" | "line" | "pie";

/** A single-series chart. labels[i] pairs with data[i]. */
export interface ChartSpec {
  type: ChartType;
  labels: string[];
  data: number[];
}

export interface SlideImage {
  url: string;
  /** Attribution/credit line, shown small in a corner. */
  credit?: string | undefined;
  /** Alt text for accessibility. */
  alt?: string | undefined;
}

export type SlideDataClass = "sourced" | "scenario";
export type DeckAspectRatio = "16:9" | "4:3";
export type DeckTheme = "minimal" | "boardroom" | "editorial" | "bold" | "neon" | "gradient";

export const DECK_DIMENSIONS: Record<DeckAspectRatio, { width: number; height: number }> = {
  "16:9": { width: 10, height: 5.625 },
  "4:3": { width: 10, height: 7.5 },
};

export interface DeckStyleTokens {
  background: string;
  foreground: string;
  muted: string;
  accent: string;
  headingFont?: string | undefined;
  bodyFont?: string | undefined;
}

export interface PresentationTemplateProfile {
  name: string;
  slideCount: number;
  aspectRatio: DeckAspectRatio;
  layouts: string[];
  styleTokens: DeckStyleTokens;
}

export interface DeckRecipe {
  id: string;
  title: string;
  category: string;
  description: string;
  recommendedTheme: DeckTheme;
  recommendedStyle: PresentationBrief["style"];
  narrative: readonly string[];
  styleTokens?: DeckStyleTokens | undefined;
}

export const DECK_RECIPES: readonly DeckRecipe[] = [
  {
    id: "demo-day-pitch",
    title: "Demo Day Pitch",
    category: "Fundraising",
    description: "A concise investor story built around traction and the ask.",
    recommendedTheme: "bold",
    recommendedStyle: "creative",
    narrative: [
      "Problem",
      "Solution",
      "Market",
      "Product",
      "Traction",
      "Business model",
      "Team",
      "Fundraise ask",
    ],
  },
  {
    id: "executive-board-update",
    title: "Executive Board Update",
    category: "Corporate Strategy",
    description: "Decision-focused progress, risks, and priorities for leadership.",
    recommendedTheme: "boardroom",
    recommendedStyle: "professional",
    narrative: [
      "Executive summary",
      "KPI scorecard",
      "Progress",
      "Risks",
      "Strategic choices",
      "Next-quarter priorities",
      "Decisions needed",
    ],
  },
  {
    id: "b2b-sales-proposal",
    title: "B2B Sales Proposal",
    category: "B2B Sales",
    description: "A buyer-centered case from pain points to implementation.",
    recommendedTheme: "gradient",
    recommendedStyle: "professional",
    narrative: [
      "Buyer context",
      "Current pain",
      "Proposed solution",
      "Value case",
      "Proof",
      "Implementation plan",
      "Commercial next step",
    ],
  },
  {
    id: "academic-review",
    title: "Academic Review",
    category: "Academic",
    description: "A sourced synthesis of a research field and its open questions.",
    recommendedTheme: "editorial",
    recommendedStyle: "professional",
    narrative: [
      "Research question",
      "Scope and method",
      "Literature landscape",
      "Areas of consensus",
      "Areas of disagreement",
      "Evidence gaps",
      "Implications",
    ],
  },
  {
    id: "training-explainer",
    title: "Training Explainer",
    category: "Training",
    description: "Teach a concept progressively with examples and a recap.",
    recommendedTheme: "minimal",
    recommendedStyle: "professional",
    narrative: [
      "Learning objectives",
      "Core concept",
      "How it works",
      "Worked example",
      "Common mistakes",
      "Practice",
      "Key takeaways",
    ],
  },
  {
    id: "data-kpi-review",
    title: "Data & KPI Review",
    category: "Data & KPI",
    description: "Turn performance data into trends, drivers, and actions.",
    recommendedTheme: "neon",
    recommendedStyle: "professional",
    narrative: [
      "Headline performance",
      "KPI scorecard",
      "Trend analysis",
      "Drivers",
      "Segment breakdown",
      "Risks and anomalies",
      "Actions and owners",
    ],
  },
  {
    id: "geometric-marketing-campaign",
    title: "Geometric Marketing Campaign",
    category: "Marketing",
    description: "A warm geometric campaign story from audience need to channel rollout.",
    recommendedTheme: "editorial",
    recommendedStyle: "creative",
    narrative: [
      "Campaign thesis",
      "Market context",
      "Goals",
      "Audience",
      "Brand promise",
      "Channel strategy",
      "Content system",
      "Rollout",
      "Success measures",
      "Next step",
    ],
    styleTokens: {
      background: "#fff0f0",
      foreground: "#14120f",
      muted: "#a34b4b",
      accent: "#cd4b4b",
      headingFont: "Garet",
      bodyFont: "Telegraf",
    },
  },
  {
    id: "neon-creative-brief",
    title: "Neon Creative Brief",
    category: "Creative Brief",
    description: "An electric creative brief built for campaign alignment and approval.",
    recommendedTheme: "neon",
    recommendedStyle: "creative",
    narrative: [
      "Brief challenge",
      "Objective",
      "Audience",
      "Brand background",
      "Campaign idea",
      "Creative direction",
      "Components",
      "Timeline",
      "Success metrics",
      "Approval",
    ],
    styleTokens: {
      background: "#000000",
      foreground: "#fff4e2",
      muted: "#91a5cc",
      accent: "#195ffa",
      headingFont: "Public Sans",
      bodyFont: "Public Sans",
    },
  },
  {
    id: "minimal-professional",
    title: "Minimal Professional",
    category: "Professional",
    description: "A restrained neutral presentation for clear, formal communication.",
    recommendedTheme: "minimal",
    recommendedStyle: "professional",
    narrative: [
      "Purpose",
      "Overview",
      "Background",
      "Goals",
      "Discussion",
      "Process",
      "Results",
      "Analysis",
      "Conclusion",
    ],
    styleTokens: {
      background: "#f0efe5",
      foreground: "#353534",
      muted: "#77776f",
      accent: "#353534",
      headingFont: "Abril Fatface",
      bodyFont: "Merriweather",
    },
  },
  {
    id: "bold-marketing-strategy",
    title: "Bold Marketing Strategy",
    category: "Marketing",
    description: "A decisive strategy deck combining commercial evidence with a clear plan.",
    recommendedTheme: "bold",
    recommendedStyle: "professional",
    narrative: [
      "Strategic context",
      "Objectives",
      "Target market",
      "Competitive review",
      "Marketing strategies",
      "Budget",
      "Timeline",
      "Recommendation",
    ],
    styleTokens: {
      background: "#fffef7",
      foreground: "#134686",
      muted: "#424242",
      accent: "#ed3f27",
      headingFont: "Poppins",
      bodyFont: "Poppins",
    },
  },
  {
    id: "minimal-marketing-portfolio",
    title: "Minimal Marketing Portfolio",
    category: "Portfolio",
    description: "A monochrome portfolio that keeps projects, experience, and proof central.",
    recommendedTheme: "minimal",
    recommendedStyle: "professional",
    narrative: [
      "Positioning",
      "Profile",
      "Vision and mission",
      "Strategy",
      "Selected projects",
      "Experience",
      "Capabilities",
      "Proof",
      "Contact",
    ],
    styleTokens: {
      background: "#f1f1f1",
      foreground: "#242323",
      muted: "#6b6b6b",
      accent: "#8b8b8b",
      headingFont: "Montserrat",
      bodyFont: "Montserrat",
    },
  },
  {
    id: "illustrated-marketing-portfolio",
    title: "Illustrated Marketing Portfolio",
    category: "Portfolio",
    description: "An editorial portfolio pairing oversized typography with human imagery.",
    recommendedTheme: "editorial",
    recommendedStyle: "creative",
    narrative: [
      "Introduction",
      "Work vision",
      "Work mission",
      "Strategy",
      "Selected projects",
      "Experience",
      "Why choose me",
      "Collaboration",
      "Contact",
    ],
    styleTokens: {
      background: "#f1f1f1",
      foreground: "#202020",
      muted: "#686868",
      accent: "#9f3a2a",
      headingFont: "Proxima Nova Condensed",
      bodyFont: "Open Sauce",
    },
  },
];

export function getDeckRecipe(id?: string): DeckRecipe | undefined {
  return id ? DECK_RECIPES.find((recipe) => recipe.id === id) : undefined;
}

const promptMetadata = (value: string | undefined, max = 120) =>
  value
    ?.replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max) || "";

export interface PresentationBrief {
  topic: string;
  audience?: string | undefined;
  objective?: string | undefined;
  slideCount?: number | undefined;
  style: "professional" | "creative";
  aspectRatio: "auto" | DeckAspectRatio;
  workflow: "fast" | "guided";
  recipeId?: string | undefined;
  template?: PresentationTemplateProfile | undefined;
}

/** Stable prompt context shared by the Slides UI and the agent submission path. */
export function presentationBriefToPrompt(brief: PresentationBrief): string {
  const optional = (value?: string) => value?.trim() || "Not specified";
  const recipe = getDeckRecipe(brief.recipeId);
  const slideCount =
    typeof brief.slideCount === "number" &&
    Number.isFinite(brief.slideCount) &&
    brief.slideCount > 0
      ? Math.round(brief.slideCount)
      : "Auto";
  return [
    "Presentation brief:",
    `- Topic: ${brief.topic.trim()}`,
    `- Audience: ${optional(brief.audience)}`,
    `- Objective: ${optional(brief.objective)}`,
    `- Slide count: ${slideCount}`,
    `- Style: ${brief.style}`,
    `- Aspect ratio: ${brief.aspectRatio}`,
    `- Workflow: ${brief.workflow}`,
    `- Recipe: ${recipe ? `${recipe.id} (${recipe.title})` : optional(brief.recipeId)}`,
    ...(recipe
      ? [
          `- Recommended theme: ${recipe.recommendedTheme}`,
          `- Recipe narrative: ${recipe.narrative.join(" -> ")}`,
          ...(recipe.styleTokens
            ? [`- Recipe style tokens: ${JSON.stringify(recipe.styleTokens)}`]
            : []),
        ]
      : []),
    ...(brief.template
      ? [
          `- Template: ${promptMetadata(brief.template.name)} (${brief.template.slideCount} reference slides)`,
          `- Template layouts: ${
            brief.template.layouts
              .map((layout) => promptMetadata(layout, 80))
              .filter(Boolean)
              .slice(0, 16)
              .join(", ") || "Not named"
          }`,
          `- Template style tokens: ${JSON.stringify({
            ...brief.template.styleTokens,
            headingFont: promptMetadata(brief.template.styleTokens.headingFont, 80) || undefined,
            bodyFont: promptMetadata(brief.template.styleTokens.bodyFont, 80) || undefined,
          })}`,
        ]
      : []),
  ].join("\n");
}

/** A source carried from research into the deck, rather than left in chat history. */
export interface DeckSource {
  id: string;
  title: string;
  url: string;
  retrievedAt?: string | undefined;
}

export interface DeckSlide {
  /** Stable within a deck; generated deterministically when omitted by the model. */
  id: string;
  title: string;
  /** Bullet points; rendered as a list ('bullets' / 'two-col' layouts). */
  bullets?: string[] | undefined;
  /** Free-form paragraph text, rendered under the title. */
  body?: string | undefined;
  /** Speaker notes; hidden in the deck, shown in print. */
  notes?: string | undefined;
  /** Slide layout (default 'bullets'). */
  layout?: SlideLayout | undefined;
  /** Big number/figure for the 'stat' layout (e.g. "87.8%"). */
  stat?: string | undefined;
  /** Caption under the stat. */
  statLabel?: string | undefined;
  /** Quote text for the 'quote' layout. */
  quote?: string | undefined;
  /** Quote attribution. */
  attribution?: string | undefined;
  /** Image for the image-left / image-right / full-bleed layouts. */
  image?: SlideImage | undefined;
  /** Data chart for the 'chart' layout. */
  chart?: ChartSpec | undefined;
  /** IDs from Deck.sources that support factual content on this slide. */
  sourceIds?: string[] | undefined;
  /** Mark modeled targets, forecasts, and examples so they are not presented as facts. */
  dataClass?: SlideDataClass | undefined;
  /** Visible qualifier for scenario / illustrative slides. */
  scenarioLabel?: string | undefined;
}

export interface Deck {
  title: string;
  subtitle?: string | undefined;
  theme?: DeckTheme | undefined;
  aspectRatio: DeckAspectRatio;
  recipeId?: string | undefined;
  styleTokens?: DeckStyleTokens | undefined;
  sources?: DeckSource[] | undefined;
  slides: DeckSlide[];
}

export interface DeckAudit {
  errors: string[];
  warnings: string[];
}

export interface DeckEvaluation {
  score: number;
  passed: boolean;
  dimensions: {
    correctness: number;
    provenance: number;
    design: number;
  };
  issues: string[];
}

export interface ThemeTokens {
  bg: string;
  fg: string;
  muted: string;
  accent: string;
  onAccent: string;
  surface: string;
  headingFont: string;
  bodyFont: string;
  headingWeight: number;
  uppercase: boolean;
}

export const DECK_THEMES: Record<DeckTheme, ThemeTokens> = {
  minimal: {
    bg: "#ffffff",
    fg: "#111827",
    muted: "#6b7280",
    accent: "#f59e0b",
    onAccent: "#111827",
    surface: "#f9fafb",
    headingFont: "'Inter', system-ui, sans-serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    headingWeight: 700,
    uppercase: false,
  },
  boardroom: {
    bg: "#0b1526",
    fg: "#f8fafc",
    muted: "#94a3b8",
    accent: "#d4af37",
    onAccent: "#0b1526",
    surface: "#12203a",
    headingFont: "'Playfair Display', Georgia, serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    headingWeight: 700,
    uppercase: false,
  },
  editorial: {
    bg: "#faf7f2",
    fg: "#1c1917",
    muted: "#78716c",
    accent: "#dc2626",
    onAccent: "#faf7f2",
    surface: "#f0eae0",
    headingFont: "'Playfair Display', Georgia, serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    headingWeight: 700,
    uppercase: false,
  },
  bold: {
    bg: "#0a0a0a",
    fg: "#fafafa",
    muted: "#a1a1aa",
    accent: "#dfe104",
    onAccent: "#0a0a0a",
    surface: "#18181b",
    headingFont: "'Inter', system-ui, sans-serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    headingWeight: 800,
    uppercase: true,
  },
  // Dark finance / trading mood: near-black + acid-lime accent (no uppercase, unlike `bold`).
  neon: {
    bg: "#0a0a0a",
    fg: "#f4f4f5",
    muted: "#8a8f98",
    accent: "#ccff00",
    onAccent: "#0a0a0a",
    surface: "#161616",
    headingFont: "'Inter', system-ui, sans-serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    headingWeight: 700,
    uppercase: false,
  },
  // Teal-on-light. ponytail: solid bg (pptx does t.bg.slice(1)); real gradient bg needs renderer support.
  gradient: {
    bg: "#eaf4f2",
    fg: "#123b40",
    muted: "#4c7176",
    accent: "#2f8f96",
    onAccent: "#ffffff",
    surface: "#ffffff",
    headingFont: "'Inter', system-ui, sans-serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    headingWeight: 700,
    uppercase: false,
  },
};

export function resolveDeckTheme(deck: Pick<Deck, "theme" | "styleTokens">): ThemeTokens {
  const base = DECK_THEMES[deck.theme || "minimal"] || DECK_THEMES.minimal;
  if (!deck.styleTokens) return base;
  const style = deck.styleTokens;
  const fontStack = (font: string | undefined, fallback: string) =>
    font ? `'${font}', ${fallback}` : fallback;
  return {
    ...base,
    bg: style.background,
    fg: style.foreground,
    muted: style.muted,
    accent: style.accent,
    surface: style.background,
    headingFont: fontStack(style.headingFont, base.headingFont),
    bodyFont: fontStack(style.bodyFont, base.bodyFont),
  };
}

/** Embedded in the HTML so exporters (e.g. PPTX) can recover the structured deck. */
export const DECK_DATA_ID = "deck-data";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Only allow http(s) URLs or encoded raster data : blocks markup/CSS breakout. */
function safeImageUrl(u: unknown): string | undefined {
  if (typeof u !== "string") return undefined;
  const s = u.trim();
  if (/^https?:\/\//i.test(s)) return /["'()<>\\]/.test(s) ? undefined : s;
  if (
    s.length <= 2_000_000 &&
    /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(s)
  )
    return s;
  return undefined;
}

/** Citation links are deliberately narrower than image URLs: only normal web pages. */
function safeSourceUrl(u: unknown): string | undefined {
  if (typeof u !== "string") return undefined;
  const s = u.trim();
  if (!/^https?:\/\//i.test(s) || /["'<>\\]/.test(s)) return undefined;
  return s;
}

export function normalizeSourceUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

export function citedSources(deck: Deck, slide: DeckSlide): DeckSource[] {
  if (!slide.sourceIds?.length || !deck.sources?.length) return [];
  const sourceById = new Map(deck.sources.map((source) => [source.id, source]));
  return slide.sourceIds
    .map((id) => sourceById.get(id))
    .filter((source): source is DeckSource => !!source);
}

/** Exact source URLs belong in notes/export metadata; the on-slide citation stays compact. */
export function provenanceNote(deck: Deck, slide: DeckSlide): string {
  const sources = citedSources(deck, slide);
  const sourceText = sources
    .map((source) => `[${source.id}] ${source.title} : ${source.url}`)
    .join("\n");
  const scenario =
    slide.dataClass === "scenario" && slide.scenarioLabel ? `Scenario: ${slide.scenarioLabel}` : "";
  return [scenario, sourceText ? `Sources:\n${sourceText}` : ""].filter(Boolean).join("\n\n");
}

/** Compact, dependency-free SVG for a single-series bar/line/pie chart. Uses theme colors. */
function chartToSvg(c: ChartSpec, t: ThemeTokens): string {
  const data = c.data.filter((n) => Number.isFinite(n));
  const labels = c.labels;
  const n = data.length;
  if (n === 0) return "";
  const W = 800,
    H = 430,
    padL = 56,
    padR = 24,
    padT = 24,
    padB = 56;
  const plotW = W - padL - padR,
    plotH = H - padT - padB;
  const min = Math.min(...data, 0);
  const max = Math.max(...data, 0);
  const range = max - min || 1;
  const py = (v: number) => padT + ((max - v) / range) * plotH;
  const lbl = (i: number) => esc(labels[i] != null ? String(labels[i]) : "");
  const val = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

  if (c.type === "pie") {
    if (data.some((value) => value < 0)) return "";
    const total = data.reduce((a, b) => a + b, 0) || 1;
    const cx = 250,
      cy = H / 2,
      r = 150;
    let angle = -Math.PI / 2;
    const slices = data
      .map((v, i) => {
        const frac = v / total;
        const a2 = angle + frac * Math.PI * 2;
        const large = frac > 0.5 ? 1 : 0;
        const x1 = cx + r * Math.cos(angle),
          y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(a2),
          y2 = cy + r * Math.sin(a2);
        angle = a2;
        // one accent, distinguished by opacity so the "one accent per theme" rule holds
        const op = (1 - i * 0.16).toFixed(2);
        return `<path d="M${cx} ${cy} L${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${t.accent}" fill-opacity="${Math.max(0.3, +op)}" stroke="${t.bg}" stroke-width="2"/>`;
      })
      .join("");
    const legend = data
      .map((v, i) => {
        const y = padT + 12 + i * 34;
        const op = Math.max(0.3, 1 - i * 0.16);
        return `<rect x="470" y="${y}" width="18" height="18" fill="${t.accent}" fill-opacity="${op}"/><text x="496" y="${y + 14}" fill="${t.fg}" font-size="18">${lbl(i)} : ${val(v)} (${Math.round((v / total) * 100)}%)</text>`;
      })
      .join("");
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img">${slices}${legend}</svg>`;
  }

  if (c.type === "line") {
    const step = n > 1 ? plotW / (n - 1) : 0;
    const px = (i: number) => padL + i * step;
    const pts = data.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
    const dots = data
      .map(
        (v, i) =>
          `<circle cx="${px(i).toFixed(1)}" cy="${py(v).toFixed(1)}" r="5" fill="${t.accent}"/>`,
      )
      .join("");
    const xlabels = data
      .map(
        (_, i) =>
          `<text x="${px(i).toFixed(1)}" y="${H - 22}" fill="${t.muted}" font-size="16" text-anchor="middle">${lbl(i)}</text>`,
      )
      .join("");
    const axisY = py(0);
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img"><line x1="${padL}" y1="${axisY}" x2="${W - padR}" y2="${axisY}" stroke="${t.muted}" stroke-opacity="0.4"/><polyline fill="none" stroke="${t.accent}" stroke-width="4" stroke-linejoin="round" points="${pts}"/>${dots}${xlabels}</svg>`;
  }

  // bar (default)
  const slot = plotW / n;
  const bw = Math.min(slot * 0.62, 90);
  const axisY = py(0);
  const bars = data
    .map((v, i) => {
      const x = padL + i * slot + (slot - bw) / 2;
      const valueY = py(v);
      const y = Math.min(valueY, axisY);
      const bh = Math.max(1, Math.abs(valueY - axisY));
      const labelY = v >= 0 ? y - 8 : y + bh + 20;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${t.accent}"/><text x="${(x + bw / 2).toFixed(1)}" y="${labelY.toFixed(1)}" fill="${t.fg}" font-size="16" font-weight="700" text-anchor="middle">${val(v)}</text><text x="${(x + bw / 2).toFixed(1)}" y="${H - 22}" fill="${t.muted}" font-size="16" text-anchor="middle">${lbl(i)}</text>`;
    })
    .join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img"><line x1="${padL}" y1="${axisY}" x2="${W - padR}" y2="${axisY}" stroke="${t.muted}" stroke-opacity="0.4"/>${bars}</svg>`;
}

function renderProvenance(deck: Deck, s: DeckSlide): string {
  const sources = citedSources(deck, s);
  const citations = sources.length
    ? `<div class="sources">Sources: ${sources.map((source) => `<a href="${esc(source.url)}" target="_blank" rel="noreferrer">[${esc(source.id)}] ${esc(source.title)}</a>`).join(" · ")}</div>`
    : "";
  const scenario =
    s.dataClass === "scenario" && s.scenarioLabel
      ? `<div class="scenario-label">Scenario: ${esc(s.scenarioLabel)}</div>`
      : "";
  return `${scenario}${citations}`;
}

function renderSlideInner(
  deck: Deck,
  s: DeckSlide,
  i: number,
  total: number,
  t: ThemeTokens,
): string {
  const num = `<div class="page-num">${String(i + 2).padStart(2, "0")} / ${String(total + 1).padStart(2, "0")}</div>`;
  const watermark = `<div class="watermark" aria-hidden="true">${String(i + 2).padStart(2, "0")}</div>`;
  const provenance = renderProvenance(deck, s);
  const noteText = [s.notes, provenanceNote(deck, s)].filter(Boolean).join("\n\n");
  const notes = noteText
    ? `<aside class="notes"><strong>Notes:</strong> ${esc(noteText)}</aside>`
    : "";
  let layout = s.layout || "bullets";

  const imgUrl = s.image ? safeImageUrl(s.image.url) : undefined;
  const credit = s.image?.credit ? `<div class="credit">${esc(s.image.credit)}</div>` : "";
  // Image layouts silently fall back to bullets if the URL is missing/unsafe.
  if ((layout === "image-left" || layout === "image-right" || layout === "full-bleed") && !imgUrl) {
    layout = "bullets";
  }

  if (layout === "chart" && s.chart && s.chart.data?.length) {
    return `${watermark}<h2>${esc(s.title)}</h2><div class="accent-rule"></div>${s.body ? `<p class="body">${esc(s.body)}</p>` : ""}<div class="chart-wrap">${chartToSvg(s.chart, t)}</div>${provenance}${num}${notes}`;
  }

  if (layout === "full-bleed") {
    const alt = s.image?.alt ? esc(s.image.alt) : "";
    return `<div class="bleed" role="img" aria-label="${alt}" style="background-image:url('${imgUrl}')"></div><div class="bleed-overlay"></div><div class="bleed-content"><h2>${esc(s.title)}</h2>${s.body ? `<p class="body bleed-body">${esc(s.body)}</p>` : ""}</div>${credit}${provenance}${num}${notes}`;
  }

  if (layout === "image-left" || layout === "image-right") {
    const alt = s.image?.alt ? esc(s.image.alt) : esc(s.title);
    const bullets =
      s.bullets && s.bullets.length > 0
        ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
        : "";
    const text = `<div class="split-text"><h2>${esc(s.title)}</h2><div class="accent-rule"></div>${s.body ? `<p class="body">${esc(s.body)}</p>` : ""}${bullets}</div>`;
    const pic = `<div class="split-img"><img src="${imgUrl}" alt="${alt}" loading="lazy">${credit}</div>`;
    const inner = layout === "image-left" ? pic + text : text + pic;
    return `${watermark}<div class="split">${inner}</div>${provenance}${num}${notes}`;
  }

  if (layout === "statement") {
    return `${watermark}<div class="statement"><div class="accent-rule"></div><h2 class="statement-text">${esc(s.title)}</h2>${s.body ? `<p class="body">${esc(s.body)}</p>` : ""}</div>${provenance}${num}${notes}`;
  }

  if (layout === "stat") {
    return `${watermark}<h2>${esc(s.title)}</h2><div class="stat-wrap"><div class="stat">${esc(s.stat || "")}</div><p class="stat-label">${esc(s.statLabel || s.body || "")}</p></div>${provenance}${num}${notes}`;
  }

  if (layout === "quote") {
    return `${watermark}<div class="quote-wrap"><div class="quote-mark" aria-hidden="true">“</div><blockquote class="quote">${esc(s.quote || s.title)}</blockquote>${s.attribution ? `<p class="attribution">: ${esc(s.attribution)}</p>` : ""}</div>${provenance}${num}${notes}`;
  }

  const bullets =
    s.bullets && s.bullets.length > 0
      ? `<ul class="${layout === "two-col" ? "two-col" : ""}">${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
      : "";
  return `${watermark}<h2>${esc(s.title)}</h2><div class="accent-rule"></div>${s.body ? `<p class="body">${esc(s.body)}</p>` : ""}${bullets}${provenance}${num}${notes}`;
}

export function deckToHtml(deck: Deck): string {
  const t = resolveDeckTheme(deck);
  const canvas = DECK_DIMENSIONS[deck.aspectRatio];
  const total = deck.slides.length;

  const titleSlide = `
    <section class="slide title-slide">
      <div class="accent-band"></div>
      <h1>${esc(deck.title)}</h1>
      ${deck.subtitle ? `<p class="subtitle">${esc(deck.subtitle)}</p>` : ""}
    </section>`;

  const contentSlides = deck.slides
    .map((s, i) => `<section class="slide">${renderSlideInner(deck, s, i, total, t)}</section>`)
    .join("");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${esc(deck.title)}</title>
<script type="application/json" id="${DECK_DATA_ID}">${JSON.stringify(deck).replace(/</g, "\\u003c")}</script>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;800&family=Playfair+Display:ital,wght@0,700;1,700&display=swap');
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 100%; height: 100%; background: ${t.bg}; color: ${t.fg}; font-family: ${t.bodyFont}; }
  body { display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .slide { display: none; width: min(100vw, calc(100vh * ${canvas.width / canvas.height})); height: min(100vh, calc(100vw * ${canvas.height / canvas.width})); aspect-ratio: ${canvas.width} / ${canvas.height}; padding: 7% 9%; flex-direction: column; justify-content: center; position: relative; overflow: hidden; }
  .slide.active { display: flex; }
  .slide.active > * { animation: rise 420ms cubic-bezier(.2,.7,.2,1) both; }
  .slide.active > *:nth-child(2) { animation-delay: 60ms; }
  .slide.active > *:nth-child(3) { animation-delay: 120ms; }
  .slide.active > *:nth-child(4) { animation-delay: 180ms; }
  @keyframes rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .slide.active > * { animation: none; } }

  h1, h2 { font-family: ${t.headingFont}; font-weight: ${t.headingWeight}; ${t.uppercase ? "text-transform: uppercase; letter-spacing: -0.01em;" : "letter-spacing: -0.02em;"} }
  h1 { font-size: clamp(2.6rem, 6.5vw, 4.6rem); line-height: 1.05; margin-bottom: 1.2rem; max-width: 16ch; }
  h2 { font-size: clamp(1.8rem, 4vw, 2.8rem); line-height: 1.1; margin-bottom: 1rem; max-width: 22ch; }
  .accent-band { position: absolute; left: 0; top: 0; bottom: 0; width: 10px; background: ${t.accent}; }
  .title-slide .subtitle { font-size: 1.25rem; color: ${t.muted}; max-width: 46ch; line-height: 1.5; }
  .accent-rule { width: 64px; height: 5px; background: ${t.accent}; margin-bottom: 1.6rem; border-radius: 2px; }

  .body { font-size: 1.12rem; line-height: 1.65; color: ${t.muted}; margin-bottom: 1.1rem; max-width: 58ch; }
  ul { list-style: none; max-width: 62ch; }
  ul.two-col { columns: 2; column-gap: 4rem; max-width: none; }
  li { font-size: 1.22rem; line-height: 1.45; padding: 0.55rem 0 0.55rem 1.7rem; position: relative; break-inside: avoid; }
  li::before { content: ''; position: absolute; left: 0; top: 1.12rem; width: 0.6rem; height: 0.6rem; background: ${t.accent}; ${t.uppercase ? "" : "border-radius: 2px;"} }

  .watermark { position: absolute; right: 4%; bottom: -4%; font-family: ${t.headingFont}; font-size: 22vh; font-weight: ${t.headingWeight}; color: ${t.fg}; opacity: 0.05; line-height: 1; user-select: none; }
  .page-num { position: absolute; bottom: 26px; right: 34px; font-size: 0.78rem; color: ${t.muted}; font-variant-numeric: tabular-nums; letter-spacing: 0.08em; }
  .sources, .scenario-label { position: absolute; left: 9%; bottom: 25px; right: 12%; font-size: 0.68rem; line-height: 1.35; color: ${t.muted}; z-index: 4; }
  .sources a { color: inherit; text-decoration: none; border-bottom: 1px solid currentColor; }
  .scenario-label { bottom: 46px; color: ${t.accent}; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; }

  .statement { display: flex; flex-direction: column; align-items: flex-start; }
  .statement-text { font-size: clamp(2.4rem, 6vw, 4.2rem); line-height: 1.08; max-width: 18ch; margin-bottom: 1.2rem; }

  .stat-wrap { display: flex; flex-direction: column; gap: 0.6rem; }
  .stat { font-family: ${t.headingFont}; font-size: clamp(4.5rem, 15vw, 11rem); font-weight: ${t.headingWeight}; line-height: 1; color: ${t.accent}; letter-spacing: -0.03em; }
  .stat-label { font-size: 1.3rem; color: ${t.muted}; max-width: 44ch; line-height: 1.5; }

  .quote-wrap { position: relative; padding-left: 2.2rem; border-left: 6px solid ${t.accent}; max-width: 62ch; }
  .quote-mark { position: absolute; left: -0.4rem; top: -5rem; font-family: 'Playfair Display', Georgia, serif; font-size: 9rem; color: ${t.accent}; opacity: 0.25; }
  .quote { font-family: ${t.headingFont}; font-size: clamp(1.6rem, 3.4vw, 2.4rem); line-height: 1.3; font-weight: ${t.headingWeight}; }
  .attribution { margin-top: 1.2rem; font-size: 1.05rem; color: ${t.muted}; }

  .chart-wrap { margin-top: 0.8rem; width: 100%; max-width: 72ch; }
  .chart { width: 100%; height: auto; max-height: 60vh; overflow: visible; }

  .split { display: flex; align-items: center; gap: 5%; width: 100%; }
  .split-text { flex: 1 1 52%; min-width: 0; }
  .split-text h2 { max-width: 20ch; }
  .split-img { flex: 0 0 42%; position: relative; }
  .split-img img { width: 100%; height: 64vh; object-fit: cover; border-radius: 10px; display: block; }

  .bleed { position: absolute; inset: 0; background-size: cover; background-position: center; }
  .bleed-overlay { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.45) 45%, rgba(0,0,0,0.15) 100%); }
  .bleed-content { position: relative; z-index: 2; color: #fff; }
  .bleed-content h2 { color: #fff; max-width: 20ch; }
  .bleed-body { color: rgba(255,255,255,0.9); }
  .bleed ~ .sources, .bleed ~ .scenario-label { color: rgba(255,255,255,0.9); }
  .credit { position: absolute; right: 12px; bottom: 10px; z-index: 3; font-size: 0.68rem; color: ${t.muted}; background: ${t.bg}; opacity: 0.75; padding: 2px 7px; border-radius: 4px; }
  .bleed-content ~ .credit, .split-img .credit { color: #fff; background: rgba(0,0,0,0.5); }

  .notes { display: none; }
  .hint { position: fixed; bottom: 24px; left: 32px; font-size: 0.75rem; color: ${t.muted}; opacity: 0.8; }
  @page { size: ${canvas.width}in ${canvas.height}in; margin: 0; }
  @media print {
    html, body { width: auto; height: auto; display: block; overflow: visible; }
    .slide { display: flex !important; width: ${canvas.width}in; height: ${canvas.height}in; min-height: 0; page-break-after: always; }
    .slide.active > * { animation: none; }
    .hint { display: none; }
    .notes { display: block; margin-top: 2rem; font-size: 0.85rem; color: ${t.muted}; border-top: 1px solid ${t.muted}; padding-top: 0.6rem; }
  }
</style>
</head>
<body>
${titleSlide}
${contentSlides}
<div class="hint">← → arrow keys · click to advance · Ctrl+P for PDF</div>
<script>
  var slides = document.querySelectorAll('.slide');
  var idx = 0;
  function show(n) {
    idx = Math.max(0, Math.min(slides.length - 1, n));
    slides.forEach(function (s, i) { s.classList.toggle('active', i === idx); });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') show(idx + 1);
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') show(idx - 1);
    if (e.key === 'Home') show(0);
    if (e.key === 'End') show(slides.length - 1);
  });
  document.addEventListener('click', function (e) {
    if (e.clientX > window.innerWidth / 2) show(idx + 1); else show(idx - 1);
  });
  show(0);
</script>
</body>
</html>`;
}

/** Lenient validation of the model-supplied tool input; returns null when unusable. */
export function parseDeckInput(input: Record<string, unknown>): Deck | null {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const rawSlides = Array.isArray(input.slides) ? input.slides : [];
  if (!title || rawSlides.length === 0) return null;

  const layouts: SlideLayout[] = [
    "bullets",
    "statement",
    "stat",
    "quote",
    "two-col",
    "image-left",
    "image-right",
    "full-bleed",
    "chart",
  ];
  const str = (v: unknown): string | undefined =>
    typeof v === "string" && v.trim() ? v.trim() : undefined;
  const color = (v: unknown): string | undefined => {
    const value = str(v);
    return value && /^#?[0-9a-f]{6}$/i.test(value)
      ? `#${value.replace(/^#/, "").toLowerCase()}`
      : undefined;
  };
  const font = (v: unknown): string | undefined => {
    const value = str(v);
    return value && /^[\w .-]{1,80}$/.test(value) ? value : undefined;
  };
  const parseStyleTokens = (v: unknown): DeckStyleTokens | undefined => {
    if (!v || typeof v !== "object") return undefined;
    const raw = v as Record<string, unknown>;
    const background = color(raw.background);
    const foreground = color(raw.foreground);
    const muted = color(raw.muted);
    const accent = color(raw.accent);
    return background && foreground && muted && accent
      ? {
          background,
          foreground,
          muted,
          accent,
          headingFont: font(raw.heading_font ?? raw.headingFont),
          bodyFont: font(raw.body_font ?? raw.bodyFont),
        }
      : undefined;
  };
  const parseSource = (v: unknown): DeckSource | undefined => {
    if (typeof v !== "object" || v === null) return undefined;
    const o = v as Record<string, unknown>;
    const id = str(o.id);
    const title = str(o.title);
    const url = safeSourceUrl(o.url);
    return id && title && url
      ? { id, title, url, retrievedAt: str(o.retrieved_at ?? o.retrievedAt) }
      : undefined;
  };

  const parseImage = (v: unknown): SlideImage | undefined => {
    if (typeof v !== "object" || v === null) return undefined;
    const o = v as Record<string, unknown>;
    const url = safeImageUrl(o.url);
    return url ? { url, credit: str(o.credit), alt: str(o.alt) } : undefined;
  };
  const parseChart = (v: unknown): ChartSpec | undefined => {
    if (typeof v !== "object" || v === null) return undefined;
    const o = v as Record<string, unknown>;
    const type: ChartType = (["bar", "line", "pie"] as ChartType[]).includes(o.type as ChartType)
      ? (o.type as ChartType)
      : "bar";
    const rawData = Array.isArray(o.data) ? o.data : [];
    const rawLabels = Array.isArray(o.labels) ? o.labels : [];
    // Filter values and labels as pairs: filtering them independently shifts labels.
    const pairs = rawData
      .map((value, index) => ({
        value: Number(value),
        label: rawLabels[index] == null ? "" : String(rawLabels[index]),
      }))
      .filter((pair) => Number.isFinite(pair.value));
    return pairs.length > 0
      ? { type, data: pairs.map((pair) => pair.value), labels: pairs.map((pair) => pair.label) }
      : undefined;
  };

  const slides: DeckSlide[] = [];
  const usedSlideIds = new Set<string>();
  for (const [index, raw] of rawSlides.entries()) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const slideTitle = str(r.title);
    if (!slideTitle) continue;
    const layout = layouts.includes(r.layout as SlideLayout)
      ? (r.layout as SlideLayout)
      : undefined;
    const bullets = Array.isArray(r.bullets)
      ? r.bullets.filter((b): b is string => typeof b === "string" && !!b.trim())
      : undefined;
    const requestedId = (str(r.id) || "")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const baseId = requestedId || `s${String(index + 1).padStart(2, "0")}`;
    let id = baseId;
    let suffix = 2;
    while (usedSlideIds.has(id)) id = `${baseId}-${suffix++}`;
    usedSlideIds.add(id);
    const rawSourceIds = Array.isArray(r.source_ids ?? r.sourceIds)
      ? ((r.source_ids ?? r.sourceIds) as unknown[])
      : [];
    const sourceIds = [
      ...new Set(rawSourceIds.map(str).filter((value): value is string => !!value)),
    ];
    const dataClass: SlideDataClass | undefined =
      r.data_class === "sourced" || r.dataClass === "sourced"
        ? "sourced"
        : r.data_class === "scenario" || r.dataClass === "scenario"
          ? "scenario"
          : undefined;
    slides.push({
      id,
      title: slideTitle,
      body: str(r.body),
      bullets: bullets && bullets.length > 0 ? bullets : undefined,
      notes: str(r.notes),
      layout,
      stat: str(r.stat),
      statLabel: str(r.stat_label ?? r.statLabel),
      quote: str(r.quote),
      attribution: str(r.attribution),
      image: parseImage(r.image),
      chart: parseChart(r.chart),
      sourceIds: sourceIds.length ? sourceIds : undefined,
      dataClass,
      scenarioLabel: str(r.scenario_label ?? r.scenarioLabel),
    });
  }
  if (slides.length === 0) return null;

  const theme = (
    ["minimal", "boardroom", "editorial", "bold", "neon", "gradient"] as DeckTheme[]
  ).includes(input.theme as DeckTheme)
    ? (input.theme as DeckTheme)
    : // legacy value from the old schema
      input.theme === "dark"
      ? "boardroom"
      : "minimal";

  return {
    title,
    subtitle: str(input.subtitle),
    theme,
    aspectRatio: input.aspect_ratio === "4:3" || input.aspectRatio === "4:3" ? "4:3" : "16:9",
    recipeId: str(input.recipe_id ?? input.recipeId),
    styleTokens: parseStyleTokens(input.style_tokens ?? input.styleTokens),
    sources: Array.isArray(input.sources)
      ? input.sources.map(parseSource).filter((source): source is DeckSource => !!source)
      : undefined,
    slides,
  };
}

/** Deterministic evidence and renderability checks run before a deck becomes an artifact. */
export function auditDeck(deck: Deck, trustedSourceUrls?: ReadonlySet<string>): DeckAudit {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sourceIds = new Set<string>();
  for (const source of deck.sources || []) {
    if (sourceIds.has(source.id)) errors.push(`Duplicate source ID "${source.id}".`);
    sourceIds.add(source.id);
    const normalized = normalizeSourceUrl(source.url);
    if (trustedSourceUrls && (!normalized || !trustedSourceUrls.has(normalized))) {
      errors.push(
        `Source "${source.id}" was not present in the trusted research or user-provided source ledger.`,
      );
    }
  }

  for (const [index, slide] of deck.slides.entries()) {
    const label = `Slide ${index + 1} ("${slide.title}")`;
    const detailCount = (slide.body ? 1 : 0) + (slide.bullets?.length || 0);
    const hasSubstance =
      detailCount > 0 || !!(slide.stat || slide.quote || slide.chart || slide.image);
    if (!hasSubstance) {
      errors.push(
        `${label} has only a title. Add evidence, an example, an action, a visual, or another audience-facing detail.`,
      );
    } else if (
      (!slide.layout || slide.layout === "bullets" || slide.layout === "two-col") &&
      detailCount < 2
    ) {
      errors.push(
        `${label} is underdeveloped. Bullet layouts need at least two audience-facing details (a body plus a bullet, or two bullets).`,
      );
    } else if (slide.layout === "statement" && !slide.body && !slide.image) {
      errors.push(
        `${label} is a title-only statement. Add a supporting thesis sentence or visual.`,
      );
    }
    if (
      (slide.layout === "image-left" ||
        slide.layout === "image-right" ||
        slide.layout === "full-bleed") &&
      !slide.image
    ) {
      errors.push(`${label} uses ${slide.layout} but has no valid image.`);
    }
    if (slide.layout === "chart" && !slide.chart)
      errors.push(`${label} uses chart but has no valid chart data.`);
    if (slide.chart?.type === "pie" && slide.chart.data.some((value) => value < 0))
      errors.push(`${label} uses a pie chart with negative values.`);
    if (slide.layout === "stat" && !slide.stat)
      errors.push(`${label} uses stat but has no stat value.`);
    const maxBullets = slide.layout === "two-col" ? 10 : 5;
    if ((slide.bullets?.length || 0) > maxBullets)
      errors.push(
        `${label} has ${slide.bullets!.length} bullets; ${slide.layout === "two-col" ? "two-col" : "this layout"} supports at most ${maxBullets}.`,
      );
    const unknown = (slide.sourceIds || []).filter((id) => !sourceIds.has(id));
    if (unknown.length)
      errors.push(
        `${label} cites unknown source ID(s): ${unknown.map((id) => `"${id}"`).join(", ")}.`,
      );
    if (slide.dataClass === "sourced" && !slide.sourceIds?.length)
      errors.push(`${label} is marked sourced but has no source_ids.`);
    if (slide.dataClass === "scenario" && !slide.scenarioLabel)
      errors.push(`${label} is marked scenario but has no scenario_label.`);
    const hasClaim = !!(
      slide.body ||
      slide.bullets?.length ||
      slide.stat ||
      slide.quote ||
      slide.chart
    );
    if (hasClaim && !slide.sourceIds?.length && !slide.dataClass) {
      warnings.push(
        `${label} has content but no source_ids or data_class. Cite evidence or label it as a scenario.`,
      );
    }
  }
  return { errors, warnings };
}

// Deterministic layout and content checks let the agent revise a deck without a model call.
export function lintDeck(deck: Deck): string[] {
  const warnings: string[] = [];
  const slides = deck.slides;

  // Layout monotony: a deck that is all one layout reads as AI-generated.
  const isBulletish = (l?: SlideLayout) => !l || l === "bullets" || l === "two-col";
  const nonBullet = slides.filter((s) => !isBulletish(s.layout)).length;
  const requiredNonBullet = Math.ceil(slides.length / 3);
  if (slides.length >= 4 && nonBullet < requiredNonBullet) {
    warnings.push(
      `${nonBullet} of ${slides.length} content slides use a non-bullet layout; use at least ${requiredNonBullet} to avoid a flat/AI-looking deck.`,
    );
  }

  // Substantive decks need visual evidence, not just typographic variation.
  const visualSlides = slides.filter(
    (slide) =>
      (slide.layout === "chart" && slide.chart) ||
      (slide.image &&
        (slide.layout === "image-left" ||
          slide.layout === "image-right" ||
          slide.layout === "full-bleed")),
  ).length;
  const requiredVisualSlides = Math.ceil(slides.length / 4);
  if (slides.length >= 6 && visualSlides < requiredVisualSlides) {
    warnings.push(
      `${visualSlides} of ${slides.length} content slides use an image or chart; use at least ${requiredVisualSlides} verified visuals or grounded charts.`,
    );
  }

  // >2 consecutive bullet/two-col slides.
  let run = 0;
  for (let i = 0; i < slides.length; i++) {
    run = isBulletish(slides[i]!.layout) ? run + 1 : 0;
    if (run === 3) {
      warnings.push(
        `Slides ${i - 1}–${i + 1}: 3+ bullet slides in a row. Insert a statement/stat/quote slide to break the run.`,
      );
    }
  }

  // Bullets over ~12 words read as paragraphs, not points.
  for (let i = 0; i < slides.length; i++) {
    const longest = (slides[i]!.bullets || []).reduce(
      (m, b) => Math.max(m, b.trim().split(/\s+/).length),
      0,
    );
    if (longest > 12) {
      warnings.push(
        `Slide ${i + 1} ("${slides[i]!.title}") has a ${longest}-word bullet. Tighten bullets under 12 words.`,
      );
    }
  }

  return warnings;
}

/** Stable, zero-cost score used by CI and the deck preview during rollout. */
export function evaluateDeck(deck: Deck): DeckEvaluation {
  const audit = auditDeck(deck);
  const designIssues = lintDeck(deck);
  const claimSlides = deck.slides.filter(
    (slide) => slide.body || slide.bullets?.length || slide.stat || slide.quote || slide.chart,
  );
  const coveredClaims = claimSlides.filter(
    (slide) => slide.sourceIds?.length || slide.dataClass === "scenario",
  ).length;
  const provenance = claimSlides.length
    ? Math.round((coveredClaims / claimSlides.length) * 100)
    : 0;
  const correctness = Math.max(0, 100 - audit.errors.length * 25);
  const design = Math.max(0, 100 - designIssues.length * 20);
  const score = Math.round(correctness * 0.4 + provenance * 0.35 + design * 0.25);
  return {
    score,
    passed: audit.errors.length === 0 && score >= 80,
    dimensions: { correctness, provenance, design },
    issues: [...audit.errors, ...audit.warnings, ...designIssues],
  };
}
