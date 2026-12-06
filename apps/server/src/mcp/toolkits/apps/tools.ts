import { OrchestratorMcpFailure, UniversalError } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as UniversalApps from "../../../universal/UniversalApps.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([UniversalError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    UniversalApps.UniversalApps,
    ThreadManagement.ThreadManagementService,
    McpInvocationContext.McpInvocationContext,
  ],
};

const FindActionsTool = Tool.make("apps_find_actions", {
  ...shared,
  description:
    'UniversalKi bots only: find actions in the connected apps switched on for you (Gmail, Slack, GitHub…) for a task, such as "read my latest emails". Says which apps and accounts you may use. Then read an action\'s details with apps_action_details and run it with apps_run_actions.',
  parameters: Schema.Struct({
    task: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1_000)),
    app: Schema.optional(Schema.String),
  }),
  success: Schema.String,
})
  .annotate(Tool.Readonly, true)
  // Acts as the bot or chat that calls it, so outside clients are never offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ActionDetailsTool = Tool.make("apps_action_details", {
  ...shared,
  description:
    "UniversalKi bots only: the arguments an action takes, such as GMAIL_SEND_EMAIL, before running it.",
  parameters: Schema.Struct({
    actions: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  }),
  success: Schema.String,
})
  .annotate(Tool.Readonly, true)
  // Acts as the bot or chat that calls it, so outside clients are never offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const RunActionsTool = Tool.make("apps_run_actions", {
  ...shared,
  description:
    'UniversalKi bots only: run actions in your connected apps. Apps set to Read-only refuse writes, drafts, and sends. In Read & Write, reading and drafting run at once; sending or moving money asks every time; other changes ask unless you have Full access. Declined means nothing ran. Give the account\'s label in "account" when an app has several.',
  parameters: Schema.Struct({
    actions: Schema.Array(
      Schema.Struct({
        action: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
        arguments: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
        account: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  }),
  success: Schema.String,
})
  .annotate(Tool.Destructive, true)
  // Acts as the bot or chat that calls it, so outside clients are never offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const AppsToolkit = Toolkit.make(FindActionsTool, ActionDetailsTool, RunActionsTool);
