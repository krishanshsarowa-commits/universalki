import { DesktopBackgroundStateSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopAutostart from "../../app/DesktopAutostart.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as DesktopTray from "../../window/DesktopTray.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

const readState = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  const autostart = yield* DesktopAutostart.DesktopAutostart;
  const startAtLogin = yield* autostart.state;
  return {
    available: DesktopAutostart.runsInBackground(environment.platform),
    keepRunning: (yield* settings.get).keepRunningInBackground,
    startAtLogin: startAtLogin.enabled,
    startAtLoginAvailable: startAtLogin.available,
    startAtLoginBlocked: startAtLogin.blocked,
  };
});

export const getBackgroundState = makeIpcMethod({
  channel: IpcChannels.GET_BACKGROUND_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopBackgroundStateSchema,
  handler: Effect.fn("desktop.ipc.background.getState")(function* () {
    return yield* readState;
  }),
});

export const setKeepRunningInBackground = makeIpcMethod({
  channel: IpcChannels.SET_KEEP_RUNNING_IN_BACKGROUND_CHANNEL,
  payload: Schema.Boolean,
  result: DesktopBackgroundStateSchema,
  handler: Effect.fn("desktop.ipc.background.setKeepRunning")(function* (enabled) {
    const settings = yield* DesktopAppSettings.DesktopAppSettings;
    const tray = yield* DesktopTray.DesktopTray;
    yield* settings.setKeepRunningInBackground(enabled);
    yield* tray.refresh;
    return yield* readState;
  }),
});

export const setStartAtLogin = makeIpcMethod({
  channel: IpcChannels.SET_START_AT_LOGIN_CHANNEL,
  payload: Schema.Boolean,
  result: DesktopBackgroundStateSchema,
  handler: Effect.fn("desktop.ipc.background.setStartAtLogin")(function* (enabled) {
    const autostart = yield* DesktopAutostart.DesktopAutostart;
    const tray = yield* DesktopTray.DesktopTray;
    yield* autostart.setEnabled(enabled);
    yield* tray.refresh;
    return yield* readState;
  }),
});
