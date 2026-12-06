// @effect-diagnostics nodeBuiltinImport:off -- Paths in a test fixture, joined before any runtime exists.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as NodePath from "node:path";

import * as DesktopAutostart from "./DesktopAutostart.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const inHome = <A, E>(
  body: (input: {
    readonly home: string;
    readonly entry: string;
  }) => Effect.Effect<A, E, DesktopAutostart.DesktopAutostart | FileSystem.FileSystem>,
  options: {
    readonly platform?: NodeJS.Platform;
    readonly isDevelopment?: boolean;
    readonly appImage?: string;
    readonly loginItem?: DesktopAutostart.DesktopLoginItem["Service"];
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "desktop-autostart-" });
    const entry = NodePath.join(home, "config", "autostart", "universalki.desktop");
    const environment = {
      platform: options.platform ?? "linux",
      isDevelopment: options.isDevelopment ?? false,
    } as DesktopEnvironment.DesktopEnvironment["Service"];
    return yield* body({ home, entry }).pipe(
      Effect.provide(
        DesktopAutostart.layer.pipe(
          Layer.provide(Layer.succeed(DesktopEnvironment.DesktopEnvironment, environment)),
          Layer.provide(
            options.loginItem
              ? Layer.succeed(DesktopAutostart.DesktopLoginItem, options.loginItem)
              : Layer.empty,
          ),
        ),
      ),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.ExecutablePath, "/opt/UniversalKi/universalki"),
      Effect.provideService(HostProcess.Environment, {
        XDG_CONFIG_HOME: NodePath.join(home, "config"),
        ...(options.appImage ? { APPIMAGE: options.appImage } : {}),
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("the start-up entry", () => {
  it("runs the app hidden, and quotes paths the way the format requires", () => {
    const plain = DesktopAutostart.autostartEntry({
      executable: "/opt/UniversalKi/universalki",
      displayName: "UniversalKi",
    });
    assert.include(plain, 'Exec="/opt/UniversalKi/universalki" --start-hidden\n');
    assert.isTrue(DesktopAutostart.isOwnAutostartEntry(plain));
    const odd = DesktopAutostart.autostartEntry({
      executable: '/home/me/My "Apps" $1 100%/a`b\\c.AppImage',
      displayName: "UniversalKi",
    });
    assert.include(
      odd,
      'Exec="/home/me/My \\\\"Apps\\\\" \\\\$1 100%%/a\\\\`b\\\\\\\\c.AppImage" --start-hidden',
    );
  });

  it("uses the default config folder when none is set", () => {
    assert.equal(
      DesktopAutostart.autostartEntryPath({ configHome: undefined, home: "/h" }, NodePath.join),
      "/h/.config/autostart/universalki.desktop",
    );
    assert.equal(
      DesktopAutostart.autostartEntryPath({ configHome: "", home: "/h" }, NodePath.join),
      "/h/.config/autostart/universalki.desktop",
    );
  });

  it.effect("is off until asked for, then written, then removed", () =>
    inHome(({ entry }) =>
      Effect.gen(function* () {
        const service = yield* DesktopAutostart.DesktopAutostart;
        const fs = yield* FileSystem.FileSystem;
        assert.deepEqual(yield* service.state, { available: true, enabled: false, blocked: false });
        assert.isTrue((yield* service.setEnabled(true)).enabled);
        assert.include(yield* fs.readFileString(entry), 'Exec="/opt/UniversalKi/universalki"');
        assert.isFalse((yield* service.setEnabled(false)).enabled);
        assert.isFalse(yield* fs.exists(entry));
      }),
    ),
  );

  it.effect("never touches an entry it didn't write", () =>
    inHome(({ entry }) =>
      Effect.gen(function* () {
        const service = yield* DesktopAutostart.DesktopAutostart;
        const fs = yield* FileSystem.FileSystem;
        const mine = "[Desktop Entry]\nExec=/usr/bin/my-own-thing\n";
        yield* fs.makeDirectory(NodePath.dirname(entry), { recursive: true });
        yield* fs.writeFileString(entry, mine);
        assert.deepEqual(yield* service.state, { available: true, enabled: false, blocked: true });
        assert.isTrue((yield* service.setEnabled(true)).blocked);
        assert.isTrue((yield* service.setEnabled(false)).blocked);
        yield* service.repair;
        assert.equal(yield* fs.readFileString(entry), mine);
      }),
    ),
  );

  it.effect("points at the AppImage rather than its temporary mount, and follows it", () =>
    inHome(
      ({ entry }) =>
        Effect.gen(function* () {
          const service = yield* DesktopAutostart.DesktopAutostart;
          const fs = yield* FileSystem.FileSystem;
          yield* service.setEnabled(true);
          assert.include(yield* fs.readFileString(entry), 'Exec="/home/me/New.AppImage"');
          yield* fs.writeFileString(
            entry,
            DesktopAutostart.autostartEntry({
              executable: "/home/me/Old.AppImage",
              displayName: "UniversalKi",
            }),
          );
          yield* service.repair;
          assert.include(yield* fs.readFileString(entry), 'Exec="/home/me/New.AppImage"');
        }),
      { appImage: "/home/me/New.AppImage" },
    ),
  );

  it.effect("doesn't create an entry just by repairing", () =>
    inHome(({ entry }) =>
      Effect.gen(function* () {
        const service = yield* DesktopAutostart.DesktopAutostart;
        const fs = yield* FileSystem.FileSystem;
        yield* service.repair;
        assert.isFalse(yield* fs.exists(entry));
      }),
    ),
  );

  it("offers background running on Linux and Windows only", () => {
    assert.isTrue(DesktopAutostart.runsInBackground("linux"));
    assert.isTrue(DesktopAutostart.runsInBackground("win32"));
    assert.isFalse(DesktopAutostart.runsInBackground("darwin"));
  });

  it.effect("on Windows, asks the system's own start-up list and writes no file", () => {
    const calls: Array<{ enabled: boolean; args: ReadonlyArray<string> }> = [];
    let enabledNow = false;
    const loginItem = DesktopAutostart.DesktopLoginItem.of({
      isEnabled: () => Effect.sync(() => enabledNow),
      setEnabled: (enabled, args) =>
        Effect.sync(() => {
          enabledNow = enabled;
          calls.push({ enabled, args });
        }),
    });
    return inHome(
      ({ entry }) =>
        Effect.gen(function* () {
          const service = yield* DesktopAutostart.DesktopAutostart;
          const fs = yield* FileSystem.FileSystem;
          assert.deepEqual(yield* service.state, {
            available: true,
            enabled: false,
            blocked: false,
          });
          assert.isTrue((yield* service.setEnabled(true)).enabled);
          assert.deepEqual(calls, [{ enabled: true, args: ["--start-hidden"] }]);
          assert.isFalse((yield* service.setEnabled(false)).enabled);
          yield* service.repair;
          assert.isFalse(yield* fs.exists(entry));
        }),
      { platform: "win32", loginItem },
    );
  });

  it.effect.each([
    { label: "a development run", options: { isDevelopment: true } },
    { label: "Windows with no start-up list to ask", options: { platform: "win32" as const } },
    { label: "another system", options: { platform: "darwin" as const } },
  ])("does nothing in $label", ({ options }) =>
    inHome(
      ({ entry }) =>
        Effect.gen(function* () {
          const service = yield* DesktopAutostart.DesktopAutostart;
          const fs = yield* FileSystem.FileSystem;
          assert.isFalse((yield* service.setEnabled(true)).available);
          assert.isFalse(yield* fs.exists(entry));
        }),
      options,
    ),
  );
});
