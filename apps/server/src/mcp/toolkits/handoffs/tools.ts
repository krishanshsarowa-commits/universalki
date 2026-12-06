import { OrchestratorMcpFailure, UniversalError } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as UniversalHandoffs from "../../../universal/UniversalHandoffs.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([UniversalError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    UniversalHandoffs.UniversalHandoffs,
    ThreadManagement.ThreadManagementService,
    McpInvocationContext.McpInvocationContext,
  ],
};

const BotListTool = Tool.make("bot_list", {
  ...shared,
  description:
    "UniversalKi bots only: list the person's bots with their @handles and brief summaries before calling bot_handoff.",
  parameters: Schema.Struct({
    query: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  }),
  success: Schema.String,
})
  .annotate(Tool.Readonly, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BotHandoffTool = Tool.make("bot_handoff", {
  ...shared,
  description:
    "UniversalKi bots only: hand off a focused task to another bot by @handle or id. The target bot runs in its own workspace under its own permissions and its summary is delivered back to this thread automatically. Rejects self-handoffs, active loops, and chains deeper than 4 hops.",
  parameters: Schema.Struct({
    to: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
    prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  }),
  success: Schema.String,
})
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const HandoffsToolkit = Toolkit.make(BotListTool, BotHandoffTool);
