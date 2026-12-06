import type {
  EnvironmentId,
  UniversalAppRequest,
  UniversalBotAvatar,
  UniversalBotSkillOffer,
  UniversalBriefOffer,
  UniversalChannel,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  botIdOfProject,
  channelIdOfThread,
  isBotProjectId,
  isChannelThreadId,
  isChatProjectId,
} from "@t3tools/shared/universal/chatWorkspace";
import { CHANNEL_HANDOFF_LIMIT } from "@t3tools/shared/universal/channels";

import { DEFAULT_BOT_AVATAR, type PhoneBot } from "../bots/botsModel";

// The phone's "Waiting for you": every decision Build and the bots wait on, from what the phone
// already reads from the PC. Nothing here asks the PC anything; waitingState.ts gathers the inputs.

/** What a card shows on its left. */
export type WaitingPicture =
  | { readonly kind: "project" }
  | { readonly kind: "bot"; readonly avatar: UniversalBotAvatar }
  | { readonly kind: "channel"; readonly avatars: ReadonlyArray<UniversalBotAvatar> };

/** The part of a card that says exactly what is being asked. */
export type WaitingDetail =
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "quote"; readonly text: string }
  | { readonly kind: "rows"; readonly rows: ReadonlyArray<readonly [string, string]> }
  | { readonly kind: "plain"; readonly text: string };

/** How a card is decided: right on it, or by opening the conversation. */
export type WaitingAction =
  | {
      readonly kind: "approval";
      readonly threadId: string;
      readonly requestId: string;
    }
  | { readonly kind: "open"; readonly label: "Answer" | "Review the plan" | "Open" }
  | {
      readonly kind: "app-send";
      readonly requestId: string;
      readonly botName: string;
      readonly sends: boolean;
    }
  | { readonly kind: "channel-paused"; readonly channelId: string }
  | { readonly kind: "brief"; readonly botName: string }
  | {
      readonly kind: "skill";
      readonly botId: string;
      readonly threadId: string;
      readonly runId: string;
      readonly offerKey: string;
    };

/** Where Open goes. */
export type WaitingTarget =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "channel"; readonly channelId: string };

export interface WaitingItem {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly picture: WaitingPicture;
  readonly who: string;
  readonly where: string | null;
  readonly what: string;
  readonly detail: WaitingDetail | null;
  /** When it started waiting, in milliseconds; 0 when the PC doesn't say. */
  readonly at: number;
  readonly action: WaitingAction;
  readonly open: WaitingTarget | null;
}

const time = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running"]);

