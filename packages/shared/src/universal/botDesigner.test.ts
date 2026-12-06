import { assert, describe, it } from "vite-plus/test";

import {
  BOT_DESIGNER_CHECKUP_MARKER,
  BOT_DESIGNER_MAX_FLEET_TOTAL,
  BOT_DESIGNER_MAX_PER_THREAD,
  BOT_DESIGNER_PROMPT,
  BOT_DESIGNER_PROMPT_HASH,
  isCheckupRunPrompt,
  promptFingerprint,
  redactFleetText,
  shouldRefreshDesignerPrompt,
  validateDesignerGrants,
} from "./botDesigner.ts";

const baseInput = () => ({
  creatorPermission: "auto-accept-edits" as const,
  creatorApps: ["gmail", "github"],
  creatorAppAccess: { gmail: "read" as const, github: "write" as const },
  createdInThread: 0,
  totalBots: 4,
  isCheckupRun: false,
  proposal: {
    name: "Freelance Scout",
    instructions: "Watch my freelance board each morning and draft short replies.",
    antiJobs: ["Never send applications without approval."],
  },
});

describe("botDesigner policy and helpers", () => {
  it("defaults new proposals to approval-required and Read-only apps", () => {
    const res = validateDesignerGrants({
      ...baseInput(),
      proposal: {
        ...baseInput().proposal,
        apps: ["gmail", "github"],
        schedules: [
          {
            title: "Morning scan",
            prompt: "Scan the board. Reply NOTHING NEW if quiet.",
            schedule: { type: "fixed_time", timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] },
          },
        ],
      },
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.proposal.handle, "freelance-scout");
      assert.equal(res.proposal.permission, "approval-required");
      assert.deepEqual(res.proposal.appAccess, { gmail: "read", github: "read" });
      assert.equal(res.proposal.schedules.length, 1);
    }
  });

  it("blocks creation during read-only fleet checkups", () => {
    assert.isTrue(isCheckupRunPrompt(`${BOT_DESIGNER_CHECKUP_MARKER} Run scan`));
    const res = validateDesignerGrants({ ...baseInput(), isCheckupRun: true });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "checkup-readonly");
  });

  it("enforces 3-per-thread and 50-fleet-wide caps", () => {
    const perThread = validateDesignerGrants({
      ...baseInput(),
      createdInThread: BOT_DESIGNER_MAX_PER_THREAD,
    });
    assert.equal(perThread.ok, false);
    if (!perThread.ok) assert.equal(perThread.code, "thread-limit");

    const fleetCap = validateDesignerGrants({
      ...baseInput(),
      totalBots: BOT_DESIGNER_MAX_FLEET_TOTAL,
    });
    assert.equal(fleetCap.ok, false);
    if (!fleetCap.ok) assert.equal(fleetCap.code, "fleet-limit");
  });

  it("refuses permission, app, and Read & Write privilege escalations", () => {
    const perm = validateDesignerGrants({
      ...baseInput(),
      proposal: { ...baseInput().proposal, permission: "full-access" },
    });
    assert.equal(perm.ok, false);
    if (!perm.ok) assert.equal(perm.code, "permission-escalation");

    const app = validateDesignerGrants({
      ...baseInput(),
      proposal: { ...baseInput().proposal, apps: ["slack"] },
    });
    assert.equal(app.ok, false);
    if (!app.ok) assert.equal(app.code, "app-escalation");

    const writeEscalation = validateDesignerGrants({
      ...baseInput(),
      proposal: {
        ...baseInput().proposal,
        apps: ["gmail"],
        appAccess: { gmail: "write" },
      },
    });
    assert.equal(writeEscalation.ok, false);
    if (!writeEscalation.ok) assert.equal(writeEscalation.code, "app-write-escalation");

    // Passing write for github (where creator holds write) succeeds
    const writeAllowed = validateDesignerGrants({
      ...baseInput(),
      proposal: {
        ...baseInput().proposal,
        apps: ["github"],
        appAccess: { github: "write" },
      },
    });
    assert.equal(writeAllowed.ok, true);
  });

  it("tracks prompt hashes so untouched defaults refresh without overwriting user edits", () => {
    assert.equal(shouldRefreshDesignerPrompt(BOT_DESIGNER_PROMPT, BOT_DESIGNER_PROMPT_HASH), false);
    const oldDefault = "Old default Architect prompt";
    assert.equal(shouldRefreshDesignerPrompt(oldDefault, promptFingerprint(oldDefault)), true);
    assert.equal(
      shouldRefreshDesignerPrompt("User custom instructions", promptFingerprint(oldDefault)),
      false,
    );
  });

  it("redacts tokens and sensitive query strings from fleet samples", () => {
    const sample =
      "Called https://api.example.com/v1?token=secret123 with Bearer eyJhbGciOiJIUzI1NiJ9 and key sk-proj-1234567890abcdef";
    const clean = redactFleetText(sample);
    assert.notInclude(clean, "secret123");
    assert.notInclude(clean, "eyJhbGciOiJIUzI1NiJ9");
    assert.notInclude(clean, "sk-proj-1234567890abcdef");
    assert.include(clean, "<redacted>");
  });
});
