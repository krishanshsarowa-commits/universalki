import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalLocalUpdateStatus,
  UniversalUpdatePhase,
} from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FolderIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useAtomCommand } from "../state/use-atom-command";
import { failureMessage } from "./bots/failureMessage";
import {
  universalUpdatesCancel,
  universalUpdatesConfigure,
  universalUpdatesDismissOutcome,
  universalUpdatesInstallHome,
  universalUpdatesLive,
  universalUpdatesRollback,
  universalUpdatesStart,
  universalUpdatesStatus,
} from "./state";

const NO_UPDATE_STATUS = Atom.make(
  AsyncResult.success<UniversalLocalUpdateStatus | null, never>(null),
);

/** Subscribes to live local AppImage update status from the primary server. */
export function useLocalUpdateStatus(
  environmentId: EnvironmentId | null | undefined,
): UniversalLocalUpdateStatus | null {
  const atom = environmentId
    ? universalUpdatesLive({ environmentId, input: {} })
    : NO_UPDATE_STATUS;
  const result = useAtomValue(atom as typeof NO_UPDATE_STATUS);
  return AsyncResult.getOrElse(result, () => null);
}

export function isUpdateBusy(phase: UniversalUpdatePhase): boolean {
  return (
    phase === "draining" ||
    phase === "backing-up" ||
    phase === "probing" ||
    phase === "swapping" ||
    phase === "relaunching"
  );
}

