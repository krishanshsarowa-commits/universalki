import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ArrowUpIcon,
  FolderOpenIcon,
  PaperclipIcon,
  PlusIcon,
  PresentationIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { shouldHandleComposerAttachmentPaste } from "../components/chat/composerAttachmentFiles";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { mergeEnvironmentSettings, useClientSettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import {
  chatProviderInstanceEntries,
  isProviderInstancePickerReady,
  resolveChatModelSelection,
} from "../providerInstances";
import { primaryServerProvidersAtom, primaryServerSettingsAtom } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { ChatStartAttachmentList, useChatStartAttachments } from "./ChatHomeAttachments";
import { chatStartText } from "./chatStartFiles";
import { chatRequestForTool, type ChatTool } from "./chatHistory";
import { StartPanel } from "./StartPanel";
import { universalPrepare, universalRecords } from "./state";
import { UkiWordmark } from "./UkiWordmark";
import { UniversalModelPicker } from "./UniversalModelPicker";
import {
  applyBotMention,
  BotMentionPopup,
  botMentionQueryAt,
  filterBotMentions,
} from "./bots/BotMentionPopup";
import type { Bot } from "./bots/botModel";
import { useBots } from "./bots/useBots";

const TOOL_LABELS: Readonly<Record<Exclude<ChatTool, "chat">, string>> = {
  research: "Research",
  "slides-guided": "Slides · approve the plan first",
  "slides-fast": "Slides · create directly",
};

export function ChatHome({
  environmentId,
  initialTool = "chat",
}: {
  environmentId: EnvironmentId;
  initialTool?: ChatTool;
}) {
  const providers = useAtomValue(primaryServerProvidersAtom);
  const serverSettings = useAtomValue(primaryServerSettingsAtom);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const entries = chatProviderInstanceEntries(providers, settings);
  const [chosen, setChosen] = useState<ModelSelection | null>(null);
  const selection =
    chosen ?? resolveChatModelSelection(providers, entries, settings.universalChatModelSelection);
  const activeEntry = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const ready = activeEntry !== undefined && isProviderInstancePickerReady(activeEntry);
  const [message, setMessage] = useState("");
  const [caret, setCaret] = useState(0);
  const [highlighted, setHighlighted] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [tool, setTool] = useState<ChatTool>(initialTool);
  const [showContext, setShowContext] = useState(false);
  const [driveIds, setDriveIds] = useState<ReadonlyArray<string>>([]);
  const [memoryIds, setMemoryIds] = useState<ReadonlyArray<string>>([]);
  const [importId, setImportId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const files = useChatStartAttachments(environmentId);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const prepare = useAtomCommand(universalPrepare, "Start chat");
  const navigate = useNavigate();
  const { bots: allBots } = useBots(environmentId);

  const mention = botMentionQueryAt(message, caret);
  const mentionOptions =
    mention && mention.start !== dismissedAt ? filterBotMentions(allBots, mention.query) : [];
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

  const start = chatStartText(
    message,
    files.attachments.map((attachment) => attachment.name),
  );
  const send = async () => {
    if (!selection || !ready || !start.text || busy || files.notReady) return;
    setBusy(true);
    setError("");
    try {
      const attachments = await files.forSending();
      if (attachments === null) {
        setError("A file isn't ready yet. Wait for it to finish, or retry it.");
        return;
      }
      const details = {
        ...chatRequestForTool(tool, start.text),
        title: start.title,
        modelSelection: selection,
        driveIds,
        memoryIds,
        ...(importId ? { importId } : {}),
        ...(attachments.length > 0 ? { firstMessageAttachments: attachments } : {}),
      };
      const key = JSON.stringify(details);
      // A retry after a dropped connection reuses the id, so it can't start a second chat.
      if (request.current?.key !== key) request.current = { key, id: randomUUID() };
      const result = await prepare({
        environmentId,
        input: { ...details, requestId: request.current.id },
      });
      if (result._tag === "Success") {
        await navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: result.value.threadId },
        });
      } else {
        const failure = squashAtomCommandFailure(result);
        // The PC's own words when it refused something specific, such as a file that expired.
        setError(
          isInvalidDataError(failure)
            ? `${failure.message} Your text is still here.`
            : "That message couldn't be sent. Your text is still here, so you can try again.",
        );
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
  const contextCount = driveIds.length + memoryIds.length + (importId ? 1 : 0);
  return (
    <div className="flex min-h-[70vh] flex-col justify-center gap-6">
      <UkiWordmark />
      <h1 data-universal-heading className="text-center text-3xl font-semibold tracking-tight">
        What would you like to explore?
      </h1>
      <form
        data-uki-composer
        className={`relative rounded-2xl border bg-card p-3 shadow-sm ${
          dragging ? "border-ring ring-2 ring-ring/40" : "border-border"
        }`}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          setDragging(false);
          if (event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          event.stopPropagation();
          void files.add(Array.from(event.dataTransfer.files));
        }}
      >
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? []);
            // Cleared so picking the same file again still counts.
            event.currentTarget.value = "";
            void files.add(picked);
          }}
        />
        <BotMentionPopup
          id="chat-home-mention-list"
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
          aria-controls={mentionOpen ? "chat-home-mention-list" : undefined}
          className="max-h-64 min-h-20 w-full resize-none bg-transparent p-2 text-base outline-none field-sizing-content placeholder:text-muted-foreground"
          placeholder="Ask anything"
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
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files);
            if (
              !shouldHandleComposerAttachmentPaste({
                files: pasted,
                plainText: event.clipboardData.getData("text/plain"),
              })
            )
              return;
            event.preventDefault();
            void files.add(pasted);
          }}
        />
        <ChatStartAttachmentList attachments={files} />
        {files.problem ? (
          <p role="status" className="px-2 pb-2 text-xs text-destructive">
            {files.problem}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Add tools and files"
                />
              }
            >
              <PlusIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup side="top" align="start">
              <MenuGroup>
                <MenuGroupLabel>Tools</MenuGroupLabel>
                <MenuItem onClick={() => setTool("research")}>
                  <SearchIcon aria-hidden />
                  Research
                </MenuItem>
                <MenuItem onClick={() => setTool("slides-guided")}>
                  <PresentationIcon aria-hidden />
                  Slides · approve the plan first
                </MenuItem>
                <MenuItem onClick={() => setTool("slides-fast")}>
                  <PresentationIcon aria-hidden />
                  Slides · create directly
                </MenuItem>
              </MenuGroup>
              <MenuSeparator />
              <MenuItem onClick={() => fileInput.current?.click()}>
                <PaperclipIcon aria-hidden />
                Attach files
              </MenuItem>
              <MenuItem onClick={() => setShowContext(true)}>
                <FolderOpenIcon aria-hidden />
                Add saved work
              </MenuItem>
            </MenuPopup>
          </Menu>
          {tool !== "chat" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-xs">
              {TOOL_LABELS[tool]}
              <button
                type="button"
                className="cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={`Remove ${TOOL_LABELS[tool]}`}
                onClick={() => setTool("chat")}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </span>
          ) : null}
          {contextCount > 0 ? (
            <button
              type="button"
              className="cursor-pointer rounded-full bg-accent px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setShowContext((open) => !open)}
            >
              {contextCount} saved {contextCount === 1 ? "item" : "items"}
            </button>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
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
              disabled={!ready || !start.text || busy || files.notReady !== null}
            >
              <ArrowUpIcon aria-hidden />
            </Button>
          </div>
        </div>
      </form>
      {showContext ? (
        <SavedWorkPicker
          environmentId={environmentId}
          driveIds={driveIds}
          memoryIds={memoryIds}
          importId={importId}
          onDriveIds={setDriveIds}
          onMemoryIds={setMemoryIds}
          onImportId={setImportId}
          onClose={() => setShowContext(false)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-center text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {!ready ? (
        <StartPanel
          environmentId={environmentId}
          intro="Connect an AI provider to start chatting."
        />
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          Web search and page reading run automatically. Anything else asks you first.
        </p>
      )}
    </div>
  );
}

function isInvalidDataError(
  failure: unknown,
): failure is { readonly message: string; readonly category: "invalid-data" } {
  return (
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    failure._tag === "UniversalError" &&
    "category" in failure &&
    failure.category === "invalid-data" &&
    "message" in failure &&
    typeof failure.message === "string"
  );
}

function SavedWorkPicker(props: {
  environmentId: EnvironmentId;
  driveIds: ReadonlyArray<string>;
  memoryIds: ReadonlyArray<string>;
  importId: string;
  onDriveIds: (ids: ReadonlyArray<string>) => void;
  onMemoryIds: (ids: ReadonlyArray<string>) => void;
  onImportId: (id: string) => void;
  onClose: () => void;
}) {
  const { environmentId, driveIds, memoryIds } = props;
  const conversations = AsyncResult.getOrElse(
    useAtomValue(
      universalRecords({
        environmentId,
        input: { kind: "conversation", metadataOnly: true, limit: 200 },
      }),
    ),
    () => [],
  );
  const drive = AsyncResult.getOrElse(
    useAtomValue(
      universalRecords({ environmentId, input: { kind: "drive", metadataOnly: true, limit: 200 } }),
    ),
    () => [],
  );
  const memories = AsyncResult.getOrElse(
    useAtomValue(universalRecords({ environmentId, input: { kind: "memory", limit: 200 } })),
    () => [],
  );
  const toggle = (list: ReadonlyArray<string>, id: string, on: boolean) =>
    on ? [...list, id] : list.filter((entry) => entry !== id);
  const imported = conversations.filter((record) => !record.threadId);
  return (
    <section
      aria-label="Add saved work"
      className="space-y-4 rounded-xl border border-border bg-card p-4 text-sm"
    >
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Add saved work to this chat</h2>
        <Button type="button" size="xs" variant="outline" onClick={props.onClose}>
          Done
        </Button>
      </div>
      {imported.length ? (
        <label className="block space-y-1">
          <span>Continue an imported conversation</span>
          <select
            className="w-full rounded-lg border border-input bg-background px-3 py-2"
            value={props.importId}
            onChange={(event) => props.onImportId(event.target.value)}
          >
            <option value="">None</option>
            {imported.map((record) => (
              <option key={record.id} value={record.id}>
                {record.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <fieldset className="max-h-40 space-y-1 overflow-y-auto">
        <legend className="mb-1">Drive files · only what you select is shared</legend>
        {drive.length ? (
          drive.map((record) => (
            <label key={record.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={driveIds.includes(record.id)}
                disabled={!driveIds.includes(record.id) && driveIds.length >= 20}
                onChange={(event) =>
                  props.onDriveIds(toggle(driveIds, record.id, event.target.checked))
                }
              />
              {record.title}
            </label>
          ))
        ) : (
          <p className="text-muted-foreground">No saved files yet.</p>
        )}
      </fieldset>
      <fieldset className="max-h-40 space-y-1 overflow-y-auto">
        <legend className="mb-1">Memory · only what you select is shared</legend>
        {memories.length ? (
          memories.map((record) => (
            <label key={record.id} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={memoryIds.includes(record.id)}
                disabled={!memoryIds.includes(record.id) && memoryIds.length >= 20}
                onChange={(event) =>
                  props.onMemoryIds(toggle(memoryIds, record.id, event.target.checked))
                }
              />
              {typeof record.data["text"] === "string" ? record.data["text"] : record.title}
            </label>
          ))
        ) : (
          <p className="text-muted-foreground">No saved memories yet.</p>
        )}
      </fieldset>
    </section>
  );
}
