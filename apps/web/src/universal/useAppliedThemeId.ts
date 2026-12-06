import { useSyncExternalStore } from "react";

// The page's root carries the theme actually painted (including previews and light/dark mixes),
// so reading it beats re-deriving the choice from saved preferences.
function subscribe(onChange: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme-id"],
  });
  return () => observer.disconnect();
}

function read(): string | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.dataset.themeId ?? null;
}

/** The id of the theme painted on the page right now, or null for the standard look. */
export function useAppliedThemeId(): string | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
