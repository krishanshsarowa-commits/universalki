/**
 * Orange Galaxy, UniversalKi's dark-only default: an orange sky of dots behind glass panels.
 * Theme CSS may not load files, so the sky travels as a data: link. Method after Nyx (MIT).
 * Every rule is scoped to this theme's id.
 */
import type { ThemeColors } from "../themePalettes.ts";
import { ORANGE_GALAXY_SKY_DATA_URL } from "./orangeGalaxySky.ts";

export const ORANGE_GALAXY_THEME_ID = "orange-galaxy";

/** Changes to T3 Code's dark colours: warm, translucent panels over the sky, and an orange accent. */
export const ORANGE_GALAXY_COLORS: Partial<ThemeColors> = {
  // Solid here, for the splash, the window colour and contrast checks; the CSS makes them see-through.
  canvas: "#050302",
  chrome: "#050302",
  toolbar: "#050302",
  toolbarForeground: "#f4eae0",
  toolbarBorder: "#ffb47814",
  toolbarControl: "#ffaa6410",
  toolbarControlForeground: "#f4eae0",
  toolbarControlHover: "#ffaa6424",
  surface: "#140c07b8",
  surfaceRaised: "#1c1109c4",
  surfaceOverlay: "#120a06e6",
  text: "#f7efe6",
  textMuted: "#c9b6a3",
  border: "#ffb4781f",
  input: "#ffb4782e",
  focus: "#f59a10",
  accent: "#f08010",
  accentForeground: "#1a0d03",
  accentSurface: "#f080102b",
  accentSurfaceForeground: "#ffd9b0",
  secondary: "#ffaa641a",
  secondaryForeground: "#f7efe6",
  muted: "#ffd9b814",
  mutedForeground: "#d2bfad",
  placeholder: "#a8937f",
  secondaryLabel: "#c2ae9b",
  iconMuted: "#ad9884",
  messageSurface: "#5a2c0d99",
  messageForeground: "#fbf3ea",
  messageAction: "#f07a12",
  messageActionForeground: "#1a0b02",
  messageActionHover: "#f58c26",
  codeBackground: "#080503d9",
  codeForeground: "#f3e6d8",
  sidebar: "#0a0604c4",
  sidebarForeground: "#f2e7dc",
  sidebarMutedForeground: "#cfbca9",
  sidebarControlSurface: "#ffaa640f",
  sidebarRowHover: "#ffaa6414",
  sidebarRowActive: "#ff96461f",
  sidebarRowSelected: "#f0801029",
  sidebarBorder: "#ffb47814",
  update: "#f59a10",
  updateForeground: "#ffd9b0",
  updateSurface: "#2a1708",
  terminalBackground: "#070403",
  terminalForeground: "#f3e6d8",
  terminalCursor: "#f59a10",
  terminalSelection: "#5a2a0c",
  terminalScrollbar: "#2a1a10",
  terminalScrollbarHover: "#4a2c16",
};

const SCOPE = `html[data-theme-id="${ORANGE_GALAXY_THEME_ID}"]`;

/** Panels that float over the sky as warm glass: dialogs, sheets, menus and popovers. */
const GLASS_POPUPS = [
  "dialog-popup",
  "alert-dialog-popup",
  "command-dialog-popup",
  "sheet-popup",
  "menu-popup",
  "popover-popup",
  "select-popup",
  "combobox-popup",
  "autocomplete-popup",
]
  .map((slot) => `${SCOPE} [data-slot="${slot}"]`)
  .join(",\n");

const BACKDROPS = [
  "dialog-backdrop",
  "alert-dialog-backdrop",
  "command-dialog-backdrop",
  "sheet-backdrop",
]
  .map((slot) => `${SCOPE} [data-slot="${slot}"]`)
  .join(",\n");

/** UniversalKi's own message boxes, and T3 Code's. */
const COMPOSERS = `${SCOPE} [data-uki-composer],\n${SCOPE} [data-slot="composer-host"]`;

/** UKI in square pixels, 7 tall, for Build home's heading. */
const PIXEL_GLYPHS: Record<string, readonly string[]> = {
  U: ["11..11", "11..11", "11..11", "11..11", "11..11", "111111", ".1111."],
  K: ["11..11", "11.11.", "1111..", "111...", "1111..", "11.11.", "11..11"],
  I: ["11", "11", "11", "11", "11", "11", "11"],
};

/**
 * The pixel UKI as an SVG data: link. Each pixel is 2 x 2 dots like the sky's, lit by an amber to
 * orange fade through a mask. Single quotes and escaped #, so it sits inside url("...") in theme CSS.
 */
