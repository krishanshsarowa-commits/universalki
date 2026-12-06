import { describe, expect, it } from "vite-plus/test";

import {
  activeRunsSentence,
  formatBytes,
  isUpdateBusy,
  shortSha256,
  updatePhaseLabel,
} from "./UpdateSettingsPanel";

describe("UpdateSettingsPanel helpers", () => {
  it("identifies busy update phases accurately", () => {
    expect(isUpdateBusy("idle")).toBe(false);
    expect(isUpdateBusy("available")).toBe(false);
    expect(isUpdateBusy("succeeded")).toBe(false);
    expect(isUpdateBusy("failed")).toBe(false);
    expect(isUpdateBusy("rolled-back")).toBe(false);

    expect(isUpdateBusy("draining")).toBe(true);
    expect(isUpdateBusy("backing-up")).toBe(true);
    expect(isUpdateBusy("probing")).toBe(true);
    expect(isUpdateBusy("swapping")).toBe(true);
    expect(isUpdateBusy("relaunching")).toBe(true);
  });

  it("formats byte sizes and SHA-256 previews cleanly", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(350 * 1024 * 1024)).toBe("350.0 MB");
    expect(shortSha256("a".repeat(64))).toBe("aaaaaaaaaaaa...aaaa");
    expect(shortSha256("short")).toBe("short");
  });

  it("formats singular and plural active-run drain messages", () => {
    expect(activeRunsSentence(0)).toContain("settle");
    expect(activeRunsSentence(1)).toBe("Waiting for 1 active run to finish before updating...");
    expect(activeRunsSentence(3)).toBe("Waiting for 3 active runs to finish before updating...");
  });

  it("returns readable labels for every update phase", () => {
    expect(updatePhaseLabel("available")).toContain("Update");
    expect(updatePhaseLabel("rolled-back")).toContain("Rolled back");
    expect(updatePhaseLabel("probing")).toContain("isolated");
  });
});
