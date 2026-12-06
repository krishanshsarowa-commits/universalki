import { Image, StyleSheet, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { isUniversalKiBuild } from "./universalBuild";

// Made by evidence/android-bucket2/make_phone_assets.py: Orange Galaxy's sky as dots at 3x,
// the home version bright at the top, the reading version under a darker veil.
const SKY = {
  home: require("../../assets/universalki/galaxy-home.webp"),
  reading: require("../../assets/universalki/galaxy-reading.webp"),
} as const;

/** Orange Galaxy's still sky behind a screen's content. Nothing under any other theme. */
export function GalaxyBackdrop(props: { readonly kind: "home" | "reading" }) {
  const { themeId } = useAppearancePreferences();
  if (themeId !== "orange-galaxy") return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Wider than tall phones' share of the picture: cover, kept to the top like the PC's sky. */}
      <Image
        source={SKY[props.kind]}
        style={{ width: "100%", height: "100%" }}
        resizeMode="cover"
        accessible={false}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

/** The dotted UKI and its line at the top of Home, in UniversalKi's build. */
export function UniversalKiHomeHero() {
  if (!isUniversalKiBuild) return null;
  return (
    <View
      className="items-center pb-5 pt-4"
      accessibilityRole="header"
      accessibilityLabel="UniversalKi, Build from your phone"
    >
      <Image
        source={require("../../assets/universalki/uki-wordmark.png")}
        accessibilityIgnoresInvertColors
        resizeMode="contain"
        style={{ width: 178, height: 78 }}
      />
      <View className="mt-3 rounded-full border border-border bg-sheet px-3 py-1">
        <Text className="font-t3-medium text-sm text-foreground">Build, from your phone</Text>
      </View>
    </View>
  );
}
