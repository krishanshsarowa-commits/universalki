import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalBotPreview,
  UniversalBotPreviewsSnapshot,
  UniversalChannel,
  UniversalChannelsResult,
  UniversalRecordsSnapshot,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { botFromRecord, type PhoneBot } from "./botsModel";
import { universalBotPreviewsLive, universalChannelsLive, universalRecordsLive } from "./botsState";

/** The PC's bots, kept up to date by the PC. */
export function usePhoneBots(environmentId: EnvironmentId): {
  readonly bots: ReadonlyArray<PhoneBot>;
  readonly loaded: boolean;
  readonly failed: boolean;
} {
  const result = useAtomValue(
    universalRecordsLive({ environmentId, input: { kind: "bot", limit: 200 } }),
  ) as AsyncResult.AsyncResult<UniversalRecordsSnapshot, unknown>;
  const records = AsyncResult.getOrElse(result, () => null)?.records ?? [];
  return {
    bots: records.flatMap((record) => botFromRecord(record) ?? []),
    loaded: AsyncResult.isSuccess(result),
    failed: AsyncResult.isFailure(result),
  };
}

/** Each bot thread's latest message, by thread id. */
export function usePhoneBotPreviews(
  environmentId: EnvironmentId,
): ReadonlyMap<string, UniversalBotPreview> {
  const result = useAtomValue(
    universalBotPreviewsLive({ environmentId, input: {} }),
  ) as AsyncResult.AsyncResult<UniversalBotPreviewsSnapshot, unknown>;
  const previews = AsyncResult.getOrElse(result, () => null)?.previews ?? [];
  return new Map(previews.map((preview) => [preview.threadId, preview]));
}

/** Every channel with what's happening in it now. */
export function usePhoneChannels(environmentId: EnvironmentId): {
  readonly channels: ReadonlyArray<UniversalChannel>;
  readonly loaded: boolean;
} {
  const result = useAtomValue(
    universalChannelsLive({ environmentId, input: {} }),
  ) as AsyncResult.AsyncResult<UniversalChannelsResult, unknown>;
  return {
    channels: AsyncResult.getOrElse(result, () => null)?.channels ?? [],
    loaded: AsyncResult.isSuccess(result),
  };
}
