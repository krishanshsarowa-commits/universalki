// @effect-diagnostics nodeBuiltinImport:off -- Creates temporary fixture repos on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const fs = NodeFS;
const os = NodeOS;
const path = NodePath;

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  checkMigrationIsolation,
  checkProtocolVersion,
  checkUniversalKiIsolation,
  formatCompatReport,
  runCompatGate,
} from "./universalki-compat.ts";

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "universalki-compat-test-"));
  tempDirs.push(dir);
  return dir;
}

function writeRel(root: string, relPath: string, content: string): void {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("universalki-compat gate", () => {
  it("verifies ORCHESTRATION_PROTOCOL_VERSION === 2", () => {
    const repo = makeTempRepo();
    writeRel(
      repo,
      "packages/contracts/src/environment.ts",
      "export const ORCHESTRATION_PROTOCOL_VERSION = 2;\n",
    );
    expect(checkProtocolVersion(repo).ok).toBe(true);

    writeRel(
      repo,
      "packages/contracts/src/environment.ts",
      "export const ORCHESTRATION_PROTOCOL_VERSION = 3;\n",
    );
    expect(checkProtocolVersion(repo).ok).toBe(false);
  });

  it("rejects hard-coded ~/.t3, t3code.service, and t3code:// in UniversalKi files while honoring allow pragma", () => {
    const repo = makeTempRepo();
    writeRel(
      repo,
      "apps/server/src/universal/clean.ts",
      'export const home = "~/.local/share/universalki-ucode";\n',
    );
    writeRel(
      repo,
      "apps/desktop/scripts/local-appimage-updater.mjs",
      'const guard = "~/.t3"; // universalki-compat: allow\n',
    );
    expect(checkUniversalKiIsolation(repo).ok).toBe(true);

    writeRel(repo, "apps/server/src/universal/leak.ts", 'export const bad = "t3code://open";\n');
    const failed = checkUniversalKiIsolation(repo);
    expect(failed.ok).toBe(false);
    expect(failed.details[0]).toContain("t3code://");
  });

  it("verifies contiguous UniversalKi migrations match UniversalKiMigrations files", () => {
    const repo = makeTempRepo();
    writeRel(
      repo,
      "apps/server/src/persistence/UniversalKiMigrations/001_First.ts",
      "export default {};\n",
    );
    writeRel(
      repo,
      "apps/server/src/persistence/UniversalKiMigrations/002_Second.ts",
      "export default {};\n",
    );
    writeRel(
      repo,
      "apps/server/src/persistence/universalKiMigrations.ts",
      `const universalKiEntries = [\n  [1, "First", First],\n  [2, "Second", Second],\n] as const;\nconst LEGACY_UPSTREAM_IDS = [[79, "First", 1]] as const;\n`,
    );
    expect(checkMigrationIsolation(repo, null).ok).toBe(true);

    writeRel(
      repo,
      "apps/server/src/persistence/universalKiMigrations.ts",
      `const universalKiEntries = [\n  [1, "First", First],\n  [3, "Second", Second],\n] as const;\n`,
    );
    const broken = checkMigrationIsolation(repo, null);
    expect(broken.ok).toBe(false);
    expect(broken.details[0]).toContain("Non-contiguous");
  });

  it("runs all checks together and formats a clear summary report", () => {
    const repo = makeTempRepo();
    writeRel(
      repo,
      "packages/contracts/src/environment.ts",
      "export const ORCHESTRATION_PROTOCOL_VERSION = 2;\n",
    );
    writeRel(repo, "apps/server/src/universal/ok.ts", "export const ok = true;\n");
    writeRel(
      repo,
      "apps/server/src/persistence/UniversalKiMigrations/001_Init.ts",
      "export default {};\n",
    );
    writeRel(
      repo,
      "apps/server/src/persistence/universalKiMigrations.ts",
      'const universalKiEntries = [[1, "Init", Init]] as const;\n',
    );

    const report = runCompatGate(repo, { upstreamTag: null });
    expect(report.ok).toBe(true);
    const formatted = formatCompatReport(report);
    expect(formatted).toContain("[PASS] protocol-version");
    expect(formatted).toContain("Result: PASS");
  });
});
