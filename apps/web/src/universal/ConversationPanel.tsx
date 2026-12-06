import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId, UniversalRecord } from "@t3tools/contracts";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { universalDecide, universalRecord, universalRecordsLive } from "./state";

export function ConversationPanel({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const atom = universalRecordsLive({
    environmentId,
    input: { threadId, kind: "approval", pendingOnly: true, includeChildren: true, limit: 200 },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const records = AsyncResult.getOrElse(result, () => null)?.records ?? [];
  const conversationResult = useAtomValue(
    universalRecord({
      environmentId,
      input: { kind: "conversation", id: threadId, metadataOnly: true, limit: 1 },
    }),
  );
  const conversation = AsyncResult.getOrElse(conversationResult, () => [])[0];
  const approvals = records.filter(
    (record) => record.kind === "approval" && record.data["state"] === "pending",
  );
  const importId = conversation?.data["importId"];
  // A plain chat shows only the conversation. This appears when something needs attention.
  if (typeof importId !== "string" && !approvals.length && result._tag !== "Failure") return null;
  return (
    <aside
      aria-label="Conversation workflow"
      className="max-h-[40vh] shrink-0 overflow-y-auto border-b border-border bg-card px-5 py-3"
    >
      <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
        <Link className="underline" to="/settings/drive">
          Open Drive
        </Link>
      </div>
      {typeof importId === "string" ? (
        <ImportedContext environmentId={environmentId} id={importId} />
      ) : null}
      {approvals.map((record) => (
        <ApprovalCard
          key={record.id}
          environmentId={environmentId}
          record={record}
          onDecided={refresh}
        />
      ))}
      {result._tag === "Failure" ? (
        <p role="alert">Workflow status is unavailable. Reconnect before responding.</p>
      ) : null}
    </aside>
  );
}
function ImportedContext({ environmentId, id }: { environmentId: EnvironmentId; id: string }) {
  const result = useAtomValue(
    universalRecord({ environmentId, input: { kind: "conversation", id, limit: 1 } }),
  );
  const record = AsyncResult.getOrElse(result, () => [])[0];
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer font-medium">
        Imported conversation · original transcript
      </summary>
      <p className="my-2 text-muted-foreground">
        This history is supplied as context for the new session.
      </p>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">
        {record ? JSON.stringify(record.data, null, 2) : "Loading saved transcript…"}
      </pre>
    </details>
  );
}
/** A readable outline. Anything unexpected in a plan is shown as it is, never hidden. */
function SlidePlan({ plan }: { plan: unknown }) {
  const slides = (plan as { readonly slides?: unknown } | null | undefined)?.slides;
  const titled = Array.isArray(slides)
    ? slides.flatMap((slide: unknown, position) => {
        const entry = slide as { readonly title?: unknown; readonly layout?: unknown } | null;
        return typeof entry?.title === "string"
          ? [
              {
                key: `${position}:${entry.title}`,
                title: entry.title,
                layout: typeof entry.layout === "string" ? entry.layout : "",
              },
            ]
          : [];
      })
    : [];
  if (!Array.isArray(slides) || titled.length !== slides.length || titled.length === 0) {
    return (
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">
        {JSON.stringify(plan, null, 2)}
      </pre>
    );
  }
  return (
    <ol className="max-h-48 list-decimal space-y-1 overflow-auto rounded bg-muted py-2 pr-2 pl-7 text-sm">
      {titled.map((slide) => (
        <li key={slide.key}>
          {slide.title}
          {slide.layout ? <span className="text-muted-foreground"> · {slide.layout}</span> : null}
        </li>
      ))}
    </ol>
  );
}
function ApprovalCard({
  environmentId,
  record,
  onDecided,
}: {
  environmentId: EnvironmentId;
  record: UniversalRecord;
  onDecided: () => void;
}) {
  const decide = useAtomCommand(universalDecide, "Workflow decision");
  const memory = record.data["operation"] === "memory";
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const answer = async (decision: "approved" | "denied") => {
    if (!record.threadId || typeof record.data["digest"] !== "string" || busy) return;
    setBusy(true);
    try {
      const result = await decide({
        environmentId,
        input: {
          id: record.id,
          threadId: record.threadId,
          digest: record.data["digest"],
          decision,
        },
      });
      setStatus(
        result._tag === "Success"
          ? memory
            ? decision === "approved"
              ? "Memory saved."
              : "Memory declined."
            : decision === "approved"
              ? "Plan approved. Ask the agent to continue."
              : "Plan declined. Ask the agent to revise it."
          : "This decision could not be saved. Refresh and try again.",
      );
      if (result._tag === "Success") onDecided();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="mt-3 space-y-3 rounded-lg border border-border p-3"
      aria-label={`Review ${memory ? "memory" : "plan"}: ${record.title}`}
    >
      <h3 className="font-medium">
        {memory ? "Save this memory?" : `Review slide plan: ${record.title}`}
      </h3>
      {memory ? (
        <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-sm">
          {String(record.data["text"])}
        </p>
      ) : (
        <SlidePlan plan={record.data["plan"]} />
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => void answer("approved")}>
          {memory ? "Save memory" : "Approve plan"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer("denied")}>
          Decline
        </Button>
      </div>
      <p role="status" className="text-sm">
        {status}
      </p>
    </section>
  );
}
