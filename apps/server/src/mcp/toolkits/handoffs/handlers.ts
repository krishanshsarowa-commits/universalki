import * as Effect from "effect/Effect";

import * as UniversalHandoffs from "../../../universal/UniversalHandoffs.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { HandoffsToolkit } from "./tools.ts";

const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  return (yield* McpInvocationContext.requireThreadScope(scope, "Bot handoffs")).thread.threadId;
});

export const layer = McpToolAccess.toLayer(HandoffsToolkit, {
  bot_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const handoffs = yield* UniversalHandoffs.UniversalHandoffs;
      return yield* handoffs.listBots(yield* callerThread, input.query);
    }),
  ),
  bot_handoff: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const handoffs = yield* UniversalHandoffs.UniversalHandoffs;
      return yield* handoffs.createHandoff(yield* callerThread, input);
    }),
  ),
});
