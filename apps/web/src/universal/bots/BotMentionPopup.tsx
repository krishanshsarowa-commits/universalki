import { cn } from "../../lib/utils";
import { BotAvatar } from "./BotAvatar";
import type { Bot } from "./botModel";

export interface BotMentionQuery {
  readonly start: number;
  readonly query: string;
}

const MENTION_TRIGGER_RE = /(?:^|[\s([{"'])@([a-z0-9-_]*)$/i;

/** Finds an active `@handle` mention query immediately before the caret, if any. */
export function botMentionQueryAt(text: string, caret: number): BotMentionQuery | null {
  const before = text.slice(0, caret);
  const match = MENTION_TRIGGER_RE.exec(before);
  if (!match) return null;
  const query = match[1] ?? "";
  const atIndex = before.length - query.length - 1;
  return { start: atIndex, query: query.toLowerCase() };
}

/** Filters bots matching an `@handle` or name query for composer suggestions. */
export function filterBotMentions(
  bots: ReadonlyArray<Bot>,
  query: string,
  excludeBotId?: string | null,
): ReadonlyArray<Bot> {
  const needle = query.trim().toLowerCase();
  const candidates = bots.filter((bot) => bot.id !== excludeBotId);
  if (!needle) return candidates.slice(0, 8);
  return candidates
    .filter(
      (bot) => bot.handle.toLowerCase().includes(needle) || bot.name.toLowerCase().includes(needle),
    )
    .toSorted((a, b) => {
      const aPrefix = a.handle.startsWith(needle) ? 0 : 1;
      const bPrefix = b.handle.startsWith(needle) ? 0 : 1;
      return aPrefix - bPrefix || a.handle.localeCompare(b.handle);
    })
    .slice(0, 8);
}

/** Replaces the active `@query` range with `@handle ` and returns the updated text and caret. */
export function applyBotMention(
  text: string,
  mention: BotMentionQuery,
  caret: number,
  handle: string,
): { readonly text: string; readonly caret: number } {
  const insertion = `@${handle} `;
  const after = text.slice(caret);
  const trimmedAfter = after.startsWith(" ") ? after.slice(1) : after;
  const next = `${text.slice(0, mention.start)}${insertion}${trimmedAfter}`;
  return { text: next, caret: mention.start + insertion.length };
}

/** Accessible `@bot` suggestion popup for standalone composers (BotHome, ChatHome). */
export function BotMentionPopup({
  id,
  options,
  highlighted,
  onSelect,
  onHighlight,
}: {
  readonly id: string;
  readonly options: ReadonlyArray<Bot>;
  readonly highlighted: number;
  readonly onSelect: (bot: Bot) => void;
  readonly onHighlight: (index: number) => void;
}) {
  if (options.length === 0) return null;
  const activeIndex = Math.min(highlighted, options.length - 1);
  return (
    <ul
      id={id}
      role="listbox"
      aria-label="Mention a bot"
      className="absolute bottom-full left-0 z-20 mb-2 max-h-60 w-72 max-w-full overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
    >
      {options.map((bot, index) => {
        const isActive = index === activeIndex;
        return (
          <li
            key={bot.id}
            id={`${id}-${index}`}
            role="option"
            aria-selected={isActive}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm",
              isActive && "bg-accent text-accent-foreground",
            )}
            onMouseMove={() => {
              if (!isActive) onHighlight(index);
            }}
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(bot);
            }}
          >
            <BotAvatar avatar={bot.avatar} size={22} />
            <span className="truncate font-medium">@{bot.handle}</span>
            <span className="ml-auto truncate text-xs text-muted-foreground">{bot.name}</span>
          </li>
        );
      })}
    </ul>
  );
}
