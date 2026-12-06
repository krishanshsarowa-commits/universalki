import type { EnvironmentId, UniversalAppRequest } from "@t3tools/contracts";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalAppsDecide } from "../state";
import { appRequestTitle, appRequestsFor } from "./appRequestModel";
import { failureMessage } from "./failureMessage";
import { useAppRequests } from "./useAppRequests";

/** A bot waiting for the person before it sends, or changes something, through a connected app. */
function AppRequestCard({
  environmentId,
  request,
}: {
  environmentId: EnvironmentId;
  request: UniversalAppRequest;
}) {
  const decide = useAtomCommand(universalAppsDecide, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const answer = async (approve: boolean) => {
    setBusy(true);
    setProblem("");
    const result = await decide({ environmentId, input: { id: request.id, approve } });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Your answer couldn't be given. Try again."));
    }
  };
  const headingId = `app-request-${request.id}`;
  return (
    <section
      aria-labelledby={headingId}
      className="rounded-lg border border-primary/40 bg-card p-3 text-sm shadow-xs"
    >
      <h2 id={headingId} className="font-medium">
        {appRequestTitle(request)}
      </h2>
      <p className="mt-0.5 text-muted-foreground">
        {request.sends
          ? "This would reach someone else. Nothing is sent unless you approve."
          : "Nothing changes unless you approve."}
      </p>
      <ul className="mt-2 space-y-2">
        {request.actions.map((action, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- the same action can appear twice in one request.
          <li key={`${action.action}-${index}`}>
            <p className="font-medium">{action.label}</p>
            <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-words">
              {action.details}
            </pre>
          </li>
        ))}
      </ul>
      {problem ? (
        <p role="alert" className="mt-2 text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void answer(true)}>
          {request.sends ? "Send" : "Approve"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer(false)}>
          Decline
        </Button>
      </div>
    </section>
  );
}

export function AppRequestCards({
  environmentId,
  requests,
}: {
  environmentId: EnvironmentId;
  requests: ReadonlyArray<UniversalAppRequest>;
}) {
  if (requests.length === 0) return null;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-2 px-4 pb-2">
      {requests.map((request) => (
        <AppRequestCard key={request.id} environmentId={environmentId} request={request} />
      ))}
    </div>
  );
}

/** The requests waiting in one bot conversation, shown above its box. */
export function ThreadAppRequests({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: string;
}) {
  const requests = appRequestsFor(useAppRequests(environmentId), { threadId });
  return <AppRequestCards environmentId={environmentId} requests={requests} />;
}

/** The requests waiting from bots working in a channel. */
export function ChannelAppRequests({
  environmentId,
  channelId,
}: {
  environmentId: EnvironmentId;
  channelId: string;
}) {
  const requests = appRequestsFor(useAppRequests(environmentId), { channelId });
  return <AppRequestCards environmentId={environmentId} requests={requests} />;
}
