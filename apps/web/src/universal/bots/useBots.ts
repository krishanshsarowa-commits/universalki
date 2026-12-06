import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalBotPreview,
  UniversalRecordsSnapshot,
} from "@t3tools/contracts";
import { resolveBotHandles } from "@t3tools/shared/universal/botHandles";
import { AsyncResult, Atom } from "effect/reactivity";

import { universalBotPreviewsLive, universalRecordsLive } from "../state";
import { botFromRecord, type Bot } from "./botModel";

const NO_BOTS = Atom.make(AsyncResult.success<UniversalRecordsSnapshot, never>({ records: [] }));
/** The server sends the list again after every change, so there's nothing to ask for. */
const NOTHING_TO_REFRESH = () => {};

/** Pass no environment where bots don't apply, and nothing is asked of the server. */
export function useBots(environmentId: EnvironmentId | null | undefined): {
  readonly bots: ReadonlyArray<Bot>;
  readonly loaded: boolean;
  readonly failed: boolean;
  readonly refresh: () => void;
  readonly retry: () => void;
} {
  const atom = environmentId
    ? universalRecordsLive({ environmentId, input: { kind: "bot", limit: 200 } })
    : NO_BOTS;
  const result = useAtomValue(atom as typeof NO_BOTS);
  const retry = useAtomRefresh(atom as typeof NO_BOTS);
  const records = AsyncResult.getOrElse(result, () => null)?.records ?? [];
  const parsed = records.flatMap((record) => botFromRecord(record) ?? []);
  const resolvedHandles = resolveBotHandles(
    records.map((record) => ({
      id: record.id,
      name: record.title,
      handle: typeof record.data["handle"] === "string" ? record.data["handle"] : undefined,
      createdAt: record.createdAt,
    })),
  );
  const bots = parsed.map((bot) => {
    const resolved = resolvedHandles.get(bot.id);
    return resolved && resolved !== bot.handle ? { ...bot, handle: resolved } : bot;
  });
  return {
    bots,
    loaded: AsyncResult.isSuccess(result),
    failed: AsyncResult.isFailure(result),
    refresh: NOTHING_TO_REFRESH,
    retry,
  };
}

/** Each bot thread's latest message, by thread id, for the list. */
export function useBotPreviews(
  environmentId: EnvironmentId,
): ReadonlyMap<string, UniversalBotPreview> {
  const result = useAtomValue(universalBotPreviewsLive({ environmentId, input: {} }));
  const previews = AsyncResult.getOrElse(result, () => null)?.previews ?? [];
  return new Map(previews.map((preview) => [preview.threadId, preview]));
}
