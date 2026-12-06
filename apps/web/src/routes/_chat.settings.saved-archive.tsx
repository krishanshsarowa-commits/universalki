import { createFileRoute } from "@tanstack/react-router";
import { SavedArchiveSettingsPanel } from "../universal/DataSettingsPanels";

export const Route = createFileRoute("/_chat/settings/saved-archive")({
  component: SavedArchiveSettingsPanel,
});
