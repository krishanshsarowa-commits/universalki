import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { APP_MODES, writeLastMode, type AppMode } from "./mode";

export function ModeSwitcher({ mode }: { mode: AppMode }) {
  const navigate = useNavigate();
  const current = APP_MODES.find((item) => item.id === mode) ?? APP_MODES[0]!;
  const choose = (next: AppMode) => {
    if (next === mode) return;
    // Written first: the home route reads it to decide which mode to open.
    writeLastMode(next);
    void (next === "chat"
      ? navigate({ to: "/universal/$section", params: { section: "chat" } })
      : next === "bots"
        ? navigate({ to: "/bots" })
        : navigate({ to: "/" }));
  };
  return (
    <div className="shrink-0 px-2 pb-1">
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`${current.label}. Switch mode`}
              className="flex max-w-full cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-left text-base font-semibold tracking-tight hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            />
          }
        >
          <span className="truncate">{current.label}</span>
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </MenuTrigger>
        <MenuPopup side="bottom" align="start" className="min-w-60">
          {APP_MODES.map((item) => (
            <MenuItem key={item.id} onClick={() => choose(item.id)}>
              <span className="flex min-w-0 flex-1 flex-col py-0.5">
                <span className="font-medium">{item.label}</span>
                <span className="text-xs text-muted-foreground">{item.description}</span>
              </span>
              {item.id === mode ? (
                <CheckIcon className="size-4 shrink-0" aria-label="Current" />
              ) : null}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    </div>
  );
}
