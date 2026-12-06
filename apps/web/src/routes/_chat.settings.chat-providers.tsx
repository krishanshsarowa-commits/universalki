import { createFileRoute } from "@tanstack/react-router";
import { ChatProvidersPanel } from "../universal/ChatProvidersPanel";

export const Route = createFileRoute("/_chat/settings/chat-providers")({
  component: ChatProvidersPanel,
});
