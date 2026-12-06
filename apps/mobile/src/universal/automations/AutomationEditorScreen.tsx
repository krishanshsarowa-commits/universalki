import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { EmptyLine } from "../bots/BotsTabScreen";
import { usePhoneBots } from "../bots/useBotsData";
import {
  automationDraftFromTask,
  automationDraftProblem,
  automationSaveInput,
  automationTargets,
  clockLabel,
  emptyAutomationDraft,
  pcTimesLabel,
  permissionNote,
  saveFailureText,
  timeOfDayLabel,
  WEEKDAY_FULL_NAMES,
  WEEKDAY_NAMES,
  type AutomationDraft,
} from "./automationsModel";
import { universalBotSaveAutomation } from "./automationsState";
import { usePhoneUses24HourClock } from "./usePhoneClock";

export type AutomationEditorParams = {
  readonly environmentId: EnvironmentId;
  /** Set when editing; absent for a new automation. */
  readonly taskId?: string;
};

const pad = (value: number) => String(value).padStart(2, "0");
const timeOfDayDate = (timeOfDay: string) => {
  const [hours, minutes] = timeOfDay.split(":").map(Number);
  const date = new Date();
  date.setHours(hours ?? 9, minutes ?? 0, 0, 0);
  return date;
};
const tomorrowAtNine = () => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.toISOString();
};
const dateWords = (date: Date) =>
  `${WEEKDAY_NAMES[date.getDay()]} ${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
/** What the PC stores: 24-hour "HH:MM", whatever the phone's own clock shows. */
const pcTimeOfDay = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

/**
 * A bot's automation, made or changed from the phone, saved on the PC. An automation stays with its
 * bot; one started by a web address is set up on the PC. A save that doesn't reach the PC keeps the
 * draft, and trying again reuses its request, so it can't make a second copy.
 */
export function AutomationEditorScreen({ route }: StaticScreenProps<AutomationEditorParams>) {
  const { environmentId, taskId } = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { connectedEnvironments } = useRemoteConnections();
  const pcLabel =
    connectedEnvironments.find((environment) => environment.environmentId === environmentId)
      ?.environmentLabel ?? "Your PC";
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const { bots, loaded } = usePhoneBots(environmentId);
  const save = useAtomCommand(universalBotSaveAutomation, { reportFailure: false });
  const [requestId] = useState(uuidv4);
  const [edited, setEdited] = useState<AutomationDraft | null>(null);
  const [problem, setProblem] = useState("");
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<"time" | "run-date" | "run-time" | null>(null);
  const is24Hour = usePhoneUses24HourClock();

  const saved = taskId ? (tasks.data?.tasks.find((task) => task.id === taskId) ?? null) : null;
  const initial = taskId
    ? saved
      ? automationDraftFromTask(saved, botIdOfProject(saved.projectId) ?? "")
      : null
    : emptyAutomationDraft(bots[0]?.id ?? "");
  // The draft is the person's once they change anything, so live updates never undo an edit.
  const draft = edited ?? initial;
  const bot = draft ? (bots.find((candidate) => candidate.id === draft.botId) ?? null) : null;

  const body = (() => {
    if (taskId && !tasks.data) return <EmptyLine text="Loading…" />;
    if (taskId && !saved) return <EmptyLine text="This automation is no longer on your PC." />;
    if (taskId && saved && !draft) {
      return <EmptyLine text="This one starts from a web address, so it's changed on your PC." />;
    }
    if (!taskId && loaded && bots.length === 0) {
      return <EmptyLine text="Make a bot on your PC first, then give it an automation here." />;
    }
    return null;
  })();
  if (body !== null || draft === null) {
    return (
      <Frame title={taskId ? "Edit automation" : "New automation"} subtitle={pcLabel}>
        {body ?? <EmptyLine text="Loading…" />}
      </Frame>
    );
  }

  const update = (patch: Partial<AutomationDraft>) => {
    setEdited({ ...draft, ...patch });
    setProblem("");
  };
  const submit = async () => {
    if (busy) return;
    const local = automationDraftProblem(draft);
    if (local) {
      setProblem(local);
      return;
    }
    setBusy(true);
    setProblem("");
    const result = await save({
      environmentId,
      input: automationSaveInput(draft, saved, requestId),
    });
    setBusy(false);
    if (result._tag === "Success") {
      navigation.goBack();
      return;
    }
    const text = saveFailureText(squashAtomCommandFailure(result));
    setLost(!text.startsWith("Your PC says"));
    setProblem(text);
  };

  const runAt = draft.runAt ? new Date(draft.runAt) : null;
  return (
    <Frame
      title={taskId ? "Edit automation" : "New automation"}
      subtitle={pcTimesLabel(pcLabel, tasks.data?.timeZone)}
    >
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
          keyboardShouldPersistTaps="handled"
        >
          {problem ? (
            <View
              accessibilityLiveRegion="assertive"
              className="rounded-[12px] border border-danger-border bg-danger px-3.5 py-3"
            >
              <Text className="text-sm text-danger-foreground">{problem}</Text>
            </View>
          ) : null}

          <Section title="Bot">
            {saved ? (
              <>
                <Text className="text-base text-foreground">{bot?.name ?? "A removed bot"}</Text>
                <Text className="text-sm text-foreground-muted">
                  An automation stays with its bot. To use another bot, make a new one.
                </Text>
              </>
            ) : (
              bots.map((candidate) => (
                <Choice
                  key={candidate.id}
                  label={candidate.name}
                  selected={draft.botId === candidate.id}
                  onPress={() => update({ botId: candidate.id })}
                />
              ))
            )}
          </Section>

          <Section title="Name">
            <AppTextInput
              accessibilityLabel="Name"
              placeholder="Morning news"
              value={draft.title}
              onChangeText={(title) => update({ title })}
            />
          </Section>

          <Section title="What should it do?">
            <AppTextInput
              accessibilityLabel="What should it do?"
              placeholder="Find today's main news and give me five short points."
              className="min-h-24"
              multiline
              textAlignVertical="top"
              value={draft.prompt}
              onChangeText={(prompt) => update({ prompt })}
            />
          </Section>

          <Section title="When">
            <Choice
              label="At a time of day"
              selected={draft.when === "daily"}
              onPress={() => update({ when: "daily" })}
            />
            <Choice
              label="Every so often"
              selected={draft.when === "interval"}
              onPress={() => update({ when: "interval" })}
            />
            <Choice
              label="Once"
              selected={draft.when === "once"}
              onPress={() => update({ when: "once", runAt: draft.runAt || tomorrowAtNine() })}
            />
            <Text className="text-sm text-foreground-muted">
              Automations started by a web address are set up on your PC.
            </Text>
          </Section>

          {draft.when === "daily" ? (
            <Section title="Time and days">
              <PickerRow
                label="Time"
                value={timeOfDayLabel(draft.timeOfDay, is24Hour)}
                onPress={() => setPicker(picker === "time" ? null : "time")}
              />
              {picker === "time" ? (
                <DateTimePicker
                  value={timeOfDayDate(draft.timeOfDay)}
                  mode="time"
                  is24Hour={is24Hour}
                  display={Platform.OS === "ios" ? "spinner" : "default"}
                  onDismiss={() => setPicker(null)}
                  onValueChange={(_, selected) => {
                    if (Platform.OS === "android") setPicker(null);
                    update({ timeOfDay: pcTimeOfDay(selected) });
                  }}
                />
              ) : null}
              <View accessibilityRole="none" className="flex-row gap-1 pt-1">
                {WEEKDAY_NAMES.map((name, day) => {
                  const on = draft.weekdays.includes(day);
                  return (
                    <Pressable
                      key={name}
                      accessibilityRole="checkbox"
                      accessibilityLabel={WEEKDAY_FULL_NAMES[day]}
                      accessibilityState={{ checked: on }}
                      className={
                        on
                          ? "min-h-11 flex-1 items-center justify-center rounded-[10px] bg-primary"
                          : "min-h-11 flex-1 items-center justify-center rounded-[10px] border border-border-subtle bg-grouped-card"
                      }
                      onPress={() =>
                        update({
                          weekdays: on
                            ? draft.weekdays.filter((entry) => entry !== day)
                            : [...draft.weekdays, day].sort((a, b) => a - b),
                        })
                      }
                    >
                      <Text
                        className={
                          on
                            ? "text-xs font-t3-bold text-primary-foreground"
                            : "text-xs text-foreground"
                        }
                      >
                        {name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Section>
          ) : null}

          {draft.when === "interval" ? (
            <Section title="Every">
              <AppTextInput
                accessibilityLabel="How often"
                keyboardType="number-pad"
                value={draft.every}
                onChangeText={(every) => update({ every })}
              />
              <View className="flex-row gap-2">
                {(["minutes", "hours"] as const).map((unit) => (
                  <View key={unit} className="flex-1">
                    <Choice
                      label={unit}
                      selected={draft.everyUnit === unit}
                      onPress={() => update({ everyUnit: unit })}
                    />
                  </View>
                ))}
              </View>
            </Section>
          ) : null}

          {draft.when === "once" && runAt ? (
            <Section title="Date and time">
              {(["run-date", "run-time"] as const).map((field) => (
                <View key={field}>
                  <PickerRow
                    label={field === "run-date" ? "Date" : "Time"}
                    value={
                      field === "run-date"
                        ? dateWords(runAt)
                        : clockLabel(runAt.getHours(), runAt.getMinutes(), is24Hour)
                    }
                    onPress={() => setPicker(picker === field ? null : field)}
                  />
                  {picker === field ? (
                    <DateTimePicker
                      value={runAt}
                      mode={field === "run-date" ? "date" : "time"}
                      is24Hour={is24Hour}
                      display={Platform.OS === "ios" ? "spinner" : "default"}
                      onDismiss={() => setPicker(null)}
                      onValueChange={(_, selected) => {
                        if (Platform.OS === "android") setPicker(null);
                        update({ runAt: selected.toISOString() });
                      }}
                    />
                  ) : null}
                </View>
              ))}
            </Section>
          ) : null}

          <Section title="Where it posts">
            {automationTargets(bot?.name ?? "The bot", saved?.threadId != null).map((target) => (
              <Choice
                key={target.id}
                label={target.label}
                selected={draft.target === target.id}
                onPress={() => update({ target: target.id })}
              />
            ))}
          </Section>

          {bot ? <Note text={permissionNote(bot)} /> : null}
          {saved && !saved.enabled ? (
            <Note text="It's paused. Saving keeps it paused; resume it from the list." />
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={busy}
            className="min-h-12 flex-row items-center justify-center gap-2 rounded-[16px] bg-primary px-4 py-3.5 active:opacity-70 disabled:opacity-50"
            onPress={() => void submit()}
          >
            {busy ? <AppActivityIndicator size="small" /> : null}
            <Text className="text-base font-t3-bold text-primary-foreground">
              {lost ? "Try again" : "Save automation"}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Frame>
  );
}

function Frame(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar title={props.title} subtitle={props.subtitle} onBack={() => navigation.goBack()} />
      {props.children}
    </View>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="px-1 text-sm font-t3-bold text-foreground">{props.title}</Text>
      {props.children}
    </View>
  );
}

function Choice(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected }}
      accessibilityLabel={props.label}
      className="min-h-11 flex-row items-center gap-3 rounded-[12px] border border-border-subtle bg-grouped-card px-3.5 py-2.5 active:opacity-70"
      onPress={props.onPress}
    >
      <View
        className={
          props.selected
            ? "h-5 w-5 items-center justify-center rounded-full border-2 border-primary"
            : "h-5 w-5 rounded-full border-2 border-border-subtle"
        }
      >
        {props.selected ? <View className="h-2.5 w-2.5 rounded-full bg-primary" /> : null}
      </View>
      <Text className="shrink text-base text-foreground">{props.label}</Text>
    </Pressable>
  );
}

function PickerRow(props: {
  readonly label: string;
  readonly value: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label}, ${props.value}`}
      className="min-h-11 flex-row items-center gap-3 rounded-[12px] border border-border-subtle bg-grouped-card px-3.5 py-2.5 active:opacity-70"
      onPress={props.onPress}
    >
      <Text className="text-base text-foreground">{props.label}</Text>
      <Text className="min-w-0 flex-1 text-right text-base text-foreground-muted">
        {props.value}
      </Text>
    </Pressable>
  );
}

function Note(props: { readonly text: string }) {
  return (
    <View className="border-l-[3px] border-primary py-0.5 pl-2.5">
      <Text className="text-sm text-foreground">{props.text}</Text>
    </View>
  );
}
