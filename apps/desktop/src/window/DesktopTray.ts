import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as Electron from "electron";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopAutostart from "../app/DesktopAutostart.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "./DesktopWindow.ts";

/** Sent to the page, which opens the Automations page. */
export const OPEN_AUTOMATIONS_MENU_ACTION = "open-automations";

const TRAY_ICON_SIZE = 32;

const { logWarning } = makeComponentLogger("desktop-tray");

export interface TrayMenuState {
  readonly displayName: string;
  readonly keepRunning: boolean;
  readonly startAtLogin: DesktopAutostart.DesktopAutostartState;
}

export interface TrayMenuActions {
  readonly open: () => void;
  readonly openAutomations: () => void;
  readonly setStartAtLogin: (enabled: boolean) => void;
  readonly setKeepRunning: (enabled: boolean) => void;
  readonly quit: () => void;
}

export function trayMenuTemplate(
  state: TrayMenuState,
  actions: TrayMenuActions,
): ReadonlyArray<Electron.MenuItemConstructorOptions> {
  return [
    { label: `Open ${state.displayName}`, click: actions.open },
    { label: "Automations", click: actions.openAutomations },
    { type: "separator" },
    {
      label: "Start at login",
      type: "checkbox",
      checked: state.startAtLogin.enabled,
      enabled: state.startAtLogin.available && !state.startAtLogin.blocked,
      click: (item) => actions.setStartAtLogin(item.checked),
    },
    {
      label: "Keep running when the window closes",
      type: "checkbox",
      checked: state.keepRunning,
      click: (item) => actions.setKeepRunning(item.checked),
    },
    { type: "separator" },
    { label: `Quit ${state.displayName}`, click: actions.quit },
  ];
}

class DesktopTrayUnavailable extends Schema.TaggedError<DesktopTrayUnavailable>()(
  "DesktopTrayUnavailable",
  { cause: Schema.Defect() },
) {}

export class DesktopTray extends Context.Service<
  DesktopTray,
  {
    readonly configure: Effect.Effect<void>;
    /** Redraws the menu after a setting changed somewhere else. */
    readonly refresh: Effect.Effect<void>;
  }
>()("@t3tools/desktop/window/DesktopTray") {}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const autostart = yield* DesktopAutostart.DesktopAutostart;
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const electronApp = yield* ElectronApp.ElectronApp;
  const context = yield* Effect.context<never>();
  const run = <A, E>(effect: Effect.Effect<A, E>) =>
    void Effect.runPromiseWith(context)(
      effect.pipe(Effect.catchCause((cause) => logWarning("tray action failed", { cause }))),
    );
  // Held here because a tray that gets garbage collected disappears from the panel.
  let tray: Electron.Tray | undefined;

  const refresh = Effect.gen(function* () {
    if (tray === undefined || tray.isDestroyed()) return;
    const { keepRunningInBackground } = yield* settings.get;
    const startAtLogin = yield* autostart.state;
    const template = trayMenuTemplate(
      {
        displayName: DesktopEnvironment.APP_BASE_NAME,
        keepRunning: keepRunningInBackground,
        startAtLogin,
      },
      {
        open: () => run(desktopWindow.revealOrCreateMain),
        openAutomations: () =>
          run(desktopWindow.dispatchMenuAction(OPEN_AUTOMATIONS_MENU_ACTION, { reveal: true })),
        setStartAtLogin: (enabled) =>
          run(autostart.setEnabled(enabled).pipe(Effect.andThen(refresh))),
        setKeepRunning: (enabled) =>
          run(settings.setKeepRunningInBackground(enabled).pipe(Effect.andThen(refresh))),
        quit: () => run(electronApp.quit),
      },
    );
    tray.setContextMenu(Electron.Menu.buildFromTemplate([...template]));
  });

  const configure = Effect.gen(function* () {
    if (!DesktopAutostart.runsInBackground(environment.platform) || tray !== undefined) return;
    const { png } = yield* assets.iconPaths;
    if (Option.isNone(png)) {
      yield* logWarning("no icon for the tray");
      return;
    }
    yield* Effect.try({
      try: () => {
        const icon = Electron.nativeImage
          .createFromPath(png.value)
          .resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE, quality: "best" });
        tray = new Electron.Tray(icon);
        tray.setToolTip(DesktopEnvironment.APP_BASE_NAME);
        tray.on("click", () => run(desktopWindow.revealOrCreateMain));
      },
      catch: (cause) => new DesktopTrayUnavailable({ cause }),
    }).pipe(
      Effect.andThen(refresh),
      // A desktop with nowhere to show it still works: opening the app again reveals the window.
      Effect.catchTags({
        DesktopTrayUnavailable: ({ cause }) => logWarning("could not show a tray icon", { cause }),
      }),
    );
  });

  return DesktopTray.of({ configure, refresh });
});

export const layer = Layer.effect(DesktopTray, make);
