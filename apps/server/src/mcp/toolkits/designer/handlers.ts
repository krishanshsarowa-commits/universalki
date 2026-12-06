import * as Effect from "effect/Effect";

import * as UniversalBotDesigner from "../../../universal/UniversalBotDesigner.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { DesignerToolkit } from "./tools.ts";

const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  return (yield* McpInvocationContext.requireThreadScope(scope, "Bot Designer")).thread.threadId;
});

export const layer = McpToolAccess.toLayer(DesignerToolkit, {
  bot_design_guide: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
      return yield* designer.designGuide(yield* callerThread);
    }),
  ),
  bot_create: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
      return yield* designer.createBot(yield* callerThread, input);
    }),
  ),
  fleet_inventory: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
      return yield* designer.fleetInventory(yield* callerThread);
    }),
  ),
  fleet_run_logs: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
      return yield* designer.fleetRunLogs(yield* callerThread, input);
    }),
  ),
  fleet_thread_sample: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const designer = yield* UniversalBotDesigner.UniversalBotDesigner;
      return yield* designer.fleetThreadSample(yield* callerThread, input);
    }),
  ),
});
