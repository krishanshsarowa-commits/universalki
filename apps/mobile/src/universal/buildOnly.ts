import { isAssistantProjectId } from "@t3tools/shared/universal/chatWorkspace";

import { isUniversalKiBuild } from "./universalBuild";

/**
 * Bots and UniversalKi Chat keep their conversations in projects the PC makes for them. Build's
 * lists leave those out, by the same rule the PC's Build sidebar uses; bots have their own tab
 * and Chat stays on the PC. Opening a thread by its id is unaffected.
 */
export function onlyBuildProjects<T extends { readonly id: string }>(
  projects: ReadonlyArray<T>,
  universalKi: boolean = isUniversalKiBuild,
): ReadonlyArray<T> {
  if (!universalKi) return projects;
  const kept = projects.filter((project) => !isAssistantProjectId(project.id));
  return kept.length === projects.length ? projects : kept;
}

export function onlyBuildThreads<T extends { readonly projectId: string }>(
  threads: ReadonlyArray<T>,
  universalKi: boolean = isUniversalKiBuild,
): ReadonlyArray<T> {
  if (!universalKi) return threads;
  const kept = threads.filter((thread) => !isAssistantProjectId(thread.projectId));
  return kept.length === threads.length ? threads : kept;
}
