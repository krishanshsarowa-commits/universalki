import { Link } from "@tanstack/react-router";
import type { EnvironmentId, UniversalBotRunLogEntry } from "@t3tools/contracts";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalBotRunLog } from "../state";
import type { Bot } from "./botModel";
import { BotStatusDot } from "./BotStatusDot";

const formatWhen = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** Expandable view of a bot's last 40 completed or failed runs inside Bot settings. */
export function BotRunLog({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot }) {
  const load = useAtomCommand(universalBotRunLog, { reportFailure: false });
  const [entries, setEntries] = useState<ReadonlyArray<UniversalBotRunLogEntry> | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const open = async () => {
    setBusy(true);
    setFailed(false);
    const result = await load({ environmentId, input: { botId: bot.id } });
    setBusy(false);
    if (result._tag === "Success") setEntries(result.value.entries);
    else setFailed(true);
  };

  return (
    <section className="space-y-2" aria-label="Recent runs">
      <h3 className="text-sm font-medium">Recent runs</h3>
      <p className="text-sm text-muted-foreground">
        A short log of {bot.name}'s last 40 finished runs.
      </p>
      {entries === null ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void open()}
          >
            {busy ? "Loading…" : "View recent runs"}
          </Button>
          {failed ? (
            <span role="alert" className="text-sm text-destructive">
              Recent runs couldn't be loaded.
            </span>
          ) : null}
        </div>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No finished runs logged yet.</p>
      ) : (
        <ul
          aria-label={`${bot.name}'s recent runs`}
          className="max-h-60 space-y-1.5 overflow-y-auto"
        >
          {entries.map((entry) => (
            <li key={entry.runId} className="space-y-0.5 rounded-lg border p-2 text-xs">
              <div className="flex items-center gap-2">
                <BotStatusDot
                  status={entry.status === "failed" ? "failed" : "idle"}
                  size="xs"
                  {...(entry.status === "completed" ? { className: "bg-success" } : {})}
                  decorative
                />
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId: entry.threadId }}
                  className="min-w-0 flex-1 truncate font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {entry.title}
                </Link>
                <span className="shrink-0 text-muted-foreground">
                  {entry.status === "failed" ? "Failed" : "Done"} · {formatWhen(entry.finishedAt)}
                </span>
              </div>
              <p className="line-clamp-2 text-muted-foreground">{entry.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
