import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, UniversalChannel, UniversalChannelsResult } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { universalChannelsLive } from "../state";

const NO_CHANNELS = Atom.make(
  AsyncResult.success<UniversalChannelsResult, never>({ channels: [] }),
);

/** Every channel with what's happening in it now, kept up to date by the server. */
export function useChannels(environmentId: EnvironmentId | null | undefined): {
  readonly channels: ReadonlyArray<UniversalChannel>;
  readonly loaded: boolean;
  /** The server couldn't send the list, so it won't arrive without trying again. */
  readonly failed: boolean;
} {
  const atom = environmentId ? universalChannelsLive({ environmentId, input: {} }) : NO_CHANNELS;
  const result = useAtomValue(atom as typeof NO_CHANNELS);
  return {
    channels: AsyncResult.getOrElse(result, () => null)?.channels ?? [],
    loaded: AsyncResult.isSuccess(result),
    failed: AsyncResult.isFailure(result),
  };
}
