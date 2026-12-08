import { useEffect, useState } from "react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Switch } from "../components/ui/switch";

/**
 * Lets desktop users turn off automatic background GitHub Release checks when they want
 * zero background network requests (manual "Check for Updates" still works on demand).
 */
export function AutoUpdateChecksRow(props: { readonly enabled: boolean }) {
  const [checked, setChecked] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted desktop auto-update check preference from Electron IPC on mount
  useEffect(() => {
    const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
    if (!props.enabled || typeof bridge?.getAutoUpdateChecksEnabled !== "function") {
      return;
    }
    let active = true;
    void bridge
      .getAutoUpdateChecksEnabled()
      .then((value) => {
        if (active) setChecked(value);
      })
      .catch(() => {
        if (active) setChecked(true);
      });
    return () => {
      active = false;
    };
  }, [props.enabled]);

  if (!props.enabled || checked === null) return null;

  return (
    <SettingsRow
      id="automatic-update-checks"
      title="Automatic update checks"
      description="Check GitHub Releases in the background for new UniversalKi updates. Turn off to stay offline unless you click Check for Updates."
      control={
        <Switch
          checked={checked}
          disabled={pending}
          aria-label="Automatic update checks"
          onCheckedChange={(next) => {
            const bridge = window.desktopBridge;
            if (typeof bridge?.setAutoUpdateChecksEnabled !== "function") return;
            setChecked(next);
            setPending(true);
            void bridge
              .setAutoUpdateChecksEnabled(next)
              .then((saved) => setChecked(saved))
              .catch(() => setChecked(!next))
              .finally(() => setPending(false));
          }}
        />
      }
    />
  );
}
