import { useState } from "react";
import { useTheme } from "../hooks/useTheme";
import { useThemeMotion } from "./themePreferences";
import { useDataSaving, useMediaPreference, usePageVisible } from "./useMediaPreference";
const media = {
  "uni-style-1": { poster: "/themes/scenic-poster.webp", video: "/themes/scenic.mp4" },
  "uni-style-2": {
    poster: "/themes/architectural-poster.webp",
    video: "/themes/architectural.mp4",
  },
};
export function ThemeBackdrop() {
  const { theme } = useTheme();
  const [motion] = useThemeMotion();
  const reduced = useMediaPreference("(prefers-reduced-motion: reduce)");
  const visible = usePageVisible();
  const saveData = useDataSaving();
  const [failed, setFailed] = useState("");
  const background = theme === "uni-style-1" || theme === "uni-style-2" ? media[theme] : null;
  if (!background) return null;
  const play = motion && !reduced && visible && !saveData && failed !== background.video;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden bg-cover bg-center"
      style={{ backgroundImage: `url(${background.poster})` }}
    >
      {play ? (
        <video
          key={background.video}
          data-theme-video
          src={background.video}
          poster={background.poster}
          autoPlay
          loop
          muted
          playsInline
          preload="none"
          tabIndex={-1}
          disablePictureInPicture
          className="size-full object-cover"
          onError={() => setFailed(background.video)}
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-b from-background/55 via-background/80 to-background" />
    </div>
  );
}
