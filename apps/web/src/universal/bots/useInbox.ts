import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, UniversalInboxItem, UniversalInboxResult } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { universalInboxLive } from "../state";

const NO_INBOX = Atom.make(AsyncResult.success<UniversalInboxResult, never>({ items: [] }));

/** Everything bots did and need, kept up to date by the server. */
export function useInbox(environmentId: EnvironmentId | null | undefined): {
  readonly items: ReadonlyArray<UniversalInboxItem>;
  readonly loaded: boolean;
  readonly failed: boolean;
} {
  const atom = environmentId ? universalInboxLive({ environmentId, input: {} }) : NO_INBOX;
  const result = useAtomValue(atom as typeof NO_INBOX);
  return {
    items: AsyncResult.getOrElse(result, () => null)?.items ?? [],
    loaded: AsyncResult.isSuccess(result),
    failed: AsyncResult.isFailure(result),
  };
}
