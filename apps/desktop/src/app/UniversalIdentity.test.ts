import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Option from "effect/Option";
import { resolveUserDataPath } from "./DesktopUserData.ts";
import { DesktopConfig } from "./DesktopConfig.ts";

it.effect("does not accept an ambient T3 data directory", () =>
  Effect.gen(function* () {
    const config = yield* DesktopConfig;
    assert.isTrue(Option.isNone(config.t3Home));
  }).pipe(
    Effect.provide(
      ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3CODE_HOME: "/live-t3" } })),
    ),
  ),
);

it.effect("accepts an explicit UniversalKi data directory", () =>
  Effect.gen(function* () {
    const config = yield* DesktopConfig;
    assert.deepEqual(config.t3Home, Option.some("/isolated-universalki"));
  }).pipe(
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            T3CODE_HOME: "/live-t3",
            UNIVERSALKI_HOME: "/isolated-universalki",
          },
        }),
      ),
    ),
  ),
);

it.effect.each([false, true])(
  "isolates the UniversalKi profile (development=%s)",
  (isDevelopment) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "universal-profile-" });
      for (const name of [
        "t3code",
        "t3code-v2",
        "t3code-dev",
        "T3 Code (Dev)",
        "T3 Code (Alpha)",
      ]) {
        yield* fs.makeDirectory(path.join(directory, name), { recursive: true });
        yield* fs.writeFileString(path.join(directory, name, "Local State"), "must not import");
      }
      const resolved = yield* resolveUserDataPath({
        appDataDirectory: directory,
        isDevelopment,
        platform: "linux",
      });
      assert.equal(
        resolved,
        path.join(directory, isDevelopment ? "universalki-ucode-dev" : "universalki-ucode"),
      );
      assert.isFalse(yield* fs.exists(path.join(resolved, "Local State")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
