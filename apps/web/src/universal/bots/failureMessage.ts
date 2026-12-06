import { UniversalError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";

const isUniversalError = Schema.is(UniversalError);

/** The server's own explanation when it sent one. Anything else is too technical to show. */
export function failureMessage(cause: Cause.Cause<unknown>, fallback: string): string {
  const failure = Cause.squash(cause);
  return isUniversalError(failure) ? failure.message : fallback;
}
