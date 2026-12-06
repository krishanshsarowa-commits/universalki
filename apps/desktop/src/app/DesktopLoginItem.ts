import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Electron from "electron";

import { DesktopLoginItem } from "./DesktopAutostart.ts";

/** Windows' own list of programs that start at sign-in, through Electron. */
export const layer = Layer.succeed(
  DesktopLoginItem,
  DesktopLoginItem.of({
    isEnabled: Effect.fn("DesktopLoginItem.isEnabled")(function (args) {
      return Effect.sync(() => Electron.app.getLoginItemSettings({ args: [...args] }).openAtLogin);
    }),
    setEnabled: Effect.fn("DesktopLoginItem.setEnabled")(function (enabled, args) {
      return Effect.sync(() => {
        Electron.app.setLoginItemSettings({ openAtLogin: enabled, args: [...args] });
      });
    }),
  }),
);
