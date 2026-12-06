export type MobileStageLabel = "Beta" | "Dev" | "Nightly";

function stageLabel(appVariant: unknown): MobileStageLabel {
  if (appVariant === "development") return "Dev";
  if (appVariant === "preview") return "Nightly";
  return "Beta";
}

export function resolveMobileStageLabel(appVariant: unknown): MobileStageLabel | null {
  // UniversalKi's own build is the release; it carries no stage badge.
  return appVariant === "universalki" ? null : stageLabel(appVariant);
}
