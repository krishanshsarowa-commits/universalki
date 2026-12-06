import { createFileRoute } from "@tanstack/react-router";

import { InboxPage } from "../universal/bots/InboxPage";

export const Route = createFileRoute("/_chat/bots/inbox")({
  component: InboxPage,
});
