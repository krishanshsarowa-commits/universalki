import * as Effect from "effect/Effect";

import * as UniversalInbox from "../../../universal/UniversalInbox.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { InboxToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(InboxToolkit, {
  inbox_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "The Inbox");
      const inbox = yield* UniversalInbox.UniversalInbox;
      return yield* inbox.readForBot(thread.threadId, input);
    }),
  ),
});
