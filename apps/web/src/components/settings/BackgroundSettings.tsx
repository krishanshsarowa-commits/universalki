import type { DesktopBackgroundState } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Closing the window and starting at login. Only the desktop app on Linux has these. */
export function BackgroundSettings() {
  const bridge = window.desktopBridge;
  const [state, setState] = useState<DesktopBackgroundState | null>(null);
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tray can change these while this page is open, so reads again on focus.
  useEffect(() => {
    if (!bridge) return;
    const read = () => void bridge.getBackgroundState().then(setState, () => undefined);
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [bridge]);
  if (!bridge || !state?.available) return null;
  return (
    <SettingsSection id="background" title={gt("Background")}>
      <SettingsRow
        {...searchableSetting("keep-running-in-background")}
        description={gt(
          "Closing the window leaves the app running with a tray icon, so your bots and automations carry on. Ctrl+Q or the tray's Quit really quits.",
        )}
        control={
          <Switch
            checked={state.keepRunning}
            aria-label={gt("Keep running when the window closes")}
            onCheckedChange={(enabled) => {
              void bridge.setKeepRunningInBackground(enabled).then(setState, () => undefined);
            }}
          />
        }
      />
      <SettingsRow
        {...searchableSetting("start-at-login")}
        description={
          state.startAtLoginBlocked
            ? gt("Another start-up entry already uses this name, so UniversalKi leaves it alone.")
            : gt(
                "Starts with your computer, with the tray icon and no window, so automations can run.",
              )
        }
        control={
          <Switch
            checked={state.startAtLogin}
            disabled={!state.startAtLoginAvailable || state.startAtLoginBlocked}
            aria-label={gt("Start at login")}
            onCheckedChange={(enabled) => {
              void bridge.setStartAtLogin(enabled).then(setState, () => undefined);
            }}
          />
        }
      />
    </SettingsSection>
  );
}
