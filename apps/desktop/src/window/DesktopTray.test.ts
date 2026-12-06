import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { trayMenuTemplate, type TrayMenuActions, type TrayMenuState } from "./DesktopTray.ts";

vi.mock("electron", () => ({}));

const state: TrayMenuState = {
  displayName: "UniversalKi",
  keepRunning: true,
  startAtLogin: { available: true, enabled: false, blocked: false },
};
const actions = (): TrayMenuActions & { readonly calls: Array<string> } => {
  const calls: Array<string> = [];
  return {
    calls,
    open: () => calls.push("open"),
    openAutomations: () => calls.push("automations"),
    setStartAtLogin: (enabled) => calls.push(`login:${enabled}`),
    setKeepRunning: (enabled) => calls.push(`keep:${enabled}`),
    quit: () => calls.push("quit"),
  };
};
const find = (template: ReturnType<typeof trayMenuTemplate>, label: string) => {
  const item = template.find((entry) => entry.label === label);
  assert.isDefined(item, label);
  return item!;
};
const click = (item: ReturnType<typeof find>, checked?: boolean) =>
  (item.click as unknown as (entry: { checked?: boolean }) => void)(
    checked === undefined ? {} : { checked },
  );

describe("the tray menu", () => {
  it("offers the things someone needs when the window is closed", () => {
    const labels = trayMenuTemplate(state, actions()).flatMap((entry) =>
      entry.label ? [entry.label] : [],
    );
    assert.deepEqual(labels, [
      "Open UniversalKi",
      "Automations",
      "Start at login",
      "Keep running when the window closes",
      "Quit UniversalKi",
    ]);
  });

  it("does what each item says", () => {
    const handlers = actions();
    const template = trayMenuTemplate(state, handlers);
    click(find(template, "Open UniversalKi"));
    click(find(template, "Automations"));
    click(find(template, "Start at login"), true);
    click(find(template, "Keep running when the window closes"), false);
    click(find(template, "Quit UniversalKi"));
    assert.deepEqual(handlers.calls, ["open", "automations", "login:true", "keep:false", "quit"]);
  });

  it("shows the current settings", () => {
    const template = trayMenuTemplate(
      { ...state, keepRunning: false, startAtLogin: { ...state.startAtLogin, enabled: true } },
      actions(),
    );
    assert.isTrue(find(template, "Start at login").checked);
    assert.isFalse(find(template, "Keep running when the window closes").checked);
  });

  it("can't switch on a start-up entry that can't be written", () => {
    for (const startAtLogin of [
      { available: false, enabled: false, blocked: false },
      { available: true, enabled: false, blocked: true },
    ]) {
      const template = trayMenuTemplate({ ...state, startAtLogin }, actions());
      assert.isFalse(find(template, "Start at login").enabled);
    }
  });
});
