import { createFileRoute } from "@tanstack/react-router";
import { DriveSettingsPanel } from "../universal/DataSettingsPanels";

export const Route = createFileRoute("/_chat/settings/drive")({
  component: DriveSettingsPanel,
});
