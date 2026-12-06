import type { UniversalBotAvatar } from "@t3tools/contracts";
import {
  EXPRESSION_GEOMETRY,
  MASCOT_CHARACTERS,
  expressionMeta,
  resolveMascotCharacterId,
  type BotCharacterId,
  type BotExpression,
} from "@t3tools/shared/universal/botMascot";
import { useEffect, useId } from "react";
import { Image, type ImageSourcePropType, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";

// Legacy PNG map preserved for any non-SVG surface (such as native notifications).
const PRESETS: Readonly<Record<string, ImageSourcePropType>> = {
  asteroid: require("../../../assets/universalki/avatars/asteroid.png"),
  "black-hole": require("../../../assets/universalki/avatars/black-hole.png"),
  comet: require("../../../assets/universalki/avatars/comet.png"),
  earth: require("../../../assets/universalki/avatars/earth.png"),
  galaxy: require("../../../assets/universalki/avatars/galaxy.png"),
  "ice-giant": require("../../../assets/universalki/avatars/ice-giant.png"),
  mars: require("../../../assets/universalki/avatars/mars.png"),
  moon: require("../../../assets/universalki/avatars/moon.png"),
  nebula: require("../../../assets/universalki/avatars/nebula.png"),
  saturn: require("../../../assets/universalki/avatars/saturn.png"),
  star: require("../../../assets/universalki/avatars/star.png"),
  sun: require("../../../assets/universalki/avatars/sun.png"),
};

export function botAvatarSource(avatar: UniversalBotAvatar): ImageSourcePropType {
  if (avatar.kind === "image") return { uri: avatar.dataUrl };
  return PRESETS[avatar.id] ?? PRESETS["star"]!;
}

function CharacterBodySvg(props: { readonly id: BotCharacterId; readonly uid: string }) {
  const { id, uid } = props;
  const g = `${uid}-g`;
  const g2 = `${uid}-g2`;
  const shade = `${uid}-sh`;
  const clip = `${uid}-cl`;

  switch (id) {
    case "star":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="40%" cy="28%" r="82%">
              <Stop offset="0%" stopColor="#fff9cc" />
              <Stop offset="42%" stopColor="#ffd43b" />
              <Stop offset="100%" stopColor="#f5820b" />
            </RadialGradient>
            <RadialGradient id={g2} cx="50%" cy="50%" r="52%">
              <Stop offset="0%" stopColor="#ffb300" stopOpacity={0.55} />
              <Stop offset="100%" stopColor="#ffb300" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={64} cy={64} r={56} fill={`url(#${g2})`} />
          <Path
            d="M64 23L76.6 47.4L103.5 52L84.4 71.5L88.2 98.4L64 86.2L39.8 98.4L43.6 71.5L24.5 52L51.4 47.4Z"
            fill={`url(#${g})`}
            stroke={`url(#${g})`}
            strokeWidth={10}
            strokeLinejoin="round"
          />
          <Ellipse
            cx={55}
            cy={48}
            rx={11}
            ry={5}
            fill="#ffffff"
            opacity={0.28}
            rotation={-18}
            origin="55, 48"
          />
          <Path d="M20 17Q20 22 25 22Q20 22 20 27Q20 22 15 22Q20 22 20 17Z" fill="#ffe9a6" />
          <Path
            d="M108 22Q108 26 112 26Q108 26 108 30Q108 26 104 26Q108 26 108 22Z"
            fill="#ffe9a6"
          />
          <Path
            d="M105 97Q105 102 110 102Q105 102 105 107Q105 102 100 102Q105 102 105 97Z"
            fill="#ffe9a6"
          />
        </>
      );

    case "galaxy":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="46%" cy="44%" r="60%">
              <Stop offset="0%" stopColor="#fdf4ff" />
              <Stop offset="35%" stopColor="#d946ef" />
              <Stop offset="72%" stopColor="#7e22ce" />
              <Stop offset="100%" stopColor="#3b0764" stopOpacity={0.9} />
            </RadialGradient>
            <RadialGradient id={g2} cx="50%" cy="50%" r="54%">
              <Stop offset="0%" stopColor="#e879f9" stopOpacity={0.48} />
              <Stop offset="100%" stopColor="#7e22ce" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={64} cy={64} r={58} fill={`url(#${g2})`} />
          <G rotation={-18} origin="64, 64">
            <Path
              d="M22 68C26 36 62 24 94 38C110 45 114 66 98 82C78 102 36 100 24 82"
              fill="none"
              stroke="#c084fc"
              strokeWidth={12}
              strokeLinecap="round"
              opacity={0.72}
            />
            <Path
              d="M106 60C102 92 66 104 34 90C18 83 14 62 30 46C50 26 92 28 104 46"
              fill="none"
              stroke="#f0abfc"
              strokeWidth={6.5}
              strokeLinecap="round"
              opacity={0.88}
            />
          </G>
          <Ellipse cx={64} cy={64} rx={34} ry={30} fill={`url(#${g})`} />
          <Circle cx={24} cy={34} r={2.2} fill="#f5d0fe" />
          <Circle cx={105} cy={92} r={2.4} fill="#c4b5fd" />
          <Circle cx={102} cy={30} r={1.8} fill="#ffffff" />
        </>
      );

    case "moon":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="35%" cy="28%" r="78%">
              <Stop offset="0%" stopColor="#ffffff" />
              <Stop offset="52%" stopColor="#dbe4f0" />
              <Stop offset="100%" stopColor="#8b9bb4" />
            </RadialGradient>
            <RadialGradient id={shade} cx="34%" cy="28%" r="82%">
              <Stop offset="55%" stopColor="#0f172a" stopOpacity={0} />
              <Stop offset="100%" stopColor="#0f172a" stopOpacity={0.32} />
            </RadialGradient>
          </Defs>
          <Circle cx={64} cy={64} r={44} fill={`url(#${g})`} />
          <Circle cx={42} cy={44} r={7.5} fill="#94a3b8" opacity={0.42} />
          <Circle cx={43.5} cy={45.5} r={5.5} fill="#cbd5e1" opacity={0.55} />
          <Circle cx={88} cy={46} r={5} fill="#94a3b8" opacity={0.38} />
          <Circle cx={84} cy={84} r={8.2} fill="#94a3b8" opacity={0.4} />
          <Circle cx={85.5} cy={85.5} r={6} fill="#cbd5e1" opacity={0.48} />
          <Circle cx={40} cy={82} r={4.5} fill="#94a3b8" opacity={0.35} />
          <Circle cx={64} cy={64} r={44} fill={`url(#${shade})`} />
          <Ellipse
            cx={48}
            cy={36}
            rx={12}
            ry={5.5}
            fill="#ffffff"
            opacity={0.45}
            rotation={-24}
            origin="48, 36"
          />
        </>
      );

    case "comet":
      return (
        <>
          <Defs>
            <LinearGradient id={g2} x1="1" y1="0" x2="0.15" y2="0.85">
              <Stop offset="0%" stopColor="#fde047" stopOpacity={0.05} />
              <Stop offset="45%" stopColor="#fb923c" stopOpacity={0.72} />
              <Stop offset="100%" stopColor="#f97316" />
            </LinearGradient>
            <RadialGradient id={g} cx="36%" cy="32%" r="76%">
              <Stop offset="0%" stopColor="#fff7cc" />
              <Stop offset="45%" stopColor="#ffb703" />
              <Stop offset="100%" stopColor="#ea580c" />
            </RadialGradient>
          </Defs>
          <Path d="M44 48 C66 24 94 14 116 14 C104 34 94 56 76 86 Z" fill={`url(#${g2})`} />
          <Path d="M52 54 C72 34 94 26 110 24 C98 40 90 56 74 78 Z" fill="#fef08a" opacity={0.55} />
          <Circle cx={56} cy={72} r={34} fill={`url(#${g})`} />
          <Ellipse
            cx={44}
            cy={54}
            rx={9.5}
            ry={4.5}
            fill="#ffffff"
            opacity={0.35}
            rotation={-28}
            origin="44, 54"
          />
          <Circle cx={96} cy={40} r={2.6} fill="#fef08a" />
          <Circle cx={110} cy={28} r={2} fill="#fed7aa" />
        </>
      );

    case "saturn":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="38%" cy="30%" r="80%">
              <Stop offset="0%" stopColor="#fef3c7" />
              <Stop offset="50%" stopColor="#e6b05c" />
              <Stop offset="100%" stopColor="#9a5c22" />
            </RadialGradient>
            <RadialGradient id={shade} cx="36%" cy="28%" r="82%">
              <Stop offset="58%" stopColor="#000" stopOpacity={0} />
              <Stop offset="100%" stopColor="#000" stopOpacity={0.38} />
            </RadialGradient>
            <ClipPath id={clip}>
              <Circle cx={64} cy={64} r={33} />
            </ClipPath>
          </Defs>
          <G rotation={-16} origin="64, 64">
            <Path
              d="M8 64A56 15 0 0 1 120 64"
              fill="none"
              stroke="#c89d5d"
              strokeWidth={8}
              opacity={0.72}
            />
            <Path
              d="M8 64A56 15 0 0 1 120 64"
              fill="none"
              stroke="#fde68a"
              strokeWidth={2.4}
              opacity={0.75}
            />
          </G>
          <Circle cx={64} cy={64} r={33} fill={`url(#${g})`} />
          <G clipPath={`url(#${clip})`}>
            <Rect x={24} y={42} width={80} height={7} fill="#fff3cf" opacity={0.36} />
            <Rect x={24} y={59} width={80} height={8} fill="#a4682b" opacity={0.32} />
            <Rect x={24} y={75} width={80} height={6} fill="#fff0c2" opacity={0.28} />
            <Circle cx={64} cy={64} r={33} fill={`url(#${shade})`} />
          </G>
          <G rotation={-16} origin="64, 64">
            <Path
              d="M120 64A56 15 0 0 1 8 64"
              fill="none"
              stroke="#efd09c"
              strokeWidth={7.5}
              strokeLinecap="round"
            />
            <Path d="M120 64A56 15 0 0 1 8 64" fill="none" stroke="#9b6e35" strokeWidth={2} />
          </G>
        </>
      );

    case "asteroid":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="38%" cy="32%" r="78%">
              <Stop offset="0%" stopColor="#f0d5b5" />
              <Stop offset="55%" stopColor="#b08968" />
              <Stop offset="100%" stopColor="#634832" />
            </RadialGradient>
            <RadialGradient id={shade} cx="36%" cy="30%" r="82%">
              <Stop offset="58%" stopColor="#000" stopOpacity={0} />
              <Stop offset="100%" stopColor="#000" stopOpacity={0.4} />
            </RadialGradient>
            <ClipPath id={clip}>
              <Path d="M96 57Q99.5 66 98.8 77Q98 88 89 95Q80 102 69 103Q58 104 49 98Q40 93 32 85Q24 77 24 66Q24 54 31.5 45.5Q39 37 49 32.5Q59 28 69 31Q79 34 86 41Q92.5 48 96 57Z" />
            </ClipPath>
          </Defs>
          <Circle cx={17} cy={28} r={5} fill={`url(#${g})`} />
          <Circle cx={112} cy={22} r={6} fill={`url(#${g})`} />
          <Circle cx={114} cy={100} r={4} fill={`url(#${g})`} />
          <Circle cx={15} cy={96} r={5} fill={`url(#${g})`} />
          <Path
            d="M96 57Q99.5 66 98.8 77Q98 88 89 95Q80 102 69 103Q58 104 49 98Q40 93 32 85Q24 77 24 66Q24 54 31.5 45.5Q39 37 49 32.5Q59 28 69 31Q79 34 86 41Q92.5 48 96 57Z"
            fill={`url(#${g})`}
          />
          <G clipPath={`url(#${clip})`}>
            <Ellipse cx={41} cy={49} rx={7.2} ry={6.2} fill="#7c5c42" />
            <Ellipse cx={42.4} cy={50.4} rx={5.4} ry={4.5} fill="#c09b77" opacity={0.55} />
            <Ellipse cx={87} cy={83} rx={7.6} ry={6.8} fill="#7c5c42" />
            <Ellipse cx={88.2} cy={84.4} rx={5.8} ry={4.8} fill="#c09b77" opacity={0.5} />
            <Ellipse cx={85} cy={46} rx={4.8} ry={4.2} fill="#7c5c42" />
            <Circle cx={64} cy={66} r={44} fill={`url(#${shade})`} />
          </G>
        </>
      );

    case "nebula":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="42%" cy="35%" r="72%">
              <Stop offset="0%" stopColor="#fdf4ff" />
              <Stop offset="32%" stopColor="#f472b6" />
              <Stop offset="68%" stopColor="#9333ea" />
              <Stop offset="100%" stopColor="#312e81" />
            </RadialGradient>
            <RadialGradient id={g2} cx="65%" cy="72%" r="60%">
              <Stop offset="0%" stopColor="#22d3ee" stopOpacity={0.6} />
              <Stop offset="100%" stopColor="#22d3ee" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Path
            d="M36 88C20 86 14 70 22 57C18 42 32 28 48 33C56 20 78 20 85 35C102 34 114 48 106 64C112 78 100 94 84 92C76 102 52 102 44 92Z"
            fill={`url(#${g})`}
          />
          <Circle cx={72} cy={74} r={34} fill={`url(#${g2})`} />
          <Path d="M26 24Q26 28 30 28Q26 28 26 32Q26 28 22 28Q26 28 26 24Z" fill="#a5f3fc" />
          <Path
            d="M104 26Q104 30 108 30Q104 30 104 34Q104 30 100 30Q104 30 104 26Z"
            fill="#f5d0fe"
          />
          <Circle cx={24} cy={96} r={2.2} fill="#e879f9" />
        </>
      );

    case "black-hole":
      return (
        <>
          <Defs>
            <LinearGradient id={g2} x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0%" stopColor="#7c3aed" />
              <Stop offset="28%" stopColor="#f97316" />
              <Stop offset="50%" stopColor="#fef08a" />
              <Stop offset="72%" stopColor="#fb923c" />
              <Stop offset="100%" stopColor="#7c3aed" />
            </LinearGradient>
            <RadialGradient id={g} cx="50%" cy="46%" r="55%">
              <Stop offset="72%" stopColor="#07040d" />
              <Stop offset="100%" stopColor="#23103a" />
            </RadialGradient>
          </Defs>
          <G rotation={-18} origin="64, 64">
            <Circle
              cx={64}
              cy={64}
              r={36}
              fill="none"
              stroke="#c084fc"
              strokeWidth={7}
              opacity={0.35}
            />
            <Path
              d="M12 64A52 17 0 0 1 116 64"
              fill="none"
              stroke={`url(#${g2})`}
              strokeWidth={8}
              strokeLinecap="round"
              opacity={0.85}
            />
          </G>
          <Circle
            cx={64}
            cy={64}
            r={31}
            fill="none"
            stroke="#fde68a"
            strokeWidth={2.8}
            opacity={0.9}
          />
          <Circle cx={64} cy={64} r={29.5} fill={`url(#${g})`} />
          <G rotation={-18} origin="64, 64">
            <Path
              d="M116 64A52 17 0 0 1 12 64"
              fill="none"
              stroke={`url(#${g2})`}
              strokeWidth={7.5}
              strokeLinecap="round"
            />
          </G>
        </>
      );

    case "sun":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="38%" cy="32%" r="76%">
              <Stop offset="0%" stopColor="#fff9c4" />
              <Stop offset="48%" stopColor="#ffc833" />
              <Stop offset="100%" stopColor="#f77f00" />
            </RadialGradient>
            <RadialGradient id={g2} cx="50%" cy="50%" r="54%">
              <Stop offset="0%" stopColor="#ff9500" stopOpacity={0.52} />
              <Stop offset="100%" stopColor="#ff9500" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={64} cy={64} r={58} fill={`url(#${g2})`} />
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((angle) => (
            <Path
              key={angle}
              d="M58 26 L64 10 L70 26 Z"
              fill={angle % 60 === 0 ? "#ff9f1c" : "#ffbe0b"}
              rotation={angle}
              origin="64, 64"
            />
          ))}
          <Circle cx={64} cy={64} r={37} fill={`url(#${g})`} />
          <Ellipse
            cx={50}
            cy={44}
            rx={10}
            ry={5}
            fill="#ffffff"
            opacity={0.32}
            rotation={-24}
            origin="50, 44"
          />
        </>
      );

    case "earth":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="36%" cy="30%" r="78%">
              <Stop offset="0%" stopColor="#7dd3fc" />
              <Stop offset="48%" stopColor="#0284c7" />
              <Stop offset="100%" stopColor="#1e3a8a" />
            </RadialGradient>
            <RadialGradient id={shade} cx="34%" cy="28%" r="82%">
              <Stop offset="56%" stopColor="#000" stopOpacity={0} />
              <Stop offset="100%" stopColor="#000" stopOpacity={0.34} />
            </RadialGradient>
            <ClipPath id={clip}>
              <Circle cx={64} cy={64} r={43} />
            </ClipPath>
          </Defs>
          <Circle cx={64} cy={64} r={46} fill="#38bdf8" opacity={0.22} />
          <Circle cx={64} cy={64} r={43} fill={`url(#${g})`} />
          <G clipPath={`url(#${clip})`}>
            <Path d="M22 44Q38 30 56 38Q62 48 48 56Q36 62 24 54Z" fill="#34d399" opacity={0.92} />
            <Path d="M74 34Q96 32 106 50Q98 66 84 60Q72 52 74 34Z" fill="#22c55e" opacity={0.9} />
            <Path d="M62 78Q82 74 96 88Q86 106 66 100Q56 90 62 78Z" fill="#34d399" opacity={0.88} />
            <Ellipse cx={46} cy={36} rx={14} ry={4} fill="#ffffff" opacity={0.52} />
            <Ellipse cx={86} cy={72} rx={12} ry={3.5} fill="#ffffff" opacity={0.45} />
            <Circle cx={64} cy={64} r={43} fill={`url(#${shade})`} />
          </G>
        </>
      );

    case "ice-giant":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="36%" cy="30%" r="80%">
              <Stop offset="0%" stopColor="#ecfeff" />
              <Stop offset="44%" stopColor="#38bdf8" />
              <Stop offset="100%" stopColor="#0369a1" />
            </RadialGradient>
            <RadialGradient id={shade} cx="34%" cy="28%" r="82%">
              <Stop offset="56%" stopColor="#000" stopOpacity={0} />
              <Stop offset="100%" stopColor="#082f49" stopOpacity={0.34} />
            </RadialGradient>
            <ClipPath id={clip}>
              <Circle cx={64} cy={64} r={35} />
            </ClipPath>
          </Defs>
          <G rotation={24} origin="64, 64">
            <Path
              d="M12 64A52 13 0 0 1 116 64"
              fill="none"
              stroke="#bae6fd"
              strokeWidth={5}
              opacity={0.7}
            />
          </G>
          <Circle cx={64} cy={64} r={35} fill={`url(#${g})`} />
          <G clipPath={`url(#${clip})`}>
            <Rect x={24} y={42} width={80} height={7} fill="#e0f2fe" opacity={0.35} />
            <Rect x={24} y={72} width={80} height={6} fill="#7dd3fc" opacity={0.3} />
            <Circle cx={64} cy={64} r={35} fill={`url(#${shade})`} />
          </G>
          <G rotation={24} origin="64, 64">
            <Path
              d="M116 64A52 13 0 0 1 12 64"
              fill="none"
              stroke="#e0f2fe"
              strokeWidth={5.5}
              strokeLinecap="round"
              opacity={0.92}
            />
          </G>
        </>
      );

    case "mars":
      return (
        <>
          <Defs>
            <RadialGradient id={g} cx="36%" cy="30%" r="78%">
              <Stop offset="0%" stopColor="#fdba74" />
              <Stop offset="46%" stopColor="#ea580c" />
              <Stop offset="100%" stopColor="#991b1b" />
            </RadialGradient>
            <RadialGradient id={shade} cx="34%" cy="28%" r="82%">
              <Stop offset="56%" stopColor="#000" stopOpacity={0} />
              <Stop offset="100%" stopColor="#450a0a" stopOpacity={0.38} />
            </RadialGradient>
            <ClipPath id={clip}>
              <Circle cx={64} cy={64} r={43} />
            </ClipPath>
          </Defs>
          <Circle cx={64} cy={64} r={43} fill={`url(#${g})`} />
          <G clipPath={`url(#${clip})`}>
            <Ellipse cx={64} cy={23} rx={22} ry={7} fill="#ffedd5" opacity={0.55} />
            <Circle cx={40} cy={48} r={6.5} fill="#9a3412" opacity={0.38} />
            <Circle cx={88} cy={80} r={8} fill="#9a3412" opacity={0.35} />
            <Path
              d="M24 84Q56 76 92 92"
              fill="none"
              stroke="#7c2d12"
              strokeWidth={5}
              strokeLinecap="round"
              opacity={0.35}
            />
            <Circle cx={64} cy={64} r={43} fill={`url(#${shade})`} />
          </G>
          <Ellipse
            cx={48}
            cy={38}
            rx={10}
            ry={4.5}
            fill="#ffffff"
            opacity={0.28}
            rotation={-24}
            origin="48, 38"
          />
        </>
      );
  }
}

