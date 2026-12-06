import { describe, expect, it } from "vite-plus/test";

import {
  canCheckEnvironmentReleases,
  desktopUpdateHint,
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
});
