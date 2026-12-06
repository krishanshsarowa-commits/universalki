/**
 * The build variant from the app config. Read lazily: expo-constants loads Expo's native-module
 * core, which needs React Native's runtime, and T3's screen tests run without it. There the
 * lookup fails and the screens keep T3's behaviour; in the app it always succeeds.
 */
function readAppVariant(): unknown {
  try {
    return require("expo-constants").default.expoConfig?.extra?.appVariant;
  } catch {
    return undefined;
  }
}

/** True in UniversalKi's own build (APP_VARIANT=universalki); T3's own variants keep T3's behaviour. */
export const isUniversalKiBuild = readAppVariant() === "universalki";

/** The app's name where T3's screens say "T3 Code": this app, and the app on your computer. */
export const APP_NAME = isUniversalKiBuild ? "UniversalKi" : "T3 Code";

/** UniversalKi starts on Orange Galaxy, always dark, until you pick something else. */
export const UNIVERSALKI_INITIAL_APPEARANCE = {
  themeId: "orange-galaxy",
  lightThemeId: "orange-galaxy",
  darkThemeId: "orange-galaxy",
  themeMode: "dark",
} as const;

/** Fills in UniversalKi's starting look for anything not yet saved; saved choices always win. */
export function withUniversalKiAppearanceDefaults<T extends object>(
  stored: T | null | undefined,
): T | null | undefined {
  if (!isUniversalKiBuild) return stored;
  return { ...UNIVERSALKI_INITIAL_APPEARANCE, ...stored } as T;
}

/** UniversalKi's words for T3's "environments": the PCs this phone is paired with. */
export const PCS_TITLE = isUniversalKiBuild ? "Your PCs" : "Environments";
/** The action that pairs a PC; T3's own variants keep "Add environment". */
export const PAIR_PC_LABEL = isUniversalKiBuild ? "Pair with your PC" : "Add environment";
/** The same, as a screen title (T3 capitalises it there). */
export const PAIR_PC_TITLE = isUniversalKiBuild ? "Pair with your PC" : "Add Environment";