function FaceOverlaySvg(props: {
  readonly characterId: BotCharacterId;
  readonly expression: BotExpression;
}) {
  const { face } = MASCOT_CHARACTERS[props.characterId];
  const geom = EXPRESSION_GEOMETRY[props.expression];

  const renderEye = (eye: typeof geom.leftEye, key: string) => {
    if (eye.kind === "oval") {
      return (
        <G key={key}>
          <Ellipse cx={eye.cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} fill={face.ink} />
          <Circle
            cx={eye.cx + eye.pupilDx}
            cy={eye.cy + eye.pupilDy}
            r={Math.max(1.3, eye.rx * 0.36)}
            fill={face.shine}
            opacity={0.95}
          />
          <Circle
            cx={eye.cx - eye.pupilDx * 0.7}
            cy={eye.cy + eye.ry * 0.36}
            r={Math.max(0.75, eye.rx * 0.19)}
            fill={face.shine}
            opacity={0.65}
          />
        </G>
      );
    }
    if (eye.kind === "arc") {
      return (
        <Path
          key={key}
          d={eye.d}
          fill="none"
          stroke={face.ink}
          strokeWidth={eye.strokeWidth}
          strokeLinecap="round"
        />
      );
    }
    return (
      <G key={key}>
        <Path
          d={`M ${eye.cx - eye.r} ${eye.cy - eye.r} L ${eye.cx + eye.r} ${eye.cy + eye.r}`}
          stroke={face.ink}
          strokeWidth={eye.strokeWidth}
          strokeLinecap="round"
        />
        <Path
          d={`M ${eye.cx + eye.r} ${eye.cy - eye.r} L ${eye.cx - eye.r} ${eye.cy + eye.r}`}
          stroke={face.ink}
          strokeWidth={eye.strokeWidth}
          strokeLinecap="round"
        />
      </G>
    );
  };

  return (
    <G x={face.cx} y={face.cy} scale={face.scale}>
      <Ellipse
        cx={-17.5}
        cy={5.8}
        rx={4.4}
        ry={2.5}
        fill={face.cheek}
        opacity={geom.cheekOpacity}
      />
      <Ellipse cx={17.5} cy={5.8} rx={4.4} ry={2.5} fill={face.cheek} opacity={geom.cheekOpacity} />
      {geom.accessory === "browsing-visor" ? (
        <Rect
          x={-21}
          y={-8.5}
          width={42}
          height={14.5}
          rx={7}
          fill="#38bdf8"
          fillOpacity={0.28}
          stroke="#7dd3fc"
          strokeWidth={1.6}
        />
      ) : null}
      {renderEye(geom.leftEye, "left")}
      {renderEye(geom.rightEye, "right")}
      {geom.leftBrow ? (
        <Path
          d={geom.leftBrow}
          fill="none"
          stroke={face.ink}
          strokeWidth={2.3}
          strokeLinecap="round"
        />
      ) : null}
      {geom.rightBrow ? (
        <Path
          d={geom.rightBrow}
          fill="none"
          stroke={face.ink}
          strokeWidth={2.3}
          strokeLinecap="round"
        />
      ) : null}
      {geom.mouth.kind === "stroke" ? (
        <Path
          d={geom.mouth.d}
          fill="none"
          stroke={face.ink}
          strokeWidth={geom.mouth.strokeWidth}
          strokeLinecap="round"
        />
      ) : geom.mouth.kind === "circle" ? (
        <Circle cx={geom.mouth.cx} cy={geom.mouth.cy} r={geom.mouth.r} fill={face.ink} />
      ) : (
        <G>
          <Path d={geom.mouth.d} fill={face.ink} />
          <Ellipse cx={0} cy={11.2} rx={3.2} ry={1.6} fill={face.cheek} opacity={0.85} />
        </G>
      )}
    </G>
  );
}

