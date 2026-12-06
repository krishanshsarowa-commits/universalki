// @effect-diagnostics globalDate:off -- Mascot expression windows compare against UI wall-clock time (with nowMs override for tests).
/**
 * Shared Cosmic Mascot & Expression engine for UniversalKi Bots (Desktop + Phone).
 * Inspired by OpenMausBot's code-driven vector mascots: every bot character and every
 * facial expression is pure vector geometry + state metadata, rendered identically in
 * web SVG and react-native-svg.
 */

export type BotCharacterId =
  | "star"
  | "galaxy"
  | "moon"
  | "comet"
  | "saturn"
  | "asteroid"
  | "nebula"
  | "black-hole"
  | "sun"
  | "earth"
  | "ice-giant"
  | "mars";

export type BotExpression =
  | "idle"
  | "thinking"
  | "working"
  | "browsing"
  | "waiting"
  | "happy"
  | "error"
  | "sleeping";

export interface BotExpressionMeta {
  readonly id: BotExpression;
  readonly label: string;
  readonly ringColor: string;
}

export const BOT_EXPRESSIONS: ReadonlyArray<BotExpressionMeta> = [
  { id: "idle", label: "Idle", ringColor: "transparent" },
  { id: "thinking", label: "Thinking", ringColor: "#a78bfa" },
  { id: "working", label: "Working", ringColor: "#f97316" },
  { id: "browsing", label: "Browsing", ringColor: "#38bdf8" },
  { id: "waiting", label: "Waiting", ringColor: "#fbbf24" },
  { id: "happy", label: "Happy", ringColor: "#4ade80" },
  { id: "error", label: "Error", ringColor: "#f87171" },
  { id: "sleeping", label: "Sleeping", ringColor: "#94a3b8" },
] as const;

export interface MascotFaceConfig {
  /** Center of face in the 128×128 coordinate system. */
  readonly cx: number;
  readonly cy: number;
  /** Scale of eyes/brows/mouth relative to base size (1 = standard). */
  readonly scale: number;
  /** Primary eye & mouth stroke/fill color. */
  readonly ink: string;
  /** Catchlight / sparkle color inside eyes. */
  readonly shine: string;
  /** Soft rosy cheek tint. */
  readonly cheek: string;
  /** Secondary glow/accent color used for sparks & halos. */
  readonly accent: string;
  /** True for dark-core characters like black-hole where eyes are luminous white. */
  readonly inverted?: boolean;
}

export interface MascotCharacterMeta {
  readonly id: BotCharacterId;
  readonly label: string;
  readonly glowColor: string;
  readonly face: MascotFaceConfig;
}

export const MASCOT_CHARACTERS: Readonly<Record<BotCharacterId, MascotCharacterMeta>> = {
  star: {
    id: "star",
    label: "Star",
    glowColor: "#ffb300",
    face: {
      cx: 64,
      cy: 69,
      scale: 0.96,
      ink: "#1c130d",
      shine: "#ffffff",
      cheek: "#ff7a45",
      accent: "#ffe9a6",
    },
  },
  galaxy: {
    id: "galaxy",
    label: "Galaxy",
    glowColor: "#c084fc",
    face: {
      cx: 64,
      cy: 64,
      scale: 0.88,
      ink: "#1a102b",
      shine: "#ffffff",
      cheek: "#f472b6",
      accent: "#e9d5ff",
    },
  },
  moon: {
    id: "moon",
    label: "Moon",
    glowColor: "#cbd5e1",
    face: {
      cx: 64,
      cy: 64,
      scale: 1,
      ink: "#182032",
      shine: "#ffffff",
      cheek: "#fda4af",
      accent: "#e2e8f0",
    },
  },
  comet: {
    id: "comet",
    label: "Comet",
    glowColor: "#fb923c",
    face: {
      cx: 56,
      cy: 72,
      scale: 0.9,
      ink: "#1d110a",
      shine: "#ffffff",
      cheek: "#ff6b6b",
      accent: "#fde68a",
    },
  },
  saturn: {
    id: "saturn",
    label: "Ringed planet",
    glowColor: "#eab308",
    face: {
      cx: 64,
      cy: 57,
      scale: 0.88,
      ink: "#1d140c",
      shine: "#ffffff",
      cheek: "#fb7185",
      accent: "#fef08a",
    },
  },
  asteroid: {
    id: "asteroid",
    label: "Asteroid",
    glowColor: "#c2956e",
    face: {
      cx: 62,
      cy: 65,
      scale: 0.96,
      ink: "#1c140f",
      shine: "#ffffff",
      cheek: "#f97373",
      accent: "#fde2c4",
    },
  },
  nebula: {
    id: "nebula",
    label: "Nebula",
    glowColor: "#e879f9",
    face: {
      cx: 64,
      cy: 66,
      scale: 0.92,
      ink: "#1e0c2e",
      shine: "#ffffff",
      cheek: "#fb7185",
      accent: "#a5f3fc",
    },
  },
  "black-hole": {
    id: "black-hole",
    label: "Black hole",
    glowColor: "#a855f7",
    face: {
      cx: 64,
      cy: 59,
      scale: 0.86,
      ink: "#ffffff",
      shine: "#fde68a",
      cheek: "#f472b6",
      accent: "#fdba74",
      inverted: true,
    },
  },
  sun: {
    id: "sun",
    label: "Sun",
    glowColor: "#ff9500",
    face: {
      cx: 64,
      cy: 64,
      scale: 0.98,
      ink: "#231206",
      shine: "#ffffff",
      cheek: "#fb7185",
      accent: "#fff3b0",
    },
  },
  earth: {
    id: "earth",
    label: "Earth",
    glowColor: "#38bdf8",
    face: {
      cx: 64,
      cy: 64,
      scale: 0.96,
      ink: "#0f1c2e",
      shine: "#ffffff",
      cheek: "#fda4af",
      accent: "#bae6fd",
    },
  },
  "ice-giant": {
    id: "ice-giant",
    label: "Ice giant",
    glowColor: "#22d3ee",
    face: {
      cx: 64,
      cy: 60,
      scale: 0.9,
      ink: "#0c2233",
      shine: "#ffffff",
      cheek: "#f9a8d4",
      accent: "#cffafe",
    },
  },
  mars: {
    id: "mars",
    label: "Mars",
    glowColor: "#ef4444",
    face: {
      cx: 64,
      cy: 64,
      scale: 0.98,
      ink: "#210e0a",
      shine: "#ffffff",
      cheek: "#fca5a5",
      accent: "#fed7aa",
    },
  },
};

