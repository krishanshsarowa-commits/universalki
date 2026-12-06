import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { compileModsAsync } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withAndroidReleaseSigning from "./withAndroidReleaseSigning.cjs";

const SAMPLE_BUILD_GRADLE = `apply plugin: "com.android.application"

android {
    namespace 'com.universalki.app'
    defaultConfig {
        applicationId 'com.universalki.app'
        versionCode 8
        versionName "0.8.0"
    }
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
            minifyEnabled false
        }
    }
}
`;

const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

async function prebuildGradle(gradle = SAMPLE_BUILD_GRADLE) {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "android-release-sign-"));
  projectRoots.push(projectRoot);
  const gradlePath = NodePath.join(projectRoot, "android/app/build.gradle");
  NodeFS.mkdirSync(NodePath.dirname(gradlePath), { recursive: true });
  NodeFS.writeFileSync(gradlePath, gradle);
  await compileModsAsync(withAndroidReleaseSigning({ name: "UniversalKi", slug: "universalki" }), {
    projectRoot,
    platforms: ["android"],
  });
  return NodeFS.readFileSync(gradlePath, "utf8");
}

describe("withAndroidReleaseSigning", () => {
  it("wires build-time release signing from local properties without embedding secrets", async () => {
    const result = await prebuildGradle();

    expect(result).toContain("// UNIVERSALKI_RELEASE_SIGNING_START");
    expect(result).toContain("UNIVERSALKI_ANDROID_SIGNING_FILE");
    expect(result).toContain("UNIVERSALKI_REQUIRE_RELEASE_SIGNING");
    expect(result).toContain("if (universalkiHasReleaseSigning) {\n            release {");
    // Debug buildType keeps debug signing; release buildType switches to release when configured.
    expect(result).toMatch(/buildTypes\s*\{\s*debug\s*\{\s*signingConfig signingConfigs\.debug/);
    expect(result).toContain(
      "signingConfig universalkiHasReleaseSigning ? signingConfigs.release : signingConfigs.debug",
    );
  });

  it("stays identical on repeated prebuild", async () => {
    const once = await prebuildGradle();
    expect(await prebuildGradle(once)).toEqual(once);
  });

  it("fails clearly when the expected Gradle anchors are missing", async () => {
    await expect(prebuildGradle("apply plugin: 'com.android.application'\n")).rejects.toThrow(
      "could not find top-level android { block",
    );
  });
});
