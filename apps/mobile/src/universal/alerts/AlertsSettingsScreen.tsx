import { useAtomValue } from "@effect/atom-react";
import * as Notifications from "expo-notifications";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { waitingCountAtom } from "../waiting/waitingState";
import { statusLine } from "./alertsModel";
import { turnAlertsOff, turnAlertsOn } from "./alertsRuntime";
import { backgroundModule, type BackgroundState } from "./backgroundModule";

const OFF: BackgroundState = {
  enabled: false,
  startAtBoot: false,
  running: false,
  ignoringBatteryOptimizations: false,
  notificationsAllowed: false,
};

const readState = (): BackgroundState => backgroundModule?.getState() ?? OFF;

/** Settings → Alerts: tell me when a decision waits, even with the app closed. */
export function AlertsSettingsScreen() {
  const insets = useSafeAreaInsets();
  const environments = useWorkspaceEnvironments();
  const waiting = useAtomValue(waitingCountAtom);
  const [state, setState] = useState<BackgroundState>(readState);
  const [problem, setProblem] = useState("");

  // Android's battery question and notification settings are answered outside the app.
  const reread = useEffectEvent(() => setState(readState()));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the switches' state lives in Android, and the person may change it in Android's own screens while this page is open.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") reread();
    });
    return () => subscription.remove();
  }, []);

  const pcs = environments
    .filter((environment) => environment.isEnabled)
    .map((environment) => ({
      label: environment.environmentLabel,
      connected: environment.connectionState === "connected",
    }));
  const line = statusLine(pcs, waiting);

  const setKeepConnected = async (on: boolean) => {
    setProblem("");
    if (on) {
      // Android 13 and later ask before an app may show notifications; 12 doesn't.
      const permission = await Notifications.requestPermissionsAsync().catch(() => null);
      if (permission && !permission.granted) {
        setProblem("Android won't let UniversalKi show alerts. Allow notifications for it first.");
        return;
      }
      turnAlertsOn();
    } else {
      turnAlertsOff();
    }
    setState(readState());
  };

  if (backgroundModule === null) {
    return (
      <SettingsScreen title="Alerts">
        <Text className="px-5 pt-4 text-sm text-foreground-muted">
          Alerts with the app closed need UniversalKi's Android app.
        </Text>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title="Alerts">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <View className="flex-row items-center gap-3 rounded-[18px] border border-border-subtle bg-grouped-card px-4 py-3.5">
          <View
            className={
              pcs.some((pc) => pc.connected)
                ? "h-2.5 w-2.5 rounded-full bg-primary"
                : "h-2.5 w-2.5 rounded-full bg-foreground-muted"
            }
          />
          <View className="min-w-0 flex-1">
            <Text className="text-base font-t3-bold text-foreground">{line.title}</Text>
            <Text className="text-sm text-foreground-muted">
              {line.text}
              {state.enabled ? " · alerts on" : " · alerts off"}
            </Text>
          </View>
        </View>

        <SettingsSection title="Alerts with the app closed">
          <SettingsSwitchRow
            icon="bell.badge"
            label="Keep UniversalKi connected"
            subtitle="Tells you when a decision waits, even when the app is closed. A quiet notification stays while it runs."
            value={state.enabled}
            onValueChange={(on) => void setKeepConnected(on)}
          />
          <SettingsSwitchRow
            icon="power"
            label="Start when the phone starts"
            subtitle="Connects again after the phone restarts, without opening the app."
            disabled={!state.enabled}
            value={state.enabled && state.startAtBoot}
            onValueChange={(on) => {
              backgroundModule?.setStartAtBoot(on);
              setState(readState());
            }}
          />
        </SettingsSection>
        {problem ? <Text className="text-sm text-danger-foreground">{problem}</Text> : null}

        <SettingsSection title="Battery">
          <View className="flex-row items-center gap-3 rounded-[18px] border border-border-subtle bg-grouped-card px-4 py-3.5">
            <SymbolView name="battery.75" size={20} tintColorClassName="accent-icon-muted" />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base text-foreground">Let it run in the background</Text>
              <Text className="text-sm text-foreground-muted">
                {state.ignoringBatteryOptimizations
                  ? "Allowed. Android won't put UniversalKi to sleep."
                  : "Samsung puts apps to sleep to save battery. Allow UniversalKi, or alerts can stop after a while."}
              </Text>
            </View>
            {state.ignoringBatteryOptimizations ? null : (
              <Pressable
                accessibilityRole="button"
                className="rounded-full bg-primary px-4 py-2 active:opacity-70"
                onPress={() => {
                  if (!backgroundModule?.requestIgnoreBatteryOptimizations()) {
                    setProblem(
                      "Android didn't open its battery question. Allow it in Android's battery settings.",
                    );
                  }
                }}
              >
                <Text className="text-sm font-t3-bold text-primary-foreground">Allow</Text>
              </Pressable>
            )}
          </View>
        </SettingsSection>

        <Text className="text-sm text-foreground-muted">
          Alerts come only for decisions in Waiting. Finished work and problems stay quiet. The
          connection is the same one the app uses: only to your PC, never through a server.
        </Text>
      </ScrollView>
    </SettingsScreen>
  );
}
