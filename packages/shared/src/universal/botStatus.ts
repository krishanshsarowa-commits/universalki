/**
 * Unified bot status derivation shared by Desktop and Phone UIs.
 * Priority: needs-you > working > failed > idle.
 */
import type { ThreadLikeForExpression } from "./botMascot.ts";

export type BotStatus = "working" | "needs-you" | "failed" | "idle";

export interface BotStatusMeta {
  readonly id: BotStatus;
  readonly label: string;
  readonly screenReaderText: string;
  readonly tone: "info" | "warning" | "destructive" | "muted";
}

export const BOT_STATUS_META: Readonly<Record<BotStatus, BotStatusMeta>> = {
  working: {
    id: "working",
    label: "Working",
    screenReaderText: "Status: Working",
    tone: "info",
  },
  "needs-you": {
    id: "needs-you",
    label: "Needs you",
    screenReaderText: "Status: Needs you",
    tone: "warning",
  },
  failed: {
    id: "failed",
    label: "Failed",
    screenReaderText: "Status: Failed",
    tone: "destructive",
  },
  idle: {
    id: "idle",
    label: "Idle",
    screenReaderText: "Status: Idle",
    tone: "muted",
  },
};

const ACTIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running"]);

export function deriveThreadStatus(
  thread: ThreadLikeForExpression | null | undefined,
  options?: { readonly hasPendingAppRequests?: boolean },
): BotStatus {
  if (options?.hasPendingAppRequests) return "needs-you";
  if (!thread) return "idle";
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.interactionMode === "plan" && thread.hasActionableProposedPlan)
  ) {
    return "needs-you";
  }
  const run = thread.latestRun;
  const status = run?.status ?? "";
  if (run != null && run.turnEnded !== true && ACTIVE_RUN_STATUSES.has(status)) {
    return "working";
  }
  if (status === "failed") return "failed";
  return "idle";
}

/** Derives one unified status across all threads owned by a bot. */
export function deriveBotStatusFromThreads(
  threads: ReadonlyArray<ThreadLikeForExpression>,
  options?: { readonly hasPendingAppRequests?: boolean },
): BotStatus {
  if (options?.hasPendingAppRequests) return "needs-you";
  let working = false;
  let failed = false;
  for (const thread of threads) {
    const status = deriveThreadStatus(thread);
    if (status === "needs-you") return "needs-you";
    if (status === "working") working = true;
    else if (status === "failed") failed = true;
  }
  if (working) return "working";
  if (failed) return "failed";
  return "idle";
}
