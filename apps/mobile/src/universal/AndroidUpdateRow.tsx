import { useRef, useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { type AndroidReleaseUpdate, checkUniversalKiAndroidUpdate } from "./releaseInfo";

type CheckStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "up-to-date" }
  | { readonly kind: "available"; readonly update: AndroidReleaseUpdate }
  | { readonly kind: "error"; readonly message: string };

/**
 * On-demand Android update checker for UniversalKi GitHub Releases (`android-v*`).
 * Never contacts the network automatically — only when the user taps the row.
 */
export function AndroidUpdateRow(props: { readonly currentVersion: string }) {
  const [status, setStatus] = useState<CheckStatus>({ kind: "idle" });
  const inFlightRef = useRef(false);

  async function handlePress() {
    if (status.kind === "available") {
      const targetUrl = status.update.downloadUrl;
      await Linking.openURL(targetUrl).catch(() => {
        Dialog.alert("Could not open download link", status.update.releasePageUrl);
      });
      return;
    }

    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStatus({ kind: "checking" });
    const result = await checkUniversalKiAndroidUpdate(props.currentVersion);
    inFlightRef.current = false;

    if (result.status === "available") {
      setStatus({ kind: "available", update: result.update });
      Dialog.alert(
        `UniversalKi ${result.update.version} available`,
        "Your settings and paired PCs stay intact when you install the signed APK update.",
        [
          { text: "Later", style: "cancel" },
          {
            text: "Download APK",
            onPress: () => {
              void Linking.openURL(result.update.downloadUrl);
            },
          },
        ],
      );
      return;
    }

    if (result.status === "up-to-date") {
      setStatus({ kind: "up-to-date" });
      return;
    }

    setStatus({ kind: "error", message: result.message });
    Dialog.alert("Update check failed", result.message);
  }

  const label =
    status.kind === "available"
      ? `Download UniversalKi ${status.update.version}`
      : "Check for updates";

  const detail =
    status.kind === "checking"
      ? "Checking…"
      : status.kind === "up-to-date"
        ? "Up to date"
        : status.kind === "available"
          ? "Tap to download APK"
          : status.kind === "error"
            ? "Tap to retry"
            : null;

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={status.kind === "checking"}
      onPress={() => void handlePress()}
      className="active:opacity-70"
    >
      <View className="flex-row items-center gap-4 p-4">
        <SymbolView
          name="arrow.down.circle"
          size={22}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="regular"
        />
        <Text className="flex-1 text-lg text-foreground">{label}</Text>
        {detail ? <Text className="text-sm text-foreground-muted">{detail}</Text> : null}
      </View>
    </Pressable>
  );
}
