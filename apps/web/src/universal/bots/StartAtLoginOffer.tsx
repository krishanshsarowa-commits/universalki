import type { DesktopBackgroundState } from "@t3tools/contracts";
import { useEffect, useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { startAtLoginWorthAsking } from "./startAtLoginModel";

/**
 * Automations run only while UniversalKi does, so after switching one on this asks, in the same
 * step, whether to start the app at login. Not now writes nothing. With nothing to ask, it says
 * so through `onNothingToAsk` and shows nothing.
 */
export function StartAtLoginOffer({
  intro,
  onDone,
  onNothingToAsk,
}: {
  intro: string;
  onDone: () => void;
  onNothingToAsk: () => void;
}) {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  // Outside the desktop app there's nothing to read, so it's known at once.
  const [state, setState] = useState<DesktopBackgroundState | null | undefined>(
    bridge ? undefined : null,
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const questionId = useId();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the desktop's start-up setting once, when the offer appears.
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void bridge.getBackgroundState().then(
      (value) => live && setState(value),
      () => live && setState(null),
    );
    return () => {
      live = false;
    };
  }, [bridge]);
  const worthAsking = startAtLoginWorthAsking(state ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once the setting is known, says when there's nothing to ask.
  useEffect(() => {
    if (state !== undefined && !worthAsking) onNothingToAsk();
  }, [onNothingToAsk, state, worthAsking]);
  if (!worthAsking || !bridge) return null;

  const accept = async () => {
    setBusy(true);
    setProblem("");
    try {
      await bridge.setStartAtLogin(true);
      onDone();
    } catch {
      setProblem("Start at login couldn't be switched on. You can try again in Settings.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="group" aria-labelledby={questionId} className="space-y-2 text-sm">
      <p>{intro}</p>
      <p id={questionId} className="font-medium">
        Start UniversalKi when you log in?
      </p>
      <p className="text-muted-foreground">
        It starts with the tray icon and no window, so automations run even after a restart. You can
        change this in Settings.
      </p>
      {problem ? (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void accept()}>
          Start at login
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onDone}>
          Not now
        </Button>
      </div>
    </div>
  );
}
