import { createFileRoute } from "@tanstack/react-router";

import { BotsLandingPage } from "../universal/bots/BotsPage";

export const Route = createFileRoute("/_chat/bots/")({
  component: BotsLandingPage,
});