export const MASCOT_CHARACTER_LIST: ReadonlyArray<MascotCharacterMeta> = [
  MASCOT_CHARACTERS.star,
  MASCOT_CHARACTERS.galaxy,
  MASCOT_CHARACTERS.moon,
  MASCOT_CHARACTERS.comet,
  MASCOT_CHARACTERS.saturn,
  MASCOT_CHARACTERS.asteroid,
  MASCOT_CHARACTERS.nebula,
  MASCOT_CHARACTERS["black-hole"],
  MASCOT_CHARACTERS.sun,
  MASCOT_CHARACTERS.earth,
  MASCOT_CHARACTERS["ice-giant"],
  MASCOT_CHARACTERS.mars,
];

export function resolveMascotCharacterId(id: string | undefined): BotCharacterId {
  if (id && id in MASCOT_CHARACTERS) return id as BotCharacterId;
  return "star";
}

export function expressionMeta(expression: BotExpression): BotExpressionMeta {
  return BOT_EXPRESSIONS.find((entry) => entry.id === expression) ?? BOT_EXPRESSIONS[0]!;
}

/**
 * Pure facial geometry for each expression, centered around (0, 0) before applying the character's
 * face anchor `(cx, cy, scale)`. Both Web SVG and React Native SVG draw these exact primitives.
 */
export interface ExpressionFaceGeometry {
  readonly leftEye:
    | {
        readonly kind: "oval";
        readonly cx: number;
        readonly cy: number;
        readonly rx: number;
        readonly ry: number;
        readonly pupilDx: number;
        readonly pupilDy: number;
      }
    | { readonly kind: "arc"; readonly d: string; readonly strokeWidth: number }
    | {
        readonly kind: "cross";
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly strokeWidth: number;
      };
  readonly rightEye:
    | {
        readonly kind: "oval";
        readonly cx: number;
        readonly cy: number;
        readonly rx: number;
        readonly ry: number;
        readonly pupilDx: number;
        readonly pupilDy: number;
      }
    | { readonly kind: "arc"; readonly d: string; readonly strokeWidth: number }
    | {
        readonly kind: "cross";
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly strokeWidth: number;
      };
  readonly leftBrow?: string;
  readonly rightBrow?: string;
  readonly mouth:
    | { readonly kind: "stroke"; readonly d: string; readonly strokeWidth: number }
    | { readonly kind: "circle"; readonly cx: number; readonly cy: number; readonly r: number }
    | { readonly kind: "fill"; readonly d: string };
  readonly cheekOpacity: number;
  readonly accessory?:
    | "thought-dots"
    | "browsing-visor"
    | "happy-sparks"
    | "sleep-z"
    | "waiting-ping"
    | "working-sparks";
}

