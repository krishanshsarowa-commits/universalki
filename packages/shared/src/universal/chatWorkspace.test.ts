import { assert, it } from "@effect/vitest";

import { isChatProjectId, isChatWorkspace } from "./chatWorkspace.ts";

const hash = "0123456789abcdef0123456789abcdef";

it("recognizes chat, slides and research conversations as Chat", () => {
  for (const purpose of ["chat", "slides", "research"]) {
    assert.isTrue(isChatProjectId(`universal-project:${purpose}-${hash}`));
    assert.isTrue(
      isChatWorkspace(`/home/you/.local/state/universal-workspaces/${purpose}-${hash}`),
    );
  }
});

it("leaves legacy Agent conversations and everything else in Build", () => {
  assert.isFalse(isChatProjectId(`universal-project:agent-${hash}`));
  assert.isFalse(isChatWorkspace(`/state/universal-workspaces/agent-${hash}`));
  assert.isFalse(isChatProjectId("project-1"));
  assert.isFalse(isChatProjectId(null));
  assert.isFalse(isChatWorkspace("/home/you/code/my-project"));
  assert.isFalse(isChatWorkspace(`/home/you/chat-${hash}`));
  assert.isFalse(isChatWorkspace(`/state/universal-workspaces/chat-${hash}/nested`));
  assert.isFalse(isChatWorkspace(null));
});
