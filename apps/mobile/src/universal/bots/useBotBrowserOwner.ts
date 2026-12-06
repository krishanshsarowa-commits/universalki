import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";

import { useThreadShell } from "../../state/entities";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { botBrowserOwner, type BotBrowserOwner } from "./botsModel";
import { usePhoneBots } from "./useBotsData";

/**
 * The bot whose browser a conversation's tabs open in, found through the conversation's project
 * (the PC opens a bot conversation's tabs in that bot's own profile). Null until both are known.
 */
export function useBotBrowserOwner(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): BotBrowserOwner | null {
  const shell = useThreadShell(scopeThreadRef(environmentId, threadId));
  const { bots } = usePhoneBots(environmentId);
  const { connectedEnvironments } = useRemoteConnections();
  const botId = botIdOfProject(shell?.projectId);
  const bot = botId === undefined ? undefined : bots.find((candidate) => candidate.id === botId);
  if (bot === undefined) return null;
  const pcLabel =
    connectedEnvironments.find((environment) => environment.environmentId === environmentId)
      ?.environmentLabel ?? "Your PC";
  return botBrowserOwner(bot.name, pcLabel);
}
