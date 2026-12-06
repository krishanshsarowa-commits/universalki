import { describe, expect, it } from "vite-plus/test";

import {
  compareSemver,
  isSafeLocalDirectoryPath,
  parseAppImageVersion,
  parseSha256Sums,
  selectLatestReleaseCandidate,
} from "./localUpdates.ts";

describe("localUpdates helpers", () => {
  it("parses SHA256SUMS lines and ignores comments, blank lines, and traversal paths", () => {
    const hashA = "a".repeat(64);
    const hashB = "B".repeat(64);
    const parsed = parseSha256Sums(
      [
        "# comment line",
        "",
        `${hashA}  UniversalKi-0.29.0-x86_64.AppImage`,
        `${hashB} *./UniversalKi-0.29.0-amd64.deb`,
        `${hashA}  ../evil.AppImage`,
        "not-a-valid-hash  UniversalKi-0.30.0-x86_64.AppImage",
      ].join("\n"),
    );
    expect(parsed.get("UniversalKi-0.29.0-x86_64.AppImage")).toBe(hashA);
    expect(parsed.get("UniversalKi-0.29.0-amd64.deb")).toBe(hashB.toLowerCase());
    expect(parsed.has("../evil.AppImage")).toBe(false);
    expect(parsed.has("UniversalKi-0.30.0-x86_64.AppImage")).toBe(false);
  });

  it("extracts versions only from UniversalKi Linux AppImage filenames", () => {
    expect(parseAppImageVersion("UniversalKi-0.28.0-x86_64.AppImage")).toBe("0.28.0");
    expect(parseAppImageVersion("UniversalKi-0.29.0-rc.1-x86_64.AppImage")).toBe("0.29.0-rc.1");
    expect(parseAppImageVersion("UniversalKi-0.28.0-amd64.deb")).toBeNull();
    expect(parseAppImageVersion("../UniversalKi-0.29.0-x86_64.AppImage")).toBeNull();
  });

  it("compares semver versions accurately", () => {
    expect(compareSemver("0.29.0", "0.28.0")).toBeGreaterThan(0);
    expect(compareSemver("0.28.1", "0.28.0")).toBeGreaterThan(0);
    expect(compareSemver("0.28.0", "0.28.0")).toBe(0);
    expect(compareSemver("0.28.0", "0.28.0-rc.1")).toBeGreaterThan(0);
    expect(compareSemver("0.27.9", "0.28.0")).toBeLessThan(0);
  });

  it("validates local directory paths without traversal or relative paths", () => {
    expect(isSafeLocalDirectoryPath("/home/example/releases")).toBe(true);
    expect(isSafeLocalDirectoryPath("relative/path")).toBe(false);
    expect(isSafeLocalDirectoryPath("/home/example/../etc")).toBe(false);
    expect(isSafeLocalDirectoryPath("")).toBe(false);
  });

  it("selects the newest verified AppImage strictly above currentVersion and flags missing checksums", () => {
    const hash29 = "1".repeat(64);
    const hash30 = "2".repeat(64);
    const files = [
      {
        fileName: "UniversalKi-0.28.0-x86_64.AppImage",
        filePath: "/releases/UniversalKi-0.28.0-x86_64.AppImage",
        sizeBytes: 100,
      },
      {
        fileName: "UniversalKi-0.29.0-x86_64.AppImage",
        filePath: "/releases/UniversalKi-0.29.0-x86_64.AppImage",
        sizeBytes: 200,
      },
      {
        fileName: "UniversalKi-0.30.0-x86_64.AppImage",
        filePath: "/releases/UniversalKi-0.30.0-x86_64.AppImage",
        sizeBytes: 300,
      },
    ];
    const verified = selectLatestReleaseCandidate(
      files,
      new Map([
        ["UniversalKi-0.29.0-x86_64.AppImage", hash29],
        ["UniversalKi-0.30.0-x86_64.AppImage", hash30],
      ]),
      "0.28.0",
    );
    expect(verified.candidate?.version).toBe("0.30.0");
    expect(verified.candidate?.sha256).toBe(hash30);
    expect(verified.unverifiedReason).toBeNull();

    const missingSums = selectLatestReleaseCandidate(files, new Map(), "0.28.0");
    expect(missingSums.candidate).toBeNull();
    expect(missingSums.unverifiedReason).toContain("SHA256SUMS");

    const alreadyLatest = selectLatestReleaseCandidate(
      [files[0]!],
      new Map([["UniversalKi-0.28.0-x86_64.AppImage", hash29]]),
      "0.28.0",
    );
    expect(alreadyLatest.candidate).toBeNull();
    expect(alreadyLatest.unverifiedReason).toBeNull();
  });
});
