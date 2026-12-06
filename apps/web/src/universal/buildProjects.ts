import { isAssistantProjectId } from "@t3tools/shared/universal/chatWorkspace";

import { readProjects, useProjects } from "../state/entities";

const isBuildProject = (project: { readonly id: string }) => !isAssistantProjectId(project.id);

/**
 * The projects a person works in. Each chat and bot keeps a private folder that is also a project
 * to the server, so anything that lists or picks projects reads this instead of `useProjects`.
 * Built on `useProjects`, so a test that stands in for it covers this too.
 */
export function useBuildProjects() {
  return useProjects().filter(isBuildProject);
}

export function readBuildProjects() {
  return readProjects().filter(isBuildProject);
}
