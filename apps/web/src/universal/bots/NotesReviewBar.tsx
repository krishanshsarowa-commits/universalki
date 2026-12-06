import { useAtomValue } from "@effect/atom-react";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId, UniversalNoteReviewsResult } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalBotReviewSeen, universalBotReviewsLive, universalBotReviewUndo } from "../state";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";
import { reviewSummary } from "./notesReviewModel";
import { useSkillDraft } from "./SaveSkillOffer";

const NO_REVIEW = Atom.make(
  AsyncResult.success<UniversalNoteReviewsResult, never>({ review: null }),
);

const where = (site: string | null) => (site ? ` (${site})` : "");

/**
 * Above the composer in a bot's chat: what the memory review changed in the bot's notes, saved
 * already, with See changes, Undo and Close. A suggested skill opens the Save as a skill draft.
 */
export function NotesReviewBar({
  environmentId,
  threadId,
  bot,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  bot: Bot;
}) {
  const atom = universalBotReviewsLive({ environmentId, input: { threadId } });
  const result = useAtomValue(atom as unknown as typeof NO_REVIEW);
  const review = AsyncResult.getOrElse(result, () => null)?.review ?? null;
  const undo = useAtomCommand(universalBotReviewUndo, { reportFailure: false });
  const seen = useAtomCommand(universalBotReviewSeen, { reportFailure: false });
  const skillDraft = useSkillDraft({ environmentId, threadId, bot });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const savedHere = skillDraft.saved !== null && skillDraft.saved.runId === review?.runId;
  if (review === null && !skillDraft.dialog) return null;

  const act = async (run: () => Promise<AtomCommandResult<void, unknown>>, fallback: string) => {
    setBusy(true);
    setProblem("");
    const outcome = await run();
    setBusy(false);
    if (outcome._tag === "Failure") setProblem(failureMessage(outcome.cause, fallback));
  };

  const changes = review
    ? [
        ...review.added.map((note, place) => ({
          id: `added-${place}`,
          text: `Added: ${note.text}${where(note.site)}`,
        })),
        ...review.changed.map((note, place) => ({
          id: `changed-${place}`,
          text: `Changed: ${note.before} → ${note.after}`,
        })),
        ...review.forgotten.map((note, place) => ({
          id: `forgotten-${place}`,
          text: `Forgot: ${note.text}${where(note.site)}`,
        })),
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-2">
      {review ? (
        <section
          aria-label="Notes updated"
          className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm"
        >
          <p role="status" className="min-w-0 flex-1">
            {savedHere
              ? `Saved as ${skillDraft.saved?.name}. ${bot.name} will read it before a task it fits.`
              : skillDraft.drafting
                ? `${bot.name} is writing down how it did this…`
                : reviewSummary(bot.name, review)}
          </p>
          {changes.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? "Hide changes" : "See changes"}
            </Button>
          ) : null}
          {review.status === "applied" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void act(
                  () => undo({ environmentId, input: { reviewId: review.reviewId } }),
                  "The changes couldn't be undone. Try again.",
                )
              }
            >
              Undo
            </Button>
          ) : null}
          {review.skill && !savedHere ? (
            <Button
              size="sm"
              disabled={skillDraft.drafting}
              onClick={() => void skillDraft.start(review.runId)}
            >
              Save as a skill
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(
                () => seen({ environmentId, input: { reviewId: review.reviewId } }),
                "This couldn't be closed. Try again.",
              )
            }
          >
            Close
          </Button>
          {open && changes.length > 0 ? (
            <ul aria-label="Note changes" className="w-full space-y-1 text-muted-foreground">
              {changes.map((change) => (
                <li key={change.id} className="whitespace-pre-wrap break-words">
                  {change.text}
                </li>
              ))}
            </ul>
          ) : null}
          {problem || skillDraft.problem ? (
            <p role="alert" className="w-full text-destructive">
              {problem || skillDraft.problem}
            </p>
          ) : null}
        </section>
      ) : null}
      {skillDraft.dialog}
    </div>
  );
}
