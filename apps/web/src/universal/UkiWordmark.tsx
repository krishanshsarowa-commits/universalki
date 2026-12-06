import { ORANGE_GALAXY_THEME } from "@t3tools/shared/themePalettes";

import { useAppliedThemeId } from "./useAppliedThemeId";

/**
 * The big dotted UKI above a home's heading. Orange Galaxy draws it (lit through the sky's own dot
 * grid); other themes show nothing. Decoration only, so screen readers skip it.
 */
export function UkiWordmark() {
  if (useAppliedThemeId() !== ORANGE_GALAXY_THEME.id) return null;
  return (
    <div data-uki-wordmark aria-hidden="true">
      UKI
    </div>
  );
}
