import type { DesktopBackgroundState } from "@t3tools/contracts";

/** Worth asking only in the desktop app, where starting at login works and isn't on yet. */
export function startAtLoginWorthAsking(state: DesktopBackgroundState | null): boolean {
  return (
    state !== null &&
    state.available &&
    state.startAtLoginAvailable &&
    !state.startAtLoginBlocked &&
    !state.startAtLogin
  );
}
