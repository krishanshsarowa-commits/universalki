/* Pure policy helpers for local Linux AppImage updates (SHA256SUMS parsing, semver, path checks).
 * Zero network calls; strictly evaluates local folders configured by the user. */

export const LOCAL_APP_DIR_NAME = "universalki-app";
export const CURRENT_APPIMAGE_NAME = "current.AppImage";
export const PREVIOUS_APPIMAGE_NAME = "previous.AppImage";
export const LOCAL_UPDATER_SCRIPT_NAME = "local-appimage-updater.mjs";
export const LOCAL_DESKTOP_ENTRY_NAME = "universalki-local.desktop";
export const UPDATE_STATE_FILE_NAME = "update-state.json";
export const UPDATE_DRAIN_FILE_NAME = "update-drain.json";
export const MAX_KEPT_BACKUPS = 3;
export const DRAIN_LEASE_MS = 5 * 60_000;
export const STALE_BOOT_DRAIN_MS = 10 * 60_000;
export const POST_SWAP_HEALTH_TIMEOUT_MS = 45_000;
export const PROBE_HEALTH_TIMEOUT_MS = 35_000;

export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: string | null;
}

export interface LocalReleaseFileEntry {
  readonly fileName: string;
  readonly filePath: string;
  readonly sizeBytes: number;
}

export interface VerifiedLocalCandidate {
  readonly version: string;
  readonly fileName: string;
  readonly filePath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface LocalReleaseSelection {
  readonly candidate: VerifiedLocalCandidate | null;
  readonly unverifiedReason: string | null;
}

const SHA256_LINE = /^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/;
const APPIMAGE_VERSION = /^UniversalKi-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-[^/\s]+\.AppImage$/;
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Parses standard `sha256sum` output into a map from basename to lowercase 64-hex digest. */
export function parseSha256Sums(content: string): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = SHA256_LINE.exec(trimmed);
    if (!match?.[1] || !match[2]) continue;
    const rawName = match[2].replace(/^\.\//, "");
    if (rawName.includes("/") || rawName.includes("\\") || rawName.includes("..")) continue;
    result.set(rawName, match[1].toLowerCase());
  }
  return result;
}

/** Extracts a semver string from a UniversalKi Linux AppImage filename, or null if unmatched. */
export function parseAppImageVersion(fileName: string): string | null {
  if (!fileName || fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
    return null;
  }
  const match = APPIMAGE_VERSION.exec(fileName);
  return match?.[1] ?? null;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(raw.trim());
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

/** Compares two semver strings (>0 when a > b, 0 when equal, <0 when a < b). */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return pa.prerelease.localeCompare(pb.prerelease);
}

/** Rejects empty, relative, NUL-containing, or `..`-traversing paths for local update folders. */
export function isSafeLocalDirectoryPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || !trimmed.startsWith("/")) return false;
  const parts = trimmed.split("/");
  return !parts.some((part) => part === "..");
}

/** Picks the highest-version AppImage strictly newer than currentVersion with a SHA256SUMS entry. */
export function selectLatestReleaseCandidate(
  files: ReadonlyArray<LocalReleaseFileEntry>,
  sha256Map: ReadonlyMap<string, string>,
  currentVersion: string,
): LocalReleaseSelection {
  const newerAppImages = files
    .map((file) => ({ file, version: parseAppImageVersion(file.fileName) }))
    .filter(
      (entry): entry is { readonly file: LocalReleaseFileEntry; readonly version: string } =>
        entry.version !== null && compareSemver(entry.version, currentVersion) > 0,
    );

  if (newerAppImages.length === 0) {
    return { candidate: null, unverifiedReason: null };
  }

  const sorted = [...newerAppImages].sort((left, right) =>
    compareSemver(right.version, left.version),
  );

  for (const entry of sorted) {
    const sha256 = sha256Map.get(entry.file.fileName);
    if (sha256) {
      return {
        candidate: {
          version: entry.version,
          fileName: entry.file.fileName,
          filePath: entry.file.filePath,
          sha256,
          sizeBytes: entry.file.sizeBytes,
        },
        unverifiedReason: null,
      };
    }
  }

  const newest = sorted[0]!;
  return {
    candidate: null,
    unverifiedReason: `Found ${newest.file.fileName}, but it has no matching entry in SHA256SUMS.`,
  };
}
