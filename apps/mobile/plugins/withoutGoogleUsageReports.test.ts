import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AndroidConfig, compileModsAsync, XML } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withoutGoogleUsageReports from "./withoutGoogleUsageReports.cjs";

const TRANSPORT_BACKEND_DISCOVERY =
  "com.google.android.datatransport.runtime.backends.TransportBackendDiscovery";

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity" android:exported="true"/>
    <service android:name="expo.modules.notifications.service.ExpoFirebaseMessagingService" android:exported="false"/>
  </application>
</manifest>`;

const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

async function prebuildAndroid(manifest = MANIFEST) {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "google-usage-reports-"));
  projectRoots.push(projectRoot);
  const manifestPath = NodePath.join(projectRoot, "android/app/src/main/AndroidManifest.xml");
  NodeFS.mkdirSync(NodePath.dirname(manifestPath), { recursive: true });
  NodeFS.writeFileSync(manifestPath, manifest);
  await compileModsAsync(withoutGoogleUsageReports({ name: "UniversalKi", slug: "universalki" }), {
    projectRoot,
    platforms: ["android"],
  });
  return NodeFS.readFileSync(manifestPath, "utf8");
}

async function parse(manifest: string) {
  return (await XML.parseXMLAsync(manifest)) as AndroidConfig.Manifest.AndroidManifest;
}

describe("withoutGoogleUsageReports", () => {
  it("removes datatransport's upload backend from the merged manifest", async () => {
    const parsed = await parse(await prebuildAndroid());
    const services = parsed.manifest.application?.[0]?.service ?? [];

    expect(parsed.manifest.$["xmlns:tools"]).toBe("http://schemas.android.com/tools");
    expect(services.filter((s) => s.$["android:name"] === TRANSPORT_BACKEND_DISCOVERY)).toEqual([
      { $: { "android:name": TRANSPORT_BACKEND_DISCOVERY, "tools:node": "remove" } },
    ]);
    expect(services.map((s) => s.$["android:name"])).toContain(
      "expo.modules.notifications.service.ExpoFirebaseMessagingService",
    );
    expect(parsed.manifest.application?.[0]?.activity?.[0]?.$["android:name"]).toBe(
      ".MainActivity",
    );
  });

  it("stays the same on repeated prebuild", async () => {
    const once = await prebuildAndroid();

    expect(await prebuildAndroid(once)).toEqual(once);
  });
});
