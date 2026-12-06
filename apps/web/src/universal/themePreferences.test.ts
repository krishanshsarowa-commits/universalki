import { describe, expect, it } from "vite-plus/test";
import { legacyAppearance } from "./themePreferences";

describe("legacy appearance import", () => {
  it.each(["original", "uni-style-1", "uni-style-2", "uni-style-3"])(
    "preserves %s and disabled motion from the old settings envelope",
    (visualTheme) => {
      expect(
        legacyAppearance([
          { key: "appSettings", value: { visualTheme, theme: "dark", themeMotion: false } },
        ]),
      ).toEqual({ theme: visualTheme, mode: "dark", motion: false });
    },
  );
  it("ignores malformed preferences without replacing the current theme", () => {
    expect(
      legacyAppearance([null, [], { key: "appSettings", value: { visualTheme: "unknown" } }]),
    ).toBeNull();
    expect(
      legacyAppearance([{ visualTheme: "original", theme: "light", themeMotion: true }]),
    ).toEqual({ theme: "original", mode: "light", motion: true });
  });
});