function AccessoriesSvg(props: { readonly expression: BotExpression; readonly accent: string }) {
  const accessory = EXPRESSION_GEOMETRY[props.expression].accessory;
  if (!accessory || accessory === "browsing-visor") return null;

  if (accessory === "thought-dots") {
    return (
      <G>
        <Circle cx={98} cy={28} r={3.4} fill="#c4b5fd" />
        <Circle cx={108} cy={19} r={5} fill="#e9d5ff" />
        <Circle cx={117} cy={11} r={6.4} fill="#ffffff" opacity={0.92} />
      </G>
    );
  }
  if (accessory === "working-sparks") {
    return (
      <G>
        <Path d="M18 28L22 20L26 28L22 36Z" fill="#fb923c" />
        <Path d="M104 20L108 12L112 20L108 28Z" fill={props.accent} />
      </G>
    );
  }
  if (accessory === "waiting-ping") {
    return (
      <G>
        <Circle cx={106} cy={22} r={10} fill="#f59e0b" />
        <Rect x={104.2} y={15.8} width={3.6} height={7.4} rx={1.8} fill="#18120c" />
        <Circle cx={106} cy={26.8} r={2} fill="#18120c" />
      </G>
    );
  }
  if (accessory === "happy-sparks") {
    return (
      <G>
        <Path d="M22 18Q22 25 29 25Q22 25 22 32Q22 25 15 25Q22 25 22 18Z" fill="#fde047" />
        <Path d="M106 16Q106 23 113 23Q106 23 106 30Q106 23 99 23Q106 23 106 16Z" fill="#4ade80" />
        <Path d="M64 6Q64 11 69 11Q64 11 64 16Q64 11 59 11Q64 11 64 6Z" fill="#ffffff" />
      </G>
    );
  }
  if (accessory === "sleep-z") {
    return (
      <G>
        <SvgText x={92} y={34} fill="#94a3b8" fontSize={13} fontWeight="bold">
          z
        </SvgText>
        <SvgText x={103} y={23} fill="#94a3b8" fontSize={17} fontWeight="bold">
          Z
        </SvgText>
      </G>
    );
  }
  return null;
}

