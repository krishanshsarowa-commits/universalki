import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon, DownloadIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useAtomCommand } from "../state/use-atom-command";
import {
  universalUpdatesCancel,
  universalUpdatesDismissOutcome,
  universalUpdatesStart,
} from "./state";
import {
  activeRunsSentence,
  isUpdateBusy,
  updatePhaseLabel,
  useLocalUpdateStatus,
} from "./UpdateSettingsPanel";

/** Unobtrusive banner for verified local AppImage updates, active drains, and rollbacks. */
export function UpdateBanner({ hidden = false }: { readonly hidden?: boolean }) {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const status = useLocalUpdateStatus(environmentId);
  const startUpdate = useAtomCommand(universalUpdatesStart, { reportFailure: false });
  const cancelUpdate = useAtomCommand(universalUpdatesCancel, { reportFailure: false });
  const dismissOutcome = useAtomCommand(universalUpdatesDismissOutcome, { reportFailure: false });
  const [busy, setBusy] = useState(false);

  if (hidden || !environmentId || !status || !status.supported) return null;

  const rolledBack = status.lastOutcome?.outcome === "rolled-back" ? status.lastOutcome : null;
  const draining = status.phase === "draining";
  const inFlight = isUpdateBusy(status.phase) && !draining;
  const available = status.phase === "available" && status.candidate !== null;

  if (!rolledBack && !draining && !inFlight && !available) return null;

  const handleInstall = async () => {
    setBusy(true);
    await startUpdate({ environmentId, input: {} });
    setBusy(false);
  };

  const handleCancel = async () => {
    setBusy(true);
    await cancelUpdate({ environmentId, input: {} });
    setBusy(false);
  };

  const handleDismiss = async () => {
    setBusy(true);
    await dismissOutcome({ environmentId, input: {} });
    setBusy(false);
  };

  return (
    <aside
      aria-label="Local AppImage update notice"
      data-testid="local-update-banner"
      className="pointer-events-auto fixed top-12 right-4 z-90 max-w-md rounded-xl border border-border bg-popover/95 p-3 text-sm text-popover-foreground shadow-lg backdrop-blur-sm [-webkit-app-region:no-drag]"
    >
      {rolledBack ? (
        <div className="flex items-start gap-2.5">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-medium">Update rolled back</div>
            <p className="text-xs text-muted-foreground">
              {rolledBack.reason ??
                `Restored UniversalKi ${rolledBack.fromVersion} after ${rolledBack.toVersion} failed startup checks.`}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <Link
                to="/settings/general"
                hash="local-updates"
                className="text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                Open Update Settings
              </Link>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={handleDismiss}
                data-testid="local-update-banner-dismiss"
              >
                <XIcon className="size-3.5" aria-hidden="true" />
                Dismiss
              </Button>
            </div>
          </div>
        </div>
      ) : draining ? (
        <div className="space-y-2" role="status" aria-live="polite">
          <div className="font-medium">{activeRunsSentence(status.activeRuns)}</div>
          <p className="text-xs text-muted-foreground">
            UniversalKi will back up SQLite, probe the new AppImage, and swap once active work ends.
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={handleCancel}
              data-testid="local-update-banner-cancel"
            >
              Cancel
            </Button>
            <Link
              to="/settings/general"
              hash="local-updates"
              className="text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              Details
            </Link>
          </div>
        </div>
      ) : inFlight ? (
        <div role="status" aria-live="polite" className="space-y-1">
          <div className="font-medium">{updatePhaseLabel(status.phase)}</div>
          {status.message ? (
            <p className="text-xs text-muted-foreground">{status.message}</p>
          ) : null}
        </div>
      ) : status.candidate ? (
        <div className="flex items-start gap-2.5">
          <DownloadIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="font-medium">
              Update available ({status.currentVersion} to {status.candidate.version})
            </div>
            <p className="text-xs text-muted-foreground">
              Verified locally with SHA256SUMS. Safe update backs up SQLite and rolls back on
              failure.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {status.installedAppImage ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={handleInstall}
                  data-testid="local-update-banner-install"
                >
                  Install safely
                </Button>
              ) : null}
              <Link
                to="/settings/general"
                hash="local-updates"
                className="text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                {status.installedAppImage ? "Settings" : "Set up in Settings"}
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
