#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off -- Standalone CLI catch-up gate runnable with bare Node.
/* Catch-up compatibility gate for UniversalKi upgrades against upstream T3 Code releases.
 * Adapted from rohit3a/t3code (feat/bots-v1, MIT) scripts/bots-compat.ts for UniversalKi's seams. */

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { execFileSync } = NodeChildProcess;
const fs = NodeFS;
const path = NodePath;
const { fileURLToPath } = NodeURL;

export const EXPECTED_ORCHESTRATION_PROTOCOL_VERSION = 2;
export const UPSTREAM_MODIFIED_FILE_BUDGET = 365;

export interface CompatCheckResult {
  readonly id: string;
  readonly ok: boolean;
  readonly summary: string;
  readonly details: ReadonlyArray<string>;
}

export interface CompatGateReport {
  readonly ok: boolean;
  readonly repoRoot: string;
  readonly upstreamTag: string | null;
  readonly checks: ReadonlyArray<CompatCheckResult>;
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
  { label: "~/.t3", regex: /~\/\.t3\b/ },
  { label: "t3code.service", regex: /\bt3code\.service\b/ },
  { label: "t3code://", regex: /t3code:\/\// },
];

function collectFiles(rootDir: string, predicate: (filePath: string) => boolean): string[] {
  const results: string[] = [];
  if (!fs.existsSync(rootDir)) return results;
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
          continue;
        }
        stack.push(fullPath);
      } else if (entry.isFile() && predicate(fullPath)) {
        results.push(fullPath);
      }
    }
  }
  return results.toSorted();
}

export function checkProtocolVersion(repoRoot: string): CompatCheckResult {
  const envFile = path.join(repoRoot, "packages", "contracts", "src", "environment.ts");
  if (!fs.existsSync(envFile)) {
    return {
      id: "protocol-version",
      ok: false,
      summary: "Missing packages/contracts/src/environment.ts",
      details: [envFile],
    };
  }
  const source = fs.readFileSync(envFile, "utf8");
  const match = source.match(/export\s+const\s+ORCHESTRATION_PROTOCOL_VERSION\s*=\s*(\d+)\s*;/);
  const actual = match ? Number(match[1]) : null;
  const ok = actual === EXPECTED_ORCHESTRATION_PROTOCOL_VERSION;
  return {
    id: "protocol-version",
    ok,
    summary: ok
      ? `ORCHESTRATION_PROTOCOL_VERSION is ${actual}`
      : `Expected ORCHESTRATION_PROTOCOL_VERSION === ${EXPECTED_ORCHESTRATION_PROTOCOL_VERSION}, found ${String(actual)}`,
    details: ok ? [] : [envFile],
  };
}

function stripLineComment(line: string): string {
  let quote: string | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (quote !== null) {
      if (ch === "\\") {
        index += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
    } else if (ch === "/" && line[index + 1] === "/") {
      return line.slice(0, index);
    }
  }
  return line;
}

export function checkUniversalKiIsolation(repoRoot: string): CompatCheckResult {
  const candidates: string[] = [];
  for (const base of ["apps", "packages"]) {
    const baseDir = path.join(repoRoot, base);
    if (!fs.existsSync(baseDir)) continue;
    for (const pkg of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      const universalDir = path.join(baseDir, pkg.name, "src", "universal");
      candidates.push(
        ...collectFiles(
          universalDir,
          (filePath) => /\.(ts|tsx|mjs|js)$/.test(filePath) && !/\.test\./.test(filePath),
        ),
      );
    }
  }
  const updaterScript = path.join(
    repoRoot,
    "apps",
    "desktop",
    "scripts",
    "local-appimage-updater.mjs",
  );
  if (fs.existsSync(updaterScript)) candidates.push(updaterScript);

  const violations: string[] = [];
  for (const filePath of candidates) {
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const rawLine = lines[index] ?? "";
      if (rawLine.includes("universalki-compat: allow")) continue;
      const stripped = stripLineComment(rawLine).trim();
      if (!stripped || stripped.startsWith("*") || stripped.startsWith("/*")) continue;
      for (const pattern of FORBIDDEN_PATTERNS) {
        if (pattern.regex.test(stripped)) {
          const rel = path.relative(repoRoot, filePath);
          violations.push(
            `${rel}:${index + 1} references forbidden upstream identifier ${pattern.label}`,
          );
        }
      }
    }
  }

  return {
    id: "universalki-isolation",
    ok: violations.length === 0,
    summary:
      violations.length === 0
        ? `Scanned ${candidates.length} UniversalKi source files: zero hard-coded upstream home/service/scheme paths`
        : `Found ${violations.length} forbidden upstream reference(s) in UniversalKi sources`,
    details: violations,
  };
}

