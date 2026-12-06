import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { deriveBotStatusFromThreads } from "@t3tools/shared/universal/botStatus";
import { ArrowUpIcon, SettingsIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "../../components/ui/button";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import {
  chatProviderInstanceEntries,
  isProviderInstancePickerReady,
  resolveChatModelSelection,
} from "../../providerInstances";
import { useVisibleThreadShells } from "../../state/entities";
import { primaryServerProvidersAtom, primaryServerSettingsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { chatTitleFromMessage } from "../chatHistory";
import { StartPanel } from "../StartPanel";
import { universalBotStartThread } from "../state";
import { UniversalModelPicker } from "../UniversalModelPicker";
import { BotAvatar } from "./BotAvatar";
import { BotDialog } from "./BotDialog";
import {
  applyBotMention,
  BotMentionPopup,
  botMentionQueryAt,
  filterBotMentions,
} from "./BotMentionPopup";
import { threadsOfBot, type Bot } from "./botModel";
import { BotStatusBadge } from "./BotStatusDot";
import { useAppRequests } from "./useAppRequests";
import { useBots } from "./useBots";
import { UkiWordmark } from "../UkiWordmark";

/** The start of a new conversation with a bot. Its first message creates the thread. */
export function BotHome({
  environmentId,
  bot,
  onChanged,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  onChanged: () => void;
}) {
  const providers = useAtomValue(primaryServerProvidersAtom);
  const serverSettings = useAtomValue(primaryServerSettingsAtom);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const entries = chatProviderInstanceEntries(providers, settings);
  const [chosen, setChosen] = useState<ModelSelection | null>(null);
  const selection =
    chosen ??
    resolveChatModelSelection(
      providers,
      entries,
      bot.modelSelection ?? settings.universalChatModelSelection,
    );
  const activeEntry = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const ready = activeEntry !== undefined && isProviderInstancePickerReady(activeEntry);
  const [message, setMessage] = useState("");
  const [caret, setCaret] = useState(0);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const start = useAtomCommand(universalBotStartThread, { reportFailure: false });
  const navigate = useNavigate();
  const threads = useVisibleThreadShells();
  const appRequests = useAppRequests(environmentId);
  const { bots: allBots } = useBots(environmentId);
  const botStatus = deriveBotStatusFromThreads(threadsOfBot(bot, threads), {
    hasPendingAppRequests: appRequests.some((item) => item.botId === bot.id),
  });

  const mention = botMentionQueryAt(message, caret);
  const mentionOptions =
    mention && mention.start !== dismissedAt
      ? filterBotMentions(allBots, mention.query, bot.id)
      : [];
  const mentionOpen = mentionOptions.length > 0;
  const activeMention = mentionOptions[Math.min(highlighted, mentionOptions.length - 1)];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores caret after selecting a bot @mention.
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    fieldRef.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  const selectMention = (picked: Bot) => {
    if (!mention) return;
    const next = applyBotMention(message, mention, caret, picked.handle);
    pendingCaret.current = next.caret;
    setMessage(next.text);
    setCaret(next.caret);
    setHighlighted(0);
    setDismissedAt(null);
    fieldRef.current?.focus();
  };

  const send = async () => {
    const text = message.trim();
    if (!selection || !ready || !text || busy) return;
    // A retry after a dropped connection reuses the id, so it can't start a second thread.
    if (request.current?.key !== text) request.current = { key: text, id: randomUUID() };
    setBusy(true);
    setError("");
    try {
      const result = await start({
        environmentId,
        input: {
          botId: bot.id,
          requestId: request.current.id,
          title: chatTitleFromMessage(text),
          firstMessage: text,
          modelSelection: selection,
        },
      });
      if (result._tag === "Success") {
        await navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: result.value.threadId },
        });
      } else {
        setError("That message couldn't be sent. Your text is still here, so you can try again.");
      }
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (mentionOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlighted((index) => (index + step + mentionOptions.length) % mentionOptions.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        if (activeMention) selectMention(activeMention);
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
      void send();
    }
  };

  return (
    <div className="flex min-h-[70vh] flex-col justify-center gap-5">
      <div className="flex flex-col items-center gap-2 text-center">
        <UkiWordmark />
        <BotAvatar
          avatar={bot.avatar}
          size={104}
          expression={busy ? "thinking" : error ? "error" : "idle"}
        />
        <div className="flex items-center gap-1">
          <h1 data-universal-heading className="text-3xl font-semibold tracking-tight">
            {bot.name}
          </h1>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Settings for ${bot.name}`}
            onClick={() => setEditing(true)}
          >
            <SettingsIcon aria-hidden />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">@{bot.handle}</p>
        {botStatus !== "idle" ? <BotStatusBadge status={botStatus} /> : null}
      </div>
      <form
        data-uki-composer
        className="relative rounded-2xl border border-border bg-card p-3 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <BotMentionPopup
          id="bot-home-mention-list"
          options={mentionOptions}
          highlighted={highlighted}
          onSelect={selectMention}
          onHighlight={setHighlighted}
        />
        <textarea
          ref={fieldRef}
          autoFocus
          aria-label="Message"
          aria-autocomplete="list"
          aria-controls={mentionOpen ? "bot-home-mention-list" : undefined}
          className="max-h-64 min-h-20 w-full resize-none bg-transparent p-2 text-base outline-none field-sizing-content placeholder:text-muted-foreground"
          placeholder={`Message ${bot.name}`}
          value={message}
          onChange={(event) => {
            setMessage(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            setHighlighted(0);
            setDismissedAt(null);
          }}
          onClick={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
        />
        <div className="flex items-center justify-end gap-2">
          {selection ? (
            <UniversalModelPicker
              environmentId={environmentId}
              providers={providers}
              settings={settings}
              entries={entries}
              selection={selection}
              popupAlign="end"
              onChange={setChosen}
              onOpenProviderSetup={() => void navigate({ to: "/settings/chat-providers" })}
            />
          ) : null}
          <Button
            type="submit"
            size="icon-sm"
            aria-label="Send message"
            disabled={!ready || !message.trim() || busy}
          >
            <ArrowUpIcon aria-hidden />
          </Button>
        </div>
      </form>
      {error ? (
        <p role="alert" className="text-center text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {!ready ? (
        <StartPanel
          environmentId={environmentId}
          intro={`Connect an AI provider so ${bot.name} can answer.`}
        />
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          {bot.permission === "full-access"
            ? `${bot.name} can use your whole computer without asking. Change this in its settings.`
            : bot.permission === "auto-accept-edits"
              ? `${bot.name} changes files on its own, and asks before running commands.`
              : `${bot.name} asks before running commands or changing files.`}
        </p>
      )}
      {editing ? (
        <BotDialog
          key={bot.id}
          environmentId={environmentId}
          bot={bot}
          open={editing}
          onOpenChange={setEditing}
          onSaved={onChanged}
        />
      ) : null}
    </div>
  );
}
