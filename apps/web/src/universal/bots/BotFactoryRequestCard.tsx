import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalBotFactoryRequest,
  UniversalBotFactoryRequestsResult,
  UniversalBotFactoryScheduleSpec,
  UniversalBotPermission,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { CalendarClockIcon, CheckIcon, GlobeIcon, ShieldAlertIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalBotFactoryDecide, universalBotFactoryRequestsLive } from "../state";
import { BotAvatar } from "./BotAvatar";
import { failureMessage } from "./failureMessage";

const NO_FACTORY_REQUESTS = Atom.make(
  AsyncResult.success<UniversalBotFactoryRequestsResult, never>({ requests: [] }),
);

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function factoryRequestsForThread(
  requests: ReadonlyArray<UniversalBotFactoryRequest>,
  threadId: string,
): ReadonlyArray<UniversalBotFactoryRequest> {
  return requests.filter(
    (request) => request.status === "pending" && String(request.threadId) === threadId,
  );
}

export function permissionLabel(permission: UniversalBotPermission): string {
  switch (permission) {
    case "approval-required":
      return "Ask for approval";
    case "auto-accept-edits":
      return "Auto-accept edits";
    case "full-access":
      return "Full access";
  }
}

export function formatFactorySchedule(schedule: UniversalBotFactoryScheduleSpec): string {
  if (schedule.type === "interval") {
    const minutes = Math.max(1, Math.round(schedule.everyMs / 60_000));
    if (minutes % 60 === 0) {
      const hours = minutes / 60;
      return `Every ${hours} ${hours === 1 ? "hour" : "hours"}`;
    }
    return `Every ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  const days = schedule.weekdays;
  if (!days || days.length === 0 || days.length === 7) {
    return `Daily at ${schedule.timeOfDay}`;
  }
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 5 && sorted.every((day, idx) => day === idx + 1)) {
    return `Mon-Fri at ${schedule.timeOfDay}`;
  }
  const labels = sorted
    .map((day) => WEEKDAY_NAMES[day])
    .filter((label): label is (typeof WEEKDAY_NAMES)[number] => label !== undefined);
  return `${labels.join(", ")} at ${schedule.timeOfDay}`;
}

/** Pending bot-creation approval requests from Architect, kept up to date by the server. */
export function useFactoryRequests(
  environmentId: EnvironmentId | null | undefined,
): ReadonlyArray<UniversalBotFactoryRequest> {
  const atom = environmentId
    ? universalBotFactoryRequestsLive({ environmentId, input: {} })
    : NO_FACTORY_REQUESTS;
  const result = useAtomValue(atom as typeof NO_FACTORY_REQUESTS);
  return AsyncResult.getOrElse(result, () => null)?.requests ?? [];
}

function BotFactoryRequestCardItem({
  environmentId,
  request,
  headingAs = "h2",
}: {
  environmentId: EnvironmentId;
  request: UniversalBotFactoryRequest;
  headingAs?: "h2" | "h4";
}) {
  const decide = useAtomCommand(universalBotFactoryDecide, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const { proposal } = request;

  const answer = async (approve: boolean) => {
    setBusy(true);
    setProblem("");
    const trimmed = note.trim();
    const result = await decide({
      environmentId,
      input: {
        id: request.id,
        approve,
        ...(!approve && trimmed ? { note: trimmed } : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Your decision couldn't be saved. Try again."));
    }
  };

  const headingId = `bot-factory-request-${request.id}`;
  const HeadingTag = headingAs;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="bot-factory-request-card"
      className="rounded-xl border border-primary/40 bg-card p-4 text-sm shadow-xs"
    >
      <div className="flex items-start gap-3">
        <BotAvatar avatar={proposal.avatar} size={44} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <HeadingTag id={headingId} className="font-semibold text-foreground">
              Approve new bot: {proposal.name}
            </HeadingTag>
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
              @{proposal.handle}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Nothing is created unless you approve. Review the job, permissions, connected apps,
            skills, and schedules below.
          </p>
        </div>
      </div>

      <div className="mt-3 space-y-3">
        <div className="rounded-lg bg-muted/60 p-2.5">
          <p className="text-xs font-medium text-muted-foreground">Job & instructions</p>
          <p className="mt-1 max-h-36 overflow-y-auto text-xs whitespace-pre-wrap break-words text-foreground">
            {proposal.instructions}
          </p>
        </div>

        {proposal.antiJobs.length > 0 ? (
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ShieldAlertIcon className="size-3.5" aria-hidden />
              Boundaries (anti-jobs)
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-foreground">
              {proposal.antiJobs.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded-full border border-border bg-background px-2.5 py-0.5 font-medium text-foreground">
            Permission: {permissionLabel(proposal.permission)}
          </span>
          {proposal.browserAccess ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 font-medium text-foreground">
              <GlobeIcon className="size-3" aria-hidden />
              Browser access
            </span>
          ) : null}
          {proposal.apps.length === 0 ? (
            <span className="rounded-full border border-border bg-background px-2.5 py-0.5 text-muted-foreground">
              No connected apps
            </span>
          ) : (
            proposal.apps.map((slug) => {
              const mode = proposal.appAccess[slug] === "write" ? "Read & Write" : "Read-only";
              return (
                <span
                  key={slug}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-foreground"
                >
                  <span className="font-medium">{slug}</span>
                  <span className="text-muted-foreground">({mode})</span>
                </span>
              );
            })
          )}
        </div>

        {proposal.skills.length > 0 ? (
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <WrenchIcon className="size-3.5" aria-hidden />
              Skills ({proposal.skills.length})
            </p>
            <ul className="mt-1 space-y-1">
              {proposal.skills.map((skill) => (
                <li
                  key={skill.name}
                  className="rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-mono font-medium text-foreground">{skill.name}</span>
                  <span className="text-muted-foreground">: {skill.description}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {proposal.schedules.length > 0 ? (
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <CalendarClockIcon className="size-3.5" aria-hidden />
              Schedules ({proposal.schedules.length})
            </p>
            <ul className="mt-1 space-y-1">
              {proposal.schedules.map((sched, index) => (
                <li
                  // oxlint-disable-next-line react/no-array-index-key -- proposal may contain two schedules with similar titles.
                  key={`${sched.title}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-medium text-foreground">{sched.title}</span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <span>{formatFactorySchedule(sched.schedule)}</span>
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs text-foreground">
                      {sched.enabled ? "On" : "Off"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div>
          <label className="sr-only" htmlFor={`${headingId}-note`}>
            Optional note if declining
          </label>
          <input
            id={`${headingId}-note`}
            type="text"
            value={note}
            maxLength={300}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Optional note if declining (e.g. change schedule or remove an app)"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
        </div>
      </div>

      {problem ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {problem}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => void answer(true)}>
          <CheckIcon className="size-3.5" aria-hidden />
          Approve &amp; create bot
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer(false)}>
          Decline
        </Button>
      </div>
    </section>
  );
}

export function BotFactoryRequestCards({
  environmentId,
  requests,
  headingAs = "h2",
}: {
  environmentId: EnvironmentId;
  requests: ReadonlyArray<UniversalBotFactoryRequest>;
  headingAs?: "h2" | "h4";
}) {
  if (requests.length === 0) return null;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-2 px-4 pb-2">
      {requests.map((request) => (
        <BotFactoryRequestCardItem
          key={request.id}
          environmentId={environmentId}
          request={request}
          headingAs={headingAs}
        />
      ))}
    </div>
  );
}

/** Pending bot-factory approval cards for the active conversation, rendered above the composer. */
export function ThreadBotFactoryRequests({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: string;
}) {
  const requests = factoryRequestsForThread(useFactoryRequests(environmentId), threadId);
  return <BotFactoryRequestCards environmentId={environmentId} requests={requests} />;
}
