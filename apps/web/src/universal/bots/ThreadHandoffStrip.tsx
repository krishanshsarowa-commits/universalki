import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type {
  EnvironmentId,
  ThreadId,
  UniversalBotHandoff,
  UniversalBotHandoffsResult,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { ArrowUpRightIcon, CheckCircle2Icon, Loader2Icon, TriangleAlertIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { universalBotHandoffsLive } from "../state";

const NO_HANDOFFS = Atom.make(
  AsyncResult.success<UniversalBotHandoffsResult, never>({ handoffs: [] }),
);

export function formatHandoffBadgeText(handoff: UniversalBotHandoff): {
  readonly label: string;
  readonly detail: string;
} {
  const action =
    handoff.kind === "mention"
      ? `Pinged @${handoff.toBotHandle}`
      : `Handed off to @${handoff.toBotHandle} (hop ${handoff.depth}/4)`;
  if (handoff.status === "completed") {
    return {
      label: action,
      detail: handoff.resultSummary?.trim() || "Finished",
    };
  }
  if (handoff.status === "failed") {
    return {
      label: action,
      detail: handoff.resultSummary?.trim() || "Could not finish",
    };
  }
  return {
    label: action,
    detail: "Working...",
  };
}

/**
 * Compact inline strip shown in Bots, Chat, and Build threads when a message `@mentioned` a bot
 * or a bot handed work off to another bot, with a clickable link to the target bot's thread.
 */
export function ThreadHandoffStrip({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const navigate = useNavigate();
  const atom = universalBotHandoffsLive({ environmentId, input: { threadId } });
  const result = useAtomValue(atom as unknown as typeof NO_HANDOFFS);
  const handoffs = AsyncResult.getOrElse(result, () => null)?.handoffs ?? [];

  if (handoffs.length === 0) return null;

  return (
    <section
      aria-label="Bot handoffs and mentions"
      className="mx-auto w-full max-w-3xl space-y-1.5 px-4 pb-2"
    >
      {handoffs.slice(0, 4).map((handoff) => {
        const copy = formatHandoffBadgeText(handoff);
        return (
          <div
            key={handoff.id}
            data-bot-handoff-id={handoff.id}
            data-bot-handoff-status={handoff.status}
            className={cn(
              "flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs",
              handoff.status === "failed"
                ? "border-destructive/40 bg-destructive/5 text-foreground"
                : "border-border bg-card text-foreground",
            )}
          >
            {handoff.status === "completed" ? (
              <CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden />
            ) : handoff.status === "failed" ? (
              <TriangleAlertIcon className="size-3.5 shrink-0 text-destructive" aria-hidden />
            ) : (
              <Loader2Icon
                className="size-3.5 shrink-0 animate-spin text-muted-foreground"
                aria-hidden
              />
            )}
            <span className="font-medium">{copy.label}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{copy.detail}</span>
            <button
              type="button"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-primary hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => {
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId, threadId: handoff.toThreadId },
                });
              }}
            >
              Open thread
              <ArrowUpRightIcon className="size-3" aria-hidden />
            </button>
          </div>
        );
      })}
    </section>
  );
}
