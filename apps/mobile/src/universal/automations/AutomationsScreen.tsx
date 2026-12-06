import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { EmptyLine } from "../bots/BotsTabScreen";
import { usePhoneBots } from "../bots/useBotsData";
import { automationRows, nextRunLabel, pcTimesLabel, type AutomationRow } from "./automationsModel";
import { usePhoneUses24HourClock } from "./usePhoneClock";

export type AutomationsParams = undefined;

/** Every bot automation on every paired PC: when it runs next, and pause or resume. */
export function AutomationsScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { connectedEnvironments } = useRemoteConnections();
  const environments = connectedEnvironments.filter((environment) => environment.isEnabled);
  const single = environments.length === 1 ? environments[0] : undefined;
  const [feedback, setFeedback] = useState("");
  const openEditor = (environmentId: EnvironmentId, taskId?: string) =>
    navigation.dispatch(
      StackActions.push("BotAutomationEditor", { environmentId, ...(taskId ? { taskId } : {}) }),
    );
  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar
        title="Automations"
        onBack={() => navigation.goBack()}
        actions={
          single
            ? [
                {
                  accessibilityLabel: "New automation",
                  icon: "plus",
                  onPress: () => openEditor(single.environmentId),
                },
              ]
            : undefined
        }
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-2.5 px-3 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
      >
        {environments.length === 0 ? (
          <EmptyLine text="Pair with your PC to see its automations." />
        ) : (
          environments.map((environment) => (
            <PcAutomations
              key={environment.environmentId}
              environmentId={environment.environmentId}
              label={environment.environmentLabel}
              showNew={single === undefined}
              onEdit={(taskId) => openEditor(environment.environmentId, taskId)}
              onNew={() => openEditor(environment.environmentId)}
              onFeedback={setFeedback}
            />
          ))
        )}
        <Text accessibilityLiveRegion="polite" className="px-2 text-sm text-primary">
          {feedback}
        </Text>
      </ScrollView>
    </View>
  );
}

function PcAutomations(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly showNew: boolean;
  readonly onEdit: (taskId: string) => void;
  readonly onNew: () => void;
  readonly onFeedback: (text: string) => void;
}) {
  const now = useNowMinuteMs();
  const is24Hour = usePhoneUses24HourClock();
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const { bots } = usePhoneBots(props.environmentId);
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot automation enabled",
    reportFailure: false,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const rows = automationRows(tasks.data?.tasks ?? [], bots, is24Hour);

  const toggle = async (task: ScheduledTask) => {
    if (busy) return;
    setBusy(task.id);
    const result = await setEnabled({
      environmentId: props.environmentId,
      input: { id: task.id, enabled: !task.enabled },
    });
    setBusy(null);
    props.onFeedback(
      result._tag === "Success"
        ? `${task.title} ${task.enabled ? "paused" : "resumed"}.`
        : `Your PC didn't get that, so ${task.title} is still ${task.enabled ? "active" : "paused"}. Try again.`,
    );
  };

  return (
    <View className="gap-2.5">
      <View className="flex-row items-center gap-2 px-2 pt-1">
        <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
          {pcTimesLabel(props.label, tasks.data?.timeZone)}
        </Text>
        {props.showNew ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`New automation on ${props.label}`}
            className="rounded-full bg-primary px-4 py-2 active:opacity-70"
            onPress={props.onNew}
          >
            <Text className="text-sm font-t3-bold text-primary-foreground">New</Text>
          </Pressable>
        ) : null}
      </View>
      {tasks.error ? (
        <EmptyLine text="Couldn't read this PC's automations. It retries when the PC answers." />
      ) : !tasks.data ? (
        <EmptyLine text="Loading automations…" />
      ) : rows.length === 0 ? (
        <EmptyLine text="No automations yet. Tap + to make one." />
      ) : (
        rows.map((row) => (
          <AutomationCard
            key={row.task.id}
            row={row}
            now={now}
            is24Hour={is24Hour}
            busy={busy === row.task.id}
            onEdit={() => props.onEdit(row.task.id)}
            onToggle={() => void toggle(row.task)}
          />
        ))
      )}
    </View>
  );
}

function AutomationCard(props: {
  readonly row: AutomationRow;
  readonly now: number;
  readonly is24Hour: boolean;
  readonly busy: boolean;
  readonly onEdit: () => void;
  readonly onToggle: () => void;
}) {
  const { task } = props.row;
  const next = nextRunLabel(task, props.now, props.is24Hour);
  return (
    <View
      className={
        task.enabled
          ? "gap-1 rounded-[18px] border border-border-subtle bg-grouped-card p-3.5"
          : "gap-1 rounded-[18px] border border-border-subtle bg-grouped-card p-3.5 opacity-85"
      }
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="shrink text-base font-t3-bold text-foreground" numberOfLines={1}>
          {task.title}
        </Text>
        <Text className="text-sm text-primary">{task.enabled ? "Active" : "Paused"}</Text>
      </View>
      <Text className="text-sm text-foreground-muted">{props.row.summary}</Text>
      {props.row.webAddress ? (
        <Text className="text-sm text-foreground-muted">
          Set up on your PC. You can pause or resume it here.
        </Text>
      ) : next ? (
        <Text className="text-sm text-foreground-muted">{next}</Text>
      ) : null}
      {task.lastRunStatus === "failed" && task.lastRunError ? (
        <Text className="text-sm text-danger-foreground" numberOfLines={2}>
          Last run failed: {task.lastRunError}
        </Text>
      ) : null}
      <View className="flex-row items-center gap-2 pt-1.5">
        {props.row.webAddress ? null : (
          <CardButton
            label="Edit"
            accessibilityLabel={`Edit ${task.title}`}
            onPress={props.onEdit}
          />
        )}
        <CardButton
          label={task.enabled ? "Pause" : "Resume"}
          accessibilityLabel={`${task.enabled ? "Pause" : "Resume"} ${task.title}`}
          disabled={props.busy}
          onPress={props.onToggle}
        />
        {props.busy ? <AppActivityIndicator size="small" /> : null}
      </View>
    </View>
  );
}

function CardButton(props: {
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      className="rounded-full border border-border-subtle bg-secondary px-4 py-2 active:opacity-70 disabled:opacity-40"
      onPress={props.onPress}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
    </Pressable>
  );
}