/** How long after a bot's run finished its "save as a skill" offer still shows. */
export const SKILL_OFFER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The words for what an approval would do. */
export function approvalVerb(approval: Pick<ThreadPendingApproval, "requestKind" | "appName">) {
  switch (approval.requestKind) {
    case "command":
      return "run a command";
    case "file-change":
      return "change a file";
    case "file-read":
      return "read a file";
    case "mcp-elicitation":
      return approval.appName ? `use ${approval.appName}` : "use a connected tool";
    default:
      return "go ahead";
  }
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Whether the phone shows this thread's decisions: Build's and the bots', not Chat's. */
export function threadCanWait(thread: Pick<EnvironmentThreadShell, "projectId" | "archivedAt">) {
  return thread.archivedAt === null && !isChatProjectId(thread.projectId);
}

/** Whether a thread is waiting on something, read from its summary alone. */
export function threadIsWaiting(thread: EnvironmentThreadShell): boolean {
  return (
    threadCanWait(thread) &&
    (thread.hasPendingApprovals || thread.hasPendingUserInput || planToReview(thread))
  );
}

function planToReview(thread: EnvironmentThreadShell): boolean {
  const run = thread.latestRun;
  return (
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    !(run !== null && ACTIVE_RUN.has(run.status) && run.turnEnded !== true)
  );
}

export interface ThreadWaitingInput {
  readonly thread: EnvironmentThreadShell;
  /** The thread's pending requests, or null while they load. */
  readonly requests: PendingThreadRequests | null;
}

/** Everything about the PC the cards need to name who's asking. */
export interface WaitingContext {
  readonly environmentId: EnvironmentId;
  readonly projectTitles: ReadonlyMap<string, string>;
  readonly threadTitles: ReadonlyMap<string, string>;
  readonly bots: ReadonlyArray<PhoneBot>;
  readonly channels: ReadonlyArray<UniversalChannel>;
}

function asker(thread: EnvironmentThreadShell, context: WaitingContext) {
  const parentId =
    thread.lineage.relationshipToParent === "subagent" ? thread.lineage.parentThreadId : null;
  const helper = parentId !== null;
  const open: WaitingTarget = { kind: "thread", threadId: parentId ?? thread.id };
  if (isBotProjectId(thread.projectId)) {
    const botId = botIdOfProject(thread.projectId);
    const bot = context.bots.find((candidate) => candidate.id === botId);
    const channelId = channelIdOfThread(thread.id);
    const channel = channelId
      ? context.channels.find((candidate) => candidate.id === channelId)
      : undefined;
    return {
      helper,
      open,
      picture: { kind: "bot", avatar: bot?.avatar ?? DEFAULT_BOT_AVATAR } as WaitingPicture,
      who: bot?.name ?? "A bot",
      where: channelId
        ? `in ${channel?.name ?? "a channel"}`
        : ((parentId ? context.threadTitles.get(parentId) : null) ?? thread.title),
    };
  }
  return {
    helper,
    open,
    picture: { kind: "project" } as WaitingPicture,
    who: context.projectTitles.get(thread.projectId) ?? "A project",
    where: (parentId ? context.threadTitles.get(parentId) : null) ?? thread.title,
  };
}

/** One thread's cards: each approval, each question, and a plan to review. */
export function threadWaitingItems(
  input: ThreadWaitingInput,
  context: WaitingContext,
): ReadonlyArray<WaitingItem> {
  const { thread, requests } = input;
  if (!threadCanWait(thread)) return [];
  const who = asker(thread, context);
  const base = {
    environmentId: context.environmentId,
    picture: who.picture,
    who: who.who,
    where: who.where,
    open: who.open,
  };
  const wants = (verb: string) =>
    who.helper ? `A helper wants to ${verb}` : sentence(`wants to ${verb}`);
  const items: WaitingItem[] = [];
  const key = `${context.environmentId}:${thread.id}`;

  if (thread.hasPendingApprovals) {
    const approvals = requests?.approvals ?? [];
    if (approvals.length === 0) {
      // Its details are still on their way; the card fills in when they arrive.
      items.push({
        ...base,
        key: `${key}:approval`,
        what: who.helper ? "A helper wants your approval" : "Wants your approval",
        detail: null,
        at: time(thread.updatedAt),
        action: { kind: "open", label: "Open" },
      });
    }
    for (const approval of approvals) {
      const live = approval.responseCapability === "live";
      items.push({
        ...base,
        key: `${key}:${approval.requestId}`,
        what: wants(approvalVerb(approval)),
        detail: approval.detail
          ? { kind: "code", text: approval.detail }
          : approval.reason
            ? { kind: "plain", text: approval.reason }
            : null,
        at: time(approval.createdAt),
        action: live
          ? { kind: "approval", threadId: thread.id, requestId: approval.requestId }
          : { kind: "open", label: "Open" },
      });
    }
  }

  if (thread.hasPendingUserInput) {
    const questions = requests?.userInputs ?? [];
    const pending = thread.source?.pendingRuntimeRequest;
    if (pending?.secretRequest) {
      const { label, reason } = pending.secretRequest;
      items.push({
        ...base,
        open: { kind: "thread", threadId: thread.id },
        key: `${key}:${pending.id}`,
        what: who.helper ? "A helper needs a password or key" : "Needs a password or key",
        detail: reason ? { kind: "rows", rows: [[label, reason]] } : { kind: "plain", text: label },
        at: time(thread.pendingUserInputAt ?? thread.updatedAt),
        action: { kind: "open", label: "Answer" },
      });
    } else if (questions.length === 0) {
      items.push({
        ...base,
        key: `${key}:question`,
        what: who.helper ? "A helper asked you a question" : "Asked you a question",
        detail: null,
        at: time(thread.pendingUserInputAt ?? thread.updatedAt),
        action: { kind: "open", label: "Answer" },
      });
    }
    for (const question of questions) {
      const count = question.questions.length;
      const first = question.questions[0]?.question.trim() ?? "";
      items.push({
        ...base,
        key: `${key}:${question.requestId}`,
        what: `${who.helper ? "A helper asked" : "Asked"} you ${count > 1 ? `${count} questions` : "a question"}`,
        detail: first ? { kind: "quote", text: first } : null,
        at: time(question.createdAt),
        action: { kind: "open", label: "Answer" },
      });
    }
  }

  if (planToReview(thread)) {
    items.push({
      ...base,
      key: `${key}:plan`,
      what: "Has a plan for you to review",
      detail: null,
      at: time(thread.latestRun?.completedAt ?? thread.updatedAt),
      action: { kind: "open", label: "Review the plan" },
    });
  }
  return items;
}

/** The apps a request uses, as the PC names them (the part of each action's label before ":"). */
function appRequestWhere(request: Pick<UniversalAppRequest, "actions">): string {
  const apps = [
    ...new Set(request.actions.map((action) => (action.label.split(":")[0] ?? "").trim())),
  ].filter(Boolean);
  return apps.length > 0 ? ` with ${apps.join(" and ")}` : "";
}

/** "Nova wants to send with Gmail": the PC's words (`appRequestTitle`), for the card in a conversation. */
export function appRequestTitle(request: UniversalAppRequest): string {
  const where = appRequestWhere(request);
  return request.sends
    ? `${request.botName} wants to send${where}`
    : `${request.botName} wants to make a change${where}`;
}

function gmailPreview(details: string): ReadonlyArray<readonly [string, string]> {
  const fallback = [["Gmail: Send email", "Open the conversation for details."]] as const;
  let value: unknown;
  try {
    value = JSON.parse(details);
  } catch {
    // The PC may have truncated a long message before sending the preview.
    return fallback;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fallback;

  const { to, recipient, cc, bcc, subject } = value as Record<string, unknown>;
  const fields = [
    ["To", recipient ?? to],
    ["Cc", cc],
    ["Bcc", bcc],
    ["Subject", subject],
  ] as const;
  const rows = fields.flatMap(([label, field]) => {
    const values: ReadonlyArray<unknown> = Array.isArray(field) ? field : [field];
    const text = values
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(", ");
    return text ? [[label, text] as const] : [];
  });
  return rows.length > 0 ? rows : fallback;
}

/** A bot waiting for you to allow a connected-app send or change. */
export function appRequestItem(
  request: UniversalAppRequest,
  context: Pick<WaitingContext, "environmentId" | "bots">,
): WaitingItem {
  const bot = context.bots.find((candidate) => candidate.id === request.botId);
  const where = appRequestWhere(request);
  return {
    key: `${context.environmentId}:app-request:${request.id}`,
    environmentId: context.environmentId,
    picture: { kind: "bot", avatar: bot?.avatar ?? DEFAULT_BOT_AVATAR },
    who: bot?.name ?? request.botName,
    where: null,
    what: request.sends ? `Wants to send${where}` : `Wants to make a change${where}`,
    detail: {
      kind: "rows",
      rows: request.actions.slice(0, 3).flatMap((action) => {
        if (action.action.toUpperCase() !== "GMAIL_SEND_EMAIL") {
          return [[action.label, action.details] as const];
        }
        const preview = gmailPreview(action.details);
        return request.actions.length === 1
          ? preview
          : [
              [
                action.label,
                preview.map(([label, text]) => `${label}: ${text}`).join(" · "),
              ] as const,
            ];
      }),
    },
    at: request.createdAt,
    action: {
      kind: "app-send",
      requestId: request.id,
      botName: bot?.name ?? request.botName,
      sends: request.sends,
    },
    open: request.channelId
      ? { kind: "channel", channelId: request.channelId }
      : { kind: "thread", threadId: request.threadId },
  };
}

/** A channel whose bots have paused after passing it between them, waiting for you. */
export function pausedChannelItem(
  channel: UniversalChannel,
  context: Pick<WaitingContext, "environmentId" | "bots">,
): WaitingItem | null {
  if (!channel.paused) return null;
  return {
    key: `${context.environmentId}:channel-paused:${channel.id}:${channel.lastSeq}`,
    environmentId: context.environmentId,
    picture: {
      kind: "channel",
      avatars: channel.memberIds
        .flatMap((id) => context.bots.find((bot) => bot.id === id)?.avatar ?? [])
        .slice(0, 3),
    },
    who: channel.name,
    where: null,
    what: `Paused after ${CHANNEL_HANDOFF_LIMIT} turns between the bots`,
    detail: { kind: "plain", text: "They wait for you before going on." },
    at: channel.lastMessage?.createdAt ?? channel.createdAt,
    action: { kind: "channel-paused", channelId: channel.id },
    open: { kind: "channel", channelId: channel.id },
  };
}

/** Asked once on the PC too: switch on the starter bot's morning brief. */
export function briefItem(
  offer: UniversalBriefOffer,
  context: Pick<WaitingContext, "environmentId" | "bots">,
): WaitingItem | null {
  if (!offer.offered) return null;
  const bot = context.bots.find((candidate) => candidate.id === offer.botId);
  const name = bot?.name ?? offer.botName ?? "Your bot";
  return {
    key: `${context.environmentId}:brief`,
    environmentId: context.environmentId,
    picture: { kind: "bot", avatar: bot?.avatar ?? DEFAULT_BOT_AVATAR },
    who: name,
    where: null,
    what: "Switch on a morning brief?",
    detail: {
      kind: "plain",
      text: `${name} reads your PC's Inbox at 08:00 each day and tells you in a few lines what your bots finished and what needs you. On days with nothing new, it stays quiet.`,
    },
    at: 0,
    action: { kind: "brief", botName: name },
    open: null,
  };
}

/** A bot conversation whose latest run finished lately, which may be worth saving as a skill. */
export interface SkillOfferCandidate {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly title: string;
  readonly completedAt: number;
}

/** Each bot conversation's latest finished run from the last week; channel turns aren't offered. */
export function skillOfferCandidates(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  now: number,
): ReadonlyArray<SkillOfferCandidate> {
  return threads.flatMap((thread) => {
    const run = thread.latestRun;
    const botId = botIdOfProject(thread.projectId);
    if (
      botId === undefined ||
      thread.archivedAt !== null ||
      isChannelThreadId(thread.id) ||
      run === null ||
      run.status !== "completed"
    ) {
      return [];
    }
    const completedAt = time(run.completedAt);
    if (completedAt === 0 || now - completedAt > SKILL_OFFER_DAYS * DAY_MS) return [];
    return [
      {
        environmentId: thread.environmentId,
        botId,
        threadId: thread.id,
        runId: run.runId,
        title: thread.title,
        completedAt,
      },
    ];
  });
}

/** The key a skill offer is set aside by on this phone. */
export const skillOfferKey = (candidate: Pick<SkillOfferCandidate, "environmentId" | "runId">) =>
  `${candidate.environmentId}:${candidate.runId}`;

/** A short, stable id for a set-aside offer (FNV-1a, 32 bits). */
export function setAsideId(offerKey: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < offerKey.length; index++) {
    hash ^= offerKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** A finished run long enough that saving how it was done can make next time shorter. */
export function skillOfferItem(
  candidate: SkillOfferCandidate,
  offer: UniversalBotSkillOffer,
  context: Pick<WaitingContext, "environmentId" | "bots">,
): WaitingItem | null {
  if (!offer.offered || offer.runId !== candidate.runId) return null;
  const bot = context.bots.find((entry) => entry.id === candidate.botId);
  if (!bot) return null;
  return {
    key: `${context.environmentId}:skill:${candidate.runId}`,
    environmentId: context.environmentId,
    picture: { kind: "bot", avatar: bot.avatar },
    who: bot.name,
    where: candidate.title,
    what: offer.updates
      ? `Took ${offer.toolSteps} steps. Update the ${offer.updates.name} skill with how it did this?`
      : `Took ${offer.toolSteps} steps. Save how it did this as a skill?`,
    detail: { kind: "plain", text: "Next time can be shorter." },
    at: candidate.completedAt,
    action: {
      kind: "skill",
      botId: candidate.botId,
      threadId: candidate.threadId,
      runId: candidate.runId,
      offerKey: skillOfferKey(candidate),
    },
    open: { kind: "thread", threadId: candidate.threadId },
  };
}

/** Newest first; offers without a time go last. */
export function sortWaiting(items: ReadonlyArray<WaitingItem>): ReadonlyArray<WaitingItem> {
  return [...items].sort((left, right) => right.at - left.at);
}
