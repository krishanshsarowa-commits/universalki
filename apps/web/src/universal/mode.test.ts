import { assert, it } from "@effect/vitest";

import { isChatThread, modeForLocation } from "./mode";

const hash = "0123456789abcdef0123456789abcdef";
const chatProject = `universal-project:chat-${hash}`;
const agentProject = `universal-project:agent-${hash}`;

it("shows Chat for its start page and its conversations", () => {
  const base = { threadId: null, projectId: undefined, lastMode: "build" as const };
  assert.equal(modeForLocation({ ...base, pathname: "/universal/chat" }), "chat");
  assert.equal(
    modeForLocation({
      pathname: "/env/universal:chat-abc",
      threadId: "universal:chat-abc",
      projectId: chatProject,
      lastMode: "build",
    }),
    "chat",
  );
});

it("shows Build for projects, drafts and older Agent conversations", () => {
  const base = { lastMode: "chat" as const };
  assert.equal(
    modeForLocation({ ...base, pathname: "/", threadId: null, projectId: null }),
    "build",
  );
  assert.equal(
    modeForLocation({ ...base, pathname: "/env/t1", threadId: "t1", projectId: "project-1" }),
    "build",
  );
  assert.equal(
    modeForLocation({
      ...base,
      pathname: "/env/universal:chat-abc",
      threadId: "universal:chat-abc",
      projectId: agentProject,
    }),
    "build",
  );
});

it("keeps the current mode in Settings", () => {
  for (const lastMode of ["chat", "build"] as const) {
    assert.equal(
      modeForLocation({ pathname: "/settings/drive", threadId: null, projectId: null, lastMode }),
      lastMode,
    );
  }
});

it("keeps the current mode on the Usage page", () => {
  for (const lastMode of ["chat", "build", "bots"] as const) {
    assert.equal(
      modeForLocation({ pathname: "/usage", threadId: null, projectId: null, lastMode }),
      lastMode,
    );
  }
});

it("treats a chat as Chat while its details are still loading", () => {
  assert.isTrue(isChatThread({ threadId: "universal:chat-abc", projectId: undefined }));
  assert.isFalse(isChatThread({ threadId: "t1", projectId: undefined }));
});

const botProject = `universal-project:bot-${hash}`;

it("shows Bots for its pages and a bot's threads, even before a thread's details load", () => {
  const base = { threadId: null, projectId: undefined, lastMode: "chat" as const };
  assert.equal(modeForLocation({ ...base, pathname: "/bots" }), "bots");
  assert.equal(modeForLocation({ ...base, pathname: `/bots/bot-${hash}` }), "bots");
  assert.equal(
    modeForLocation({
      pathname: "/env/universal-bot:abc",
      threadId: "universal-bot:abc",
      projectId: undefined,
      lastMode: "chat",
    }),
    "bots",
  );
  assert.equal(
    modeForLocation({
      pathname: "/env/t1",
      threadId: "t1",
      projectId: botProject,
      lastMode: "build",
    }),
    "bots",
  );
});

it("doesn't mistake other addresses for Bots", () => {
  const base = { threadId: null, projectId: undefined, lastMode: "chat" as const };
  assert.equal(modeForLocation({ ...base, pathname: "/botsy" }), "build");
  assert.isFalse(isChatThread({ threadId: "universal-bot:abc", projectId: null }));
  assert.isFalse(isChatThread({ threadId: "universal-bot:abc", projectId: botProject }));
});

it("stays in Bots while its Settings are open", () => {
  assert.equal(
    modeForLocation({
      pathname: "/settings/memory",
      threadId: null,
      projectId: undefined,
      lastMode: "bots",
    }),
    "bots",
  );
});
