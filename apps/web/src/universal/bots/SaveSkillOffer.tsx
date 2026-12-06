import type {
  EnvironmentId,
  ThreadId,
  UniversalBotSkillOffer,
  UniversalBotSkillText,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalBotSkillDraft, universalBotSkillOffer } from "../state";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";
import { SkillEditor, type SkillForm } from "./SkillEditor";
import { foldUnchanged, lineDiff } from "./skillDiff";

const DISMISSED_KEY = "universalki:skill-offer-dismissed";
const DISMISSED_MAX = 200;

/** Runs whose offer was put aside, in this browser only. It works without storage too. */
function readDismissed(): ReadonlyArray<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function rememberDismissed(runId: string): void {
  try {
    const next = [...readDismissed().filter((id) => id !== runId), runId].slice(-DISMISSED_MAX);
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
  } catch {
    // Without storage it's put aside until the page reloads.
  }
}

/** What an update would change, as + and − lines, with unchanged stretches folded away. */
function WhatWouldChange({ before, after }: { before: string; after: string }) {
  // Each row's place in the diff names it: the list is rebuilt whole, never reordered.
  const rows = foldUnchanged(lineDiff(before, after)).map((row, place) => ({
    ...row,
    id: `row-${place}`,
  }));
  const changed = rows.some((row) => row.kind === "added" || row.kind === "removed");
  return (
    <section aria-label="What would change" className="space-y-1">
      <h3 className="text-sm font-medium">What would change</h3>
      {changed ? (
        <ul className="max-h-60 overflow-y-auto rounded-md border bg-muted/40 p-2 font-mono text-xs">
          {rows.map((row) =>
            row.kind === "skipped" ? (
              <li key={row.id} className="text-muted-foreground">
                … {row.count} unchanged {row.count === 1 ? "line" : "lines"}
              </li>
            ) : (
              <li
                key={row.id}
                className={cn(
                  "whitespace-pre-wrap",
                  row.kind === "added" && "text-success",
                  row.kind === "removed" && "text-destructive line-through",
                )}
              >
                <span aria-hidden>
                  {row.kind === "added" ? "+ " : row.kind === "removed" ? "− " : "  "}
                </span>
                <span className="sr-only">
                  {row.kind === "added" ? "Added: " : row.kind === "removed" ? "Removed: " : ""}
                </span>
                {row.text || " "}
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing would change.</p>
      )}
    </section>
  );
}

/**
 * Asks a bot to write a skill from one of its runs, and opens the draft in the skill editor; nothing
 * is saved until Save skill. Used by Save as a skill and by the notes bar.
 */
export function useSkillDraft({
  environmentId,
  threadId,
  bot,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  bot: Bot;
}) {
  const askDraft = useAtomCommand(universalBotSkillDraft, { reportFailure: false });
  const [drafting, setDrafting] = useState(false);
  const [problem, setProblem] = useState("");
  const [form, setForm] = useState<SkillForm | null>(null);
  const [current, setCurrent] = useState<UniversalBotSkillText | null>(null);
  const [draftRunId, setDraftRunId] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ runId: string; name: string } | null>(null);

  const start = async (runId: string) => {
    if (drafting) return;
    setDrafting(true);
    setProblem("");
    const result = await askDraft({
      environmentId,
      input: { botId: bot.id, threadId, runId },
    });
    setDrafting(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "The draft couldn't be written. Try again."));
      return;
    }
    const draft = result.value;
    setDraftRunId(runId);
    setCurrent(draft.updates);
    setForm({
      original: draft.updates,
      name: draft.name,
      description: draft.description,
      body: draft.body,
      imported: true,
    });
  };

  const dialog = form ? (
    <Dialog
      open
      onOpenChange={(open) => {
        // Closing saves nothing, the same as Cancel.
        if (!open) setForm(null);
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {current ? `Update the ${current.name} skill` : "Save as a skill"}
          </DialogTitle>
          <DialogDescription>
            {bot.name} wrote this from its run. Nothing is saved until you press Save skill.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <SkillEditor
            environmentId={environmentId}
            bot={bot}
            form={form}
            onChange={setForm}
            importedNote={`Read this through before saving. ${bot.name} will follow it next time.`}
            onSaved={(skill) => {
              setForm(null);
              if (draftRunId !== null) setSaved({ runId: draftRunId, name: skill.name });
            }}
            onCancel={() => setForm(null)}
          >
            {current ? <WhatWouldChange before={current.body} after={form.body} /> : null}
          </SkillEditor>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  ) : null;

  return { drafting, problem, saved, clearSaved: () => setSaved(null), start, dialog };
}

/**
 * Under a bot's finished run that took 10 or more tool steps: an offer to save how it did it as a
 * skill. The bot writes a draft, which opens in the skill editor; nothing is saved until Save.
 */
export function SaveSkillOffer({
  environmentId,
  threadId,
  bot,
  latestRun,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  bot: Bot;
  latestRun: { readonly runId: string; readonly status: string } | null;
}) {
  const askOffer = useAtomCommand(universalBotSkillOffer, { reportFailure: false });
  const [offer, setOffer] = useState<UniversalBotSkillOffer | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlyArray<string>>(readDismissed);
  const skillDraft = useSkillDraft({ environmentId, threadId, bot });
  const { drafting, problem, saved } = skillDraft;

  const finishedRunId = latestRun?.status === "completed" ? latestRun.runId : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server once per finished run whether it's worth saving.
  useEffect(() => {
    if (finishedRunId === null) return;
    let cancelled = false;
    void askOffer({
      environmentId,
      input: { botId: bot.id, threadId, runId: finishedRunId },
    }).then((result) => {
      if (!cancelled) setOffer(result._tag === "Success" ? result.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [askOffer, bot.id, environmentId, finishedRunId, threadId]);

  const shown =
    offer !== null &&
    offer.offered &&
    offer.runId === finishedRunId &&
    !dismissed.includes(offer.runId);
  const savedHere = saved !== null && saved.runId === finishedRunId;
  if (!shown && !savedHere) return null;

  const putAside = () => {
    if (!offer) return;
    rememberDismissed(offer.runId);
    setDismissed((list) => [...list, offer.runId]);
  };

  const updating = offer?.updates ?? null;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-2">
      <section
        aria-label="Save as a skill"
        className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm"
      >
        {savedHere ? (
          <>
            <p role="status" className="min-w-0 flex-1">
              Saved as {saved.name}. {bot.name} will read it before a task it fits.
            </p>
            <Button size="sm" variant="outline" onClick={skillDraft.clearSaved}>
              Close
            </Button>
          </>
        ) : (
          <>
            <p className="min-w-0 flex-1">
              {drafting
                ? `${bot.name} is writing down how it did this…`
                : `${bot.name} took ${offer?.toolSteps ?? 0} steps for this. Saving how it did it as a skill can make next time shorter.`}
            </p>
            <Button
              size="sm"
              disabled={drafting}
              onClick={() => {
                if (offer) void skillDraft.start(offer.runId);
              }}
            >
              {updating ? `Update the ${updating.name} skill` : "Save how you did this as a skill"}
            </Button>
            <Button size="sm" variant="outline" disabled={drafting} onClick={putAside}>
              Not now
            </Button>
            {problem ? (
              <p role="alert" className="w-full text-destructive">
                {problem}
              </p>
            ) : null}
          </>
        )}
      </section>
      {skillDraft.dialog}
    </div>
  );
}
