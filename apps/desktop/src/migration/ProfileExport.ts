// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- Standalone offline entry, before the application runtime exists.
import { app, BrowserWindow, protocol, session } from "electron";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { snapshotLegacyProfile } from "./profileSnapshot.ts";

const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "universalki-export-"));
// This working copy holds the old profile's records and keys. Chromium's storage processes keep
// writing to it until the app has exited, so it can only be removed reliably afterward. A small
// shell outlives the app and any AppImage mount, and also covers a crash during the export.
NodeChildProcess.spawn(
  "/bin/sh",
  [
    "-c",
    'while kill -0 "$1" 2>/dev/null; do sleep 1; done; rm -rf -- "$2"; sleep 1; rm -rf -- "$2"',
    "universalki-export-cleanup",
    String(process.pid),
    scratch,
  ],
  { detached: true, stdio: "ignore", env: { PATH: "/usr/bin:/bin" } },
)
  .on("error", () => console.error(`Delete this temporary folder after the export: ${scratch}`))
  .unref();
app.setPath("userData", NodePath.join(scratch, "app"));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
  { scheme: "universal", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The reader has no preload or application scripts; only this fixed program reads the copied DB.
const readSnapshot = `async () => {
  const stores = Object.create(null);
  const databases = (await indexedDB.databases()).filter(db => db.name === 'universal-ai-chat' || db.name?.startsWith('universal-ai-chat-'));
  if (!databases.length) throw new Error('No UniversalKi records found in this profile.');
  const secret = /(?:api[-_]?key|secret|password|authorization|cookie|access[-_]?token|refresh[-_]?token)$/i;
  const clean = value => Array.isArray(value) ? value.map(clean) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !secret.test(key)).map(([key,entry]) => [key,clean(entry)])) : value;
  let count = 0;
  for (const entry of databases) {
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open(entry.name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Could not open saved records.'));
    });
    try {
      const names = [...db.objectStoreNames].filter(name => name !== 'providers');
      if (!names.length) continue;
      const transaction = db.transaction(names, 'readonly');
      const rows = await Promise.all(names.map(name => new Promise((resolve,reject) => {
        const request = transaction.objectStore(name).getAll();
        request.onsuccess = () => resolve([name,request.result]);
        request.onerror = () => reject(new Error('Could not read saved records.'));
      })));
      for (const [name,records] of rows) {
        count += records.length;
        if (count > 25000) throw new Error('The profile exceeds the 25,000 record export limit.');
        stores[name] ??= [];
        stores[name].push(...records.map(record => ({...clean(record), _legacyDatabase: entry.name})));
      }
    } finally { db.close(); }
  }
  const result = JSON.stringify({format:'universalki-legacy',version:1,exportedAt:new Date().toISOString(),stores});
  if (new TextEncoder().encode(result).byteLength > 128 * 1024 * 1024) throw new Error('The profile exceeds the 128 MiB export limit.');
  return result;
}`;

async function exportProfile(): Promise<void> {
  const args = process.argv;
  const sourceIndex = args.indexOf("--export-universalki-profile");
  const outputIndex = args.indexOf("--output");
  const source = sourceIndex >= 0 ? args[sourceIndex + 1] : undefined;
  const destination = outputIndex >= 0 ? args[outputIndex + 1] : undefined;
  if (!source || !destination || source.startsWith("--") || destination.startsWith("--")) {
    throw new Error(
      "Usage: --export-universalki-profile <closed UniversalKi profile> --output <new backup.json>",
    );
  }
  const output = NodePath.resolve(destination);
  if (
    await NodeFSP.lstat(output).then(
      () => true,
      () => false,
    )
  )
    throw new Error("The output already exists; choose a new path.");
  const backup = await snapshotLegacyProfile(source, output + ".backup");
  const readerPath = NodePath.join(scratch, "reader");
  await NodeFSP.mkdir(readerPath, { mode: 0o700 });
  await NodeFSP.cp(
    NodePath.join(backup.profilePath, "IndexedDB"),
    NodePath.join(readerPath, "IndexedDB"),
    {
      recursive: true,
    },
  );
  const reader = session.fromPath(readerPath, { cache: false });
  reader.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  reader.setPermissionCheckHandler(() => false);
  reader.webRequest.onBeforeRequest((details, respond) =>
    respond({ cancel: details.url !== "universal://app/" }),
  );
  await reader.protocol.handle(
    "universal",
    () =>
      new Response("<!doctype html><title>UniversalKi migration</title>", {
        headers: {
          "content-type": "text/html",
          "content-security-policy": "default-src 'none'; script-src 'none'; connect-src 'none'",
        },
      }),
  );
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      session: reader,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await window.loadURL("universal://app/");
    const serialized: unknown = await window.webContents.executeJavaScript(`(${readSnapshot})()`);
    if (typeof serialized !== "string")
      throw new Error("The profile export did not produce valid data.");
    const file = await NodeFSP.open(output, "wx", 0o600);
    try {
      await file.writeFile(serialized);
      await file.sync();
    } finally {
      await file.close();
    }
    console.log(
      "UniversalKi records exported. The private rollback backup remains beside the export.",
    );
  } finally {
    window.destroy();
  }
}

void app
  .whenReady()
  .then(exportProfile)
  .then(
    () => app.exit(0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : "UniversalKi profile export failed.");
      app.exit(1);
    },
  );
