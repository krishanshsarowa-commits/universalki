import { describe, expect, it } from "vite-plus/test";

import { startAtLoginWorthAsking } from "./startAtLoginModel";

const state = {
  available: true,
  keepRunning: true,
  startAtLogin: false,
  startAtLoginAvailable: true,
  startAtLoginBlocked: false,
};

describe("asking about Start at login", () => {
  it("asks only in the desktop app, where it works and isn't on yet", () => {
    expect(startAtLoginWorthAsking(state)).toBe(true);
    expect(startAtLoginWorthAsking(null)).toBe(false);
    expect(startAtLoginWorthAsking({ ...state, startAtLogin: true })).toBe(false);
    expect(startAtLoginWorthAsking({ ...state, startAtLoginAvailable: false })).toBe(false);
    expect(startAtLoginWorthAsking({ ...state, startAtLoginBlocked: true })).toBe(false);
    expect(startAtLoginWorthAsking({ ...state, available: false })).toBe(false);
  });
});
