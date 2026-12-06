import {
  DEFAULT_RUNTIME_MODE,
  type OrchestrationV2AppThread,
  type OrchestrationV2Subagent,
  type ModelSelection,
  type OrchestratorMcpDelegateTaskInput,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";

export const isUniversalThread = (
  thread: Pick<OrchestrationV2AppThread, "id" | "lineage">,
): boolean =>
  thread.id.startsWith("universal:") || thread.lineage.rootThreadId.startsWith("universal:");

export const childRuntimeMode = (
  thread: OrchestrationV2AppThread,
  requested: OrchestratorMcpDelegateTaskInput["runtimeMode"],
): OrchestratorMcpDelegateTaskInput["runtimeMode"] =>
  requested ?? (isUniversalThread(thread) ? DEFAULT_RUNTIME_MODE : undefined);

// Called inside the native dispatch lock, after command-receipt replay. No second scheduler.
export const childJobRefusal = (
  thread: OrchestrationV2AppThread,
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  model: ModelSelection,
): string | undefined => {
  if (!isUniversalThread(thread)) return undefined;
  if (!modelSelectionsEqual(thread.modelSelection, model))
    return "UniversalKi research children must keep their parent's provider instance, model and options.";
  if (thread.lineage.parentThreadId !== null)
    return "UniversalKi research children return their work to the parent; they cannot create another generation of children.";
  if (
    tasks.filter(
      (task) =>
        task.origin === "app_owned" &&
        task.result === null &&
        (task.status === "running" || task.status === "pending"),
    ).length >= 2
  )
    return "Two research children are already active. Wait for completion or cancel one before starting another.";
  return undefined;
};
