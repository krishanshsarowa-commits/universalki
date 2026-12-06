import { cn } from "../../lib/utils";
import { BotAvatar } from "./BotAvatar";
import type { Bot } from "./botModel";

const SHOWN = 3;

/** A channel's picture is its members, overlapping, so it reads as a group at a glance. */
export function ChannelAvatars({
  members,
  size,
  className,
}: {
  members: ReadonlyArray<Bot>;
  size: number;
  className?: string;
}) {
  const shown = members.slice(0, SHOWN);
  // Together they fill about the space one picture would take, so rows line up.
  const each = shown.length > 1 ? Math.round(size * 0.68) : size;
  return (
    <span
      aria-hidden
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size, height: size }}
    >
      {shown.map((bot, index) => (
        <BotAvatar
          key={bot.id}
          avatar={bot.avatar}
          size={each}
          className="absolute"
          style={{
            // First in front, at the top left. The rest step down and to the right behind it.
            left: shown.length > 1 ? ((size - each) * index) / (shown.length - 1) : 0,
            top: shown.length > 1 ? ((size - each) * index) / (shown.length - 1) : 0,
            zIndex: SHOWN - index,
          }}
        />
      ))}
    </span>
  );
}
