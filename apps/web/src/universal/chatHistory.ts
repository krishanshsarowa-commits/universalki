import { isChatProjectId } from "@t3tools/shared/universal/chatWorkspace";

export interface ChatHistoryThread {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly latestUserMessageAt: string | null;
  readonly archivedAt: string | null;
  readonly lineage: { readonly parentThreadId: string | null };
}

export interface ChatHistoryGroup<Thread> {
  readonly label: string;
  readonly threads: ReadonlyArray<Thread>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Opening a chat doesn't move it: what counts is the last thing you said in it. */
const lastActive = (thread: ChatHistoryThread): number =>
  Date.parse(thread.latestUserMessageAt ?? thread.createdAt);

const startOfLocalDay = (ms: number): number => {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

/**
 * The Chat sidebar: this person's conversations, newest first, grouped by date. Research subtasks
 * stay inside their parent chat rather than cluttering the list.
 */
export function chatHistoryGroups<Thread extends ChatHistoryThread>(
  threads: ReadonlyArray<Thread>,
  nowMs: number,
  query: string,
): ReadonlyArray<ChatHistoryGroup<Thread>> {
  const needle = query.trim().toLowerCase();
  const chats = threads
    .filter(
      (thread) =>
        isChatProjectId(thread.projectId) &&
        thread.lineage.parentThreadId === null &&
        thread.archivedAt === null &&
        (needle === "" || thread.title.toLowerCase().includes(needle)),
    )
    .toSorted((a, b) => lastActive(b) - lastActive(a));
  const today = startOfLocalDay(nowMs);
  const buckets: ReadonlyArray<{ readonly label: string; readonly from: number }> = [
    { label: "Today", from: today },
    { label: "Yesterday", from: today - DAY_MS },
    { label: "Previous 7 days", from: today - 7 * DAY_MS },
    { label: "Earlier", from: Number.NEGATIVE_INFINITY },
  ];
  const groups = buckets.map((bucket) => ({ label: bucket.label, threads: [] as Array<Thread> }));
  for (const chat of chats) {
    const active = lastActive(chat);
    const index = buckets.findIndex((bucket) => active >= bucket.from);
    groups[index === -1 ? groups.length - 1 : index]!.threads.push(chat);
  }
  return groups.filter((group) => group.threads.length > 0);
}

/** A chat is named after its first line, cut at a word so it reads well in the sidebar. */
export function chatTitleFromMessage(message: string): string {
  const firstLine = message.trim().split("\n")[0]?.trim() ?? "";
  if (firstLine.length <= 80) return firstLine || "New chat";
  const cut = firstLine.slice(0, 80);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export type ChatTool = "chat" | "research" | "slides-guided" | "slides-fast";

/** The tool travels in the message itself, so every provider sees and handles it the same way. */
export function chatRequestForTool(tool: ChatTool, message: string) {
  const text = message.trim();
  switch (tool) {
    case "research":
      return { purpose: "research" as const, firstMessage: `Research: ${text}` };
    case "slides-guided":
      return {
        purpose: "slides" as const,
        workflow: "guided" as const,
        firstMessage: `Slides: ${text}`,
      };
    case "slides-fast":
      return {
        purpose: "slides" as const,
        workflow: "fast" as const,
        firstMessage: `Slides: ${text}`,
      };
    case "chat":
      return { purpose: "chat" as const, firstMessage: text };
  }
}
