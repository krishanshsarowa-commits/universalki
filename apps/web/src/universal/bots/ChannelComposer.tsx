import type { EnvironmentId, UniversalChannel, UniversalChannelMessage } from "@t3tools/contracts";
import { ArrowUpIcon, AtSignIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "../../components/ui/button";
import { cn, randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { universalChannelSend } from "../state";
import { BotAvatar } from "./BotAvatar";
import type { Bot } from "./botModel";
import {
  applyMention,
  channelComposerHint,
  mentionOptions,
  mentionQueryAt,
  type MentionQuery,
} from "./channelModel";
import { failureMessage } from "./failureMessage";

/** The box to type in, with a list of who's here when you type `@`. */
export function ChannelComposer({
  environmentId,
  channel,
  members,
  allBots,
  onSent,
}: {
  environmentId: EnvironmentId;
  channel: UniversalChannel;
  members: ReadonlyArray<Bot>;
  allBots: ReadonlyArray<Bot>;
  onSent: (message: UniversalChannelMessage) => void;
}) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const field = useRef<HTMLTextAreaElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const send = useAtomCommand(universalChannelSend, { reportFailure: false });

  const mention: MentionQuery | null = mentionQueryAt(text, caret);
  const options =
    mention && mention.start !== dismissedAt ? mentionOptions(mention.query, members) : [];
  const open = options.length > 0;
  const current = options[Math.min(highlighted, options.length - 1)];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the caret after a chosen name once the text has rendered.
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    field.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  const choose = (name: string) => {
    if (!mention) return;
    const next = applyMention(text, mention, caret, name);
    pendingCaret.current = next.caret;
    setText(next.text);
    setCaret(next.caret);
    setHighlighted(0);
    field.current?.focus();
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    // A retry after a dropped connection reuses the id, so it can't post twice.
    if (request.current?.key !== trimmed) request.current = { key: trimmed, id: randomUUID() };
    setBusy(true);
    setProblem("");
    const result = await send({
      environmentId,
      input: { id: channel.id, requestId: request.current.id, text: trimmed },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(
        failureMessage(
          result.cause,
          "That message couldn't be sent. Your text is still here, so you can try again.",
        ),
      );
      return;
    }
    request.current = null;
    setText("");
    setCaret(0);
    setDismissedAt(null);
    onSent(result.value);
    field.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlighted((index) => (index + step + options.length) % options.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        if (current) choose(current.name);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedAt(mention?.start ?? null);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div className="relative">
      {open ? (
        <ul
          id="channel-mention-list"
          role="listbox"
          aria-label="Who to mention"
          className="absolute bottom-full z-20 mb-2 max-h-60 w-72 max-w-full overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
        >
          {options.map((option, index) => (
            <li
              key={option.bot?.id ?? "everyone"}
              id={`channel-mention-${index}`}
              role="option"
              aria-selected={option === current}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm",
                option === current && "bg-accent text-accent-foreground",
              )}
              // Before the field loses focus, so the caret is still where the mention is.
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option.name);
              }}
            >
              {option.bot ? (
                <BotAvatar avatar={option.bot.avatar} size={24} />
              ) : (
                <AtSignIcon className="size-6 p-1 text-muted-foreground" aria-hidden />
              )}
              <span className="truncate">{option.name}</span>
              {option.bot === null ? (
                <span className="ml-auto text-xs text-muted-foreground">All of them</span>
              ) : option.bot.id === channel.leadId ? (
                <span className="ml-auto text-xs text-muted-foreground">Lead</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        data-uki-composer
        className="rounded-2xl border border-border bg-card p-2 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={field}
            autoFocus
            aria-label={`Message ${channel.name}`}
            role="combobox"
            aria-expanded={open}
            aria-controls="channel-mention-list"
            aria-autocomplete="list"
            {...(open
              ? { "aria-activedescendant": `channel-mention-${options.indexOf(current!)}` }
              : {})}
            className="max-h-64 min-h-10 w-full resize-none bg-transparent p-2 text-base outline-none field-sizing-content placeholder:text-muted-foreground"
            placeholder={channelComposerHint(channel, allBots)}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setCaret(event.target.selectionStart);
              setHighlighted(0);
              if (mentionQueryAt(event.target.value, event.target.selectionStart) === null) {
                setDismissedAt(null);
              }
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
          />
          <Button
            type="submit"
            size="icon-sm"
            className="mb-1 shrink-0"
            aria-label="Send message"
            disabled={!text.trim() || busy}
          >
            <ArrowUpIcon aria-hidden />
          </Button>
        </div>
      </form>
      {problem ? (
        <p role="alert" className="mt-2 text-center text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
