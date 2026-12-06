import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";

/** How a login item starts the app: tray icon and working server, and no window until it's wanted. */
export const START_HIDDEN_ARGUMENT = "--start-hidden";

/** Only a file carrying this mark is the app's to change or remove. */
const OWN_MARK = "X-UniversalKi-Autostart=true";

/**
 * Exec's own quoting, applied after the file format's escaping: within double quotes, these four
 * characters take a backslash, and a literal backslash ends up as four. `%` is a field code unless doubled.
 */
function execQuoted(value: string): string {
  const quoted = value
    .replaceAll("\\", "\\\\\\\\")
    .replace(/["`$]/g, (match) => `\\\\${match}`)
    .replaceAll("%", "%%");
  return `"${quoted}"`;
}

export function autostartEntry(input: {
  readonly executable: string;
  readonly displayName: string;
}): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${input.displayName}`,
    "Comment=Keeps your bots and automations running",
    `Exec=${execQuoted(input.executable)} ${START_HIDDEN_ARGUMENT}`,
    "Icon=universalki",
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    OWN_MARK,
    "",
  ].join("\n");
}

export function autostartEntryPath(
  input: { readonly configHome: string | undefined; readonly home: string },
  join: (...segments: ReadonlyArray<string>) => string,
): string {
  return join(input.configHome || join(input.home, ".config"), "autostart", "universalki.desktop");
}

/** Where closing to the tray, the tray icon and start at login are offered. */
export const runsInBackground = (platform: NodeJS.Platform): boolean =>
  platform === "linux" || platform === "win32";

/**
 * Windows keeps start-up programs itself, so the app asks it rather than writing a file. The
 * arguments are part of what identifies the entry, so reading and writing pass the same ones.
 */
export class DesktopLoginItem extends Context.Service<
  DesktopLoginItem,
  {
    readonly isEnabled: (args: ReadonlyArray<string>) => Effect.Effect<boolean>;
    readonly setEnabled: (enabled: boolean, args: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopAutostart/DesktopLoginItem") {}

export const isOwnAutostartEntry = (text: string): boolean =>
  text.split(/\r?\n/).includes(OWN_MARK);

export interface DesktopAutostartState {
  /** False where this can't work, such as a development run or another system. */
  readonly available: boolean;
  readonly enabled: boolean;
  /** Someone else's start-up entry has this name, and the app leaves it alone. */
  readonly blocked: boolean;
}

export class DesktopAutostartError extends Schema.TaggedError<DesktopAutostartError>()(
  "DesktopAutostartError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not change the start-up entry at ${this.path}.`;
  }
}

export class DesktopAutostart extends Context.Service<
  DesktopAutostart,
  {
    readonly state: Effect.Effect<DesktopAutostartState>;
    readonly setEnabled: (
      enabled: boolean,
    ) => Effect.Effect<DesktopAutostartState, DesktopAutostartError>;
    /** Follows an AppImage that moved, so the entry doesn't quietly stop working. */
    readonly repair: Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopAutostart") {}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const executablePath = yield* HostProcess.ExecutablePath;

  const available = runsInBackground(environment.platform) && !environment.isDevelopment;
  if (environment.platform === "win32") {
    const loginItem = yield* Effect.serviceOption(DesktopLoginItem);
    const args = [START_HIDDEN_ARGUMENT];
    const usable = available && Option.isSome(loginItem);
    const state = Effect.gen(function* () {
      if (!usable || Option.isNone(loginItem)) {
        return { available: false, enabled: false, blocked: false };
      }
      return { available: true, enabled: yield* loginItem.value.isEnabled(args), blocked: false };
    });
    const setEnabled = Effect.fn("desktop.autostart.setEnabled")(function* (enabled: boolean) {
      if (usable && Option.isSome(loginItem)) yield* loginItem.value.setEnabled(enabled, args);
      return yield* state;
    });
    // The entry names the installed program, which doesn't move.
    return DesktopAutostart.of({ state, setEnabled, repair: Effect.void });
  }
  const file = autostartEntryPath({ configHome: env["XDG_CONFIG_HOME"], home }, path.join);
  const wanted = autostartEntry({
    // An AppImage runs from a temporary mount, so only its own path lasts until the next login.
    executable: env["APPIMAGE"] || executablePath,
    displayName: DesktopEnvironment.APP_BASE_NAME,
  });

  const read = fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));

  const state = Effect.gen(function* () {
    if (!available) return { available, enabled: false, blocked: false };
    const text = yield* read;
    if (text === undefined) return { available, enabled: false, blocked: false };
    const own = isOwnAutostartEntry(text);
    return { available, enabled: own, blocked: !own };
  });

  const write = Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    yield* fs.writeFileString(temporary, wanted);
    yield* fs.rename(temporary, file);
  });

  const setEnabled = Effect.fn("desktop.autostart.setEnabled")(function* (enabled: boolean) {
    const current = yield* state;
    if (!current.available || current.blocked || current.enabled === enabled) return current;
    yield* (enabled ? write : fs.remove(file, { force: true })).pipe(
      Effect.mapError((cause) => new DesktopAutostartError({ path: file, cause })),
    );
    return yield* state;
  });

  const repair = Effect.gen(function* () {
    if (!available) return;
    const text = yield* read;
    if (text === undefined || !isOwnAutostartEntry(text) || text === wanted) return;
    yield* write;
  }).pipe(Effect.catch((cause) => Effect.logWarning("Could not repair the start-up entry", cause)));

  return DesktopAutostart.of({ state, setEnabled, repair });
});

export const layer = Layer.effect(DesktopAutostart, make);
