import * as Workspace from "@t3tools/client-runtime/state/workspace";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { WorkspaceState } from "../../state/workspaceModel";
import { isUniversalKiBuild } from "../../universal/universalBuild";

export type { HomeEmptyState } from "@t3tools/client-runtime/state/workspace";

export function deriveHomeEmptyState(
  catalogState: WorkspaceState,
  projectCount: number,
  resolve: MessageResolver = m,
): Workspace.HomeEmptyState {
  if (isUniversalKiBuild && !catalogState.isLoadingConnections && !catalogState.hasConnections) {
    return {
      title: resolve(msg("No PC paired yet")),
      detail: resolve(msg("Pair with your PC to see its projects and start tasks.")),
      loading: false,
      showsAddEnvironment: !catalogState.hasReadyEnvironment,
    };
  }
  return Workspace.deriveHomeEmptyState(catalogState, projectCount, resolve);
}
