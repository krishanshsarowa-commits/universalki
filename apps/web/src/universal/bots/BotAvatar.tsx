/* oxlint-disable shadcn/no-raw-colors -- vector mascot artwork uses fixed cosmic palette colors. */
import type { UniversalBotAvatar } from "@t3tools/contracts";
import {
  EXPRESSION_GEOMETRY,
  MASCOT_CHARACTERS,
  expressionMeta,
  resolveMascotCharacterId,
  type BotCharacterId,
  type BotExpression,
} from "@t3tools/shared/universal/botMascot";
import { useId, type CSSProperties } from "react";

import { cn } from "../../lib/utils";
import { usePageVisible } from "../useMediaPreference";
import "./botMascot.css";

function CharacterBody({ id, uid }: { readonly id: BotCharacterId; readonly uid: string }) {
  const g = `${uid}-g`;
  const g2 = `${uid}-g2`;
  const shade = `${uid}-sh`;
  const clip = `${uid}-cl`;

  switch (id) {
    case "star":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="40%" cy="28%" r="82%">
              <stop offset="0%" stopColor="#fff9cc" />
              <stop offset="42%" stopColor="#ffd43b" />
              <stop offset="100%" stopColor="#f5820b" />
            </radialGradient>
            <radialGradient id={g2} cx="50%" cy="50%" r="52%">
              <stop offset="0%" stopColor="#ffb300" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#ffb300" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="64" cy="64" r="56" fill={`url(#${g2})`} />
          <path
            d="M64 23L76.6 47.4L103.5 52L84.4 71.5L88.2 98.4L64 86.2L39.8 98.4L43.6 71.5L24.5 52L51.4 47.4Z"
            fill={`url(#${g})`}
            stroke={`url(#${g})`}
            strokeWidth="10"
            strokeLinejoin="round"
          />
          <ellipse
            cx="55"
            cy="48"
            rx="11"
            ry="5"
            fill="#ffffff"
            opacity="0.28"
            transform="rotate(-18 55 48)"
          />
          <path
            d="M20 17Q20 22 25 22Q20 22 20 27Q20 22 15 22Q20 22 20 17Z"
            fill="#ffe9a6"
            data-mascot-part="spark"
          />
          <path
            d="M108 22Q108 26 112 26Q108 26 108 30Q108 26 104 26Q108 26 108 22Z"
            fill="#ffe9a6"
            data-mascot-part="spark"
          />
          <path
            d="M105 97Q105 102 110 102Q105 102 105 107Q105 102 100 102Q105 102 105 97Z"
            fill="#ffe9a6"
          />
        </>
      );

    case "galaxy":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="46%" cy="44%" r="60%">
              <stop offset="0%" stopColor="#fdf4ff" />
              <stop offset="35%" stopColor="#d946ef" />
              <stop offset="72%" stopColor="#7e22ce" />
              <stop offset="100%" stopColor="#3b0764" stopOpacity="0.9" />
            </radialGradient>
            <radialGradient id={g2} cx="50%" cy="50%" r="54%">
              <stop offset="0%" stopColor="#e879f9" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#7e22ce" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="64" cy="64" r="58" fill={`url(#${g2})`} />
          <g transform="rotate(-18 64 64)">
            <path
              d="M22 68C26 36 62 24 94 38C110 45 114 66 98 82C78 102 36 100 24 82"
              fill="none"
              stroke="#c084fc"
              strokeWidth="12"
              strokeLinecap="round"
              opacity="0.72"
            />
            <path
              d="M106 60C102 92 66 104 34 90C18 83 14 62 30 46C50 26 92 28 104 46"
              fill="none"
              stroke="#f0abfc"
              strokeWidth="6.5"
              strokeLinecap="round"
              opacity="0.88"
            />
          </g>
          <ellipse cx="64" cy="64" rx="34" ry="30" fill={`url(#${g})`} />
          <circle cx="24" cy="34" r="2.2" fill="#f5d0fe" data-mascot-part="spark" />
          <circle cx="105" cy="92" r="2.4" fill="#c4b5fd" data-mascot-part="spark" />
          <circle cx="102" cy="30" r="1.8" fill="#ffffff" />
        </>
      );

    case "moon":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="35%" cy="28%" r="78%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="52%" stopColor="#dbe4f0" />
              <stop offset="100%" stopColor="#8b9bb4" />
            </radialGradient>
            <radialGradient id={shade} cx="34%" cy="28%" r="82%">
              <stop offset="55%" stopColor="#0f172a" stopOpacity="0" />
              <stop offset="100%" stopColor="#0f172a" stopOpacity="0.32" />
            </radialGradient>
          </defs>
          <circle cx="64" cy="64" r="44" fill={`url(#${g})`} />
          <circle cx="42" cy="44" r="7.5" fill="#94a3b8" opacity="0.42" />
          <circle cx="43.5" cy="45.5" r="5.5" fill="#cbd5e1" opacity="0.55" />
          <circle cx="88" cy="46" r="5" fill="#94a3b8" opacity="0.38" />
          <circle cx="84" cy="84" r="8.2" fill="#94a3b8" opacity="0.4" />
          <circle cx="85.5" cy="85.5" r="6" fill="#cbd5e1" opacity="0.48" />
          <circle cx="40" cy="82" r="4.5" fill="#94a3b8" opacity="0.35" />
          <circle cx="64" cy="64" r="44" fill={`url(#${shade})`} />
          <ellipse
            cx="48"
            cy="36"
            rx="12"
            ry="5.5"
            fill="#ffffff"
            opacity="0.45"
            transform="rotate(-24 48 36)"
          />
        </>
      );

    case "comet":
      return (
        <>
          <defs>
            <linearGradient id={g2} x1="1" y1="0" x2="0.15" y2="0.85">
              <stop offset="0%" stopColor="#fde047" stopOpacity="0.05" />
              <stop offset="45%" stopColor="#fb923c" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#f97316" />
            </linearGradient>
            <radialGradient id={g} cx="36%" cy="32%" r="76%">
              <stop offset="0%" stopColor="#fff7cc" />
              <stop offset="45%" stopColor="#ffb703" />
              <stop offset="100%" stopColor="#ea580c" />
            </radialGradient>
          </defs>
          <path d="M44 48 C66 24 94 14 116 14 C104 34 94 56 76 86 Z" fill={`url(#${g2})`} />
          <path d="M52 54 C72 34 94 26 110 24 C98 40 90 56 74 78 Z" fill="#fef08a" opacity="0.55" />
          <circle cx="56" cy="72" r="34" fill={`url(#${g})`} />
          <ellipse
            cx="44"
            cy="54"
            rx="9.5"
            ry="4.5"
            fill="#ffffff"
            opacity="0.35"
            transform="rotate(-28 44 54)"
          />
          <circle cx="96" cy="40" r="2.6" fill="#fef08a" data-mascot-part="spark" />
          <circle cx="110" cy="28" r="2" fill="#fed7aa" />
        </>
      );

    case "saturn":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="38%" cy="30%" r="80%">
              <stop offset="0%" stopColor="#fef3c7" />
              <stop offset="50%" stopColor="#e6b05c" />
              <stop offset="100%" stopColor="#9a5c22" />
            </radialGradient>
            <radialGradient id={shade} cx="36%" cy="28%" r="82%">
              <stop offset="58%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#000" stopOpacity="0.38" />
            </radialGradient>
            <clipPath id={clip}>
              <circle cx="64" cy="64" r="33" />
            </clipPath>
          </defs>
          <g transform="rotate(-16 64 64)">
            <path
              d="M8 64A56 15 0 0 1 120 64"
              fill="none"
              stroke="#c89d5d"
              strokeWidth="8"
              opacity="0.72"
            />
            <path
              d="M8 64A56 15 0 0 1 120 64"
              fill="none"
              stroke="#fde68a"
              strokeWidth="2.4"
              opacity="0.75"
            />
          </g>
          <circle cx="64" cy="64" r="33" fill={`url(#${g})`} />
          <g clipPath={`url(#${clip})`}>
            <rect x="24" y="42" width="80" height="7" fill="#fff3cf" opacity="0.36" />
            <rect x="24" y="59" width="80" height="8" fill="#a4682b" opacity="0.32" />
            <rect x="24" y="75" width="80" height="6" fill="#fff0c2" opacity="0.28" />
            <circle cx="64" cy="64" r="33" fill={`url(#${shade})`} />
          </g>
          <g transform="rotate(-16 64 64)">
            <path
              d="M120 64A56 15 0 0 1 8 64"
              fill="none"
              stroke="#efd09c"
              strokeWidth="7.5"
              strokeLinecap="round"
            />
            <path d="M120 64A56 15 0 0 1 8 64" fill="none" stroke="#9b6e35" strokeWidth="2" />
          </g>
        </>
      );

    case "asteroid":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="38%" cy="32%" r="78%">
              <stop offset="0%" stopColor="#f0d5b5" />
              <stop offset="55%" stopColor="#b08968" />
              <stop offset="100%" stopColor="#634832" />
            </radialGradient>
            <radialGradient id={shade} cx="36%" cy="30%" r="82%">
              <stop offset="58%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#000" stopOpacity="0.4" />
            </radialGradient>
            <clipPath id={clip}>
              <path d="M96 57Q99.5 66 98.8 77Q98 88 89 95Q80 102 69 103Q58 104 49 98Q40 93 32 85Q24 77 24 66Q24 54 31.5 45.5Q39 37 49 32.5Q59 28 69 31Q79 34 86 41Q92.5 48 96 57Z" />
            </clipPath>
          </defs>
          <circle cx="17" cy="28" r="5" fill={`url(#${g})`} />
          <circle cx="112" cy="22" r="6" fill={`url(#${g})`} />
          <circle cx="114" cy="100" r="4" fill={`url(#${g})`} />
          <circle cx="15" cy="96" r="5" fill={`url(#${g})`} />
          <path
            d="M96 57Q99.5 66 98.8 77Q98 88 89 95Q80 102 69 103Q58 104 49 98Q40 93 32 85Q24 77 24 66Q24 54 31.5 45.5Q39 37 49 32.5Q59 28 69 31Q79 34 86 41Q92.5 48 96 57Z"
            fill={`url(#${g})`}
          />
          <g clipPath={`url(#${clip})`}>
            <ellipse cx="41" cy="49" rx="7.2" ry="6.2" fill="#7c5c42" />
            <ellipse cx="42.4" cy="50.4" rx="5.4" ry="4.5" fill="#c09b77" opacity="0.55" />
            <ellipse cx="87" cy="83" rx="7.6" ry="6.8" fill="#7c5c42" />
            <ellipse cx="88.2" cy="84.4" rx="5.8" ry="4.8" fill="#c09b77" opacity="0.5" />
            <ellipse cx="85" cy="46" rx="4.8" ry="4.2" fill="#7c5c42" />
            <circle cx="64" cy="66" r="44" fill={`url(#${shade})`} />
          </g>
        </>
      );

    case "nebula":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="42%" cy="35%" r="72%">
              <stop offset="0%" stopColor="#fdf4ff" />
              <stop offset="32%" stopColor="#f472b6" />
              <stop offset="68%" stopColor="#9333ea" />
              <stop offset="100%" stopColor="#312e81" />
            </radialGradient>
            <radialGradient id={g2} cx="65%" cy="72%" r="60%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.6" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
            </radialGradient>
          </defs>
          <path
            d="M36 88C20 86 14 70 22 57C18 42 32 28 48 33C56 20 78 20 85 35C102 34 114 48 106 64C112 78 100 94 84 92C76 102 52 102 44 92Z"
            fill={`url(#${g})`}
          />
          <circle cx="72" cy="74" r="34" fill={`url(#${g2})`} />
          <path
            d="M26 24Q26 28 30 28Q26 28 26 32Q26 28 22 28Q26 28 26 24Z"
            fill="#a5f3fc"
            data-mascot-part="spark"
          />
          <path
            d="M104 26Q104 30 108 30Q104 30 104 34Q104 30 100 30Q104 30 104 26Z"
            fill="#f5d0fe"
            data-mascot-part="spark"
          />
          <circle cx="24" cy="96" r="2.2" fill="#e879f9" />
        </>
      );

    case "black-hole":
      return (
        <>
          <defs>
            <linearGradient id={g2} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#7c3aed" />
              <stop offset="28%" stopColor="#f97316" />
              <stop offset="50%" stopColor="#fef08a" />
              <stop offset="72%" stopColor="#fb923c" />
              <stop offset="100%" stopColor="#7c3aed" />
            </linearGradient>
            <radialGradient id={g} cx="50%" cy="46%" r="55%">
              <stop offset="72%" stopColor="#07040d" />
              <stop offset="100%" stopColor="#23103a" />
            </radialGradient>
          </defs>
          <g transform="rotate(-18 64 64)">
            <circle
              cx="64"
              cy="64"
              r="36"
              fill="none"
              stroke="#c084fc"
              strokeWidth="7"
              opacity="0.35"
            />
            <path
              d="M12 64A52 17 0 0 1 116 64"
              fill="none"
              stroke={`url(#${g2})`}
              strokeWidth="8"
              strokeLinecap="round"
              opacity="0.85"
            />
          </g>
          <circle
            cx="64"
            cy="64"
            r="31"
            fill="none"
            stroke="#fde68a"
            strokeWidth="2.8"
            opacity="0.9"
          />
          <circle cx="64" cy="64" r="29.5" fill={`url(#${g})`} />
          <g transform="rotate(-18 64 64)">
            <path
              d="M116 64A52 17 0 0 1 12 64"
              fill="none"
              stroke={`url(#${g2})`}
              strokeWidth="7.5"
              strokeLinecap="round"
            />
          </g>
        </>
      );

    case "sun":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="38%" cy="32%" r="76%">
              <stop offset="0%" stopColor="#fff9c4" />
              <stop offset="48%" stopColor="#ffc833" />
              <stop offset="100%" stopColor="#f77f00" />
            </radialGradient>
            <radialGradient id={g2} cx="50%" cy="50%" r="54%">
              <stop offset="0%" stopColor="#ff9500" stopOpacity="0.52" />
              <stop offset="100%" stopColor="#ff9500" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="64" cy="64" r="58" fill={`url(#${g2})`} />
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((angle) => (
            <path
              key={angle}
              d="M58 26 L64 10 L70 26 Z"
              fill={angle % 60 === 0 ? "#ff9f1c" : "#ffbe0b"}
              transform={`rotate(${angle} 64 64)`}
            />
          ))}
          <circle cx="64" cy="64" r="37" fill={`url(#${g})`} />
          <ellipse
            cx="50"
            cy="44"
            rx="10"
            ry="5"
            fill="#ffffff"
            opacity="0.32"
            transform="rotate(-24 50 44)"
          />
        </>
      );

    case "earth":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="36%" cy="30%" r="78%">
              <stop offset="0%" stopColor="#7dd3fc" />
              <stop offset="48%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#1e3a8a" />
            </radialGradient>
            <radialGradient id={shade} cx="34%" cy="28%" r="82%">
              <stop offset="56%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#000" stopOpacity="0.34" />
            </radialGradient>
            <clipPath id={clip}>
              <circle cx="64" cy="64" r="43" />
            </clipPath>
          </defs>
          <circle cx="64" cy="64" r="46" fill="#38bdf8" opacity="0.22" />
          <circle cx="64" cy="64" r="43" fill={`url(#${g})`} />
          <g clipPath={`url(#${clip})`}>
            <path d="M22 44Q38 30 56 38Q62 48 48 56Q36 62 24 54Z" fill="#34d399" opacity="0.92" />
            <path d="M74 34Q96 32 106 50Q98 66 84 60Q72 52 74 34Z" fill="#22c55e" opacity="0.9" />
            <path d="M62 78Q82 74 96 88Q86 106 66 100Q56 90 62 78Z" fill="#34d399" opacity="0.88" />
            <ellipse cx="46" cy="36" rx="14" ry="4" fill="#ffffff" opacity="0.52" />
            <ellipse cx="86" cy="72" rx="12" ry="3.5" fill="#ffffff" opacity="0.45" />
            <circle cx="64" cy="64" r="43" fill={`url(#${shade})`} />
          </g>
        </>
      );

    case "ice-giant":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="36%" cy="30%" r="80%">
              <stop offset="0%" stopColor="#ecfeff" />
              <stop offset="44%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#0369a1" />
            </radialGradient>
            <radialGradient id={shade} cx="34%" cy="28%" r="82%">
              <stop offset="56%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#082f49" stopOpacity="0.34" />
            </radialGradient>
            <clipPath id={clip}>
              <circle cx="64" cy="64" r="35" />
            </clipPath>
          </defs>
          <g transform="rotate(24 64 64)">
            <path
              d="M12 64A52 13 0 0 1 116 64"
              fill="none"
              stroke="#bae6fd"
              strokeWidth="5"
              opacity="0.7"
            />
          </g>
          <circle cx="64" cy="64" r="35" fill={`url(#${g})`} />
          <g clipPath={`url(#${clip})`}>
            <rect x="24" y="42" width="80" height="7" fill="#e0f2fe" opacity="0.35" />
            <rect x="24" y="72" width="80" height="6" fill="#7dd3fc" opacity="0.3" />
            <circle cx="64" cy="64" r="35" fill={`url(#${shade})`} />
          </g>
          <g transform="rotate(24 64 64)">
            <path
              d="M116 64A52 13 0 0 1 12 64"
              fill="none"
              stroke="#e0f2fe"
              strokeWidth="5.5"
              strokeLinecap="round"
              opacity="0.92"
            />
          </g>
        </>
      );

    case "mars":
      return (
        <>
          <defs>
            <radialGradient id={g} cx="36%" cy="30%" r="78%">
              <stop offset="0%" stopColor="#fdba74" />
              <stop offset="46%" stopColor="#ea580c" />
              <stop offset="100%" stopColor="#991b1b" />
            </radialGradient>
            <radialGradient id={shade} cx="34%" cy="28%" r="82%">
              <stop offset="56%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#450a0a" stopOpacity="0.38" />
            </radialGradient>
            <clipPath id={clip}>
              <circle cx="64" cy="64" r="43" />
            </clipPath>
          </defs>
          <circle cx="64" cy="64" r="43" fill={`url(#${g})`} />
          <g clipPath={`url(#${clip})`}>
            <ellipse cx="64" cy="23" rx="22" ry="7" fill="#ffedd5" opacity="0.55" />
            <circle cx="40" cy="48" r="6.5" fill="#9a3412" opacity="0.38" />
            <circle cx="88" cy="80" r="8" fill="#9a3412" opacity="0.35" />
            <path
              d="M24 84Q56 76 92 92"
              fill="none"
              stroke="#7c2d12"
              strokeWidth="5"
              strokeLinecap="round"
              opacity="0.35"
            />
            <circle cx="64" cy="64" r="43" fill={`url(#${shade})`} />
          </g>
          <ellipse
            cx="48"
            cy="38"
            rx="10"
            ry="4.5"
            fill="#ffffff"
            opacity="0.28"
            transform="rotate(-24 48 38)"
          />
        </>
      );
  }
}

