import { assert, describe, it } from "@effect/vitest";

import { BOT_STATUS_META, deriveBotStatusFromThreads, deriveThreadStatus } from "./botStatus.ts";

describe("botStatus", () => {
  it("prioritizes needs-you over working, failed, and idle", () => {
    assert.equal(deriveBotStatusFromThreads([]), "idle");
    assert.equal(
      deriveBotStatusFromThreads([{ latestRun: { status: "completed", turnEnded: true } }]),
      "idle",
    );
    assert.equal(
      deriveBotStatusFromThreads([{ latestRun: { status: "failed", turnEnded: true } }]),
      "failed",
    );
    assert.equal(
      deriveBotStatusFromThreads([
        { latestRun: { status: "failed", turnEnded: true } },
        { latestRun: { status: "running", turnEnded: false } },
      ]),
      "working",
    );
    assert.equal(
      deriveBotStatusFromThreads([
        { latestRun: { status: "running", turnEnded: false } },
        { hasPendingApprovals: true },
      ]),
      "needs-you",
    );
    assert.equal(
      deriveBotStatusFromThreads([{ latestRun: { status: "running", turnEnded: false } }], {
        hasPendingAppRequests: true,
      }),
      "needs-you",
    );
  });

  it("ignores active run statuses once turnEnded is true", () => {
    assert.equal(deriveThreadStatus({ latestRun: { status: "running", turnEnded: true } }), "idle");
    assert.equal(
      deriveThreadStatus({ latestRun: { status: "starting", turnEnded: false } }),
      "working",
    );
    assert.equal(
      deriveThreadStatus({ interactionMode: "plan", hasActionableProposedPlan: true }),
      "needs-you",
    );
  });

  it("exposes accessible labels and semantic tones for every status", () => {
    assert.equal(BOT_STATUS_META.working.tone, "info");
    assert.equal(BOT_STATUS_META["needs-you"].tone, "warning");
    assert.equal(BOT_STATUS_META.failed.tone, "destructive");
    assert.equal(BOT_STATUS_META.idle.tone, "muted");
    assert.equal(BOT_STATUS_META.failed.label, "Failed");
  });
});