export const EXPRESSION_GEOMETRY: Readonly<Record<BotExpression, ExpressionFaceGeometry>> = {
  idle: {
    leftEye: { kind: "oval", cx: -10.5, cy: -1, rx: 4.1, ry: 6.4, pupilDx: 1.1, pupilDy: -2.2 },
    rightEye: { kind: "oval", cx: 10.5, cy: -1, rx: 4.1, ry: 6.4, pupilDx: 1.1, pupilDy: -2.2 },
    mouth: { kind: "stroke", d: "M -4.2 8.2 Q 0 11.4 4.2 8.2", strokeWidth: 2.3 },
    cheekOpacity: 0.34,
  },
  thinking: {
    leftEye: { kind: "oval", cx: -10.5, cy: -2.2, rx: 4.0, ry: 5.2, pupilDx: 1.8, pupilDy: -2.6 },
    rightEye: { kind: "oval", cx: 10.5, cy: -2.2, rx: 4.0, ry: 5.2, pupilDx: 1.8, pupilDy: -2.6 },
    leftBrow: "M -15.5 -9.5 Q -10.5 -12 -5.8 -9.5",
    rightBrow: "M 6.2 -10.5 Q 11 -13.5 16 -10",
    mouth: { kind: "stroke", d: "M -3 9.2 Q 1 7.6 4.8 9.4", strokeWidth: 2.2 },
    cheekOpacity: 0.18,
    accessory: "thought-dots",
  },
  working: {
    leftEye: { kind: "oval", cx: -10.2, cy: -0.6, rx: 4.3, ry: 5.6, pupilDx: 0.6, pupilDy: -1.6 },
    rightEye: { kind: "oval", cx: 10.2, cy: -0.6, rx: 4.3, ry: 5.6, pupilDx: 0.6, pupilDy: -1.6 },
    leftBrow: "M -15.5 -9.2 L -6 -6.8",
    rightBrow: "M 15.5 -9.2 L 6 -6.8",
    mouth: { kind: "stroke", d: "M -4.8 8.4 Q 0.4 10.8 5.2 7.8", strokeWidth: 2.4 },
    cheekOpacity: 0.25,
    accessory: "working-sparks",
  },
  browsing: {
    leftEye: { kind: "oval", cx: -10.2, cy: -0.5, rx: 4.4, ry: 5.4, pupilDx: 1.5, pupilDy: -1.2 },
    rightEye: { kind: "oval", cx: 10.2, cy: -0.5, rx: 4.4, ry: 5.4, pupilDx: 1.5, pupilDy: -1.2 },
    mouth: { kind: "stroke", d: "M -3.5 8.8 Q 0 10.5 3.5 8.8", strokeWidth: 2.2 },
    cheekOpacity: 0.22,
    accessory: "browsing-visor",
  },
  waiting: {
    leftEye: { kind: "oval", cx: -10.5, cy: -1.2, rx: 4.7, ry: 7.1, pupilDx: 0.9, pupilDy: -2.4 },
    rightEye: { kind: "oval", cx: 10.5, cy: -1.2, rx: 4.7, ry: 7.1, pupilDx: 0.9, pupilDy: -2.4 },
    leftBrow: "M -15.8 -11 Q -10.5 -14.2 -5.5 -11",
    rightBrow: "M 5.5 -11 Q 10.5 -14.2 15.8 -11",
    mouth: { kind: "circle", cx: 0, cy: 9.2, r: 2.7 },
    cheekOpacity: 0.3,
    accessory: "waiting-ping",
  },
  happy: {
    leftEye: { kind: "arc", d: "M -15.2 0.8 Q -10.5 -6.2 -5.8 0.8", strokeWidth: 3.3 },
    rightEye: { kind: "arc", d: "M 5.8 0.8 Q 10.5 -6.2 15.2 0.8", strokeWidth: 3.3 },
    mouth: { kind: "fill", d: "M -6.2 6.8 Q 0 14.2 6.2 6.8 Z" },
    cheekOpacity: 0.55,
    accessory: "happy-sparks",
  },
  error: {
    leftEye: { kind: "cross", cx: -10.5, cy: -0.8, r: 4.2, strokeWidth: 3.0 },
    rightEye: { kind: "cross", cx: 10.5, cy: -0.8, r: 4.2, strokeWidth: 3.0 },
    leftBrow: "M -15.2 -7.8 L -6.2 -10.4",
    rightBrow: "M 15.2 -7.8 L 6.2 -10.4",
    mouth: { kind: "stroke", d: "M -5.8 10.2 Q -2.8 7.2 0 9.6 Q 2.8 12 5.8 9", strokeWidth: 2.4 },
    cheekOpacity: 0.12,
  },
  sleeping: {
    leftEye: { kind: "arc", d: "M -14.8 -0.6 Q -10.5 4.2 -6.2 -0.6", strokeWidth: 2.8 },
    rightEye: { kind: "arc", d: "M 6.2 -0.6 Q 10.5 4.2 14.8 -0.6", strokeWidth: 2.8 },
    mouth: { kind: "stroke", d: "M -2.6 8.8 Q 0 10.3 2.6 8.8", strokeWidth: 2.0 },
    cheekOpacity: 0.38,
    accessory: "sleep-z",
  },
};

