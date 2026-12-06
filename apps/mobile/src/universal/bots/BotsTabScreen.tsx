import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { use, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { StatusPill } from "../../components/StatusPill";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AndroidHomeFabLayout } from "../../features/home/AndroidHomeFab";
import { useFabScroll } from "../../features/home/FabScrollContext";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { automationCounts, automationRows } from "../automations/automationsModel";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { BotAvatar, BotAvatarStack } from "./BotAvatar";
import { botsTabRows, formatSince, type BotActivity, type BotsTabRow } from "./botsModel";
import { usePhoneBotPreviews, usePhoneBots, usePhoneChannels } from "./useBotsData";

const WAITING_TONE = {
  label: "Waiting for you",
  pillClassName: "bg-update",
  textClassName: "text-update-foreground",
} as const;

/** The Bots tab: every bot and channel on your PCs, newest first. */
export function BotsTabScreen(props: { readonly workspace?: boolean }) {
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const navigation = useNavigation();
  const [query, setQuery] = useState("");
  const { connectedEnvironments } = useRemoteConnections();
  const environments = connectedEnvironments.filter((environment) => environment.isEnabled);
  const firstEnvironment = environments[0] ?? null;
  // The New bot form asks which PC when more than one is paired.
  const openNewBot = () => {
    if (!firstEnvironment) return;
    navigation.dispatch(
      StackActions.push("BotEditor", { environmentId: firstEnvironment.environmentId }),
    );
  };
  // On Android phones the tab's top bar has no room for actions, so New bot is the same floating
  // button Threads uses for New thread. Elsewhere it stays a + in the bar.
  return (
    <AndroidHomeFabLayout
      onStartNewTask={openNewBot}
      label="New bot"
      icon="plus"
      disabled={!firstEnvironment}
    >
      <SettingsScreen
        title="Bots"
        workspaceRoot={props.workspace}
        actions={
          firstEnvironment && Platform.OS !== "android"
            ? [{ accessibilityLabel: "New bot", icon: "plus", onPress: openNewBot }]
            : undefined
        }
        search={{
          value: query,
          onChangeText: setQuery,
          placeholder: "Search bots and channels",
        }}
      >
        {headerOnly ? null : <BotsTabList environments={environments} query={query} />}
      </SettingsScreen>
    </AndroidHomeFabLayout>
  );
}

function BotsTabList(props: {
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
  }>;
  readonly query: string;
}) {
  const insets = useSafeAreaInsets();
  // Shrinks the floating New bot button while scrolling down, as on Threads.
  const onFabScroll = useFabScroll();
  const { environments } = props;
  return (
    <View className="flex-1">
      <GalaxyBackdrop kind="reading" />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-2 px-3 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 90 }}
        onScroll={onFabScroll}
        scrollEventThrottle={16}
      >
        {environments.length === 0 ? (
          <EmptyLine text="Pair with your PC to see its bots." />
        ) : (
          environments.map((environment) => (
            <EnvironmentBots
              key={environment.environmentId}
              environmentId={environment.environmentId}
              label={environments.length > 1 ? environment.environmentLabel : null}
              query={props.query}
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function EnvironmentBots(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
  readonly query: string;
}) {
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const { bots, loaded, failed } = usePhoneBots(props.environmentId);
  const previews = usePhoneBotPreviews(props.environmentId);
  const { channels } = usePhoneChannels(props.environmentId);
  const threads = useThreadShells();
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const automations = automationRows(tasks.data?.tasks ?? [], bots);
  const rows = botsTabRows({
    environmentId: props.environmentId,
    bots,
    threads,
    previews,
    channels,
    query: props.query,
  });
  const open = (row: BotsTabRow) =>
    navigation.dispatch(
      row.kind === "bot"
        ? StackActions.push("Bot", { environmentId: row.environmentId, botId: row.id })
        : StackActions.push("BotChannel", {
            environmentId: row.environmentId,
            channelId: row.id,
          }),
    );
  return (
    <View className="gap-2">
      {props.label ? (
        <Text className="px-2 pt-2 text-xs font-t3-bold tracking-[1.2px] text-foreground-muted uppercase">
          {props.label}
        </Text>
      ) : null}
      {/* UniversalKi Bucket 7: when the bots run, from the PC's own schedule. */}
      {loaded && !failed && !props.query ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Automations, ${tasks.data ? automationCounts(automations) : "loading"}`}
          className="flex-row items-center gap-3 rounded-[20px] border border-border-subtle bg-grouped-card p-3 active:opacity-70"
          onPress={() => navigation.dispatch(StackActions.push("BotAutomations"))}
        >
          <View className="h-11 w-11 items-center justify-center rounded-full bg-secondary">
            <SymbolView name="clock" size={20} tintColorClassName="accent-primary" />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-base font-t3-medium text-foreground">Automations</Text>
            <Text className="text-sm text-foreground-muted">
              {tasks.data ? automationCounts(automations) : "Loading…"}
            </Text>
          </View>
          <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
        </Pressable>
      ) : null}
      {failed ? (
        <EmptyLine text="Couldn't load bots from this PC. It retries when the PC answers." />
      ) : !loaded ? (
        <EmptyLine text="Loading bots…" />
      ) : rows.length === 0 ? (
        <EmptyLine
          text={
            props.query ? "No bots or channels match." : "No bots yet. Tap New bot to make one."
          }
        />
      ) : (
        rows.map((row) => <BotsRow key={row.key} row={row} now={now} onPress={() => open(row)} />)
      )}
    </View>
  );
}

function BotsRow(props: {
  readonly row: BotsTabRow;
  readonly now: number;
  readonly onPress: () => void;
}) {
  const { row } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.kind === "channel" ? "Channel" : "Bot"} ${row.name}`}
      className="flex-row gap-3 rounded-[20px] border border-border-subtle bg-grouped-card p-3 active:opacity-70"
      onPress={props.onPress}
    >
      <View className="justify-center">
        {row.kind === "channel" ? (
          <BotAvatarStack
            avatars={row.avatars}
            size={28}
            {...(row.expression ? { expression: row.expression } : {})}
          />
        ) : row.avatars[0] ? (
          <BotAvatar
            avatar={row.avatars[0]}
            size={44}
            {...(row.expression ? { expression: row.expression } : {})}
          />
        ) : null}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-baseline justify-between gap-2">
          <Text className="shrink text-base font-t3-medium text-foreground" numberOfLines={1}>
            {row.name}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {formatSince(row.lastActive, props.now)}
          </Text>
        </View>
        <ActivityLine activity={row.activity} text={row.text} />
        {row.kind === "channel" ? (
          <Text className="text-xs text-foreground-muted">
            Channel · {row.memberCount ?? row.avatars.length} bots
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function ActivityLine(props: { readonly activity: BotActivity; readonly text: string }) {
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-1.5">
        {props.activity === "working" ? <AppActivityIndicator size="small" /> : null}
        <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
          {props.activity === "working" ? `Working · ${props.text}` : props.text}
        </Text>
      </View>
      {props.activity === "waiting" ? (
        <View className="flex-row">
          <StatusPill {...WAITING_TONE} size="compact" />
        </View>
      ) : null}
    </View>
  );
}

export function EmptyLine(props: { readonly text: string }) {
  return <Text className="px-3 py-4 text-sm text-foreground-muted">{props.text}</Text>;
}
