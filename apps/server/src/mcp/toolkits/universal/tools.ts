import {
  UniversalError,
  UniversalToolCommand,
  UniversalListInput,
  UniversalRecord,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as UniversalService from "../../../universal/UniversalService.ts";
import * as UniversalStore from "../../../universal/UniversalStore.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([UniversalError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    UniversalService.UniversalService,
    UniversalStore.UniversalStore,
    ThreadManagement.ThreadManagementService,
    McpInvocationContext.McpInvocationContext,
  ],
};
const ExecuteTool = Tool.make("universal_tool", {
  ...shared,
  description:
    "UniversalKi slides, documents, sheets, mindmaps, Drive artifacts, memory, public page reader and isolated JavaScript/Python. Acts only in your current conversation. For slides, call plan-slides, then render-slides with that approvalId and matching titles/layouts. Fast plans need no decision; Guided plans require user approval in UniversalKi. A pending or denied plan cannot render. remember proposes memory for user confirmation; it is not saved until approved in UniversalKi. Fetch source URLs before citing them. Artifacts are saved to Drive; do not write the same output again with another tool. Code runs without host files, credentials or network; use native supervised tools for project work. Images require your connector's own image tools.",
  parameters: Schema.Struct({ command: UniversalToolCommand }),
  success: UniversalRecord,
})
  .annotate(Tool.Destructive, true)
  // Acts as the bot or chat that calls it, so outside clients are never offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
const RecordsTool = Tool.make("universal_records", {
  ...shared,
  description:
    "Read your current conversation's UniversalKi plans, artifact metadata, memory and research results. Full HTML stays in Drive; results are bounded. Other conversations and legacy credentials are not accessible.",
  parameters: Schema.Struct({ kind: UniversalListInput.fields.kind }),
  success: Schema.Array(UniversalRecord),
})
  .annotate(Tool.Readonly, true)
  // Acts as the bot or chat that calls it, so outside clients are never offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
export const UniversalToolkit = Toolkit.make(ExecuteTool, RecordsTool);
