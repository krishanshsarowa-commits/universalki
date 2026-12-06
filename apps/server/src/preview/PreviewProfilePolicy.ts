/**
 * A UniversalKi bot's browser tabs open in the bot's own profile, never in the owner's, so its logins
 * stay its own. UniversalKi registers the resolver at startup; until it does, or if a bot can't be
 * found, a bot's tab is incognito.
 */
import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import { isBotThreadId } from "@t3tools/shared/universal/chatWorkspace";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

type Resolver = (threadId: string) => Effect.Effect<string | undefined>;

let resolver: Resolver | undefined;

/** Set by UniversalKi's bots; undefined clears it. */
export const setThreadProfileResolver = (next: Resolver | undefined): void => {
  resolver = next;
};

/** The profile a thread's tabs must use, or none when the thread isn't a bot's. */
export const forcedProfileFor = (threadId: string): Effect.Effect<Option.Option<string>> => {
  if (!isBotThreadId(threadId)) return Effect.succeedNone;
  const current = resolver;
  if (current === undefined) return Effect.succeedSome(INCOGNITO_BROWSER_PROFILE_ID);
  return current(threadId).pipe(
    Effect.map((profile) => Option.some(profile ?? INCOGNITO_BROWSER_PROFILE_ID)),
    Effect.orElseSucceed(() => Option.some(INCOGNITO_BROWSER_PROFILE_ID)),
  );
};
