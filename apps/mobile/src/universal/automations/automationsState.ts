import { WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";

/**
 * A bot's automation, created or changed through the PC's bot-specific call, as the PC's own
 * Automations page saves it. The bot's model and permission are the PC's, never the phone's.
 */
export const universalBotSaveAutomation = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-save-automation",
  tag: WS_METHODS.universalBotSaveAutomation,
});
