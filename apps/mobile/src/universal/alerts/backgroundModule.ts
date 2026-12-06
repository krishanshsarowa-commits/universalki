import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import { isUniversalKiBuild } from "../universalBuild";

// UniversalKi's own native module (modules/universalki-background): the switches, the service that
// keeps the app's connection running with the app closed, and the alerts. Android only.

export interface BackgroundState {
  readonly enabled: boolean;
  readonly startAtBoot: boolean;
  readonly running: boolean;
  readonly ignoringBatteryOptimizations: boolean;
  readonly notificationsAllowed: boolean;
}

export interface NativeAlertButton {
  readonly id: string;
  readonly label: string;
  readonly needsUnlock: boolean;
}

interface AlertAction {
  readonly key: string;
  readonly action: string;
}

interface UniversalKiBackgroundNative {
  getState(): BackgroundState;
  setEnabled(enabled: boolean): void;
  setStartAtBoot(enabled: boolean): void;
  requestIgnoreBatteryOptimizations(): boolean;
  updateStatus(title: string, text: string): void;
  showAlert(
    key: string,
    title: string,
    text: string,
    sub: string | null,
    buttons: ReadonlyArray<NativeAlertButton>,
    link: string | null,
    at: number,
  ): void;
  showDone(key: string, title: string, text: string): void;
  cancelAlert(key: string): void;
  takePendingActions(): ReadonlyArray<AlertAction>;
  addListener(event: "onAlertAction", listener: (event: AlertAction) => void): { remove(): void };
}

/** Null outside UniversalKi's Android build, or in an app built before the module existed. */
export const backgroundModule: UniversalKiBackgroundNative | null =
  Platform.OS === "android" && isUniversalKiBuild
    ? requireOptionalNativeModule<UniversalKiBackgroundNative>("UniversalKiBackground")
    : null;

/** The headless task the native service runs, named the same on both sides. */
export const STAY_CONNECTED_TASK = "UniversalKiStayConnected";

/** The app's own link scheme, for opening a conversation from an alert. */
export function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "universalki";
}