export interface BotExpressionSignal {
  readonly waiting?: boolean;
  readonly working?: boolean;
  readonly thinking?: boolean;
  readonly browsing?: boolean;
  readonly failed?: boolean;
  /** Timestamp (ms) of most recent completed turn, for a brief "happy" expression. */
  readonly completedAtMs?: number | null;
  /** Timestamp (ms) of most recent activity, used when `allowSleeping` is true. */
  readonly lastActiveMs?: number | null;
  readonly nowMs?: number;
  readonly allowSleeping?: boolean;
}

const HAPPY_WINDOW_MS = 60_000;
const SLEEP_IDLE_MS = 24 * 60 * 60 * 1_000;

/**
 * Pure priority mapping from live bot runtime signals to a single expressive mascot state.
 * Priority: waiting > browsing > thinking > working > error > happy > sleeping > idle.
 */
export function deriveBotExpression(signal: BotExpressionSignal): BotExpression {
  if (signal.waiting) return "waiting";
  if (signal.browsing) return "browsing";
  if (signal.thinking) return "thinking";
  if (signal.working) return "working";
  if (signal.failed) return "error";
  const now = signal.nowMs ?? Date.now();
  if (
    typeof signal.completedAtMs === "number" &&
    signal.completedAtMs > 0 &&
    now - signal.completedAtMs >= 0 &&
    now - signal.completedAtMs <= HAPPY_WINDOW_MS
  ) {
    return "happy";
  }
  if (
    signal.allowSleeping &&
    typeof signal.lastActiveMs === "number" &&
    signal.lastActiveMs > 0 &&
    now - signal.lastActiveMs >= SLEEP_IDLE_MS
  ) {
    return "sleeping";
  }
  return "idle";
}

export interface ThreadLikeForExpression {
  readonly hasPendingApprovals?: boolean;
  readonly hasPendingUserInput?: boolean;
  readonly pendingSubagentRequest?: unknown;
  readonly interactionMode?: string;
  readonly hasActionableProposedPlan?: boolean;
  readonly latestRun?: {
    readonly status?: string;
    readonly turnEnded?: boolean;
    readonly completedAt?: string | null;
    readonly updatedAt?: string | null;
    readonly finishedAt?: string | null;
  } | null;
  readonly updatedAt?: string | null;
}

const THINKING_STATUSES = new Set(["preparing", "queued", "starting"]);
const WORKING_STATUSES = new Set(["running"]);

/** Derives a bot's live expression across one or more of its threads. */
export function deriveBotExpressionFromThreads(
  threads: ReadonlyArray<ThreadLikeForExpression>,
  options?: {
    readonly browsing?: boolean;
    readonly nowMs?: number;
    readonly allowSleeping?: boolean;
  },
): BotExpression {
  let waiting = false;
  let thinking = false;
  let working = false;
  let failed = false;
  let latestCompleted = 0;
  let latestActive = 0;

  for (const thread of threads) {
    if (
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      thread.pendingSubagentRequest != null ||
      (thread.interactionMode === "plan" && thread.hasActionableProposedPlan)
    ) {
      waiting = true;
    }
    const run = thread.latestRun;
    const status = run?.status ?? "";
    const active = run != null && run.turnEnded !== true;
    if (active && THINKING_STATUSES.has(status)) thinking = true;
    if (active && WORKING_STATUSES.has(status)) working = true;
    if (status === "failed") failed = true;
    if (status === "completed") {
      const doneMs = Date.parse(
        run?.completedAt ?? run?.finishedAt ?? run?.updatedAt ?? thread.updatedAt ?? "",
      );
      if (Number.isFinite(doneMs) && doneMs > latestCompleted) latestCompleted = doneMs;
    }
    const activeMs = Date.parse(thread.updatedAt ?? "");
    if (Number.isFinite(activeMs) && activeMs > latestActive) latestActive = activeMs;
  }

  return deriveBotExpression({
    waiting,
    browsing: options?.browsing === true && (working || thinking),
    thinking,
    working,
    failed,
    completedAtMs: latestCompleted || null,
    lastActiveMs: latestActive || null,
    ...(options?.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
    ...(options?.allowSleeping !== undefined ? { allowSleeping: options.allowSleeping } : {}),
  });
}
