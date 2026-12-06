import { type UniversalRecord } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as UniversalService from "../../../universal/UniversalService.ts";
import * as UniversalStore from "../../../universal/UniversalStore.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { UniversalToolkit } from "./tools.ts";

const bounded = (record: UniversalRecord): UniversalRecord => ({
  ...record,
  data:
    record.kind === "drive"
      ? {
          ...Object.fromEntries(
            ["mime", "artifactType", "audit"]
              .filter((key) => record.data[key] !== undefined)
              .map((key) => [key, record.data[key]]),
          ),
          savedInDrive: true,
        }
      : Object.fromEntries(
          Object.entries(record.data).map(([key, value]) => [
            key,
            typeof value === "string" ? value.slice(0, 12_000) : value,
          ]),
        ),
});
const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  return (yield* McpInvocationContext.requireThreadScope(scope, "UniversalKi")).thread.threadId;
});
export const layer = McpToolAccess.toLayer(UniversalToolkit, {
  universal_tool: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const service = yield* UniversalService.UniversalService;
      return bounded(yield* service.execute(yield* callerThread, input.command));
    }),
  ),
  universal_records: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      return (yield* store.list({ ...input, threadId: yield* callerThread, limit: 20 })).map(
        bounded,
      );
    }),
  ),
});
