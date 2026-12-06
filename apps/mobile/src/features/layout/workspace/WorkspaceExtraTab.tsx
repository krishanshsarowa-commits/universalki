import { type NavigationTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { BotsTabScreen } from "../../../universal/bots/BotsTabScreen";
import { WaitingTabScreen } from "../../../universal/waiting/WaitingTabScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";

export function WorkspaceExtraTab(props: {
  tab: Extract<NavigationTab, "waiting" | "bots" | "usage" | "workflows">;
}) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "waiting" ? (
        <WaitingTabScreen workspace />
      ) : props.tab === "bots" ? (
        <BotsTabScreen workspace />
      ) : props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : (
        <UsageRouteScreen workspace />
      )}
    </>
  );
}
