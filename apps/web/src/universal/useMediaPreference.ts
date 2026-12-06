import { useSyncExternalStore } from "react";

export function useMediaPreference(query: string): boolean {
  const subscribe = (onChange: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  };
  const getSnapshot = () => window.matchMedia(query).matches;
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

type DataSavingConnection = EventTarget & { saveData?: boolean };
function connection(): DataSavingConnection | undefined {
  return (navigator as Navigator & { connection?: DataSavingConnection }).connection;
}
function subscribeDataSaving(onChange: () => void) {
  const network = connection();
  network?.addEventListener("change", onChange);
  return () => network?.removeEventListener("change", onChange);
}
export function useDataSaving(): boolean {
  return useSyncExternalStore(
    subscribeDataSaving,
    () => connection()?.saveData === true,
    () => false,
  );
}

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
export function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );
}
