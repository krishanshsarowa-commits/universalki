import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";

const require = NodeModule.createRequire(import.meta.url);
const electron = require("electron");
const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "universalki-migration-e2e-"));
const profile = NodePath.join(root, "legacy-profile");
const output = NodePath.join(root, "export.json");
const desktop = NodePath.resolve(import.meta.dirname, "..");
const env = { ...process.env, UCODE_FIXTURE_PROFILE: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.T3CODE_HOME;
await NodeFSP.mkdir(profile, { mode: 0o700 });
await NodeFSP.writeFile(NodePath.join(profile, "vault.json"), "ENCRYPTED_DUMMY_BACKUP", {
  mode: 0o600,
});
const seed = NodePath.join(root, "seed.cjs");
await NodeFSP.writeFile(
  seed,
  `
const { app, BrowserWindow, protocol } = require('electron');
app.setPath('userData', process.env.UCODE_FIXTURE_PROFILE);
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'universal', privileges:{standard:true, secure:true, supportFetchAPI:true}}]);
app.whenReady().then(async () => {
  protocol.handle('universal', () => new Response('<html><body>Fixture</body></html>', {headers:{'content-type':'text/html'}}));
  const win = new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL('universal://app/');
  await win.webContents.executeJavaScript(\`new Promise((resolve,reject) => {
    const open=indexedDB.open('universal-ai-chat',8);
    open.onupgradeneeded=()=>{for(const name of ['conversations','settings','providers','driveFiles','memories','buildProjects'])open.result.createObjectStore(name,{keyPath:name==='settings'?'key':'id'});};
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction([...db.objectStoreNames],'readwrite');
      tx.objectStore('conversations').put({id:'old-chat',title:'Preserved conversation',messages:[{role:'user',content:[{type:'text',text:'Saved message'}]}]});
      tx.objectStore('settings').put({key:'themeId',value:'uni-style-3'});
      tx.objectStore('providers').put({id:'old-provider',name:'Old provider',apiKey:'dummy-do-not-export'});
      tx.objectStore('driveFiles').put({id:'saved-deck',name:'Saved deck',content:'<html>Saved</html>',mime:'text/html'});
      tx.objectStore('memories').put({id:'memory',text:'Retain this memory',provenance:'user_confirmed'});
      tx.objectStore('buildProjects').put({id:'old-build',name:'Archived project',files:{'main.js':'console.log("archived")'},entryFile:'main.js'});
      tx.oncomplete=()=>{db.close();resolve(true)};tx.onerror=()=>reject(tx.error);
    };
  })\`);
  win.webContents.session.flushStorageData();
  win.destroy();app.quit();
}).catch(e=>{console.error(e);app.exit(1)});
`,
);

async function run(args, name, { expectedCode = 0, extraEnv = {} } = {}) {
  const log = NodePath.join(root, `${name}.log`);
  const fd = NodeFS.openSync(log, "w", 0o600);
  const child = NodeChildProcess.spawn(electron, ["--ozone-platform=headless", ...args], {
    env: { ...env, ...extraEnv },
    stdio: ["ignore", fd, fd],
    detached: true,
  });
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.pid) process.kill(-child.pid, "SIGKILL");
  }, 45_000);
  try {
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    NodeAssert.equal(
      code,
      expectedCode,
      `${name} exited with ${code}: ${await NodeFSP.readFile(log, "utf8")}`,
    );
  } finally {
    clearTimeout(timer);
    NodeFS.closeSync(fd);
  }
}

const exportTemp = NodePath.join(root, "export-temp");
const boot = NodePath.join(desktop, "dist-electron/boot.cjs");
const exporterOptions = { extraEnv: { TMPDIR: exportTemp } };

// The exporter's temporary profile copy holds old provider keys, so it must never outlive the export.
async function assertWorkingCopyRemoved(name) {
  const left = async () =>
    (await NodeFSP.readdir(exportTemp)).filter((entry) => entry.startsWith("universalki-export-"));
  const deadline = Date.now() + 10_000;
  let remaining = await left();
  while (remaining.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    remaining = await left();
  }
  NodeAssert.deepEqual(remaining, [], `${name} left a working copy in the temp folder`);
}

try {
  await NodeFSP.mkdir(exportTemp, { mode: 0o700 });
  await run([seed], "seed");
  await run(
    [boot, "--export-universalki-profile", profile, "--output", output],
    "export",
    exporterOptions,
  );
  await assertWorkingCopyRemoved("A successful export");
  await run([boot, "--export-universalki-profile", profile, "--output", output], "export-refused", {
    ...exporterOptions,
    expectedCode: 1,
  });
  await assertWorkingCopyRemoved("A refused export");
  // No saved records: this fails after the reader has started, while Chromium is using the copy.
  const emptyProfile = NodePath.join(root, "empty-profile");
  await NodeFSP.mkdir(NodePath.join(emptyProfile, "IndexedDB"), { recursive: true, mode: 0o700 });
  await NodeFSP.writeFile(NodePath.join(emptyProfile, "IndexedDB", "placeholder.txt"), "empty");
  await run(
    [
      boot,
      "--export-universalki-profile",
      emptyProfile,
      "--output",
      NodePath.join(root, "empty.json"),
    ],
    "export-empty",
    { ...exporterOptions, expectedCode: 1 },
  );
  await assertWorkingCopyRemoved("A failed export");
  const exists = await NodeFSP.stat(output).then(
    () => true,
    () => false,
  );
  NodeAssert.equal(exists, true, "The exporter must produce a migration snapshot");
  const raw = await NodeFSP.readFile(output, "utf8");
  const snapshot = JSON.parse(raw);
  NodeAssert.equal(snapshot.format, "universalki-legacy");
  NodeAssert.equal(snapshot.stores.conversations[0].title, "Preserved conversation");
  NodeAssert.equal(snapshot.stores.settings[0].value, "uni-style-3");
  NodeAssert.equal(snapshot.stores.buildProjects[0].files["main.js"], 'console.log("archived")');
  NodeAssert.equal(raw.includes("dummy-do-not-export"), false);
  NodeAssert.equal(
    await NodeFSP.readFile(NodePath.join(output + ".backup", "profile/vault.json"), "utf8"),
    "ENCRYPTED_DUMMY_BACKUP",
  );
  NodeAssert.equal(
    await NodeFSP.readFile(NodePath.join(profile, "vault.json"), "utf8"),
    "ENCRYPTED_DUMMY_BACKUP",
  );
  const manifest = JSON.parse(
    await NodeFSP.readFile(NodePath.join(output + ".backup", "manifest.json"), "utf8"),
  );
  for (const [relative, expected] of Object.entries(manifest.files)) {
    for (const base of [profile, NodePath.join(output + ".backup", "profile")]) {
      const digest = NodeCrypto.createHash("sha256")
        .update(await NodeFSP.readFile(NodePath.join(base, relative)))
        .digest("hex");
      NodeAssert.equal(digest, expected.sha256, `Changed source/rollback file: ${relative}`);
    }
  }
  NodeAssert.equal((await NodeFSP.stat(output)).mode & 0o777, 0o600);
  console.log(
    "PASS: native boot export, private backup, saved theme/records, no active old credentials, source and rollback hashes unchanged.",
  );
} finally {
  console.log("Synthetic profile evidence:", root);
}
