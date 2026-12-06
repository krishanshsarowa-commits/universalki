import { describe, expect, it } from "vite-plus/test";

import { onlyBuildProjects, onlyBuildThreads } from "./buildOnly";

const BOT = "universal-project:bot-0123456789abcdef0123456789abcdef";
const CHAT = "universal-project:chat-0123456789abcdef0123456789abcdef";
const BUILD = "8f0f3c55-1111-4222-8333-944455556666";

describe("Build lists in UniversalKi", () => {
  it("leave out bots' and Chat's projects", () => {
    const projects = [{ id: BUILD }, { id: BOT }, { id: CHAT }];
    expect(onlyBuildProjects(projects, true)).toEqual([{ id: BUILD }]);
  });

  it("leave out their threads too", () => {
    const threads = [{ projectId: BOT }, { projectId: BUILD }, { projectId: CHAT }];
    expect(onlyBuildThreads(threads, true)).toEqual([{ projectId: BUILD }]);
  });

  it("keep the same list when there's nothing to leave out, so screens don't redraw", () => {
    const projects = [{ id: BUILD }];
    expect(onlyBuildProjects(projects, true)).toBe(projects);
  });

  it("change nothing in T3's own variants", () => {
    const projects = [{ id: BUILD }, { id: BOT }];
    expect(onlyBuildProjects(projects, false)).toBe(projects);
  });
});
