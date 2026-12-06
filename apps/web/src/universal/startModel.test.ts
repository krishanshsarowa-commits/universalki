import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { agentsToSignIn, pickFreeModel, shouldOfferFreeStart } from "./startModel";

const provider = (overrides: Partial<ServerProvider>): ServerProvider =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    enabled: true,
    installed: false,
    version: null,
    status: "error",
    auth: { status: "unknown" },
    checkedAt: "2026-11-17T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  }) as unknown as ServerProvider;

const fresh = [
  provider({}),
  provider({ instanceId: "codex", driver: "codex" } as Partial<ServerProvider>),
  provider({
    instanceId: "opencode",
    driver: "opencode",
    enabled: false,
    status: "disabled",
  } as Partial<ServerProvider>),
];

describe("the first-start panel", () => {
  it("is offered only when nothing is connected and the checks have finished", () => {
    expect(shouldOfferFreeStart(fresh, {})).toBe(true);
    expect(shouldOfferFreeStart(null, {})).toBe(false);
    expect(shouldOfferFreeStart([], {})).toBe(false);
    // An API key or local service saved, even one not working now, keeps today's card.
    expect(shouldOfferFreeStart(fresh, { "api-openai": { driver: "universalApi" } })).toBe(false);
    // A ready agent, or one still being checked, means something is connected.
    expect(
      shouldOfferFreeStart(
        [
          ...fresh,
          provider({
            instanceId: "c2",
            installed: true,
            status: "ready",
            auth: { status: "authenticated" },
          } as Partial<ServerProvider>),
        ],
        {},
      ),
    ).toBe(false);
    expect(
      shouldOfferFreeStart(
        [
          provider({
            installed: false,
            status: "warning",
            auth: { status: "unknown" },
          } as Partial<ServerProvider>),
        ],
        {},
      ),
    ).toBe(false);
    // Installed but not signed in is still nothing to talk to.
    expect(
      shouldOfferFreeStart(
        [
          provider({
            installed: true,
            status: "error",
            auth: { status: "unauthenticated" },
          } as Partial<ServerProvider>),
        ],
        {},
      ),
    ).toBe(true);
  });

  it("names accounts that only need a sign-in", () => {
    expect(
      agentsToSignIn([
        provider({
          installed: true,
          auth: { status: "unauthenticated" },
        } as Partial<ServerProvider>),
        provider({
          instanceId: "codex",
          driver: "codex",
          installed: false,
        } as Partial<ServerProvider>),
        provider({
          instanceId: "codex-2",
          driver: "codex",
          installed: true,
          enabled: false,
          auth: { status: "unauthenticated" },
        } as Partial<ServerProvider>),
      ]),
    ).toEqual([{ instanceId: "claudeAgent", name: "Claude" }]);
  });

  it("picks a free model that answered well, else any free one, else the first", () => {
    const model = (slug: string) => ({ slug, name: slug });
    expect(
      pickFreeModel(
        ["opencode/big-pickle", "opencode/beam-free", "opencode/deepseek-v4.1-flash-free"].map(
          model,
        ),
      ),
    ).toBe("opencode/deepseek-v4.1-flash-free");
    expect(pickFreeModel(["opencode/big-pickle", "opencode/beam-free"].map(model))).toBe(
      "opencode/beam-free",
    );
    expect(pickFreeModel(["opencode/big-pickle", "opencode/new-model-free"].map(model))).toBe(
      "opencode/new-model-free",
    );
    expect(pickFreeModel([model("opencode/big-pickle")])).toBe("opencode/big-pickle");
    expect(pickFreeModel([])).toBe(null);
  });
});
