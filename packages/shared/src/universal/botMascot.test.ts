import { describe, expect, it } from "vite-plus/test";

import {
  BOT_EXPRESSIONS,
  EXPRESSION_GEOMETRY,
  MASCOT_CHARACTER_LIST,
  deriveBotExpression,
  deriveBotExpressionFromThreads,
  resolveMascotCharacterId,
} from "./botMascot.ts";

describe("botMascot", () => {
  it("defines all 12 cosmic characters and all 8 expressions with valid geometry", () => {
    expect(MASCOT_CHARACTER_LIST).toHaveLength(12);
    expect(BOT_EXPRESSIONS).toHaveLength(8);
    for (const expression of BOT_EXPRESSIONS) {
      expect(EXPRESSION_GEOMETRY[expression.id]).toBeDefined();
    }
    expect(resolveMascotCharacterId("black-hole")).toBe("black-hole");
    expect(resolveMascotCharacterId("unknown")).toBe("star");
  });

  it("prioritizes waiting > browsing > thinking > working > error > happy > sleeping > idle", () => {
    const now = 1_000_000_000;
    expect(deriveBotExpression({ waiting: true, working: true, failed: true, nowMs: now })).toBe(
      "waiting",
    );
    expect(deriveBotExpression({ browsing: true, working: true, nowMs: now })).toBe("browsing");
    expect(deriveBotExpression({ thinking: true, working: true, nowMs: now })).toBe("thinking");
    expect(deriveBotExpression({ working: true, failed: true, nowMs: now })).toBe("working");
    expect(deriveBotExpression({ failed: true, completedAtMs: now - 1000, nowMs: now })).toBe(
      "error",
    );
    expect(deriveBotExpression({ completedAtMs: now - 10_000, nowMs: now })).toBe("happy");
    expect(
      deriveBotExpression({
        lastActiveMs: now - 25 * 60 * 60 * 1_000,
        nowMs: now,
        allowSleeping: true,
      }),
    ).toBe("sleeping");
    expect(deriveBotExpression({ nowMs: now })).toBe("idle");
  });

  it("derives expressions across a bot's live threads", () => {
    const now = Date.parse("2026-11-22T12:00:00.000Z");
    expect(
      deriveBotExpressionFromThreads(
        [{ hasPendingApprovals: true, latestRun: { status: "running" } }],
        { nowMs: now },
      ),
    ).toBe("waiting");
    expect(
      deriveBotExpressionFromThreads([{ latestRun: { status: "preparing" } }], { nowMs: now }),
    ).toBe("thinking");
    expect(
      deriveBotExpressionFromThreads([{ latestRun: { status: "running" } }], {
        browsing: true,
        nowMs: now,
      }),
    ).toBe("browsing");
    expect(
      deriveBotExpressionFromThreads(
        [{ latestRun: { status: "completed", finishedAt: "2026-11-22T11:59:30.000Z" } }],
        { nowMs: now },
      ),
    ).toBe("happy");
    expect(
      deriveBotExpressionFromThreads([{ latestRun: { status: "failed" } }], { nowMs: now }),
    ).toBe("error");
  });
});
