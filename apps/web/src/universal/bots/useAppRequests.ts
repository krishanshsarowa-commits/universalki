import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalAppRequest,
  UniversalAppRequestsResult,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { universalAppRequestsLive } from "../state";

const NO_REQUESTS = Atom.make(
  AsyncResult.success<UniversalAppRequestsResult, never>({ requests: [] }),
);

/** Every request from a bot that's waiting for the person's answer, kept up to date by the server. */
export function useAppRequests(
  environmentId: EnvironmentId | null | undefined,
): ReadonlyArray<UniversalAppRequest> {
  const atom = environmentId ? universalAppRequestsLive({ environmentId, input: {} }) : NO_REQUESTS;
  const result = useAtomValue(atom as typeof NO_REQUESTS);
  return AsyncResult.getOrElse(result, () => null)?.requests ?? [];
}
