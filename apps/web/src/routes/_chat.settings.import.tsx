import { createFileRoute } from "@tanstack/react-router";
import { ImportSettingsPanel } from "../universal/DataSettingsPanels";

export const Route = createFileRoute("/_chat/settings/import")({
  component: ImportSettingsPanel,
});
