import { createFileRoute } from "@tanstack/react-router";
import { PhonesSettingsPanel } from "../universal/PhonesSettingsPanel";

export const Route = createFileRoute("/_chat/settings/phones")({
  component: PhonesSettingsPanel,
});
