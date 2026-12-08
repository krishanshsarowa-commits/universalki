// @effect-diagnostics nodeBuiltinImport:off - a plain test that scans the source tree once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { THEME_CSS_MAX_LENGTH } from "@t3tools/contracts";
import { themeCssLoadsRemoteFiles } from "@t3tools/shared/themeCss";
import { BUILT_IN_THEMES, ORANGE_GALAXY_THEME } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import indexHtml from "../../index.html?raw";
import {
  getThemeModes,
  isKnownThemePreference,
  resolveDesktopTheme,
  resolveThemeAppearance,
} from "../themePalette";

const THEME_KEY = "t3code:theme";
const MARK_KEY = "universalki:orange-galaxy-default";
const css = ORANGE_GALAXY_THEME.css ?? "";

const bootScript = (() => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error("Could not find the inline boot script in index.html");
  return match[1];
})();

/** Runs the early theme script against a storage that can save, as a real profile's can. */
function boot(saved: Record<string, string>, prefersDark: boolean, readOnly = false) {
  const storage = new Map(Object.entries(saved));
  const classes = new Set<string>();
  const variables: Record<string, string> = {};
  const root = {
    dataset: {} as Record<string, string | undefined>,
    classList: {
      toggle: (name: string, force?: boolean) => {
        if (force ?? !classes.has(name)) classes.add(name);
        else classes.delete(name);
      },
    },
    style: {
      backgroundColor: "",
      setProperty: (name: string, value: string) => {
        variables[name] = value;
      },
    },
  };
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (readOnly) throw new Error("storage is read-only");
        storage.set(key, value);
      },
    },
    matchMedia: () => ({ matches: prefersDark }),
  };
  const fakeDocument = { documentElement: root, querySelectorAll: () => [] };
  const fakeCss = { supports: () => true };
  new Function("window", "document", "CSS", bootScript)(fakeWindow, fakeDocument, fakeCss);
  return {
    storage,
    themeId: root.dataset.themeId,
    isDark: classes.has("dark"),
    background: root.style.backgroundColor,
    splash: variables["--boot-background"],
  };
}

describe("Orange Galaxy as the default", () => {
  it("is what a new install opens in, dark even when the computer is light", () => {
    const result = boot({}, false);
    expect(result.storage.get(THEME_KEY)).toBe("orange-galaxy");
    expect(result.storage.get(MARK_KEY)).toBe("1");
    expect(result.themeId).toBe("orange-galaxy");
    expect(result.isDark).toBe(true);
    expect(result.background).toBe("#050302");
    expect(result.splash).toBe("#050302");
  });

  it.each(["system", "light", "dark", ""])(
    "moves the standard look (saved as %j) to Orange Galaxy once",
    (saved) => {
      const result = boot({ [THEME_KEY]: saved, "t3code:theme-appearance-mode": "light" }, false);
      expect(result.storage.get(THEME_KEY)).toBe("orange-galaxy");
      expect(result.themeId).toBe("orange-galaxy");
      expect(result.isDark).toBe(true);
    },
  );

  it.each(["original", "uni-style-1", "ember", "my-own-theme"])(
    "keeps a chosen theme (%s)",
    (id) => {
      const result = boot({ [THEME_KEY]: id }, true);
      expect(result.storage.get(THEME_KEY)).toBe(id);
      expect(result.storage.get(MARK_KEY)).toBe("1");
    },
  );

  it("respects the standard look when it is chosen again after the move", () => {
    const result = boot({ [THEME_KEY]: "system", [MARK_KEY]: "1" }, false);
    expect(result.storage.get(THEME_KEY)).toBe("system");
    expect(result.themeId).toBeUndefined();
    expect(result.isDark).toBe(false);
  });

  it("keeps the saved look when storage refuses to save", () => {
    const result = boot({ [THEME_KEY]: "system" }, true, true);
    expect(result.storage.get(THEME_KEY)).toBe("system");
    expect(result.themeId).toBeUndefined();
    expect(result.isDark).toBe(true);
  });
});

