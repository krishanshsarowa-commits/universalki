/**
 * Release presentation and update-path helpers for UniversalKi Android builds.
 * UniversalKi ships directly as signed APKs for people with their own UniversalKi PC
 * and never queries T3 Code's GitHub releases.
 */

export function formatAppVersionLabel(input: {
  readonly version: string;
  readonly build: string | null | undefined;
  readonly variant: string;
}): string {
  const versionWithBuild = input.build ? `${input.version} (${input.build})` : input.version;
  if (input.variant === "production" || input.variant === "universalki") {
    return versionWithBuild;
  }
  const variantLabel =
    input.variant.length > 0 ? input.variant.charAt(0).toUpperCase() + input.variant.slice(1) : "";
  return variantLabel ? `${versionWithBuild} · ${variantLabel}` : versionWithBuild;
}

/** UniversalKi PCs update locally via their desktop package, not T3 Code's GitHub releases. */
export function canCheckEnvironmentReleases(isUniversalKi: boolean): boolean {
  return !isUniversalKi;
}

export function outdatedServerGuidance(appName: string, isUniversalKi: boolean): string {
  if (isUniversalKi) {
    return "This phone app needs a newer version of UniversalKi on this PC. Install the latest UniversalKi desktop package on that PC, then reconnect.";
  }
  return `This app needs a newer version of ${appName} on this machine.`;
}

export function desktopUpdateHint(appName: string): string {
  return `Update ${appName} on this PC using the desktop installer.`;
}
