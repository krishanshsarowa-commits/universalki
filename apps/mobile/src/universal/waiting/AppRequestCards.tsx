import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalAppRequest,
  UniversalAppRequestsResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { useAtomCommand } from "../../state/use-atom-command";
import { appRequestTitle } from "./waitingModel";
import { universalAppRequestsLive, universalAppsDecide } from "./waitingState";

// A bot waiting for you before it sends, or changes something, through a connected app: the PC's
// card (apps/web/src/universal/bots/AppRequestCards.tsx), shown in the conversation and the channel
// as well as in Waiting, so the decision can be made wherever you are.

/** The PC's connected-app requests, kept up to date by the PC. */
export function useAppRequests(environmentId: EnvironmentId): ReadonlyArray<UniversalAppRequest> {
  const result = useAtomValue(
    universalAppRequestsLive({ environmentId, input: {} }),
  ) as AsyncResult.AsyncResult<UniversalAppRequestsResult, unknown>;
  return AsyncResult.getOrElse(result, () => null)?.requests ?? [];
}

function AppRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly request: UniversalAppRequest;
}) {
  const { request } = props;
  const decide = useAtomCommand(universalAppsDecide, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const answer = async (approve: boolean) => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const result = await decide({
      environmentId: props.environmentId,
      input: { id: request.id, approve },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem("Your answer couldn't be given. Check the connection and try again.");
    }
  };
  return (
    <View
      accessibilityLabel={appRequestTitle(request)}
      className="gap-2 rounded-[18px] border border-primary bg-grouped-card p-3.5"
    >
      <Text className="text-base font-t3-bold text-foreground">{appRequestTitle(request)}</Text>
      <Text className="text-sm text-foreground-muted">
        {request.sends
          ? "This would reach someone else. Nothing is sent unless you approve."
          : "Nothing changes unless you approve."}
      </Text>
      {request.actions.map((action, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the same action can appear twice in one request, as on the PC.
        <View key={`${action.action}-${index}`} className="gap-1">
          <Text className="text-sm font-t3-medium text-foreground">{action.label}</Text>
          <View className="rounded-[10px] border border-border-subtle bg-md-code-bg px-2.5 py-2">
            <Text className="font-mono text-[13px] text-foreground" numberOfLines={12} selectable>
              {action.details}
            </Text>
          </View>
        </View>
      ))}
      {problem ? <Text className="text-sm text-danger-foreground">{problem}</Text> : null}
      <View className="flex-row items-center gap-2 pt-0.5">
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          className="rounded-full bg-primary px-4 py-2 active:opacity-70 disabled:opacity-40"
          onPress={() => void answer(true)}
        >
          <Text className="text-sm font-t3-bold text-primary-foreground">
            {request.sends ? "Send" : "Approve"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          className="rounded-full border border-border-subtle bg-secondary px-4 py-2 active:opacity-70 disabled:opacity-40"
          onPress={() => void answer(false)}
        >
          <Text className="text-sm font-t3-medium text-foreground">Decline</Text>
        </Pressable>
        {busy ? <AppActivityIndicator size="small" /> : null}
      </View>
    </View>
  );
}

function AppRequestList(props: {
  readonly environmentId: EnvironmentId;
  readonly requests: ReadonlyArray<UniversalAppRequest>;
}) {
  if (props.requests.length === 0) return null;
  return (
    <View className="shrink-0 gap-2 px-4 pb-2">
      {props.requests.map((request) => (
        <AppRequestCard key={request.id} environmentId={props.environmentId} request={request} />
      ))}
    </View>
  );
}

/** The requests waiting in one bot conversation, shown above its message box. */
export function ThreadAppRequestCards(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
}) {
  const requests = useAppRequests(props.environmentId).filter(
    (request) => request.threadId === props.threadId,
  );
  return <AppRequestList environmentId={props.environmentId} requests={requests} />;
}

/** The requests waiting from bots working in a channel. */
export function ChannelAppRequestCards(props: {
  readonly environmentId: EnvironmentId;
  readonly channelId: string;
}) {
  const requests = useAppRequests(props.environmentId).filter(
    (request) => request.channelId === props.channelId,
  );
  return <AppRequestList environmentId={props.environmentId} requests={requests} />;
}