function FaceOverlay({
  characterId,
  expression,
}: {
  readonly characterId: BotCharacterId;
  readonly expression: BotExpression;
}) {
  const { face } = MASCOT_CHARACTERS[characterId];
  const geom = EXPRESSION_GEOMETRY[expression];

  const renderEye = (eye: typeof geom.leftEye, key: string) => {
    if (eye.kind === "oval") {
      return (
        <g key={key} data-mascot-part="blink">
          <ellipse cx={eye.cx} cy={eye.cy} rx={eye.rx} ry={eye.ry} fill={face.ink} />
          <circle
            cx={eye.cx + eye.pupilDx}
            cy={eye.cy + eye.pupilDy}
            r={Math.max(1.3, eye.rx * 0.36)}
            fill={face.shine}
            opacity="0.95"
          />
          <circle
            cx={eye.cx - eye.pupilDx * 0.7}
            cy={eye.cy + eye.ry * 0.36}
            r={Math.max(0.75, eye.rx * 0.19)}
            fill={face.shine}
            opacity="0.65"
          />
        </g>
      );
    }
    if (eye.kind === "arc") {
      return (
        <path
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
      <g key={key} stroke={face.ink} strokeWidth={eye.strokeWidth} strokeLinecap="round">
        <path d={`M ${eye.cx - eye.r} ${eye.cy - eye.r} L ${eye.cx + eye.r} ${eye.cy + eye.r}`} />
        <path d={`M ${eye.cx + eye.r} ${eye.cy - eye.r} L ${eye.cx - eye.r} ${eye.cy + eye.r}`} />
      </g>
    );
  };

  return (
    <g transform={`translate(${face.cx} ${face.cy}) scale(${face.scale})`}>
      {/* Soft rosy cheeks */}
      <ellipse
        cx="-17.5"
        cy="5.8"
        rx="4.4"
        ry="2.5"
        fill={face.cheek}
        opacity={geom.cheekOpacity}
      />
      <ellipse cx="17.5" cy="5.8" rx="4.4" ry="2.5" fill={face.cheek} opacity={geom.cheekOpacity} />

      {/* Browsing translucent holographic visor */}
      {geom.accessory === "browsing-visor" ? (
        <g>
          <rect
            x="-21"
            y="-8.5"
            width="42"
            height="14.5"
            rx="7"
            fill="#38bdf8"
            fillOpacity="0.28"
            stroke="#7dd3fc"
            strokeWidth="1.6"
          />
          <rect
            x="-4"
            y="-7.2"
            width="7"
            height="12"
            rx="3"
            fill="#e0f2fe"
            opacity="0.55"
            data-mascot-part="scan"
          />
        </g>
      ) : null}

      {/* Eyes */}
      {renderEye(geom.leftEye, "left")}
      {renderEye(geom.rightEye, "right")}

      {/* Brows */}
      {geom.leftBrow ? (
        <path
          d={geom.leftBrow}
          fill="none"
          stroke={face.ink}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      ) : null}
      {geom.rightBrow ? (
        <path
          d={geom.rightBrow}
          fill="none"
          stroke={face.ink}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      ) : null}

      {/* Mouth */}
      {geom.mouth.kind === "stroke" ? (
        <path
          d={geom.mouth.d}
          fill="none"
          stroke={face.ink}
          strokeWidth={geom.mouth.strokeWidth}
          strokeLinecap="round"
        />
      ) : geom.mouth.kind === "circle" ? (
        <circle cx={geom.mouth.cx} cy={geom.mouth.cy} r={geom.mouth.r} fill={face.ink} />
      ) : (
        <g>
          <path d={geom.mouth.d} fill={face.ink} />
          <ellipse cx="0" cy="11.2" rx="3.2" ry="1.6" fill={face.cheek} opacity="0.85" />
        </g>
      )}
    </g>
  );
}

function ExpressionAccessories({
  expression,
  accent,
}: {
  readonly expression: BotExpression;
  readonly accent: string;
}) {
  const accessory = EXPRESSION_GEOMETRY[expression].accessory;
  if (!accessory || accessory === "browsing-visor") return null;

  if (accessory === "thought-dots") {
    return (
      <g data-mascot-part="spark">
        <circle cx="98" cy="28" r="3.4" fill="#c4b5fd" />
        <circle cx="108" cy="19" r="5" fill="#e9d5ff" />
        <circle cx="117" cy="11" r="6.4" fill="#ffffff" opacity="0.92" />
      </g>
    );
  }
  if (accessory === "working-sparks") {
    return (
      <g data-mascot-part="spark">
        <path d="M18 28L22 20L26 28L22 36Z" fill="#fb923c" />
        <path d="M104 20L108 12L112 20L108 28Z" fill={accent} />
      </g>
    );
  }
  if (accessory === "waiting-ping") {
    return (
      <g data-mascot-part="spark">
        <circle cx="106" cy="22" r="10" fill="#f59e0b" />
        <rect x="104.2" y="15.8" width="3.6" height="7.4" rx="1.8" fill="#18120c" />
        <circle cx="106" cy="26.8" r="2" fill="#18120c" />
      </g>
    );
  }
  if (accessory === "happy-sparks") {
    return (
      <g data-mascot-part="spark">
        <path d="M22 18Q22 25 29 25Q22 25 22 32Q22 25 15 25Q22 25 22 18Z" fill="#fde047" />
        <path d="M106 16Q106 23 113 23Q106 23 106 30Q106 23 99 23Q106 23 106 16Z" fill="#4ade80" />
        <path d="M64 6Q64 11 69 11Q64 11 64 16Q64 11 59 11Q64 11 64 6Z" fill="#ffffff" />
      </g>
    );
  }
  if (accessory === "sleep-z") {
    return (
      <g
        data-mascot-part="spark"
        fill="#94a3b8"
        fontWeight="700"
        fontFamily="system-ui, sans-serif"
      >
        <text x="92" y="34" fontSize="13">
          z
        </text>
        <text x="103" y="23" fontSize="17">
          Z
        </text>
      </g>
    );
  }
  return null;
}

export function BotAvatar({
  avatar,
  size,
  expression = "idle",
  animated = true,
  className,
  style,
}: {
  avatar: UniversalBotAvatar;
  size: number;
  expression?: BotExpression;
  animated?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const pageVisible = usePageVisible();

  if (avatar.kind === "image") {
    const meta = expressionMeta(expression);
    const showRing = expression !== "idle";
    return (
      <span
        data-bot-expression={expression}
        style={{
          width: size,
          height: size,
          ...(showRing ? { boxShadow: `0 0 0 2px ${meta.ringColor}` } : {}),
          ...style,
        }}
        className={cn(
          "relative inline-flex shrink-0 select-none overflow-hidden rounded-full",
          className,
        )}
      >
        <img
          alt=""
          draggable={false}
          width={size}
          height={size}
          src={avatar.dataUrl}
          className="size-full object-cover"
        />
      </span>
    );
  }

  const characterId = resolveMascotCharacterId(avatar.id);
  const character = MASCOT_CHARACTERS[characterId];
  const shouldAnimate = animated && size >= 20 && pageVisible;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      data-bot-character={characterId}
      data-expression={expression}
      data-mascot-animated={shouldAnimate ? "true" : undefined}
      style={{ width: size, height: size, ...style }}
      className={cn("shrink-0 select-none overflow-visible", className)}
    >
      <g data-mascot-part="body">
        <CharacterBody id={characterId} uid={uid} />
        <FaceOverlay characterId={characterId} expression={expression} />
      </g>
      <ExpressionAccessories expression={expression} accent={character.face.accent} />
    </svg>
  );
}
