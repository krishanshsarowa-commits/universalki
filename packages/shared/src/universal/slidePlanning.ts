import type { SlideLayout } from "./slides.ts";
const SLIDE_LAYOUTS = new Set<SlideLayout>([
  "bullets",
  "statement",
  "stat",
  "quote",
  "two-col",
  "image-left",
  "image-right",
  "full-bleed",
  "chart",
]);

export interface SlidePlanItem {
  title: string;
  layout: SlideLayout;
  purpose?: string | undefined;
}

export interface SlidePlan {
  title: string;
  recipeId?: string | undefined;
  rationale?: string | undefined;
  slides: SlidePlanItem[];
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

export function isPresentationBriefText(value: string): boolean {
  return value.includes("Presentation brief:");
}

export function parseSlidePlanInput(input: Record<string, unknown>): SlidePlan | null {
  const title = text(input.title);
  const rawSlides = Array.isArray(input.slides) ? input.slides : [];
  if (!title || rawSlides.length === 0) return null;
  const slides = rawSlides.slice(0, 30).flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    const itemTitle = text(item.title);
    if (!itemTitle) return [];
    const layout = SLIDE_LAYOUTS.has(item.layout as SlideLayout)
      ? (item.layout as SlideLayout)
      : "bullets";
    return [{ title: itemTitle, layout, purpose: text(item.purpose) }];
  });
  return slides.length
    ? {
        title,
        recipeId: text(input.recipe_id ?? input.recipeId),
        rationale: text(input.rationale),
        slides,
      }
    : null;
}

export function slidePlanMismatch(
  plan: SlidePlan,
  input: Record<string, unknown>,
): string | undefined {
  const rawSlides = Array.isArray(input.slides) ? input.slides : [];
  if (rawSlides.length !== plan.slides.length)
    return `approved ${plan.slides.length} slides but received ${rawSlides.length}`;
  if (plan.recipeId && text(input.recipe_id ?? input.recipeId) !== plan.recipeId)
    return `approved recipe "${plan.recipeId}" was not preserved`;
  const normalized = (value: unknown) => text(value)?.replace(/\s+/g, " ").toLocaleLowerCase();
  for (const [index, approved] of plan.slides.entries()) {
    const raw = rawSlides[index];
    if (!raw || typeof raw !== "object") return `slide ${index + 1} is missing`;
    const slide = raw as Record<string, unknown>;
    if (normalized(slide.title) !== normalized(approved.title))
      return `slide ${index + 1} title differs from the approved plan`;
    const layout = SLIDE_LAYOUTS.has(slide.layout as SlideLayout)
      ? (slide.layout as SlideLayout)
      : "bullets";
    if (layout !== approved.layout)
      return `slide ${index + 1} layout differs from the approved plan`;
  }
  return undefined;
}
