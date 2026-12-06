import { createFileRoute } from "@tanstack/react-router";

import { ChannelPage } from "../universal/bots/ChannelPage";

export const Route = createFileRoute("/_chat/bots/channels/$channelId")({
  component: ChannelPage,
});