export function pixelWordmarkSvg(): string {
  const cell = 10;
  const cells: string[] = [];
  let column = 0;
  for (const letter of "UKI") {
    const rows = PIXEL_GLYPHS[letter]!;
    rows.forEach((row, y) =>
      [...row].forEach((on, x) => {
        if (on === "1")
          cells.push(
            `<rect x='${(column + x) * cell}' y='${y * cell}' width='${cell}' height='${cell}'/>`,
          );
      }),
    );
    column += rows[0]!.length + 1;
  }
  const width = (column - 1) * cell;
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${7 * cell}' viewBox='0 0 ${width} ${7 * cell}'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#ffcf6e'/>` +
    `<stop offset='0.55' stop-color='#ff9a1f'/><stop offset='1' stop-color='#e46c10'/></linearGradient>` +
    `<pattern id='p' width='5' height='5' patternUnits='userSpaceOnUse'><rect width='4' height='4' fill='white'/></pattern>` +
    `<mask id='m'><g fill='url(#p)'>${cells.join("")}</g></mask></defs>` +
    `<rect width='${width}' height='${7 * cell}' fill='url(#g)' mask='url(#m)'/></svg>`;
  return `data:image/svg+xml,${svg.replaceAll("#", "%23").replaceAll("<", "%3C").replaceAll(">", "%3E")}`;
}

/** Build's new-thread page in Orange Galaxy, marked by the dashboard; and while its panel shows. */
const BUILD_HOME = `${SCOPE} [data-chat-composer-overlay]:has([data-uki-build-home])`;
const BUILD_PANEL = `${SCOPE} [data-chat-composer-overlay]:has([data-uki-build-panel])`;

/** Conversations, channels, the Inbox and other working pages, and Build's welcome page. */
const READING = [
  `${SCOPE} [data-chat-canvas]:has(.messages-timeline-scroll)`,
  `${SCOPE} [data-chat-column]:has(.messages-timeline-scroll) [data-chat-header]`,
  `${SCOPE} [data-uki-reading]`,
  `${SCOPE} [data-workspace-area="home"][aria-label="Welcome"]`,
].join(",\n");

/** The send button of either kind of message box, whatever its label says (send, steer, queue). */
const SEND_BUTTONS = [
  `${SCOPE} [data-uki-composer] button[type="submit"]:not(:disabled)`,
  `${SCOPE} [data-chat-composer-form] button[type="submit"]:not(:disabled)`,
].join(",\n");

/**
 * The canvas, chrome and toolbar turn see-through over the app's inline colours so the sky shows,
 * so popups and backdrops that T3 Code backs with the canvas colour get their own warm colour.
 */
export const ORANGE_GALAXY_CSS = `
${SCOPE} {
  --app-theme-canvas: transparent !important;
  --app-theme-chrome: transparent !important;
  --app-theme-toolbar: transparent !important;
  color-scheme: dark;
  --og-grid: linear-gradient(90deg, #000 1px, transparent 1px), linear-gradient(0deg, #000 1px, transparent 1px);
  --og-art-width: max(1920px, 100vw, calc(100dvh * 16 / 9));
  --og-dot: calc(var(--og-art-width) / 480);
  --og-glass: blur(18px) saturate(1.25);
  --og-sheen: inset 0 1px 0 #ffffff12, inset 0 -14px 24px -18px #f0801066;
  --og-halo: 0 0 2px #050302, 0 0 10px #050302d9;
  background: #050302;
}
${SCOPE} body {
  background: #050302;
}

/* The sky, behind the whole window. */
${SCOPE} [data-slot="sidebar-wrapper"] {
  background: #050302;
  isolation: isolate;
}
${SCOPE} [data-slot="sidebar-wrapper"]::before {
  content: "";
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background-color: #050302;
  background-image: var(--og-grid), url("${ORANGE_GALAXY_SKY_DATA_URL}");
  background-size: var(--og-dot) var(--og-dot), var(--og-dot) var(--og-dot), var(--og-art-width) auto;
  background-position: center top;
  background-repeat: repeat, repeat, no-repeat;
  image-rendering: pixelated;
}

/* Frosted glass: the sidebar and the Settings navigation. */
${SCOPE} [data-sidebar="sidebar"],
${SCOPE} [data-slot="sidebar-inner"],
${SCOPE} [data-workspace-area="settings-nav"] {
  background-color: var(--sidebar);
  backdrop-filter: var(--og-glass);
}
${SCOPE} [data-slot="sidebar-container"],
${SCOPE} [data-slot="sidebar-gap"] {
  border-style: solid;
  border-color: #ffb4781a;
}

/* A darker band behind conversations and pages for reading; homes keep the full sky. */
${READING} {
  background-color: #050302d6;
}

/* Text placed straight on the sky gets a soft dark halo, so it reads over the bright band too. */
${SCOPE} [data-universal-heading],
${SCOPE} [data-slot="empty-title"],
${SCOPE} [data-slot="empty-description"] {
  text-shadow: var(--og-halo);
}

/* Message boxes: warm and nearly solid, with a soft orange sheen along the bottom edge. No blur:
   a blinking cursor would redraw it every half second. */
${SCOPE} [data-uki-composer] {
  background-color: #160d07e0;
  border-color: #ffb47829;
}
${COMPOSERS} {
  box-shadow: var(--og-sheen), 0 18px 60px -30px #f0801055;
}
/* T3's message box as solid as ours, so its placeholder reads over the bright band. */
${SCOPE} [data-slot="composer-shell"] {
  --chat-composer-glass-surface: #150c06;
  --glass-opacity: 90%;
}

/* The send button: orange glass with a gloss along the top. */
${SEND_BUTTONS} {
  background: linear-gradient(180deg, #ffb066 0%, #f08010 55%, #d8650c 100%);
  color: #1a0b02;
  border: 1px solid #ffb27a55;
  box-shadow: inset 0 1px 0 #ffe2c066, 0 0 18px -4px #f0801099;
}

/* Dialogs, menus and popovers: warm glass. Their dimmed backdrop stays dim over the sky. */
${GLASS_POPUPS} {
  background: #120a06e0;
  backdrop-filter: var(--og-glass);
  border-color: #ffb47824;
}
${BACKDROPS} {
  background: #050302a8;
}

/* The big dotted UKI on the Chat home and bot homes, lit through the sky's own dots. */
${SCOPE} [data-uki-wordmark] {
  display: block;
  margin: 0 auto;
  text-align: center;
  font-family: var(--font-sans);
  font-weight: 900;
  font-size: clamp(64px, min(17vh, 15vw), 176px);
  line-height: 0.8;
  letter-spacing: 0.04em;
  padding-left: 0.04em;
  color: transparent;
  background-image: var(--og-grid), linear-gradient(180deg, #ffd9a0 0%, #ffae4c 34%, #f5800f 70%, #c24c0c 100%);
  background-size: var(--og-dot) var(--og-dot), var(--og-dot) var(--og-dot), 100% 100%;
  background-position: center top, center top, 0 0;
  background-attachment: fixed, fixed, scroll;
  -webkit-background-clip: text;
  background-clip: text;
  filter: drop-shadow(0 0 22px #f0801055) drop-shadow(0 0 1px #050302);
  opacity: 0.92;
  user-select: none;
  pointer-events: none;
}
@media (max-height: 700px) {
  ${SCOPE} [data-uki-wordmark] { font-size: clamp(48px, 11vh, 88px); }
}
@media (max-height: 520px) {
  ${SCOPE} [data-uki-wordmark] { display: none; }
}

/* Build home: a pixel UKI over a big serif heading. */
${BUILD_HOME} [data-chat-composer-stack] h1 {
  font-family: "UKI Display", var(--font-sans);
  font-weight: 700;
  font-size: clamp(40px, 5.6vw, 88px);
  line-height: 0.98;
  letter-spacing: -0.015em;
  color: #fbf1e4;
  text-shadow: 0 0 2px #050302, 0 2px 24px #050302cc;
}
${BUILD_HOME} [data-chat-composer-stack] h1::before {
  content: "";
  display: block;
  width: 160px;
  height: 70px;
  margin: 0 auto 18px;
  background: url("${pixelWordmarkSvg()}") no-repeat center / contain;
  filter: drop-shadow(0 0 14px #f0801066);
}
@media (max-height: 700px) {
  ${BUILD_HOME} [data-chat-composer-stack] h1 { font-size: clamp(32px, 4.4vw, 56px); }
  ${BUILD_HOME} [data-chat-composer-stack] h1::before { width: 100px; height: 44px; margin-bottom: 10px; }
}
@media (max-height: 520px) {
  ${BUILD_HOME} [data-chat-composer-stack] h1::before { display: none; }
}
/* "No project" (the project picker) as a small glass chip, so it reads over the bright band. */
${BUILD_HOME} [data-chat-composer-stack] div:has(> h1) > p > * {
  color: #f2e6d8;
  background: #120a06d9;
  border: 1px solid #ffb47824;
  border-radius: 8px;
  padding: 2px 10px;
}
/* With the usage panel on the right, the heading and message box line up on the left. */
${BUILD_PANEL} [data-chat-composer-stack] {
  margin-left: 28px;
  margin-right: auto;
  max-width: var(--uki-stack-max, 36rem);
}
${BUILD_PANEL} [data-chat-composer-stack] div:has(> h1) {
  align-items: flex-start;
}
${BUILD_PANEL} [data-chat-composer-stack] div:has(> h1) > p {
  justify-content: flex-start;
  margin-top: 14px;
  font-size: 17px;
}
${BUILD_PANEL} [data-chat-composer-stack] h1 {
  text-align: left;
  font-size: clamp(32px, min(calc(var(--uki-stack-max, 36rem) / 6.6), 9vh), 88px);
}
${BUILD_PANEL} [data-chat-composer-stack] h1::before {
  margin-left: 0;
}

/* People who ask for less transparency get solid panels; high contrast also drops the sky. */
@media (prefers-reduced-transparency: reduce) {
  ${SCOPE} [data-sidebar="sidebar"],
  ${SCOPE} [data-slot="sidebar-inner"],
  ${SCOPE} [data-workspace-area="settings-nav"],
  ${SCOPE} [data-uki-composer],
${GLASS_POPUPS} {
    background: #120a06;
    backdrop-filter: none;
  }
${READING} {
    background-color: #050302;
  }
}
@media (forced-colors: active) {
  ${SCOPE} [data-slot="sidebar-wrapper"]::before {
    display: none;
  }
}
`;
