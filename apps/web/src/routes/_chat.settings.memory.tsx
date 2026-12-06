import { createFileRoute } from "@tanstack/react-router";
import { MemorySettingsPanel } from "../universal/DataSettingsPanels";

export const Route = createFileRoute("/_chat/settings/memory")({
  component: MemorySettingsPanel,
});
