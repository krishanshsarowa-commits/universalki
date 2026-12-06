import { createFileRoute } from "@tanstack/react-router";

import { BotPage } from "../universal/bots/BotsPage";

export const Route = createFileRoute("/_chat/bots/$botId")({
  component: BotPage,
});
