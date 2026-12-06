import {
  ThreadId,
  WS_METHODS,
  type EnvironmentId,
  type UniversalAppRequestsResult,
  type UniversalBotSkillOffer,
  type UniversalBriefOffer,
  type UniversalChannelsResult,
  type UniversalRecordsSnapshot,
} from "@t3tools/contracts";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import { Atom, AsyncResult } from "effect/reactivity";
import * as SecureStore from "expo-secure-store";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { whenProtectedDataAvailable } from "../../lib/protectedData";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { botFromRecord } from "../bots/botsModel";
import { universalChannelsLive, universalRecordsLive } from "../bots/botsState";
import {
  appRequestItem,
  briefItem,
  pausedChannelItem,
  skillOfferCandidates,
  skillOfferItem,
  setAsideId,
  skillOfferKey,
  sortWaiting,
  threadIsWaiting,
  threadWaitingItems,
  type WaitingItem,
} from "./waitingModel";

// The PC calls behind "Waiting for you", on the phone's own connection, as the PC's own screens
// make them (apps/web/src/universal/state.ts).

/** Bots waiting for your answer before they run connected-app actions. */
export const universalAppRequestsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  { label: "universal:app-requests-live", tag: WS_METHODS.universalAppRequestsSubscribe },
);

export const universalAppsDecide = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-decide",
  tag: WS_METHODS.universalAppsDecide,
});

/** Whether to offer the starter bot's morning brief. Asked again each minute, as it can be answered on the PC. */
export const universalBriefOffer = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:brief-offer",
  tag: WS_METHODS.universalBriefOffer,
  staleTimeMs: 0,
  refreshIntervalMs: 60_000,
  idleTtlMs: 10_000,
});

export const universalBriefDecide = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:brief-decide",
  tag: WS_METHODS.universalBriefDecide,
});

/** Whether a finished run is worth saving as a skill. A finished run doesn't change, so it's asked once. */
export const universalBotSkillOffer = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:bot-skill-offer",
  tag: WS_METHODS.universalBotSkillOffer,
  staleTimeMs: 60 * 60_000,
  idleTtlMs: 10 * 60_000,
});

export const universalBotSkillDraft = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-skill-draft",
  tag: WS_METHODS.universalBotSkillDraft,
});

export const universalBotSaveSkill = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-save-skill",
  tag: WS_METHODS.universalBotSaveSkill,
});

export const universalChannelContinue = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-continue",
  tag: WS_METHODS.universalChannelContinue,
});

// Skill offers set aside with "Not now" (or saved) on this phone. The PC remembers its own, as each
// of its windows does, so an offer set aside here may still show on the PC. Kept as short hashes,
// since the phone's secure storage holds small values.
const SET_ASIDE_STORAGE_KEY = "universalki.skill-offers-set-aside.v1";
const SET_ASIDE_KEPT = 60;

