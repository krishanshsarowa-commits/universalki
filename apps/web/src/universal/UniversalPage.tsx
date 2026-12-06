import { BOT_STARTER_MARKER } from "@t3tools/shared/universal/chatWorkspace";
import "./universal.css";
import { ThemeBackdrop } from "./ThemeBackdrop";
import { legacyAppearance, setThemeMotion } from "./themePreferences";
import { setTheme, setAppearanceMode } from "../hooks/useTheme";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useState, type ReactNode } from "react";
import {
  type EnvironmentId,
  type UniversalRecord,
  UniversalLegacySnapshot,
} from "@t3tools/contracts";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useAtomCommand } from "../state/use-atom-command";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import {
  universalRecord,
  universalRecordsLive,
  universalImport,
  universalExport,
  universalRemove,
} from "./state";
import { ChatHome } from "./ChatHome";
import type { ChatTool } from "./chatHistory";
import { fieldClass } from "./fieldClass";
import { ArtifactPreview } from "./ArtifactPreview";

const decodeSnapshot = Schema.decodeUnknownSync(UniversalLegacySnapshot);

export function UniversalPage({ section }: { section: string }) {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  // Research and Slides are tools in Chat now; their old links open Chat with the tool chosen.
  const initialTool: ChatTool =
    section === "research" ? "research" : section === "slides" ? "slides-guided" : "chat";
  return (
    <SidebarInset className="relative isolate h-dvh min-h-0 overflow-y-auto scrollbar-gutter-both">
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <ThemeBackdrop />
      <main
        className="relative mx-auto w-full max-w-3xl px-5 py-8 sm:px-10"
        aria-label="UniversalKi Chat"
      >
        {environmentId ? (
          <ChatHome
            key={`${environmentId}:${section}`}
            environmentId={environmentId}
            initialTool={initialTool}
          />
        ) : (
          <p role="status">Connect to your UniversalKi environment to continue.</p>
        )}
      </main>
    </SidebarInset>
  );
}
function QueryNotice({ failed, loading }: { failed: boolean; loading: boolean }) {
  return failed ? (
    <p role="alert">Saved data is temporarily unavailable. Reconnect and refresh.</p>
  ) : loading ? (
    <p role="status">Loading saved data…</p>
  ) : null;
}
export function RecordsPage({
  environmentId,
  section,
}: {
  environmentId: EnvironmentId;
  section: string;
}) {
  const [offset, setOffset] = useState(0);
  const kind = section === "drive" ? "drive" : section === "memory" ? "memory" : undefined;
  const atom = universalRecordsLive({
    environmentId,
    input: { metadataOnly: true, ...(kind ? { kind } : {}), limit: 100, offset },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const allRecords = AsyncResult.getOrElse(result, () => null)?.records ?? [];
  const records = kind
    ? allRecords
    : allRecords.filter(
        (record) =>
          record.id !== BOT_STARTER_MARKER &&
          (record.kind.endsWith("-archive") ||
            (record.kind === "conversation" && !record.threadId) ||
            ["folder", "setting", "usage", "audit"].includes(record.kind)),
      );
  return (
    <>
      {section === "archive" ? (
        <MigrationControl environmentId={environmentId} onImported={refresh} />
      ) : null}
      <QueryNotice failed={result._tag === "Failure"} loading={result._tag === "Initial"} />
      <div className="space-y-3">
        {records.map((record) => (
          <RecordCard
            key={record.id}
            environmentId={environmentId}
            record={record}
            onRemoved={refresh}
          />
        ))}
      </div>
      {result._tag === "Success" && records.length === 0 ? (
        <p className="text-muted-foreground">
          {section === "archive"
            ? "No archived records on this page. Import an export from your previous UniversalKi profile to preserve your work here."
            : `No saved ${section === "drive" ? "artifacts" : "memories"} yet.`}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - 100))}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          disabled={allRecords.length < 100}
          onClick={() => setOffset(offset + 100)}
        >
          Next
        </Button>
      </div>
    </>
  );
}
/** Imported settings keep internal names such as `appSettings`; show them as words. */
export function readableRecordTitle(title: string): string {
  if (!title) return "Untitled";
  if (!/^[a-z]+(?:[A-Z][a-z]+)+$/.test(title) && !/^[a-z]+$/.test(title)) return title;
  const words = title.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function RecordCard({
  environmentId,
  record,
  onRemoved,
}: {
  environmentId: EnvironmentId;
  record: UniversalRecord;
  onRemoved?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [destination, setDestination] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const remove = useAtomCommand(universalRemove, "Remove saved entry");
  const exportRecord = useAtomCommand(universalExport, "Export saved record");
  const sampleExportPath =
    typeof window !== "undefined" && window.desktopBridge?.getClientPlatform() === "win32"
      ? "C:\\Users\\you\\Documents\\saved-work"
      : "/home/you/Documents/saved-work";
  const doExport = async () => {
    if (!destination.trim() || busy) return;
    setBusy(true);
    try {
      const result = await exportRecord({
        environmentId,
        input: { kind: record.kind, id: record.id, destination: destination.trim() },
      });
      setMessage(
        result._tag === "Success"
          ? `Exported to ${result.value}`
          : `Export failed. Enter a full folder path you can write to, such as ${sampleExportPath}.`,
      );
    } finally {
      setBusy(false);
    }
  };
  const doRemove = async () => {
    if (busy || (record.kind !== "memory" && record.kind !== "drive")) return;
    setBusy(true);
    try {
      const result = await remove({ environmentId, input: { kind: record.kind, id: record.id } });
      setMessage(
        result._tag === "Success"
          ? "Removed from saved entries."
          : "Could not remove this entry. Reconnect and try again.",
      );
      if (result._tag === "Success") {
        setConfirmRemove(false);
        onRemoved?.();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-medium">{readableRecordTitle(record.title)}</h3>
          <p className="text-xs text-muted-foreground">{record.kind.replaceAll("-", " ")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Close" : "View & export"}
        </Button>
      </div>
      {open ? (
        <div className="mt-4 space-y-4">
          <RecordContent environmentId={environmentId} record={record} />
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void doExport();
            }}
          >
            <label className="min-w-48 flex-1 space-y-1 text-sm">
              Export to a folder in this environment (created if needed)
              <input
                className={fieldClass}
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
                placeholder={sampleExportPath}
                required
              />
            </label>
            <Button type="submit" disabled={busy}>
              {busy ? "Exporting…" : "Export files"}
            </Button>
          </form>
          <p role="status" className="text-sm">
            {message}
          </p>
          {record.kind === "memory" || record.kind === "drive" ? (
            <div className="space-y-2 border-t border-border pt-3">
              {confirmRemove ? (
                <>
                  <p className="text-sm">
                    Remove this saved entry? Copies already supplied to conversations and exported
                    files remain.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={busy}
                      onClick={() => void doRemove()}
                    >
                      Remove permanently
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setConfirmRemove(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirmRemove(true)}
                >
                  Remove entry…
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
function RecordContent({
  environmentId,
  record,
}: {
  environmentId: EnvironmentId;
  record: UniversalRecord;
}) {
  const result = useAtomValue(
    universalRecord({ environmentId, input: { kind: record.kind, id: record.id, limit: 1 } }),
  );
  const full = AsyncResult.getOrElse(result, () => [])[0];
  if (!full)
    return <QueryNotice failed={result._tag === "Failure"} loading={result._tag === "Initial"} />;
  const content = full.data["content"];
  return typeof content === "string" ? (
    <ArtifactPreview title={full.title} content={content} />
  ) : (
    <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">
      {JSON.stringify(full.data, null, 2)}
    </pre>
  );
}
export function MigrationControl({
  environmentId,
  onImported,
}: {
  environmentId: EnvironmentId;
  onImported: () => void;
}) {
  const importSnapshot = useAtomCommand(universalImport, "Import UniversalKi data");
  const [status, setStatus] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const importFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setStatus("Validating export…");
    try {
      if (file.size > 128 * 1024 * 1024) throw new Error("Export exceeds 128 MiB.");
      const snapshot = decodeSnapshot(JSON.parse(await file.text()));
      const result = await importSnapshot({ environmentId, input: snapshot });
      if (result._tag === "Success") {
        onImported();
        const appearance = legacyAppearance(snapshot.stores["settings"] ?? []);
        if (appearance) {
          setTheme(appearance.theme);
          setAppearanceMode(appearance.mode);
          setThemeMotion(appearance.motion);
        }
      }
      setStatus(
        result._tag === "Success"
          ? `${result.value.replayed ? "Already imported" : "Import complete"}: ${result.value.imported} preserved, ${result.value.skipped} excluded, ${result.value.rejected} rejected. ${result.value.warnings.join(" ")}`
          : "Import failed. Existing data was preserved; you can retry the same export.",
      );
    } catch {
      setStatus("Choose a valid UniversalKi migration JSON export under 128 MiB.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="space-y-3 rounded-xl border border-border bg-card p-5"
      aria-label="Import previous data"
    >
      <h2 className="text-lg font-medium">Bring your saved work</h2>
      <p className="text-sm text-muted-foreground">
        Close the previous app and use the offline profile exporter to create a backup and migration
        JSON. Conversations, Drive, memory and archived project files stay available here. Connect
        your provider again to continue a conversation.
      </p>
      <label className="block text-sm font-medium">
        Migration JSON
        <input
          className="mt-2 block max-w-full text-sm"
          type="file"
          accept="application/json,.json"
          disabled={busy}
          onChange={(event) => void importFile(event.target.files?.[0])}
        />
      </label>
      <p role="status" className="text-sm">
        {status}
      </p>
    </section>
  );
}
