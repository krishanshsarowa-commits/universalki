// @effect-diagnostics nodeBuiltinImport:off -- This offline utility runs before Electron and Effect service initialization.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const OMIT = new Set([
  "SingletonLock",
  "SingletonCookie",
  "SingletonSocket",
  "DevToolsActivePort",
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnGraphiteCache",
  "ShaderCache",
]);
type Manifest = Record<string, { sha256: string; size: number; modifiedAt: number }>;

async function assertClosed(profile: string): Promise<void> {
  const lock = NodePath.join(profile, "SingletonLock");
  try {
    const target = await NodeFSP.readlink(lock);
    const match = /^(.*)-(\d+)$/.exec(target);
    if (!match || match[1] !== NodeOS.hostname())
      throw new Error("Close the old UniversalKi app before backing up its profile.");
    try {
      process.kill(Number(match[2]), 0);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") return;
      throw new Error("Close the old UniversalKi app before backing up its profile.", {
        cause: error,
      });
    }
    throw new Error("Close the old UniversalKi app before backing up its profile.");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

async function manifest(profile: string): Promise<Manifest> {
  const result: Manifest = {};
  async function walk(relative: string): Promise<void> {
    const directory = NodePath.join(profile, relative);
    for (const entry of (await NodeFSP.readdir(directory, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (OMIT.has(entry.name)) continue;
      const name = NodePath.join(relative, entry.name);
      if (entry.isSymbolicLink())
        throw new Error("The profile contains an unexpected symbolic link; backup stopped.");
      if (entry.isDirectory()) {
        await walk(name);
        continue;
      }
      if (!entry.isFile())
        throw new Error("The profile contains an unsupported special file; backup stopped.");
      const file = NodePath.join(profile, name);
      const info = await NodeFSP.stat(file);
      const hash = NodeCrypto.createHash("sha256");
      for await (const chunk of NodeFS.createReadStream(file)) hash.update(chunk);
      result[name] = { sha256: hash.digest("hex"), size: info.size, modifiedAt: info.mtimeMs };
    }
  }
  await walk("");
  return result;
}

export async function snapshotLegacyProfile(
  profile: string,
  backup: string,
): Promise<{ profilePath: string; files: number }> {
  const source = await NodeFSP.realpath(profile);
  if (
    source
      .split(NodePath.sep)
      .some((part) => part === ".t3" || /^t3code(?:-|$)/i.test(part) || /^T3 Code/i.test(part))
  ) {
    throw new Error("T3 profiles cannot be used as a UniversalKi migration source.");
  }
  const requestedDestination = NodePath.resolve(backup);
  const destination = NodePath.join(
    await NodeFSP.realpath(NodePath.dirname(requestedDestination)),
    NodePath.basename(requestedDestination),
  );
  if (destination === source || destination.startsWith(source + NodePath.sep))
    throw new Error("The backup must be outside the old profile.");
  if (!(await NodeFSP.stat(NodePath.join(source, "IndexedDB"))).isDirectory())
    throw new Error("Choose the old UniversalKi Chromium profile containing IndexedDB.");
  await assertClosed(source);
  const before = await manifest(source);
  try {
    await NodeFSP.mkdir(destination, { mode: 0o700 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST")
      throw new Error("The backup destination already exists; choose a new path.", {
        cause: error,
      });
    throw error;
  }
  const profilePath = NodePath.join(destination, "profile");
  try {
    await NodeFSP.mkdir(profilePath, { mode: 0o700 });
    for (const name of Object.keys(before)) {
      const output = NodePath.join(profilePath, name);
      await NodeFSP.mkdir(NodePath.dirname(output), { recursive: true, mode: 0o700 });
      await NodeFSP.copyFile(NodePath.join(source, name), output);
      await NodeFSP.chmod(output, 0o600);
    }
    await assertClosed(source);
    const after = await manifest(source);
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw new Error("The old profile changed during backup. Close the old app and retry.");
    const copied = await manifest(profilePath);
    if (Object.keys(before).some((name) => before[name]?.sha256 !== copied[name]?.sha256))
      throw new Error("The copied profile did not match its source; backup stopped.");
    await NodeFSP.writeFile(
      NodePath.join(destination, "manifest.json"),
      JSON.stringify({ format: "universalki-profile-backup", version: 1, files: before }, null, 2),
      { flag: "wx", mode: 0o600 },
    );
    return { profilePath, files: Object.keys(before).length };
  } catch (error) {
    await NodeFSP.rm(destination, { recursive: true, force: true });
    throw error;
  }
}