export function updatePhaseLabel(phase: UniversalUpdatePhase): string {
  switch (phase) {
    case "idle":
      return "Up to date";
    case "available":
      return "Update ready to install";
    case "draining":
      return "Waiting for active runs to finish";
    case "backing-up":
      return "Backing up your database";
    case "probing":
      return "Testing new version in an isolated profile";
    case "swapping":
      return "Swapping AppImage safely";
    case "relaunching":
      return "Restarting UniversalKi and checking health";
    case "rolled-back":
      return "Rolled back automatically";
    case "failed":
      return "Update did not install";
    case "succeeded":
      return "Updated cleanly";
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(1)} KB`;
  const mib = kib / 1024;
  return `${mib.toFixed(1)} MB`;
}

export function shortSha256(digest: string): string {
  return digest.length <= 16 ? digest : `${digest.slice(0, 12)}...${digest.slice(-4)}`;
}

export function activeRunsSentence(activeRuns: number): string {
  if (activeRuns <= 0) {
    return "Waiting for running work to settle before swapping...";
  }
  return `Waiting for ${activeRuns} active ${activeRuns === 1 ? "run" : "runs"} to finish before updating...`;
}

export function UpdateSettingsPanel() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const status = useLocalUpdateStatus(environmentId);

  const checkNow = useAtomCommand(universalUpdatesStatus, { reportFailure: false });
  const configure = useAtomCommand(universalUpdatesConfigure, { reportFailure: false });
  const installHome = useAtomCommand(universalUpdatesInstallHome, { reportFailure: false });
  const startUpdate = useAtomCommand(universalUpdatesStart, { reportFailure: false });
  const cancelUpdate = useAtomCommand(universalUpdatesCancel, { reportFailure: false });
  const rollbackUpdate = useAtomCommand(universalUpdatesRollback, { reportFailure: false });
  const dismissOutcome = useAtomCommand(universalUpdatesDismissOutcome, { reportFailure: false });

  const [releaseDirDraft, setReleaseDirDraft] = useState<string | null>(null);
  const [sourceAppImageDraft, setSourceAppImageDraft] = useState("");
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!environmentId || !status || !status.supported) return null;

  const effectiveReleaseDir = releaseDirDraft ?? status.releaseDir ?? "";
  const busy = pendingAction !== null || isUpdateBusy(status.phase);
  const candidate = status.candidate;

  const runAction = async (
    label: string,
    fn: () => Promise<
      | { readonly _tag: "Success" }
      | { readonly _tag: "Failure"; readonly cause: Cause.Cause<unknown> }
    >,
    successMessage?: string,
  ) => {
    setPendingAction(label);
    setProblem(null);
    setNotice(null);
    const result = await fn();
    setPendingAction(null);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, `Could not ${label}.`));
      return false;
    }
    if (successMessage) setNotice(successMessage);
    return true;
  };

  const handleSaveReleaseDir = async () => {
    const trimmed = effectiveReleaseDir.trim();
    const ok = await runAction(
      "save release folder",
      () =>
        configure({
          environmentId,
          input: { releaseDir: trimmed.length > 0 ? trimmed : null },
        }),
      trimmed.length > 0
        ? "Saved local release folder and verified SHA256SUMS."
        : "Cleared local release folder.",
    );
    if (ok) setReleaseDirDraft(null);
  };

  const handleCheckNow = () =>
    void runAction(
      "check release folder",
      () => checkNow({ environmentId, input: {} }),
      "Checked local release folder.",
    );

  const handleInstallHome = async () => {
    const trimmed = sourceAppImageDraft.trim();
    const ok = await runAction(
      "install home AppImage",
      () =>
        installHome({
          environmentId,
          input: trimmed.length > 0 ? { sourceAppImagePath: trimmed } : {},
        }),
      "Installed AppImage into your home folder with desktop launcher.",
    );
    if (ok) setSourceAppImageDraft("");
  };

  const handleStartUpdate = () =>
    void runAction("start safe update", () => startUpdate({ environmentId, input: {} }));

  const handleCancelUpdate = () =>
    void runAction(
      "cancel update",
      () => cancelUpdate({ environmentId, input: {} }),
      "Cancelled waiting update.",
    );

  const handleRollback = () =>
    void runAction("roll back to previous version", () =>
      rollbackUpdate({ environmentId, input: {} }),
    );

  const handleDismissOutcome = () =>
    void runAction("dismiss update notice", () => dismissOutcome({ environmentId, input: {} }));

  return (
    <SettingsSection id="local-updates" title="Local AppImage Updates">
      <div data-testid="local-updates-panel" className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Install and update UniversalKi inside your home folder without sudo or internet access.
          Updates read only your chosen local folder and verify SHA256SUMS before probing, backing
          up SQLite, and swapping.
        </p>

        <div className="rounded-lg border border-border bg-card/60 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium text-foreground">UniversalKi {status.currentVersion}</div>
              <div className="text-xs text-muted-foreground">Home install: {status.installDir}</div>
            </div>
            <span
              data-testid="local-updates-phase"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-0.5 text-xs font-medium text-foreground"
            >
              <ShieldCheckIcon className="size-3.5 text-primary" aria-hidden="true" />
              {updatePhaseLabel(status.phase)}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>AppImage installed: {status.installedAppImage ? "Yes" : "Not yet"}</span>
            <span>Desktop launcher: {status.desktopEntryInstalled ? "Installed" : "Not yet"}</span>
            <span>Saved backups: {status.backups.length} (keeps last 3)</span>
            {status.previousVersion ? (
              <span>Previous version ready: {status.previousVersion}</span>
            ) : null}
          </div>
        </div>

        {!status.installedAppImage ? (
          <div className="space-y-2 rounded-lg border border-border bg-card/40 p-3 text-sm">
            <div className="font-medium text-foreground">
              Install AppImage into your home folder
            </div>
            <p className="text-xs text-muted-foreground">
              Copies UniversalKi into {status.installDir} and creates a user desktop launcher using
              your existing profile. Your system /opt/UniversalKi package stays untouched.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label htmlFor="local-update-source-appimage" className="sr-only">
                Source AppImage path (optional when already running from an AppImage)
              </label>
              <Input
                id="local-update-source-appimage"
                value={sourceAppImageDraft}
                onChange={(event) => setSourceAppImageDraft(event.target.value)}
                placeholder="Optional path to UniversalKi-*.AppImage"
                disabled={busy}
                className="flex-1"
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={handleInstallHome}
                data-testid="local-updates-install-home"
              >
                <DownloadIcon className="size-4" aria-hidden="true" />
                Install to home folder
              </Button>
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <label
            htmlFor="local-update-release-dir"
            className="flex items-center gap-1.5 text-sm font-medium text-foreground"
          >
            <FolderIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            Local release folder
          </label>
          <p className="text-xs text-muted-foreground">
            Point this to a folder on this computer containing a UniversalKi AppImage and its
            SHA256SUMS file. Zero network requests are made.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="local-update-release-dir"
              data-testid="local-updates-release-dir-input"
              value={effectiveReleaseDir}
              onChange={(event) => setReleaseDirDraft(event.target.value)}
              placeholder="/path/to/universalki-releases"
              disabled={busy}
              className="flex-1"
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={handleSaveReleaseDir}
                data-testid="local-updates-save-folder"
              >
                Save folder
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy || !status.releaseDir}
                onClick={handleCheckNow}
                data-testid="local-updates-check-now"
              >
                <RefreshCwIcon className="size-4" aria-hidden="true" />
                Check now
              </Button>
            </div>
          </div>
          {status.unverifiedReason ? (
            <p
              role="status"
              data-testid="local-updates-unverified"
              className="text-xs text-warning"
            >
              {status.unverifiedReason}
            </p>
          ) : null}
        </div>

        {status.phase === "draining" ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="local-updates-draining"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm"
          >
            <div>
              <div className="font-medium text-foreground">
                {activeRunsSentence(status.activeRuns)}
              </div>
              <div className="text-xs text-muted-foreground">
                New turns and scheduled automations are paused until the swap finishes or you
                cancel.
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCancelUpdate}
              disabled={pendingAction !== null}
              data-testid="local-updates-cancel"
            >
              Cancel update
            </Button>
          </div>
        ) : null}

        {isUpdateBusy(status.phase) && status.phase !== "draining" ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="local-updates-progress"
            className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm text-foreground"
          >
            {status.message ?? updatePhaseLabel(status.phase)}
          </div>
        ) : null}

        {candidate && !isUpdateBusy(status.phase) ? (
          <div
            data-testid="local-updates-candidate-card"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-card p-3 text-sm"
          >
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">
                Update available: {status.currentVersion} to {candidate.version}
              </div>
              <div className="text-xs text-muted-foreground">
                {candidate.fileName} ({formatBytes(candidate.sizeBytes)}) · SHA-256 verified (
                {shortSha256(candidate.sha256)})
              </div>
            </div>
            <Button
              type="button"
              disabled={busy || !status.installedAppImage}
              onClick={handleStartUpdate}
              data-testid="local-updates-install-safely"
            >
              <DownloadIcon className="size-4" aria-hidden="true" />
              Install safely
            </Button>
          </div>
        ) : null}

        {status.lastOutcome ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="local-updates-outcome"
            className={`flex items-start justify-between gap-3 rounded-lg border p-3 text-sm ${
              status.lastOutcome.outcome === "updated"
                ? "border-success/40 bg-success/10"
                : "border-warning/50 bg-warning-surface"
            }`}
          >
            <div className="flex items-start gap-2">
              {status.lastOutcome.outcome === "updated" ? (
                <CheckCircle2Icon
                  className="mt-0.5 size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangleIcon
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  aria-hidden="true"
                />
              )}
              <div className="space-y-0.5">
                <div className="font-medium text-foreground">
                  {status.lastOutcome.outcome === "rolled-back"
                    ? `Update to ${status.lastOutcome.toVersion} rolled back`
                    : status.lastOutcome.outcome === "failed"
                      ? `Update to ${status.lastOutcome.toVersion} stopped before swap`
                      : `Updated to ${status.lastOutcome.toVersion}`}
                </div>
                {status.lastOutcome.reason ? (
                  <p className="text-xs text-muted-foreground">{status.lastOutcome.reason}</p>
                ) : null}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Dismiss update notice"
              onClick={handleDismissOutcome}
              data-testid="local-updates-dismiss-outcome"
            >
              <XIcon className="size-4" aria-hidden="true" />
            </Button>
          </div>
        ) : null}

        {status.canRollback ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/40 p-3 text-sm">
            <div>
              <div className="font-medium text-foreground">Rollback ready</div>
              <div className="text-xs text-muted-foreground">
                Return immediately to {status.previousVersion ?? "the previous AppImage"} after
                backing up your current database.
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={handleRollback}
              data-testid="local-updates-rollback"
            >
              <RotateCcwIcon className="size-4" aria-hidden="true" />
              Roll back to previous version
            </Button>
          </div>
        ) : null}

        {notice ? (
          <p role="status" className="text-xs text-muted-foreground">
            {notice}
          </p>
        ) : null}
        {problem ? (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        ) : null}
      </div>
    </SettingsSection>
  );
}
