import { createFileRoute } from "@tanstack/react-router";

import { ConnectedAppsPage } from "../universal/bots/ConnectedAppsPage";

export const Route = createFileRoute("/_chat/bots/apps")({
  component: ConnectedAppsPage,
});
