import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type {
  EnvironmentId,
  ModelSelection,
  UniversalBotArchiveResult,
  UniversalBotAvatar,
  UniversalBotNotes,
  UniversalBotPermission,
  UniversalBotUsage,
} from "@t3tools/contracts";
import { sameModel, suggestBackupModels } from "@t3tools/shared/universal/backupModels";
import { normalizeBotHandle, slugifyBotHandle } from "@t3tools/shared/universal/botHandles";
import { deriveBotStatusFromThreads } from "@t3tools/shared/universal/botStatus";
import type { AppAccessLevel } from "@t3tools/shared/universal/connectedApps";
import { skillAutomationPrefill } from "@t3tools/shared/universal/memoryArchive";
import { TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { cn, randomUUID } from "../../lib/utils";
import { chatProviderInstanceEntries, resolveChatModelSelection } from "../../providerInstances";
import { primaryServerProvidersAtom, primaryServerSettingsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { UniversalModelPicker } from "../UniversalModelPicker";
import {
  universalBotCreate,
  universalBotReadArchive,
  universalBotReadNotes,
  universalBotRemove,
  universalBotUpdate,
  universalBotUsage,
  universalBotWriteNotes,
} from "../state";
import { AvatarPicker } from "./AvatarPicker";
import { asModelSelection, BackupModels } from "./BackupModels";
import { BotAutomationsSection, type AutomationPrefill } from "./BotAutomationsSection";
import {
  BOT_PERMISSIONS,
  DEFAULT_BOT_AVATAR,
  formatTokens,
  threadsOfBot,
  type Bot,
} from "./botModel";
import { BotAvatar } from "./BotAvatar";
import { BotRunLog } from "./BotRunLog";
import { BotStatusBadge } from "./BotStatusDot";
import type { BotTemplate } from "./botTemplateFormat";
import { BOT_TEMPLATES } from "./botTemplates";
import { BotSkills } from "./BotSkills";
import { failureMessage } from "./failureMessage";
import { LearnedNotes } from "./LearnedNotes";
import { BotApps } from "./BotApps";
import { useAppRequests } from "./useAppRequests";
import { useBots } from "./useBots";
import { clearBrowserProfileData } from "../../components/settings/IntegrationsSettings";
import { previewBridge } from "../../components/preview/previewBridge";
import { readEnvironmentSupportsServerBrowser, useVisibleThreadShells } from "../../state/entities";
import { previewEnvironment } from "../../state/preview";

/** The risk the person accepted when they chose this, said plainly each time it applies. */
export function FullAccessNotice({ onSwitchToAsk }: { onSwitchToAsk: () => void }) {
  return (
    <div
      role="note"
      className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <div className="space-y-1">
        <p>
          This bot can use your whole computer without asking, as you, including your files and
          saved keys. Web pages and emails it reads could try to trick it.
        </p>
        <button
          type="button"
          className="cursor-pointer underline focus-visible:outline-2 focus-visible:outline-ring"
          onClick={onSwitchToAsk}
        >
          Switch to Ask for approval
        </button>
      </div>
    </div>
  );
}

function PermissionField({
  value,
  onChange,
}: {
  value: UniversalBotPermission;
  onChange: (permission: UniversalBotPermission) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">What this bot can do</legend>
      {BOT_PERMISSIONS.map((option) => (
        <label
          key={option.id}
          className={cn(
            "flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm",
            value === option.id ? "border-ring bg-accent/40" : "border-border",
          )}
        >
          <input
            type="radio"
            name="bot-permission"
            className="mt-1"
            checked={value === option.id}
            onChange={() => onChange(option.id)}
          />
          <span>
            <span className="font-medium">{option.label}</span>
            <span className="block text-muted-foreground">{option.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** The ready-made bots, as a choice at the top of New bot. Choosing one fills the fields below. */
function TemplatePicker({
  chosen,
  onChoose,
}: {
  chosen: BotTemplate | null;
  onChoose: (template: BotTemplate | null) => void;
}) {
  const options: ReadonlyArray<BotTemplate | null> = [null, ...BOT_TEMPLATES];
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">Start from a template</legend>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {options.map((template) => {
          const selected = (chosen?.id ?? null) === (template?.id ?? null);
          return (
            <label
              key={template?.id ?? "blank"}
              className={cn(
                "flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                selected ? "border-ring bg-accent/40" : "border-border hover:bg-accent/30",
              )}
            >
              <input
                type="radio"
                name="bot-template"
                className="sr-only"
                checked={selected}
                onChange={() => onChoose(template)}
              />
              <BotAvatar
                avatar={template ? { kind: "preset", id: template.picture } : DEFAULT_BOT_AVATAR}
                size={28}
              />
              <span className="min-w-0">
                <span className="block font-medium">{template?.title ?? "Blank"}</span>
                <span className="line-clamp-2 block text-xs text-muted-foreground">
                  {template?.summary ?? "Your own name, picture and job."}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** What a template adds beyond the fields: its skills and automations, and anything to do first. */
function TemplateExtras({ template, hasModel }: { template: BotTemplate; hasModel: boolean }) {
  const lines = [
    ...(template.skills.length > 0
      ? [
          `Comes with ${template.skills.length === 1 ? "a skill" : "skills"}: ${template.skills.map((skill) => skill.name).join(", ")}.`,
        ]
      : []),
    ...template.automations.map((automation) =>
      hasModel
        ? `Comes with an automation, switched off: ${automation.title}, ${automation.when}. Switch it on from the Automations page.`
        : `Its automation, ${automation.title}, needs a model, so it's left out. Choose a model to get it.`,
    ),
    "No connected apps until you switch them on.",
    ...(template.note ? [template.note] : []),
  ];
  return (
    <div
      role="note"
      aria-label="What comes with it"
      className="rounded-lg border bg-muted/40 p-3 text-sm"
    >
      <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function NotesEditor({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot }) {
  const read = useAtomCommand(universalBotReadNotes, { reportFailure: false });
  const write = useAtomCommand(universalBotWriteNotes, { reportFailure: false });
  const readArchive = useAtomCommand(universalBotReadArchive, { reportFailure: false });
  const [notes, setNotes] = useState<UniversalBotNotes | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [archive, setArchive] = useState<UniversalBotArchiveResult | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveFailed, setArchiveFailed] = useState(false);
  const open = async () => {
    setMessage("");
    setLoadFailed(false);
    const result = await read({ environmentId, input: { id: bot.id } });
    if (result._tag === "Success") {
      setNotes(result.value);
      setText(result.value.text);
    } else {
      setLoadFailed(true);
      setMessage("These notes couldn't be read.");
    }
  };
  const openArchive = async () => {
    setArchiveBusy(true);
    setArchiveFailed(false);
    const result = await readArchive({ environmentId, input: { id: bot.id } });
    setArchiveBusy(false);
    if (result._tag === "Success") setArchive(result.value);
    else setArchiveFailed(true);
  };
  const save = async () => {
    if (!notes || busy) return;
    setBusy(true);
    const result = await write({
      environmentId,
      input: { id: bot.id, text, revision: notes.revision },
    });
    setBusy(false);
    if (result._tag === "Success") {
      setNotes(result.value);
      setMessage("Saved.");
    } else {
      setMessage(failureMessage(result.cause, "These notes couldn't be saved. Try again."));
    }
  };
  return (
    <section className="space-y-2" aria-label="Notes">
      <h3 className="text-sm font-medium">Notes</h3>
      <p className="text-sm text-muted-foreground">
        What {bot.name} remembers between conversations. It keeps these up to date itself, and you
        can correct them. Notes past 4 KB rotate automatically into the archive instead of being cut
        off.
      </p>
      {notes === null ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void open()}>
            View and edit notes
          </Button>
          {archive === null ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={archiveBusy}
              onClick={() => void openArchive()}
            >
              {archiveBusy ? "Loading archive…" : "View archived notes"}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <textarea
            aria-label="Bot notes"
            className={cn(fieldClass, "min-h-32 font-mono text-xs")}
            value={text}
            maxLength={256_000}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy || text === notes.text}
              onClick={() => void save()}
            >
              Save notes
            </Button>
            {archive === null ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={archiveBusy}
                onClick={() => void openArchive()}
              >
                {archiveBusy ? "Loading archive…" : "View archived notes"}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {message ? (
        <div className="flex items-center gap-2">
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
          {loadFailed ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void open()}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
      {archiveFailed ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <span>Archived notes couldn't be read.</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void openArchive()}>
            Try again
          </Button>
        </div>
      ) : archive !== null ? (
        <div className="space-y-1 rounded-lg border p-2.5" aria-label="Archived notes">
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Archived notes (memory/archive.md)</span>
            <Button type="button" size="xs" variant="ghost" onClick={() => setArchive(null)}>
              Hide
            </Button>
          </div>
          {archive.text.trim() ? (
            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
              {archive.text}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">
              No archived notes yet. Older notes move here automatically when Notes pass 4 KB.
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function UsageSummary({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot }) {
  const load = useAtomCommand(universalBotUsage, { reportFailure: false });
  const [usage, setUsage] = useState<UniversalBotUsage | null>(null);
  const loaded = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the total once when the section opens.
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void load({ environmentId, input: { id: bot.id } }).then((result) => {
      if (result._tag === "Success") setUsage(result.value);
    });
  }, [bot.id, environmentId, load]);
  return (
    <section className="space-y-1" aria-label="Usage">
      <h3 className="text-sm font-medium">Usage</h3>
      <p className="text-sm text-muted-foreground">
        {usage === null
          ? "Counting…"
          : `${formatTokens(usage.inputTokens)} tokens in, ${formatTokens(usage.outputTokens)} tokens out, across ${usage.threads} ${usage.threads === 1 ? "thread" : "threads"}.${usage.complete ? "" : " Some connections don't report usage, so the real total may be higher."}`}
      </p>
    </section>
  );
}

export function DeleteBot({
  environmentId,
  bot,
  startConfirming = false,
  onCancel,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  startConfirming?: boolean;
  onCancel?: () => void;
  onDeleted: () => void;
}) {
  const remove = useAtomCommand(universalBotRemove, { reportFailure: false });
  const clearServerProfile = useAtomCommand(previewEnvironment.clearProfile, {
    reportFailure: false,
  });
  const [confirming, setConfirming] = useState(startConfirming);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const confirm = async () => {
    setBusy(true);
    const result = await remove({ environmentId, input: { id: bot.id } });
    setBusy(false);
    if (result._tag === "Success") {
      // Its browser's sign-ins and saved data go with it. The bot is gone either way.
      void clearBrowserProfileData(previewBridge, [environmentId], bot.id, {
        environmentIds: readEnvironmentSupportsServerBrowser(environmentId) ? [environmentId] : [],
        clear: async (id, profileId) => {
          await clearServerProfile({ environmentId: id, input: { profileId } });
        },
      }).catch(() => undefined);
      onDeleted();
    } else setProblem(failureMessage(result.cause, "This bot couldn't be deleted. Try again."));
  };
  return (
    <section className="space-y-2" aria-label="Delete bot">
      {confirming ? (
        <>
          <p className="text-sm">
            Delete {bot.name}, with all its threads, notes, skills and automations? It also leaves
            its channels. Its browser's sign-ins are cleared too. This can't be undone. Files it
            saved to Drive stay.
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirm()}
            >
              Delete bot
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                onCancel?.();
              }}
            >
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(true)}>
          Delete bot…
        </Button>
      )}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

/** Makes a new bot, or edits one when `bot` is given. */
export function BotDialog({
  environmentId,
  bot,
  open,
  onOpenChange,
  onSaved,
}: {
  environmentId: EnvironmentId;
  bot?: Bot | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (() => void) | undefined;
}) {
  const navigate = useNavigate();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const serverSettings = useAtomValue(primaryServerSettingsAtom);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const entries = chatProviderInstanceEntries(providers, settings);
  const { bots: allBots } = useBots(environmentId);
  const visibleThreads = useVisibleThreadShells();
  const appRequests = useAppRequests(environmentId);
  const botStatus = bot
    ? deriveBotStatusFromThreads(threadsOfBot(bot, visibleThreads), {
        hasPendingAppRequests: appRequests.some((item) => item.botId === bot.id),
      })
    : null;
  const [automationPrefill, setAutomationPrefill] = useState<AutomationPrefill | null>(null);
  const [name, setName] = useState(bot?.name ?? "");
  const [handle, setHandle] = useState(bot?.handle ?? "");
  const [handleTouched, setHandleTouched] = useState(Boolean(bot));
  const [avatar, setAvatar] = useState<UniversalBotAvatar>(bot?.avatar ?? DEFAULT_BOT_AVATAR);
  const [instructions, setInstructions] = useState(bot?.instructions ?? "");
  const [permission, setPermission] = useState<UniversalBotPermission>(
    bot?.permission ?? "full-access",
  );
  const [memoryEnabled, setMemoryEnabled] = useState(bot?.memoryEnabled ?? true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    bot?.notificationsEnabled ?? true,
  );
  const [apps, setApps] = useState<ReadonlyArray<string>>(bot?.apps ?? []);
  const [appAccess, setAppAccess] = useState<Readonly<Record<string, AppAccessLevel>>>(
    bot?.appAccess ?? {},
  );
  const [inboxAccess, setInboxAccess] = useState(bot?.inboxAccess ?? false);
  const [finishCheck, setFinishCheck] = useState(bot?.finishCheck ?? true);
  const [chosen, setChosen] = useState<ModelSelection | null>(bot?.modelSelection ?? null);
  // Null while nobody has changed the list, so it follows the suggestion as providers load.
  const [backups, setBackups] = useState<ReadonlyArray<ModelSelection> | null>(
    bot?.backupModels ?? null,
  );
  const [template, setTemplate] = useState<BotTemplate | null>(null);
  const chooseTemplate = (next: BotTemplate | null) => {
    setTemplate(next);
    setName(next?.name ?? "");
    if (!handleTouched) setHandle(next ? slugifyBotHandle(next.name) : "");
    setAvatar(next ? { kind: "preset", id: next.picture } : DEFAULT_BOT_AVATAR);
    setInstructions(next?.instructions ?? "");
  };
  const selection =
    chosen ?? resolveChatModelSelection(providers, entries, settings.universalChatModelSelection);
  const suggestion = suggestBackupModels(selection, providers).map(asModelSelection);
  const shownBackups = (backups ?? suggestion).filter(
    (backup) => selection === null || !sameModel(backup, selection),
  );
  // An empty suggestion nobody touched isn't saved, so a provider connected later still suggests.
  const backupInput =
    backups === null && shownBackups.length === 0 ? {} : { backupModels: [...shownBackups] };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const requestId = useRef<string | null>(null);
  const create = useAtomCommand(universalBotCreate, { reportFailure: false });
  const update = useAtomCommand(universalBotUpdate, { reportFailure: false });

  const effectiveHandle = handleTouched ? handle : slugifyBotHandle(name || "bot");
  const normalizedHandle = effectiveHandle.trim() ? normalizeBotHandle(effectiveHandle) : null;
  const duplicateHandle =
    normalizedHandle !== null &&
    allBots.some((other) => other.id !== bot?.id && other.handle === normalizedHandle);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    if (effectiveHandle.trim() && normalizedHandle === null) {
      setProblem("Handle must be 1 to 32 lowercase letters, numbers, hyphens, or underscores.");
      return;
    }
    if (duplicateHandle) {
      setProblem(`The handle @${normalizedHandle} is already used by another bot.`);
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      if (bot) {
        const result = await update({
          environmentId,
          input: {
            id: bot.id,
            name: trimmed,
            ...(normalizedHandle ? { handle: normalizedHandle } : {}),
            avatar,
            instructions,
            permission,
            memoryEnabled,
            notificationsEnabled,
            apps: [...apps],
            appAccess: { ...appAccess },
            inboxAccess,
            finishCheck,
            modelSelection: chosen,
            ...backupInput,
          },
        });
        if (result._tag === "Failure") {
          setProblem(failureMessage(result.cause, "This bot couldn't be saved. Try again."));
          return;
        }
        onSaved?.();
        onOpenChange(false);
        return;
      }
      // A retry after a dropped connection reuses the id, so it can't make a second bot.
      requestId.current ??= randomUUID();
      const result = await create({
        environmentId,
        input: {
          requestId: requestId.current,
          name: trimmed,
          ...(handleTouched && normalizedHandle ? { handle: normalizedHandle } : {}),
          avatar,
          instructions,
          permission,
          modelSelection: selection,
          ...backupInput,
          ...(template
            ? {
                skills: template.skills.map(({ name, description, body }) => ({
                  name,
                  description,
                  body,
                })),
                automations: template.automations.map(({ title, prompt, schedule }) => ({
                  title,
                  prompt,
                  schedule,
                })),
              }
            : {}),
        },
      });
      if (result._tag === "Failure") {
        setProblem(failureMessage(result.cause, "This bot couldn't be created. Try again."));
        return;
      }
      requestId.current = null;
      onSaved?.();
      onOpenChange(false);
      await navigate({ to: "/bots/$botId", params: { botId: result.value.id } });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <form className="contents" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <div className="flex items-center gap-2">
              <DialogTitle>{bot ? "Bot settings" : "New bot"}</DialogTitle>
              {botStatus ? <BotStatusBadge status={botStatus} /> : null}
            </div>
            <DialogDescription>
              {bot
                ? `Who ${bot.name} is and what it can do.`
                : "Give it a name, a picture and a job, or start from a ready-made bot above the name."}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-4">
              {bot ? null : <TemplatePicker chosen={template} onChoose={chooseTemplate} />}
              {template ? (
                <TemplateExtras template={template} hasModel={selection !== null} />
              ) : null}
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Name</span>
                <input
                  autoFocus={!bot}
                  required
                  className={fieldClass}
                  value={name}
                  maxLength={60}
                  placeholder="Comet"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Handle</span>
                <div className="flex items-center rounded-lg border border-input bg-background focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
                  <span className="select-none pl-3 text-muted-foreground" aria-hidden>
                    @
                  </span>
                  <input
                    aria-label="Handle"
                    className="w-full bg-transparent px-1.5 py-2 text-sm outline-none"
                    value={handleTouched ? handle : slugifyBotHandle(name || "bot")}
                    maxLength={32}
                    placeholder="comet"
                    onChange={(event) => {
                      setHandleTouched(true);
                      setHandle(event.target.value.replace(/^@+/, "").toLowerCase());
                    }}
                  />
                </div>
                <span className="block text-xs text-muted-foreground">
                  {duplicateHandle
                    ? `@${normalizedHandle} is already taken by another bot.`
                    : effectiveHandle.trim() && normalizedHandle === null
                      ? "Use lowercase letters, numbers, hyphens, or underscores."
                      : `Mention @${normalizedHandle ?? "bot"} from any Chat, Build, or Bot thread.`}
                </span>
              </label>
              <div className="space-y-1">
                <span className="text-sm font-medium">Picture</span>
                <AvatarPicker environmentId={environmentId} value={avatar} onChange={setAvatar} />
              </div>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Instructions</span>
                <textarea
                  className={cn(fieldClass, "min-h-24")}
                  value={instructions}
                  maxLength={16_000}
                  placeholder="What should this bot do, and how should it talk?"
                  onChange={(event) => setInstructions(event.target.value)}
                />
              </label>
              <div className="space-y-1">
                <span className="text-sm font-medium">Model & thinking</span>
                <div>
                  {selection ? (
                    <UniversalModelPicker
                      environmentId={environmentId}
                      providers={providers}
                      settings={settings}
                      entries={entries}
                      selection={selection}
                      onChange={setChosen}
                      onOpenProviderSetup={() => void navigate({ to: "/settings/chat-providers" })}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Connect a provider in Settings to choose a model. You can do this later.
                    </p>
                  )}
                </div>
                {bot ? (
                  <p className="text-xs text-muted-foreground">Applies to new threads.</p>
                ) : null}
              </div>
              <BackupModels
                environmentId={environmentId}
                providers={providers}
                settings={settings}
                entries={entries}
                main={selection}
                value={shownBackups}
                suggested={backups === null}
                onChange={setBackups}
              />
              <PermissionField value={permission} onChange={setPermission} />
              {bot ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={memoryEnabled}
                      onChange={(event) => setMemoryEnabled(event.target.checked)}
                    />
                    Let this bot keep notes between conversations
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={notificationsEnabled}
                      onChange={(event) => setNotificationsEnabled(event.target.checked)}
                    />
                    Notify me when this bot finishes or needs me
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={finishCheck}
                      onChange={(event) => setFinishCheck(event.target.checked)}
                    />
                    <span>
                      Check that tasks are finished
                      <span className="block text-xs text-muted-foreground">
                        If it stops before a task is done, UniversalKi sends it back to finish, at
                        most 3 times.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={inboxAccess}
                      onChange={(event) => setInboxAccess(event.target.checked)}
                    />
                    Let this bot read your Inbox, for briefs
                  </label>
                  <BotApps
                    environmentId={environmentId}
                    chosen={apps}
                    appAccess={appAccess}
                    onChange={(nextApps, nextAccess) => {
                      setApps(nextApps);
                      setAppAccess(nextAccess);
                    }}
                  />
                  <NotesEditor environmentId={environmentId} bot={bot} />
                  <LearnedNotes environmentId={environmentId} bot={bot} />
                  <BotRunLog environmentId={environmentId} bot={bot} />
                  <BotSkills
                    environmentId={environmentId}
                    bot={bot}
                    onCreateAutomation={(skill) =>
                      setAutomationPrefill(skillAutomationPrefill(skill))
                    }
                  />
                  <BotAutomationsSection
                    environmentId={environmentId}
                    bot={bot}
                    allBots={allBots}
                    prefill={automationPrefill}
                    onClearPrefill={() => setAutomationPrefill(null)}
                  />
                  <UsageSummary environmentId={environmentId} bot={bot} />
                  <DeleteBot
                    environmentId={environmentId}
                    bot={bot}
                    onDeleted={() => {
                      onSaved?.();
                      onOpenChange(false);
                      void navigate({ to: "/bots" });
                    }}
                  />
                </>
              ) : null}
              {problem ? (
                <p role="alert" className="text-sm text-destructive">
                  {problem}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          {permission === "full-access" ? (
            <div className="border-t px-6 py-3">
              <FullAccessNotice onSwitchToAsk={() => setPermission("approval-required")} />
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {bot ? "Save" : "Create bot"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