async function readSetAside(): Promise<ReadonlyArray<string>> {
  try {
    await whenProtectedDataAvailable();
    const raw = await SecureStore.getItemAsync(SET_ASIDE_STORAGE_KEY);
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const storedSetAsideAtom = Atom.make(Effect.promise(readSetAside)).pipe(
  Atom.keepAlive,
  Atom.withLabel("universal:skill-offers-set-aside-stored"),
);
const addedSetAsideAtom = Atom.make<ReadonlyArray<string>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("universal:skill-offers-set-aside-added"),
);

const setAsideAtom = Atom.make(
  (get): ReadonlySet<string> =>
    new Set([
      ...AsyncResult.getOrElse(get(storedSetAsideAtom), () => [] as ReadonlyArray<string>),
      ...get(addedSetAsideAtom),
    ]),
).pipe(Atom.withLabel("universal:skill-offers-set-aside"));

/** Stops showing a skill offer on this phone. */
export function setAsideSkillOffer(offerKey: string): void {
  const next = [...appAtomRegistry.get(setAsideAtom), setAsideId(offerKey)].slice(-SET_ASIDE_KEPT);
  appAtomRegistry.set(addedSetAsideAtom, next);
  void whenProtectedDataAvailable()
    .then(() => SecureStore.setItemAsync(SET_ASIDE_STORAGE_KEY, JSON.stringify(next)))
    .catch(() => undefined);
}

const successOr = <A>(result: AsyncResult.AsyncResult<A, unknown>): A | null =>
  AsyncResult.getOrElse(result, () => null);

/**
 * Everything waiting for you on every paired PC, newest first. The Waiting tab and the count on
 * the bar both read this, so they always agree. Only threads that are waiting have their details
 * read, and a finished run's skill offer is asked for once.
 */
export const waitingItemsAtom = Atom.make((get): ReadonlyArray<WaitingItem> => {
  const shells = get(environmentThreadShells.threadShellsAtom);
  const projects = get(environmentProjects.projectsAtom);
  const setAside = get(setAsideAtom);
  // The week a skill offer stays is counted from when the list is read.
  const now = Date.now();
  const items: WaitingItem[] = [];
  for (const environmentId of enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))) {
    const threads = shells.filter((thread) => thread.environmentId === environmentId);
    const records = successOr(
      get(
        universalRecordsLive({ environmentId, input: { kind: "bot", limit: 200 } }),
      ) as AsyncResult.AsyncResult<UniversalRecordsSnapshot, unknown>,
    );
    const bots = (records?.records ?? []).flatMap((record) => botFromRecord(record) ?? []);
    const channels =
      successOr(
        get(universalChannelsLive({ environmentId, input: {} })) as AsyncResult.AsyncResult<
          UniversalChannelsResult,
          unknown
        >,
      )?.channels ?? [];
    const context = {
      environmentId,
      projectTitles: new Map(
        projects
          .filter((project) => project.environmentId === environmentId)
          .map((project) => [project.id as string, project.title]),
      ),
      threadTitles: new Map(threads.map((thread) => [thread.id as string, thread.title])),
      bots,
      channels,
    };

    for (const thread of threads) {
      if (!threadIsWaiting(thread)) continue;
      const requests =
        thread.hasPendingApprovals || thread.hasPendingUserInput
          ? get(
              environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId: thread.id }),
            )
          : null;
      items.push(...threadWaitingItems({ thread, requests }, context));
    }

    const appRequests =
      successOr(
        get(universalAppRequestsLive({ environmentId, input: {} })) as AsyncResult.AsyncResult<
          UniversalAppRequestsResult,
          unknown
        >,
      )?.requests ?? [];
    for (const request of appRequests) items.push(appRequestItem(request, context));

    for (const channel of channels) {
      const item = pausedChannelItem(channel, context);
      if (item) items.push(item);
    }

    const brief = successOr(
      get(universalBriefOffer({ environmentId, input: {} })) as AsyncResult.AsyncResult<
        UniversalBriefOffer,
        unknown
      >,
    );
    const briefCard = brief ? briefItem(brief, context) : null;
    if (briefCard) items.push(briefCard);

    for (const candidate of skillOfferCandidates(threads, now)) {
      if (setAside.has(setAsideId(skillOfferKey(candidate)))) continue;
      const offer = successOr(
        get(
          universalBotSkillOffer({
            environmentId,
            input: {
              botId: candidate.botId,
              threadId: ThreadId.make(candidate.threadId),
              runId: candidate.runId,
            },
          }),
        ) as AsyncResult.AsyncResult<UniversalBotSkillOffer, unknown>,
      );
      const item = offer ? skillOfferItem(candidate, offer, context) : null;
      if (item) items.push(item);
    }
  }
  return sortWaiting(items);
}).pipe(Atom.withLabel("universal:waiting-items"));

/** How many decisions are waiting, for the count on the bar. */
export const waitingCountAtom = Atom.make((get) => get(waitingItemsAtom).length).pipe(
  Atom.withLabel("universal:waiting-count"),
);

/** Asks the PC again whether to offer the morning brief, after it was answered here. */
export function refreshBriefOffer(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(universalBriefOffer({ environmentId, input: {} }));
}
