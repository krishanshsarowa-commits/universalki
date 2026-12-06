// @effect-diagnostics nodeBuiltinImport:off -- Exercises a pre-runtime backup against real filesystem locks and symlinks.
import { afterEach, expect, it } from "vite-plus/test";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { snapshotLegacyProfile } from "./profileSnapshot.ts";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await NodeFSP.rm(root, { recursive: true, force: true });
});

async function fixture(name = "Universal KI") {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "universal-profile-export-"));
  roots.push(root);
  const profile = NodePath.join(root, name);
  await NodeFSP.mkdir(NodePath.join(profile, "IndexedDB"), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(profile, "IndexedDB", "saved.data"), "retained database");
  await NodeFSP.writeFile(NodePath.join(profile, "vault.json"), "encrypted credential backup");
  return { root, profile, backup: NodePath.join(root, "backup") };
}

it("makes a private complete backup without changing the original profile", async () => {
  const { profile, backup } = await fixture();
  const result = await snapshotLegacyProfile(profile, backup);
  expect(result.files).toBe(2);
  expect(
    await NodeFSP.readFile(NodePath.join(result.profilePath, "IndexedDB/saved.data"), "utf8"),
  ).toBe("retained database");
  expect(await NodeFSP.readFile(NodePath.join(profile, "vault.json"), "utf8")).toBe(
    "encrypted credential backup",
  );
  expect((await NodeFSP.stat(NodePath.join(result.profilePath, "vault.json"))).mode & 0o077).toBe(
    0,
  );
  await expect(snapshotLegacyProfile(profile, backup)).rejects.toThrow(/exists/i);
});

it("refuses a running profile instead of copying live databases", async () => {
  const { profile, backup } = await fixture();
  await NodeFSP.symlink(
    `${NodeOS.hostname()}-${process.pid}`,
    NodePath.join(profile, "SingletonLock"),
  );
  await expect(snapshotLegacyProfile(profile, backup)).rejects.toThrow(/close/i);
});

it("rejects a backup parent that resolves inside the original profile", async () => {
  const { profile, root } = await fixture();
  const alias = NodePath.join(root, "alias");
  await NodeFSP.symlink(profile, alias);
  await expect(snapshotLegacyProfile(profile, NodePath.join(alias, "backup"))).rejects.toThrow(
    /outside/i,
  );
  expect(await NodeFSP.readdir(profile)).not.toContain("backup");
});

it("rejects T3 profiles and unexpected symlinks", async () => {
  const t3 = await fixture("t3code");
  await expect(snapshotLegacyProfile(t3.profile, t3.backup)).rejects.toThrow(/T3/i);
  const { profile, root, backup } = await fixture();
  const outside = NodePath.join(root, "outside-secret");
  await NodeFSP.writeFile(outside, "must not copy");
  await NodeFSP.symlink(outside, NodePath.join(profile, "unexpected-link"));
  await expect(snapshotLegacyProfile(profile, backup)).rejects.toThrow(/symbolic/i);
});
