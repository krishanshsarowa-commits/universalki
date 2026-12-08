/**
 * Release presentation and update-path helpers for UniversalKi Android builds.
 * UniversalKi ships directly as signed APKs on krishanshsarowa-commits/universalki
 * and never queries T3 Code's GitHub releases.
 */

export const UNIVERSALKI_GITHUB_REPO = "krishanshsarowa-commits/universalki";
export const UNIVERSALKI_GITHUB_RELEASES_API = `https://api.github.com/repos/${UNIVERSALKI_GITHUB_REPO}/releases?per_page=15`;
export const UNIVERSALKI_RELEASES_URL = `https://github.com/${UNIVERSALKI_GITHUB_REPO}/releases`;

export interface GitHubReleaseAssetLike {
  readonly name: string;
  readonly browser_download_url: string;
}

export interface GitHubReleaseLike {
  readonly tag_name: string;
  readonly html_url: string;
  readonly draft?: boolean;
  readonly prerelease?: boolean;
  readonly name?: string | null;
  readonly published_at?: string | null;
  readonly assets?: ReadonlyArray<GitHubReleaseAssetLike>;
}

export interface AndroidReleaseUpdate {
  readonly version: string;
  readonly tagName: string;
  readonly downloadUrl: string;
  readonly releasePageUrl: string;
  readonly apkFileName: string | null;
  readonly publishedAt: string | null;
}

export type AndroidUpdateCheckResult =
  | { readonly status: "up-to-date"; readonly currentVersion: string }
  | { readonly status: "available"; readonly update: AndroidReleaseUpdate }
  | { readonly status: "error"; readonly message: string };

const ANDROID_TAG_PATTERN = /^android-v(\d+)\.(\d+)\.(\d+)$/;

function parseSimpleSemver(version: string): readonly [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareAndroidSemver(left: string, right: string): number {
  const a = parseSimpleSemver(left);
  const b = parseSimpleSemver(right);
  if (!a || !b) return 0;
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function isAllowedGitHubDownloadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "github.com" || parsed.hostname === "objects.githubusercontent.com")
    );
  } catch {
    return false;
  }
}

export function findNewerAndroidRelease(
  releases: ReadonlyArray<GitHubReleaseLike>,
  currentVersion: string,
): AndroidReleaseUpdate | null {
  let newest: AndroidReleaseUpdate | null = null;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const match = ANDROID_TAG_PATTERN.exec(release.tag_name.trim());
    if (!match) continue;
    const version = `${match[1]}.${match[2]}.${match[3]}`;
    if (compareAndroidSemver(version, currentVersion) <= 0) continue;
    if (newest && compareAndroidSemver(version, newest.version) <= 0) continue;

    const apkAsset = (release.assets ?? []).find(
      (asset) =>
        asset.name.toLowerCase().endsWith(".apk") &&
        isAllowedGitHubDownloadUrl(asset.browser_download_url),
    );
    const releasePageUrl = isAllowedGitHubDownloadUrl(release.html_url)
      ? release.html_url
      : UNIVERSALKI_RELEASES_URL;
    newest = {
      version,
      tagName: release.tag_name,
      downloadUrl: apkAsset?.browser_download_url ?? releasePageUrl,
      releasePageUrl,
      apkFileName: apkAsset?.name ?? null,
      publishedAt: release.published_at ?? null,
    };
  }
  return newest;
}

export async function checkUniversalKiAndroidUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AndroidUpdateCheckResult> {
  try {
    const response = await fetchImpl(UNIVERSALKI_GITHUB_RELEASES_API, {
      headers: {
        Accept: "application/vnd.github+json",
      },
    });
    if (!response.ok) {
      return {
        status: "error",
        message: `GitHub Releases returned HTTP ${response.status}.`,
      };
    }
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
      return {
        status: "error",
        message: "GitHub Releases returned an unexpected response.",
      };
    }
    const update = findNewerAndroidRelease(
      payload as ReadonlyArray<GitHubReleaseLike>,
      currentVersion,
    );
    if (!update) {
      return { status: "up-to-date", currentVersion };
    }
    return { status: "available", update };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : "Could not reach GitHub Releases.",
    };
  }
}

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
