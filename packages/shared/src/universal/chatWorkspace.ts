/**
 * Which threads belong to UniversalKi Chat. The server creates these project ids and folders itself,
 * so they cannot be influenced by anything an agent says. Conversations made by the former Agent
 * section are deliberately excluded: they now live in UniversalKi Build and stay Supervised.
 */
const CHAT_NAME = "(?:chat|slides|research)-[0-9a-f]{32}";
const CHAT_PROJECT_ID = new RegExp(`^universal-project:${CHAT_NAME}$`);
const CHAT_WORKSPACE = new RegExp(`[\\\\/]universal-workspaces[\\\\/]${CHAT_NAME}[\\\\/]?$`);

export const isChatProjectId = (projectId: string | null | undefined): boolean =>
  typeof projectId === "string" && CHAT_PROJECT_ID.test(projectId);

export const isChatWorkspace = (cwd: string | null | undefined): boolean =>
  typeof cwd === "string" && CHAT_WORKSPACE.test(cwd);

/**
 * Which threads belong to UniversalKi Bots. As with Chat, the server makes these ids and folders.
 * A thread's own id says it is a bot's, so the mode is known before its details load.
 */
const BOT_NAME = "bot-[0-9a-f]{32}";
const BOT_PROJECT_ID = new RegExp(`^universal-project:${BOT_NAME}$`);
const BOT_WORKSPACE = new RegExp(`[\\\\/]universal-workspaces[\\\\/]${BOT_NAME}[\\\\/]?$`);
export const BOT_THREAD_PREFIX = "universal-bot:";

/** Saved as a setting, so that deleting the starter bot doesn't bring it back. */
export const BOT_STARTER_MARKER = "bots:starter-created";

export const isBotId = (id: string | null | undefined): boolean =>
  typeof id === "string" && new RegExp(`^${BOT_NAME}$`).test(id);

export const botProjectId = (botId: string): string => `universal-project:${botId}`;

export const botIdOfProject = (projectId: string | null | undefined): string | undefined =>
  isBotProjectId(projectId) ? projectId!.slice("universal-project:".length) : undefined;

export const isBotProjectId = (projectId: string | null | undefined): boolean =>
  typeof projectId === "string" && BOT_PROJECT_ID.test(projectId);

export const isBotWorkspace = (cwd: string | null | undefined): boolean =>
  typeof cwd === "string" && BOT_WORKSPACE.test(cwd);

export const isBotThreadId = (threadId: string | null | undefined): boolean =>
  typeof threadId === "string" && threadId.startsWith(BOT_THREAD_PREFIX);

/**
 * A channel's conversation is the app's own record of who said what. Each member works in a private
 * thread of its own project, named after both, so a thread's id alone says which channel it serves.
 */
const CHANNEL_NAME = "channel-[0-9a-f]{32}";
const CHANNEL_THREAD_ID = new RegExp(`^${BOT_THREAD_PREFIX}(${CHANNEL_NAME}):${BOT_NAME}$`);

export const isChannelId = (id: string | null | undefined): boolean =>
  typeof id === "string" && new RegExp(`^${CHANNEL_NAME}$`).test(id);

export const channelThreadId = (channelId: string, botId: string): string =>
  `${BOT_THREAD_PREFIX}${channelId}:${botId}`;

export const isChannelThreadId = (threadId: string | null | undefined): boolean =>
  typeof threadId === "string" && CHANNEL_THREAD_ID.test(threadId);

export const channelIdOfThread = (threadId: string | null | undefined): string | undefined =>
  typeof threadId === "string" ? CHANNEL_THREAD_ID.exec(threadId)?.[1] : undefined;

/** Chat and Bots share what sets them apart from Build: web tools run unasked, words arrive live. */
export const isAssistantProjectId = (projectId: string | null | undefined): boolean =>
  isChatProjectId(projectId) || isBotProjectId(projectId);

export const isAssistantWorkspace = (cwd: string | null | undefined): boolean =>
  isChatWorkspace(cwd) || isBotWorkspace(cwd);