describe("the Orange Galaxy theme", () => {
  it("is the first built-in theme and has only a dark look", () => {
    expect(BUILT_IN_THEMES[0]).toBe(ORANGE_GALAXY_THEME);
    expect(ORANGE_GALAXY_THEME.label).toBe("Orange Galaxy");
    expect(getThemeModes(ORANGE_GALAXY_THEME)).toEqual(["dark"]);
    expect(isKnownThemePreference("orange-galaxy")).toBe(true);
  });

  it.each(["system", "light", "dark"] as const)(
    "stays dark when the appearance setting is %s and the computer is light",
    (mode) => {
      expect(resolveThemeAppearance("orange-galaxy", false, undefined, mode)).toBe("dark");
      expect(resolveDesktopTheme("orange-galaxy", undefined, mode)).toBe("dark");
    },
  );

  it("carries its sky inside its CSS, loads nothing, and fits a saved copy", () => {
    expect(css).toContain('url("data:image/png;base64,');
    expect(themeCssLoadsRemoteFiles(css)).toBe(false);
    expect(css.length).toBeLessThan(THEME_CSS_MAX_LENGTH);
    expect(
      css.match(/\[data-theme-id="([^"]+)"\]/g)?.every((scope) => scope.includes("orange-galaxy")),
    ).toBe(true);
  });
});

describe("Build home's pixel UKI", () => {
  it("is a small SVG picture inside the theme that the safety filter keeps", () => {
    const pixel = /url\("(data:image\/svg\+xml,[^"]*)"\)/.exec(css)?.[1];
    expect(pixel).toBeDefined();
    expect(pixel!.length).toBeLessThan(6000);
    expect(pixel).not.toMatch(/[\\#<>]/);
    expect(themeCssLoadsRemoteFiles(`a { background: url("${pixel}"); }`)).toBe(false);
  });
});

describe("the page markers Orange Galaxy relies on", () => {
  const sourceDirectory = NodePath.join(import.meta.dirname, "..");
  const source = NodeFS.readdirSync(sourceDirectory, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes(".test."))
    .map((file) => NodeFS.readFileSync(NodePath.join(sourceDirectory, file), "utf8"))
    .join("\n");
  const rules = css.replace(/url\("data:[^"]*"\)/g, "");
  const markers = new Set([
    ...[...rules.matchAll(/\[(data-[a-z-]+|aria-label)(?:="([^"]+)")?\]/g)].map(
      ([marker]) => marker,
    ),
    ...[...rules.matchAll(/\.([a-z][a-z-]+)\b/g)].map(([marker]) => marker),
  ]);
  markers.delete('[data-theme-id="orange-galaxy"]');

  /** How a marker is written in the source: a slot, a workspace area, an attribute or a class. */
  function sourcePattern(marker: string): RegExp {
    const attribute = /^\[([a-z-]+)(?:="([^"]+)")?\]$/.exec(marker);
    if (!attribute) return new RegExp(`\\b${marker.slice(1)}\\b`);
    const [, name, value] = attribute;
    if (value === undefined) return new RegExp(`\\b${name}\\b`);
    if (name === "data-slot") return new RegExp(`data-slot["']?\\s*[:=]\\s*["']${value}["']`);
    if (name === "data-workspace-area") return new RegExp(`workspaceAreaProps\\(\\s*"${value}"`);
    // T3 labels a workspace area through workspaceAreaProps(name, order, label).
    if (name === "aria-label") {
      return new RegExp(
        `aria-label=\\{?["']${value}["']|workspaceAreaProps\\([^)]*(?:["']${value}["']|gt\`${value}\`)\\)`,
      );
    }
    return new RegExp(`${name}=\\{?["']${value}["']`);
  }

  it("finds the markers in its CSS", () => {
    expect(markers.size).toBeGreaterThan(15);
  });

  it.each([...markers])("%s is still in the web source", (marker) => {
    expect(source).toMatch(sourcePattern(marker));
  });
});
