import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { RuntimeRequestId, ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { threadEnvironment } from "../../state/threads";
import { use, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { BotAvatar, BotAvatarStack } from "../bots/BotAvatar";
import { formatSince } from "../bots/botsModel";
import type { WaitingItem, WaitingTarget } from "./waitingModel";
import {
  refreshBriefOffer,
  setAsideSkillOffer,
  universalAppsDecide,
  universalBriefDecide,
  universalChannelContinue,
  waitingItemsAtom,
} from "./waitingState";

/** What a decision made here did, shown for a few seconds where its card was. */
interface Decided {
  readonly key: string;
  readonly done: boolean;
  readonly title: string;
  readonly text: string;
}

const DECIDED_SHOWN_MS = 5_000;

/** "Waiting for you": every decision Build and the bots wait on, on every paired PC. */
export function WaitingTabScreen(props: { readonly workspace?: boolean }) {
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const insets = useSafeAreaInsets();
  const now = useNowMinuteMs();
  const items = useAtomValue(waitingItemsAtom);
  const { connectedEnvironments } = useRemoteConnections();
  const [decided, setDecided] = useState<ReadonlyArray<Decided>>([]);

  const forget = useEffectEvent((key: string) =>
    setDecided((list) => list.filter((entry) => entry.key !== key)),
  );
  const newest = decided[decided.length - 1]?.key ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a decision's note goes away by itself a few seconds after it was made.
  useEffect(() => {
    if (newest === null) return;
    const timer = setTimeout(() => forget(newest), DECIDED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [newest]);

  const onDecided = (entry: Decided) => setDecided((list) => [...list, entry]);
  const labels = new Map(
    connectedEnvironments.map((environment) => [
      environment.environmentId as string,
      environment.environmentLabel,
    ]),
  );
  const groups = [...new Set(items.map((item) => item.environmentId as string))];
  const several = groups.length > 1;

  return (
    <SettingsScreen title="Waiting for you" workspaceRoot={props.workspace}>
      {headerOnly ? null : (
        <View className="flex-1">
          <GalaxyBackdrop kind="reading" />
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            showsVerticalScrollIndicator={false}
            className="flex-1"
            contentContainerClassName="gap-2.5 px-3 pt-1"
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 90 }}
          >
            <Text className="px-2 pb-1 text-sm text-foreground-muted">
              {items.length === 0
                ? "Nothing right now"
                : `${items.length} ${items.length === 1 ? "decision" : "decisions"} · newest first`}
            </Text>
            {decided.map((entry) => (
              <DecidedRow key={entry.key} entry={entry} />
            ))}
            {items.length === 0 && decided.length === 0 ? <NothingWaiting /> : null}
            {groups.map((environmentId) => (
              <View key={environmentId} className="gap-2.5">
                {several ? (
                  <Text className="px-2 pt-2 text-xs font-t3-bold tracking-[1.2px] text-foreground-muted uppercase">
                    {labels.get(environmentId) ?? "A PC"}
                  </Text>
                ) : null}
                {items
                  .filter((item) => item.environmentId === environmentId)
                  .map((item) => (
                    <WaitingCard key={item.key} item={item} now={now} onDecided={onDecided} />
                  ))}
              </View>
            ))}
          </ScrollView>
        </View>
      )}
    </SettingsScreen>
  );
}

function NothingWaiting() {
  return (
    <View className="items-center gap-2.5 px-8 pt-24">
      <SymbolView name="checkmark.circle" size={44} tintColorClassName="accent-primary" />
      <Text className="text-lg font-t3-bold text-foreground">Nothing is waiting for you</Text>
      <Text className="text-center text-sm text-foreground-muted">
        When Build or a bot needs a decision, it shows up here, and the Waiting icon shows how many.
      </Text>
    </View>
  );
}

function DecidedRow(props: { readonly entry: Decided }) {
  const { entry } = props;
  return (
    <View
      accessibilityLiveRegion="polite"
      className={
        entry.done
          ? "flex-row items-center gap-2.5 rounded-[16px] border border-primary bg-grouped-card px-3.5 py-3"
          : "flex-row items-center gap-2.5 rounded-[16px] border border-border-subtle bg-grouped-card px-3.5 py-3"
      }
    >
      <SymbolView
        name={entry.done ? "checkmark" : "xmark"}
        size={16}
        tintColorClassName={entry.done ? "accent-primary" : "accent-icon-muted"}
      />
      <Text className="shrink text-sm text-foreground">
        <Text className="font-t3-bold">{entry.title}</Text> {entry.text}
      </Text>
    </View>
  );
}

function useOpenTarget(environmentId: EnvironmentId) {
  const navigation = useNavigation();
  return (target: WaitingTarget) =>
    navigation.dispatch(
      target.kind === "thread"
        ? StackActions.push("Thread", { environmentId, threadId: ThreadId.make(target.threadId) })
        : StackActions.push("BotChannel", { environmentId, channelId: target.channelId }),
    );
}

function WaitingCard(props: {
  readonly item: WaitingItem;
  readonly now: number;
  readonly onDecided: (entry: Decided) => void;
}) {
  const { item } = props;
  const navigation = useNavigation();
  const openTarget = useOpenTarget(item.environmentId);
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const decideApp = useAtomCommand(universalAppsDecide, { reportFailure: false });
  const decideBrief = useAtomCommand(universalBriefDecide, { reportFailure: false });
  const carryOn = useAtomCommand(universalChannelContinue, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const environmentId = item.environmentId;
  const subject = item.where && !item.where.startsWith("in ") ? item.where : item.who;

  /** Runs one decision; the card leaves by itself once the PC has it. */
  const decide = async (
    run: () => Promise<{ readonly _tag: string }>,
    entry: Omit<Decided, "key">,
  ) => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const result = await run();
    setBusy(false);
    if (result._tag === "Success") {
      props.onDecided({ ...entry, key: `${item.key}:${Date.now()}` });
    } else {
      setProblem("Your PC didn't get that answer. Check the connection and try again.");
    }
  };

  const action = item.action;
  const open = item.open;
  let buttons: ReactNode = null;
  switch (action.kind) {
    case "approval": {
      const answer = (accept: boolean) =>
        decide(
          () =>
            respondToApproval({
              environmentId,
              input: {
                threadId: ThreadId.make(action.threadId),
                requestId: RuntimeRequestId.make(action.requestId),
                decision: accept ? "accept" : "decline",
              },
            }),
          accept
            ? { done: true, title: "Approved.", text: `${subject} carries on.` }
            : { done: false, title: "Refused.", text: `${subject} won't go ahead with it.` },
        );
      buttons = (
        <>
          <CardButton label="Approve" primary disabled={busy} onPress={() => void answer(true)} />
          <CardButton label="Refuse" disabled={busy} onPress={() => void answer(false)} />
        </>
      );
      break;
    }
    case "app-send": {
      const answer = (approve: boolean) =>
        decide(
          () => decideApp({ environmentId, input: { id: action.requestId, approve } }),
          approve
            ? {
                done: true,
                title: action.sends ? "Sent." : "Approved.",
                text: `${action.botName} ${action.sends ? "sends it" : "makes the change"} now.`,
              }
            : {
                done: false,
                title: "Declined.",
                text: `${action.botName} won't ${action.sends ? "send it" : "make the change"}.`,
              },
        );
      buttons = (
        <>
          <CardButton
            label={action.sends ? "Send" : "Approve"}
            primary
            disabled={busy}
            onPress={() => void answer(true)}
          />
          <CardButton label="Decline" disabled={busy} onPress={() => void answer(false)} />
        </>
      );
      break;
    }
    case "channel-paused":
      buttons = (
        <CardButton
          label="Let them carry on"
          primary
          disabled={busy}
          onPress={() =>
            void decide(() => carryOn({ environmentId, input: { id: action.channelId } }), {
              done: true,
              title: "Carrying on.",
              text: `The bots in ${item.who} go on.`,
            })
          }
        />
      );
      break;
    case "brief": {
      const answer = (accept: boolean) =>
        decide(
          async () => {
            const result = await decideBrief({ environmentId, input: { accept } });
            if (result._tag === "Success") refreshBriefOffer(environmentId);
            return result;
          },
          accept
            ? {
                done: true,
                title: "Switched on.",
                text: `${action.botName} writes it at 08:00 each day while UniversalKi is running. Change the time on your PC.`,
              }
            : { done: false, title: "No brief.", text: "You won't be asked again." },
        );
      buttons = (
        <>
          <CardButton label="Switch on" primary disabled={busy} onPress={() => void answer(true)} />
          <CardButton label="No thanks" disabled={busy} onPress={() => void answer(false)} />
        </>
      );
      break;
    }
    case "skill":
      buttons = (
        <>
          <CardButton
            label="Save as a skill"
            primary
            onPress={() =>
              navigation.dispatch(
                StackActions.push("SaveSkill", {
                  environmentId,
                  botId: action.botId,
                  threadId: action.threadId,
                  runId: action.runId,
                  offerKey: action.offerKey,
                }),
              )
            }
          />
          <CardButton
            label="Not now"
            onPress={() => {
              setAsideSkillOffer(action.offerKey);
              props.onDecided({
                key: `${item.key}:${Date.now()}`,
                done: false,
                title: "Set aside.",
                text: "This offer won't show on this phone again.",
              });
            }}
          />
        </>
      );
      break;
    case "open":
      break;
  }
  const openLabel = action.kind === "open" ? action.label : "Open";
  // Offers that aren't about one conversation have nothing to open.
  const showOpen = open !== null && action.kind !== "brief" && action.kind !== "skill";

  return (
    <View className="gap-2 rounded-[18px] border border-border-subtle bg-grouped-card p-3.5">
      <View className="flex-row items-center gap-2.5">
        <WaitingPictureView item={item} />
        <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
          <Text className="font-t3-bold">{item.who}</Text>
          {item.where ? <Text className="text-foreground-muted"> · {item.where}</Text> : null}
        </Text>
        {item.at > 0 ? (
          <Text className="text-xs text-foreground-muted">{formatSince(item.at, props.now)}</Text>
        ) : null}
      </View>
      <Text className="text-base font-t3-medium text-foreground">{item.what}</Text>
      <WaitingDetailView item={item} />
      {problem ? <Text className="text-sm text-danger-foreground">{problem}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
        {buttons}
        {busy ? <AppActivityIndicator size="small" /> : null}
        {showOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${openLabel}: ${item.who}`}
            className="ml-auto flex-row items-center gap-1 py-2 pl-2 active:opacity-70"
            onPress={() => openTarget(open)}
          >
            <Text className="text-sm font-t3-medium text-primary">{openLabel}</Text>
            <SymbolView name="chevron.right" size={14} tintColorClassName="accent-primary" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function CardButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      className={
        props.primary
          ? "rounded-full bg-primary px-4 py-2 active:opacity-70 disabled:opacity-40"
          : "rounded-full border border-border-subtle bg-secondary px-4 py-2 active:opacity-70 disabled:opacity-40"
      }
      onPress={props.onPress}
    >
      <Text
        className={
          props.primary
            ? "text-sm font-t3-bold text-primary-foreground"
            : "text-sm font-t3-medium text-foreground"
        }
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function WaitingPictureView(props: { readonly item: WaitingItem }) {
  const picture = props.item.picture;
  if (picture.kind === "bot") {
    return <BotAvatar avatar={picture.avatar} size={32} expression="waiting" />;
  }
  if (picture.kind === "channel") {
    return <BotAvatarStack avatars={picture.avatars} size={24} expression="waiting" />;
  }
  return (
    <View className="h-8 w-8 items-center justify-center rounded-[10px] bg-secondary">
      <SymbolView name="folder" size={18} tintColorClassName="accent-icon-muted" />
    </View>
  );
}

function WaitingDetailView(props: { readonly item: WaitingItem }) {
  const detail = props.item.detail;
  if (detail === null) return null;
  switch (detail.kind) {
    case "code":
      return (
        <View className="rounded-[10px] border border-border-subtle bg-md-code-bg px-2.5 py-2">
          <Text className="font-mono text-[13px] text-foreground" numberOfLines={6} selectable>
            {detail.text}
          </Text>
        </View>
      );
    case "quote":
      return (
        <View className="border-l-[3px] border-primary py-0.5 pl-2.5">
          <Text className="text-sm text-foreground" numberOfLines={6}>
            {detail.text}
          </Text>
        </View>
      );
    case "rows":
      return (
        <View className="gap-1 rounded-[10px] border border-border-subtle bg-md-code-bg px-2.5 py-2">
          {detail.rows.map(([label, value]) => (
            <Text
              key={`${label}\n${value}`}
              className="text-[13px] text-foreground"
              numberOfLines={4}
            >
              <Text className="text-foreground-muted">{label} </Text>
              {value}
            </Text>
          ))}
        </View>
      );
    case "plain":
      return <Text className="text-sm text-foreground-muted">{detail.text}</Text>;
  }
}
