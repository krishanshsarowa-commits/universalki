import { OrchestratorMcpFailure, UniversalError } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as UniversalInbox from "../../../universal/UniversalInbox.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ReadInboxTool = Tool.make("inbox_read", {
  failure: Schema.Union([UniversalError, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [UniversalInbox.UniversalInbox, McpInvocationContext.McpInvocationContext],
  description:
    "UniversalKi bots only: the person's Inbox, one line per item: what needs them (approvals, questions), what went wrong, and what their bots finished. The last 24 hours unless you give since (an ISO time) or hours. For briefs and summaries, and only for bots the person allowed to read it.",
  parameters: Schema.Struct({
    since: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
    hours: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 168 }))),
  }),
  success: Schema.String,
})
  .annotate(Tool.Readonly, true)
  // Acts as the bot or chat that calls it, so outside clients are never offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const InboxToolkit = Toolkit.make(ReadInboxTool);
