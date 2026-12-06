import { requireNativeModule } from "expo";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";

// The phone's own 12- or 24-hour setting, read the way T3's snooze sheet reads it. Times are shown
// and picked in that form on the phone; the PC still gets 24-hour "HH:MM".
function phoneUses24HourClock(): boolean {
  if (Platform.OS !== "android") return true;
  return requireNativeModule<{ is24HourFormat(): boolean }>("T3NativeControls").is24HourFormat();
}

export function usePhoneUses24HourClock(): boolean {
  const [is24Hour, setIs24Hour] = useState(phoneUses24HourClock);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads the phone's clock setting when the app comes back to the front.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setIs24Hour(phoneUses24HourClock());
    });
    return () => subscription.remove();
  }, []);
  return is24Hour;
}
