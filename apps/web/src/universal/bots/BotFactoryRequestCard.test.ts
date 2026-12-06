import { ThreadId, type UniversalBotFactoryRequest } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  factoryRequestsForThread,
  formatFactorySchedule,
  permissionLabel,
} from "./BotFactoryRequestCard";

const sampleRequest = (
  overrides: Partial<UniversalBotFactoryRequest> = {},
): UniversalBotFactoryRequest => ({
  id: "factory-1",
  threadId: ThreadId.make("universal-bot:architect-1"),
  designerBotId: `bot-${"a".repeat(32)}`,
  designerBotName: "Architect",
  status: "pending",
  proposal: {
    name: "Release Scout",
    handle: "release-scout",
    avatar: { kind: "preset", id: "comet" },
    instructions: "Summarize release notes.",
    antiJobs: ["Never publish releases"],
    permission: "approval-required",
    apps: ["github"],
    appAccess: { github: "read" },
    browserAccess: false,
    skills: [],
    schedules: [],
  },
  createdBotId: null,
  createdAt: 1_764_576_000_000,
  decidedAt: null,
  ...overrides,
});

describe("BotFactoryRequestCard helpers", () => {
  it("filters only pending requests matching the active thread", () => {
    const requests = [
      sampleRequest({ id: "r1", threadId: ThreadId.make("universal-bot:t1"), status: "pending" }),
      sampleRequest({ id: "r2", threadId: ThreadId.make("universal-bot:t1"), status: "approved" }),
      sampleRequest({ id: "r3", threadId: ThreadId.make("universal-bot:t2"), status: "pending" }),
    ];
    expect(factoryRequestsForThread(requests, "universal-bot:t1").map((r) => r.id)).toEqual(["r1"]);
  });

  it("formats fixed-time and interval schedules cleanly without em-dashes", () => {
    expect(formatFactorySchedule({ type: "fixed_time", timeOfDay: "09:00" })).toBe(
      "Daily at 09:00",
    );
    expect(
      formatFactorySchedule({
        type: "fixed_time",
        timeOfDay: "09:00",
        weekdays: [1, 2, 3, 4, 5],
      }),
    ).toBe("Mon-Fri at 09:00");
    expect(
      formatFactorySchedule({ type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 3] }),
    ).toBe("Mon, Wed at 09:30");
    expect(formatFactorySchedule({ type: "interval", everyMs: 7_200_000 })).toBe("Every 2 hours");
    expect(formatFactorySchedule({ type: "interval", everyMs: 1_800_000 })).toBe(
      "Every 30 minutes",
    );
  });

  it("maps permission levels to plain human labels", () => {
    expect(permissionLabel("approval-required")).toBe("Ask for approval");
    expect(permissionLabel("auto-accept-edits")).toBe("Auto-accept edits");
    expect(permissionLabel("full-access")).toBe("Full access");
  });
});
