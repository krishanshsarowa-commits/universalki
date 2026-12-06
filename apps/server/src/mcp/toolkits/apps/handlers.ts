import * as Effect from "effect/Effect";

import * as UniversalApps from "../../../universal/UniversalApps.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { AppsToolkit } from "./tools.ts";

const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  return (yield* McpInvocationContext.requireThreadScope(scope, "Connected apps")).thread.threadId;
});

export const layer = McpToolAccess.toLayer(AppsToolkit, {
  apps_find_actions: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const apps = yield* UniversalApps.UniversalApps;
      return yield* apps.findActions(yield* callerThread, input);
    }),
  ),
  apps_action_details: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const apps = yield* UniversalApps.UniversalApps;
      return yield* apps.actionDetails(yield* callerThread, input);
    }),
  ),
  apps_run_actions: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const apps = yield* UniversalApps.UniversalApps;
      return yield* apps.runActions(yield* callerThread, input);
    }),
  ),
});
