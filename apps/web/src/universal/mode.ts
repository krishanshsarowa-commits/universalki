import {
  isBotProjectId,
  isBotThreadId,
  isChatProjectId,
} from "@t3tools/shared/universal/chatWorkspace";

/** UniversalKi's product modes. The route decides which one is showing. */
export type AppMode = "chat" | "build" | "bots";

export const APP_MODES: ReadonlyArray<{
  readonly id: AppMode;
  readonly label: string;
  readonly description: string;
}> = [
  { id: "chat", label: "UniversalKi Chat", description: "Think, write and research" },
  { id: "build", label: "UniversalKi Build", description: "Code, test and ship" },
  { id: "bots", label: "UniversalKi Bots", description: "Your own team of AI bots" },
];

const LAST_MODE_KEY = "universalki:last-mode";

/** First launch opens Chat. Nothing here can fail a launch if storage is unavailable. */
export function readLastMode(): AppMode {
  try {
    const saved = globalThis.localStorage?.getItem(LAST_MODE_KEY);
    return saved === "build" || saved === "bots" ? saved : "chat";
  } catch {
    return "chat";
  }
}

export function writeLastMode(mode: AppMode): void {
  try {
    globalThis.localStorage?.setItem(LAST_MODE_KEY, mode);
  } catch {
    // The mode is still right for this session; only the next launch's default is lost.
  }
}

/**
 * While a thread's details load only its id is known. Chats are `universal:` threads, and the
 * project, once known, separates them from older Agent conversations, which belong to Build.
 */
export function isChatThread(input: {
  readonly threadId: string;
  readonly projectId: string | null | undefined;
}): boolean {
  return input.projectId
    ? isChatProjectId(input.projectId)
    : input.threadId.startsWith("universal:");
}

export function modeForLocation(input: {
  readonly pathname: string;
  readonly threadId: string | null;
  readonly projectId: string | null | undefined;
  readonly lastMode: AppMode;
}): AppMode {
  // Settings and Usage are shared pages, so the sidebar stays in the mode they were opened from.
  if (input.pathname.startsWith("/settings") || input.pathname === "/usage") return input.lastMode;
  if (input.pathname.startsWith("/universal/")) return "chat";
  if (input.pathname === "/bots" || input.pathname.startsWith("/bots/")) return "bots";
  if (input.threadId !== null) {
    if (isBotThreadId(input.threadId) || isBotProjectId(input.projectId)) return "bots";
    return isChatThread({ threadId: input.threadId, projectId: input.projectId })
      ? "chat"
      : "build";
  }
  return "build";
}
