import { useLocation, useParams } from "@tanstack/react-router";
import { useEffect } from "react";

import { useThreadShell } from "../state/entities";
import { resolveThreadRouteRef } from "../threadRoutes";
import { modeForLocation, readLastMode, writeLastMode, type AppMode } from "./mode";

export function useAppMode(): AppMode {
  const pathname = useLocation({ select: (location) => location.pathname });
  const threadRef = useParams({
    strict: false,
    select: (params) => resolveThreadRouteRef(params),
  });
  const shell = useThreadShell(threadRef);
  const mode = modeForLocation({
    pathname,
    threadId: threadRef?.threadId ?? null,
    projectId: shell?.projectId,
    lastMode: readLastMode(),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the mode for the next launch; nothing in this render reads the write.
  useEffect(() => {
    writeLastMode(mode);
  }, [mode]);
  return mode;
}