/** A bot's expressive cosmic mascot (or custom saved picture with live expression ring). */
export function BotAvatar(props: {
  readonly avatar: UniversalBotAvatar;
  readonly size?: number;
  readonly expression?: BotExpression;
  readonly animated?: boolean;
}) {
  const size = props.size ?? 44;
  const expression = props.expression ?? "idle";
  const reducedMotion = useReducedMotion();
  const shouldAnimate = (props.animated ?? true) && !reducedMotion && size >= 28;
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");

  const bobY = useSharedValue(0);
  const scale = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated motion for the current expression.
  useEffect(() => {
    cancelAnimation(bobY);
    cancelAnimation(scale);
    bobY.set(0);
    scale.set(1);
    if (!shouldAnimate) return;
    if (expression === "working" || expression === "browsing" || expression === "waiting") {
      bobY.set(
        withRepeat(
          withSequence(
            withTiming(-2.5, { duration: 650, easing: Easing.inOut(Easing.ease) }),
            withTiming(0, { duration: 650, easing: Easing.inOut(Easing.ease) }),
          ),
          -1,
          false,
        ),
      );
    } else if (expression === "thinking" || expression === "happy") {
      scale.set(
        withRepeat(
          withSequence(
            withTiming(1.04, { duration: 850, easing: Easing.inOut(Easing.ease) }),
            withTiming(1, { duration: 850, easing: Easing.inOut(Easing.ease) }),
          ),
          -1,
          false,
        ),
      );
    }
    return () => {
      cancelAnimation(bobY);
      cancelAnimation(scale);
    };
  }, [bobY, expression, scale, shouldAnimate]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: bobY.value }, { scale: scale.value }],
  }));

  if (props.avatar.kind === "image") {
    const meta = expressionMeta(expression);
    return (
      <View
        className="overflow-hidden rounded-full border border-border-subtle bg-grouped-card"
        style={{
          width: size,
          height: size,
          ...(expression !== "idle" ? { borderColor: meta.ringColor, borderWidth: 2 } : {}),
        }}
      >
        <Image
          source={{ uri: props.avatar.dataUrl }}
          style={{ width: size, height: size }}
          accessibilityIgnoresInvertColors
        />
      </View>
    );
  }

  const characterId = resolveMascotCharacterId(props.avatar.id);
  const character = MASCOT_CHARACTERS[characterId];

  return (
    <Animated.View style={[{ width: size, height: size }, animatedStyle]}>
      <Svg width={size} height={size} viewBox="0 0 128 128">
        <CharacterBodySvg id={characterId} uid={uid} />
        <FaceOverlaySvg characterId={characterId} expression={expression} />
        <AccessoriesSvg expression={expression} accent={character.face.accent} />
      </Svg>
    </Animated.View>
  );
}

/** Up to three pictures, overlapping, for a channel. */
export function BotAvatarStack(props: {
  readonly avatars: ReadonlyArray<UniversalBotAvatar>;
  readonly size?: number;
  readonly expression?: BotExpression;
}) {
  const size = props.size ?? 28;
  return (
    <View className="flex-row">
      {props.avatars.slice(0, 3).map((avatar, index) => (
        <View
          // oxlint-disable-next-line react/no-array-index-key -- the stack is a fixed picture of up to three members; order is its identity.
          key={index}
          style={{ marginLeft: index === 0 ? 0 : -size / 3 }}
        >
          <BotAvatar
            avatar={avatar}
            size={size}
            animated={false}
            {...(props.expression ? { expression: props.expression } : {})}
          />
        </View>
      ))}
    </View>
  );
}
