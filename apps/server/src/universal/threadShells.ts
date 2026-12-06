import type { OrchestrationV2ThreadShell, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

/**
 * Whole shells of the threads `listProjectThreads` lists, in its order. Since T3 Code 0.1.10 that
 * list holds only what filtering and ordering need, so the shells are read for those threads.
 */
export const listProjectThreadShells = Effect.fn("UniversalKi.listProjectThreadShells")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  input: { readonly projectId?: ProjectId | undefined; readonly includeSubagents: boolean },
) {
  const entries = yield* threads.listProjectThreads(input);
  if (entries.length === 0) return [] as ReadonlyArray<OrchestrationV2ThreadShell>;
  const read = yield* threads.readShellSnapshot({
    location: "active",
    threadIds: entries.map((entry) => entry.id),
  });
  const snapshot = yield* read;
  const byId = new Map(snapshot.threads.map((shell) => [shell.id, shell]));
  return entries.flatMap((entry) => {
    const shell = byId.get(entry.id);
    return shell === undefined ? [] : [shell];
  });
});