function runGit(repoRoot: string, args: ReadonlyArray<string>): string | null {
  try {
    return execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

export function findLatestUpstreamTag(repoRoot: string): string | null {
  const tags = runGit(repoRoot, ["tag", "-l", "upstream/v*", "--sort=-v:refname"]);
  if (!tags) return null;
  const first = tags.split(/\r?\n/).find((line) => line.trim().length > 0);
  return first ? first.trim() : null;
}

export function checkMigrationIsolation(
  repoRoot: string,
  upstreamTag: string | null,
): CompatCheckResult {
  const details: string[] = [];
  const runnerFile = path.join(
    repoRoot,
    "apps",
    "server",
    "src",
    "persistence",
    "universalKiMigrations.ts",
  );
  const universalDir = path.join(
    repoRoot,
    "apps",
    "server",
    "src",
    "persistence",
    "UniversalKiMigrations",
  );

  if (!fs.existsSync(runnerFile) || !fs.existsSync(universalDir)) {
    return {
      id: "migration-isolation",
      ok: false,
      summary: "Missing universalKiMigrations.ts or UniversalKiMigrations directory",
      details: [runnerFile, universalDir],
    };
  }

  const migrationFiles = fs
    .readdirSync(universalDir)
    .filter((name) => /^\d{3}_.+\.ts$/.test(name))
    .toSorted();

  const runnerSource = fs.readFileSync(runnerFile, "utf8");
  const entriesBlockMatch = runnerSource.match(
    /const\s+universalKiEntries\s*=\s*\[([\s\S]*?)\]\s*as\s*const\s*;/,
  );
  const entriesBlock = entriesBlockMatch?.[1] ?? "";
  const entryMatches = [...entriesBlock.matchAll(/\[\s*(\d+)\s*,\s*"([^"]+)"\s*,/g)];
  const registeredIds = entryMatches.map((match) => Number(match[1]));

  if (migrationFiles.length === 0) {
    details.push("No numbered migration files found in UniversalKiMigrations/.");
  }
  if (registeredIds.length !== migrationFiles.length) {
    details.push(
      `universalKiMigrations.ts registers ${registeredIds.length} entries, but UniversalKiMigrations/ has ${migrationFiles.length} files.`,
    );
  }
  for (let index = 0; index < registeredIds.length; index += 1) {
    const expectedId = index + 1;
    if (registeredIds[index] !== expectedId) {
      details.push(
        `Non-contiguous UniversalKi migration id at slot ${index}: expected ${expectedId}, got ${registeredIds[index]}.`,
      );
      break;
    }
  }

  if (upstreamTag) {
    const addedUpstreamMigrations = runGit(repoRoot, [
      "diff",
      "--name-only",
      "--diff-filter=A",
      "--no-renames",
      upstreamTag,
      "--",
      "apps/server/src/persistence/Migrations",
    ]);
    if (addedUpstreamMigrations) {
      for (const file of addedUpstreamMigrations.split(/\r?\n/).filter(Boolean)) {
        details.push(
          `Added file in upstream Migrations/ instead of UniversalKiMigrations/: ${file}`,
        );
      }
    }
  }

  return {
    id: "migration-isolation",
    ok: details.length === 0,
    summary:
      details.length === 0
        ? `${migrationFiles.length} UniversalKi migrations isolated in UniversalKiMigrations/ (0 added in upstream Migrations/)`
        : `Migration isolation check failed (${details.length} issue(s))`,
    details,
  };
}

export function checkSeamBudget(
  repoRoot: string,
  upstreamTag: string | null,
  budget = UPSTREAM_MODIFIED_FILE_BUDGET,
): CompatCheckResult {
  if (!upstreamTag) {
    return {
      id: "seam-budget",
      ok: true,
      summary: "No upstream/v* tag present in repository; skipped seam count",
      details: [],
    };
  }
  const modifiedRaw = runGit(repoRoot, [
    "diff",
    "--name-only",
    "--diff-filter=M",
    "--no-renames",
    upstreamTag,
    "--",
    "apps",
    "packages",
  ]);
  if (modifiedRaw === null) {
    return {
      id: "seam-budget",
      ok: false,
      summary: `Could not compute git diff against ${upstreamTag}`,
      details: [],
    };
  }
  const modifiedFiles = modifiedRaw.split(/\r?\n/).filter(Boolean);
  const count = modifiedFiles.length;
  const ok = count <= budget;
  return {
    id: "seam-budget",
    ok,
    summary: ok
      ? `Modified upstream files vs ${upstreamTag}: ${count} / ${budget} budget`
      : `Modified upstream files vs ${upstreamTag} exceeded budget: ${count} > ${budget}`,
    details: ok
      ? []
      : [`Reduce upstream file edits or review budget in scripts/universalki-compat.ts`],
  };
}

export function runCompatGate(
  repoRoot: string,
  options: { readonly upstreamTag?: string | null; readonly budget?: number } = {},
): CompatGateReport {
  const upstreamTag =
    options.upstreamTag !== undefined ? options.upstreamTag : findLatestUpstreamTag(repoRoot);
  const checks = [
    checkProtocolVersion(repoRoot),
    checkUniversalKiIsolation(repoRoot),
    checkMigrationIsolation(repoRoot, upstreamTag),
    checkSeamBudget(repoRoot, upstreamTag, options.budget),
  ];
  return {
    ok: checks.every((check) => check.ok),
    repoRoot,
    upstreamTag,
    checks,
  };
}

export function formatCompatReport(report: CompatGateReport): string {
  const lines = [
    `UniversalKi Catch-Up Compatibility Gate (${report.upstreamTag ?? "no upstream tag"})`,
    ...report.checks.flatMap((check) => [
      `  [${check.ok ? "PASS" : "FAIL"}] ${check.id}: ${check.summary}`,
      ...check.details.map((detail) => `         - ${detail}`),
    ]),
    report.ok ? "Result: PASS" : "Result: FAIL",
  ];
  return lines.join("\n");
}

const isCliEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const asJson = process.argv.includes("--json");
  const report = runCompatGate(repoRoot);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatCompatReport(report)}\n`);
  }
  process.exit(report.ok ? 0 : 1);
}
