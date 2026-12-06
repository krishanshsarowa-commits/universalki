import * as Schema from "effect/Schema";
import { useLocalStorage, writeLocalStorageValue } from "../hooks/useLocalStorage";
export const MOTION_KEY = "universalki:theme-motion";
export const useThemeMotion = () => useLocalStorage(MOTION_KEY, true, Schema.Boolean);
export const setThemeMotion = (enabled: boolean) =>
  writeLocalStorageValue(MOTION_KEY, enabled, true, Schema.Boolean);
export function legacyAppearance(
  rows: ReadonlyArray<unknown>,
): { theme: string; mode: "light" | "dark" | "system"; motion: boolean } | null {
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const settings =
      row["value"] && typeof row["value"] === "object"
        ? (row["value"] as Record<string, unknown>)
        : row;
    const theme = settings["visualTheme"];
    if (
      typeof theme !== "string" ||
      !["original", "uni-style-1", "uni-style-2", "uni-style-3"].includes(theme)
    )
      continue;
    const mode = settings["theme"];
    return {
      theme,
      mode: mode === "light" || mode === "dark" ? mode : "system",
      motion: settings["themeMotion"] !== false,
    };
  }
  return null;
}
