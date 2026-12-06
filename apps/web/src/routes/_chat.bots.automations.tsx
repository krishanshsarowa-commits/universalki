import { createFileRoute } from "@tanstack/react-router";

import { AutomationsPage } from "../universal/bots/AutomationsPage";

export const Route = createFileRoute("/_chat/bots/automations")({
  component: AutomationsPage,
});
