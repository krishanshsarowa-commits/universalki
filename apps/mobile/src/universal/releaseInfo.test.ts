import { describe, expect, it } from "vite-plus/test";

import {
  canCheckEnvironmentReleases,
  checkUniversalKiAndroidUpdate,
  compareAndroidSemver,
  desktopUpdateHint,
  findNewerAndroidRelease,
  formatAppVersionLabel,
  outdatedServerGuidance,
} from "./releaseInfo";
import {
  NYX_THEME_LICENSE_ENTRY,
  T3_CODE_LICENSE_ENTRY,
  UNIVERSALKI_CUSTOM_LICENSE_ENTRIES,
} from "./t3CodeLicense";

describe("UniversalKi release info", () => {
  it("formats clean version labels for production and UniversalKi builds", () => {
    expect(formatAppVersionLabel({ version: "0.8.0", build: "8", variant: "universalki" })).toBe(
      "0.8.0 (8)",
    );
    expect(formatAppVersionLabel({ version: "0.8.0", build: null, variant: "universalki" })).toBe(
      "0.8.0",
    );
    expect(formatAppVersionLabel({ version: "2.3.0", build: "42", variant: "production" })).toBe(
      "2.3.0 (42)",
    );
    expect(formatAppVersionLabel({ version: "2.3.0", build: "42", variant: "preview" })).toBe(
      "2.3.0 (42) · Preview",
    );
    expect(formatAppVersionLabel({ version: "2.3.0", build: null, variant: "development" })).toBe(
      "2.3.0 · Development",
    );
  });

  it("disables T3 GitHub release checks on UniversalKi builds", () => {
    expect(canCheckEnvironmentReleases(true)).toBe(false);
    expect(canCheckEnvironmentReleases(false)).toBe(true);
    expect(outdatedServerGuidance("UniversalKi", true)).toContain("desktop package");
    expect(outdatedServerGuidance("T3 Code", false)).toBe(
      "This app needs a newer version of T3 Code on this machine.",
    );
    expect(desktopUpdateHint("UniversalKi")).toBe(
      "Update UniversalKi on this PC using the desktop installer.",
    );
  });

  it("credits T3 Code and the Orange Galaxy theme method in custom mobile licenses", () => {
    expect(UNIVERSALKI_CUSTOM_LICENSE_ENTRIES).toEqual([
      T3_CODE_LICENSE_ENTRY,
      NYX_THEME_LICENSE_ENTRY,
    ]);
    expect(T3_CODE_LICENSE_ENTRY.license).toBe("MIT");
    expect(NYX_THEME_LICENSE_ENTRY.license).toBe("MIT");
  });

  it("finds newer published android-v* releases on GitHub and ignores drafts/desktop tags", async () => {
    expect(compareAndroidSemver("0.10.0", "0.9.1")).toBeGreaterThan(0);
    expect(compareAndroidSemver("0.10.0", "0.10.0")).toBe(0);
    expect(compareAndroidSemver("0.9.1", "0.10.0")).toBeLessThan(0);

    const releases = [
      {
        tag_name: "v0.30.0",
        html_url: "https://github.com/krishanshsarowa-commits/universalki/releases/tag/v0.30.0",
        assets: [],
      },
      {
        tag_name: "android-v0.11.0",
        html_url:
          "https://github.com/krishanshsarowa-commits/universalki/releases/tag/android-v0.11.0",
        draft: true,
        assets: [],
      },
      {
        tag_name: "android-v0.10.1",
        html_url:
          "https://github.com/krishanshsarowa-commits/universalki/releases/tag/android-v0.10.1",
        published_at: "2026-12-10T00:00:00Z",
        assets: [
          {
            name: "UniversalKi-0.10.1-arm64.apk",
            browser_download_url:
              "https://github.com/krishanshsarowa-commits/universalki/releases/download/android-v0.10.1/UniversalKi-0.10.1-arm64.apk",
          },
        ],
      },
      {
        tag_name: "android-v0.10.0",
        html_url:
          "https://github.com/krishanshsarowa-commits/universalki/releases/tag/android-v0.10.0",
        assets: [],
      },
    ];

    const found = findNewerAndroidRelease(releases, "0.10.0");
    expect(found).toEqual({
      version: "0.10.1",
      tagName: "android-v0.10.1",
      downloadUrl:
        "https://github.com/krishanshsarowa-commits/universalki/releases/download/android-v0.10.1/UniversalKi-0.10.1-arm64.apk",
      releasePageUrl:
        "https://github.com/krishanshsarowa-commits/universalki/releases/tag/android-v0.10.1",
      apkFileName: "UniversalKi-0.10.1-arm64.apk",
      publishedAt: "2026-12-10T00:00:00Z",
    });
    expect(findNewerAndroidRelease(releases, "0.10.1")).toBeNull();

    const checkAvailable = await checkUniversalKiAndroidUpdate(
      "0.10.0",
      async () => new Response(JSON.stringify(releases), { status: 200 }),
    );
    expect(checkAvailable.status).toBe("available");

    const checkCurrent = await checkUniversalKiAndroidUpdate(
      "0.10.1",
      async () => new Response(JSON.stringify(releases), { status: 200 }),
    );
    expect(checkCurrent).toEqual({ status: "up-to-date", currentVersion: "0.10.1" });
  });
});
