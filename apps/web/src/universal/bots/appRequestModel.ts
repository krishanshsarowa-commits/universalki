import type { UniversalAppRequest } from "@t3tools/contracts";

/** What the card and the notification say, as in "Nova wants to send with Gmail". */
export function appRequestTitle(request: UniversalAppRequest): string {
  const apps = [...new Set(request.actions.map((action) => action.label.split(":")[0]!.trim()))];
  const where = apps.length > 0 ? ` with ${apps.join(" and ")}` : "";
  return request.sends
    ? `${request.botName} wants to send${where}`
    : `${request.botName} wants to make a change${where}`;
}

/** Requests not seen before, oldest first, and the ids now known. */
export function newAppRequests(
  known: ReadonlySet<string>,
  requests: ReadonlyArray<UniversalAppRequest>,
): { readonly fresh: ReadonlyArray<UniversalAppRequest>; readonly ids: ReadonlySet<string> } {
  return {
    fresh: requests.filter((request) => !known.has(request.id)),
    ids: new Set(requests.map((request) => request.id)),
  };
}

/** The requests shown in one bot conversation, or in one channel. */
export function appRequestsFor(
  requests: ReadonlyArray<UniversalAppRequest>,
  place: { readonly threadId: string } | { readonly channelId: string },
): ReadonlyArray<UniversalAppRequest> {
  return requests.filter((request) =>
    "threadId" in place
      ? request.threadId === place.threadId
      : request.channelId === place.channelId,
  );
}
