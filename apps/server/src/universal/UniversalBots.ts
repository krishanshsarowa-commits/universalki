import {
  CommandId,
  MessageId,
  ProjectId,
  ThreadId,
  UniversalError,
  UniversalBotAutomationSaveInput,
  UniversalBotAvatarGenerateInput,
  UniversalBotCreateInput,
  UniversalBotNotesWriteInput,
  UniversalBotSkillEnabledInput,
  UniversalBotSkillRef,
  UniversalBotSkillSaveInput,
  UniversalBotStarterInput,
  UniversalBotThreadInput,
  UniversalBotUpdateInput,
  type ModelSelection,
  type UniversalBotAutomationResult,
  type UniversalBotAvatarGenerateResult,
  type UniversalBriefDecideInput,
  type UniversalBriefDecision,
  type UniversalBriefOffer,
  type UniversalBotNotes,
  type OrchestrationV2DomainEvent,
  type UniversalBotPreview,
  type UniversalBotPreviewsSnapshot,
  type UniversalBotSkill,
  type UniversalBotSkillText,
  type UniversalBotThreadRemoveInput,
  type UniversalBotThreadResult,
  type UniversalBotUsage,
  type UniversalRecord,
} from "@t3tools/contracts";
import { cleanBackupModels } from "@t3tools/shared/universal/backupModels";
import {
  deriveBotHandle,
  normalizeBotHandle,
  resolveBotHandles,
} from "@t3tools/shared/universal/botHandles";
import {
  BOT_SKILL_FILE,
  BOT_SKILLS_FOLDER,
  formatBotSkill,
  parseBotSkill,
} from "@t3tools/shared/universal/botSkills";
import {
  BOT_STARTER_MARKER,
  BOT_THREAD_PREFIX,
  botProjectId,
  isBotId,
  isBotThreadId,
  isBotWorkspace,
  isChannelThreadId,
} from "@t3tools/shared/universal/chatWorkspace";
import { cleanAppAccess, isAppSlug } from "@t3tools/shared/universal/connectedApps";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { UNIVERSAL_API_KEY_ENV } from "../apiChat/vendors.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { listProjectThreadShells } from "./threadShells.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { BotAvatarImageError, generateBotAvatarImage } from "./botAvatarImage.ts";
import { botSkillFolder, listBotSkillFiles, readBotSkillFile } from "./botSkillFiles.ts";
import { BOT_NOTES_FILE, UniversalBotFiles } from "./UniversalBotFiles.ts";
import { UniversalModelChoice } from "./UniversalModelChoice.ts";
import * as UniversalStore from "./UniversalStore.ts";
import { botThreadName, botWorkspaceName, textRevision } from "./workspace.ts";

const BOT_SESSION_DIRECTORY = ".universalki-chat";
export const BOT_USAGE_FILE = `${BOT_SESSION_DIRECTORY}/usage.json`;
/** Only ever a name the API-key agent made, so a stored value can't point outside the folder. */
const BOT_SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Enough for any sidebar width, so a long reply isn't sent on every refresh. */
const BOT_PREVIEW_LENGTH = 200;
/** A channel's working threads are counted with the channel, not as a bot's own conversations. */
const CHANNEL_THREAD_LIKE = `${BOT_THREAD_PREFIX}channel-%`;
/** Changes within this of the first one become one new set of previews. */
export const PREVIEWS_WINDOW = Duration.millis(500);
/** A change to a bot thread the list shows: its messages, its runs, or the thread itself. */
const changesPreviews = (event: OrchestrationV2DomainEvent) =>
  isBotThreadId(event.threadId) &&
  !isChannelThreadId(event.threadId) &&
  (event.type === "message.updated" ||
    event.type.startsWith("run.") ||
    event.type.startsWith("thread."));

const STARTER_BOT = {
  name: "Nova",
  avatar: { kind: "preset", id: "star" },
  instructions:
    "You are a friendly, capable helper. Help with research, writing, planning and getting things done on this computer. When someone asks what you can do or wants more bots, explain that New bot in the sidebar makes another one with its own name, picture and instructions, and suggest instructions that would suit.",
} as const;

/** The starter bot's ready brief. It reads the Inbox, so it stays quiet on days with nothing new. */
export const MORNING_BRIEF = {
  title: "Morning brief",
  timeOfDay: "08:00",
  prompt: [
    "Write the person's morning brief.",
    "1. Read the Inbox with the inbox_read tool, for the last 24 hours.",
    "2. If connected apps are switched on for you, look for anything new in them since yesterday, only reading. If none are, leave apps out.",
    "3. Write a short brief: first what needs the person (approvals, questions, problems), then what the bots finished, then anything new in the apps. One short line each, naming the bot or app. Don't copy whole messages, and don't do the work yourself.",
    "If nothing is new in the Inbox or the apps, reply with exactly NOTHING NEW.",
  ].join("\n"),
} as const;
/** The brief's task and the person's answer to the one-time offer. */
const MORNING_BRIEF_SETTING = "morning-brief";

export class UniversalBots extends Context.Service<
  UniversalBots,
  {
    readonly create: (
      input: UniversalBotCreateInput,
    ) => Effect.Effect<UniversalRecord, UniversalError>;
    readonly update: (
      input: UniversalBotUpdateInput,
    ) => Effect.Effect<UniversalRecord, UniversalError>;
    /** Removes a bot, its threads, folder and notes. Files it saved to Drive stay. */
    readonly remove: (id: string) => Effect.Effect<void, UniversalError>;
    readonly startThread: (
      input: UniversalBotThreadInput,
    ) => Effect.Effect<UniversalBotThreadResult, UniversalError>;
    /** Creates the starter bot the first time only, so deleting it doesn't bring it back. */
    readonly ensureStarter: (
      input: UniversalBotStarterInput,
    ) => Effect.Effect<UniversalRecord | null, UniversalError>;
    /** Whether to ask, once, about switching on the starter bot's morning brief. */
    readonly briefOffer: () => Effect.Effect<UniversalBriefOffer, UniversalError>;
    /** The answer: on makes or switches on the brief and lets the bot read the Inbox. */
    readonly decideBrief: (
      input: UniversalBriefDecideInput,
    ) => Effect.Effect<UniversalBriefDecision, UniversalError>;
    /** A first start's model for the starter bot, if it has none yet. Its id, or null with none. */
    readonly adoptStarterModel: (
      modelSelection: ModelSelection,
    ) => Effect.Effect<string | null, UniversalError>;
    readonly readNotes: (id: string) => Effect.Effect<UniversalBotNotes, UniversalError>;
    readonly writeNotes: (
      input: UniversalBotNotesWriteInput,
    ) => Effect.Effect<UniversalBotNotes, UniversalError>;
    readonly generateAvatar: (
      input: UniversalBotAvatarGenerateInput,
    ) => Effect.Effect<UniversalBotAvatarGenerateResult, UniversalError>;
    readonly usage: (id: string) => Effect.Effect<UniversalBotUsage, UniversalError>;
    readonly previews: () => Effect.Effect<ReadonlyArray<UniversalBotPreview>, UniversalError>;
    /** The previews now, and again soon after a bot thread's messages change. */
    readonly subscribePreviews: () => Stream.Stream<UniversalBotPreviewsSnapshot, UniversalError>;
    readonly removeThread: (
      input: UniversalBotThreadRemoveInput,
    ) => Effect.Effect<void, UniversalError>;
    readonly saveAutomation: (
      input: UniversalBotAutomationSaveInput,
    ) => Effect.Effect<UniversalBotAutomationResult, UniversalError>;
    readonly listSkills: (
      botId: string,
    ) => Effect.Effect<ReadonlyArray<UniversalBotSkill>, UniversalError>;
    readonly readSkill: (
      input: UniversalBotSkillRef,
    ) => Effect.Effect<UniversalBotSkillText, UniversalError>;
    readonly saveSkill: (
      input: UniversalBotSkillSaveInput,
    ) => Effect.Effect<UniversalBotSkillText, UniversalError>;
    readonly removeSkill: (input: UniversalBotSkillRef) => Effect.Effect<void, UniversalError>;
    readonly setSkillEnabled: (
      input: UniversalBotSkillEnabledInput,
    ) => Effect.Effect<void, UniversalError>;
  }
>()("t3/universal/UniversalBots") {}

type UniversalBotPermissionValue = UniversalBotUpdateInput["permission"] & string;
const isUniversalError = Schema.is(UniversalError);
const decodeCreate = Schema.decodeEffect(UniversalBotCreateInput);
const decodeUpdate = Schema.decodeEffect(UniversalBotUpdateInput);
const decodeThread = Schema.decodeEffect(UniversalBotThreadInput);
const decodeNotes = Schema.decodeEffect(UniversalBotNotesWriteInput);
const decodeAutomation = Schema.decodeEffect(UniversalBotAutomationSaveInput);
const decodeSkillRef = Schema.decodeEffect(UniversalBotSkillRef);
const decodeSkillSave = Schema.decodeEffect(UniversalBotSkillSaveInput);
const decodeSkillEnabled = Schema.decodeEffect(UniversalBotSkillEnabledInput);
const disabledSkillsOf = (bot: UniversalRecord): ReadonlyArray<string> =>
  Array.isArray(bot.data["disabledSkills"])
    ? (bot.data["disabledSkills"] as ReadonlyArray<unknown>).filter(
        (name): name is string => typeof name === "string",
      )
    : [];

const decodeUsageFile = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      inputTokens: Schema.optional(Schema.Number),
      outputTokens: Schema.optional(Schema.Number),
    }),
  ),
);

const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
  isUniversalError(cause)
    ? cause
    : new UniversalError({ category: "storage", operation, message, cause });

const make = Effect.gen(function* () {
  const store = yield* UniversalStore.UniversalStore;
  const files = yield* UniversalBotFiles;
  // Optional, so the bots work in tests without the backup models.
  const modelChoice = yield* Effect.serviceOption(UniversalModelChoice);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const sql = yield* SqlClient.SqlClient;
  const withFiles = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const invalid = (operation: string, message: string) =>
    new UniversalError({ category: "invalid-data", operation, message });

  const pickBotHandle = Effect.fn("UniversalBots.pickBotHandle")(function* (
    operation: string,
    name: string,
    requested: string | undefined,
    excludeBotId?: string,
  ) {
    const existing = yield* store.list({ kind: "bot", limit: 200 });
    const others = existing.filter((record) => record.id !== excludeBotId);
    const resolved = resolveBotHandles(
      others.map((record) => ({
        id: record.id,
        name: record.title,
        handle: typeof record.data["handle"] === "string" ? record.data["handle"] : undefined,
        createdAt: record.createdAt,
      })),
    );
    const taken = new Set(resolved.values());
    if (requested !== undefined) {
      const normalized = normalizeBotHandle(requested);
      if (normalized === null) {
        return yield* invalid(
          operation,
          "Handles must be 1 to 32 lowercase letters, numbers, hyphens, or underscores.",
        );
      }
      if (taken.has(normalized)) {
        return yield* invalid(
          operation,
          `The handle @${normalized} is already used by another bot.`,
        );
      }
      return normalized;
    }
    return deriveBotHandle(name, taken);
  });

  const requireBot = Effect.fn("UniversalBots.requireBot")(function* (
    operation: string,
    id: string,
  ) {
    const bot = isBotId(id) ? yield* store.get("bot", id) : undefined;
    if (!bot) {
      return yield* new UniversalError({
        category: "not-found",
        operation,
        message: "This bot no longer exists.",
      });
    }
    return bot;
  });

  /** The folder from a saved record, only if the server could have made it. */
  const botFolder = Effect.fn("UniversalBots.botFolder")(function* (
    operation: string,
    bot: UniversalRecord,
  ) {
    const folder = bot.data["workspaceRoot"];
    if (typeof folder !== "string" || !isBotWorkspace(folder)) {
      return yield* invalid(operation, "This bot's folder is missing.");
    }
    return folder;
  });

  /** Writes a skill's file, replacing one of the same name. */
  const writeSkillFile = Effect.fn("UniversalBots.writeSkillFile")(function* (
    folder: string,
    skill: { readonly name: string; readonly description: string; readonly body: string },
  ) {
    const target = yield* withFiles(botSkillFolder(folder, skill.name));
    yield* fs.makeDirectory(path.join(folder, BOT_SKILLS_FOLDER), {
      recursive: true,
      mode: 0o700,
    });
    yield* fs.makeDirectory(target, { recursive: true, mode: 0o700 });
    const file = path.join(target, BOT_SKILL_FILE);
    const text = formatBotSkill(skill);
    yield* fs.writeFileString(`${file}.tmp`, text, { mode: 0o600 });
    yield* fs.rename(`${file}.tmp`, file);
    return text;
  });

  /**
   * What a ready-made bot comes with: its skills, and its automations switched off. Safe to repeat,
   * so a retry after a dropped connection finishes the job without making anything twice.
   */
  const addTemplateParts = Effect.fn("UniversalBots.addTemplateParts")(function* (
    bot: UniversalRecord,
    input: UniversalBotCreateInput,
  ) {
    const skills = input.skills ?? [];
    const automations = input.automations ?? [];
    if (skills.length === 0 && automations.length === 0) return;
    const folder = yield* botFolder("create", bot);
    for (const skill of skills) yield* writeSkillFile(folder, skill);
    // Its instructions list its skills, so they're written again with the skills in place.
    if (skills.length > 0) yield* files.write(bot);
    // An automation needs a model. The dialog says so when one is left out for that reason.
    if (!bot.data["modelSelection"]) return;
    for (const [index, automation] of automations.entries()) {
      yield* saveAutomation({
        botId: bot.id,
        requestId: `template-${index}`,
        title: automation.title,
        prompt: automation.prompt,
        enabled: false,
        schedule: automation.schedule,
        target: "new-thread",
      });
    }
  });

  const create = Effect.fn("UniversalBots.create")(
    function* (raw: UniversalBotCreateInput) {
      const input = yield* decodeCreate(raw).pipe(
        Effect.mapError(() => invalid("create", "Give the bot a name and valid details.")),
      );
      const id = botWorkspaceName(input.requestId);
      // A retry after a dropped connection finds the bot it already made.
      const previous = yield* store.get("bot", id);
      const bot = previous ?? (yield* makeBot(id, input));
      yield* addTemplateParts(bot, input);
      return bot;
    },
    Effect.mapError(asUniversalError("create", "This bot could not be created. Try again.")),
  );

  const makeBot = Effect.fn("UniversalBots.makeBot")(function* (
    id: string,
    input: UniversalBotCreateInput,
  ) {
    const root = path.join(config.stateDir, "universal-workspaces");
    yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });
    const resolvedRoot = yield* fs.realPath(root);
    if (resolvedRoot !== path.join(yield* fs.realPath(config.stateDir), "universal-workspaces"))
      return yield* invalid("create", "The managed workspace root must not be a symbolic link.");
    const workspaceRoot = path.join(resolvedRoot, id);
    yield* fs.makeDirectory(workspaceRoot, { recursive: true, mode: 0o700 });
    if ((yield* fs.realPath(workspaceRoot)) !== workspaceRoot)
      return yield* invalid("create", "A bot's folder must not be a symbolic link.");
    const notes = path.join(workspaceRoot, BOT_NOTES_FILE);
    if (!(yield* fs.exists(notes))) yield* fs.writeFileString(notes, "", { mode: 0o600 });
    const handle = yield* pickBotHandle("create", input.name, input.handle);
    const now = yield* Clock.currentTimeMillis;
    const saved = yield* store.save({
      kind: "bot",
      id,
      threadId: null,
      title: input.name,
      data: {
        handle,
        avatar: input.avatar,
        instructions: input.instructions,
        modelSelection: input.modelSelection,
        backupModels: cleanBackupModels(input.backupModels, input.modelSelection),
        permission: input.permission,
        projectId: botProjectId(id),
        workspaceRoot,
        memoryEnabled: true,
        notificationsEnabled: true,
        disabledSkills: [],
        mainThreadId: null,
      },
      createdAt: now,
      updatedAt: now,
    });
    yield* files.write(saved);
    return saved;
  });

  const update = Effect.fn("UniversalBots.update")(
    function* (raw: UniversalBotUpdateInput) {
      const input = yield* decodeUpdate(raw).pipe(
        Effect.mapError(() => invalid("update", "These bot details aren't valid.")),
      );
      const bot = yield* requireBot("update", input.id);
      const permissionChanged =
        input.permission !== undefined && input.permission !== bot.data["permission"];
      const modelChanged = input.modelSelection !== undefined;
      // Before the record, so a failure here can't leave automations above a permission just lowered.
      if (permissionChanged || modelChanged) {
        yield* scheduledTasks.syncProjectDefaults({
          projectId: ProjectId.make(botProjectId(bot.id)),
          runtimeMode: (input.permission ?? bot.data["permission"]) as UniversalBotPermissionValue,
          modelSelection:
            input.modelSelection ?? (bot.data["modelSelection"] as ModelSelection | null) ?? null,
        });
      }
      const now = yield* Clock.currentTimeMillis;
      const nextApps =
        input.apps === undefined
          ? Array.isArray(bot.data["apps"])
            ? (bot.data["apps"] as ReadonlyArray<unknown>).filter(isAppSlug)
            : []
          : [...new Set(input.apps.filter(isAppSlug))];
      const nextAppAccess =
        input.apps === undefined && input.appAccess === undefined
          ? undefined
          : cleanAppAccess(nextApps, input.appAccess ?? bot.data["appAccess"]);
      const nextHandle =
        input.handle === undefined
          ? undefined
          : yield* pickBotHandle("update", input.name ?? bot.title, input.handle, bot.id);
      const updated = yield* store.update({
        kind: "bot",
        id: bot.id,
        title: input.name ?? bot.title,
        data: {
          ...bot.data,
          ...(nextHandle === undefined ? {} : { handle: nextHandle }),
          ...(input.avatar === undefined ? {} : { avatar: input.avatar }),
          ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
          ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
          // Saved against the main model as it will be, so the main model is never its own backup.
          ...(input.backupModels === undefined && input.modelSelection === undefined
            ? {}
            : {
                backupModels: cleanBackupModels(
                  input.backupModels ?? bot.data["backupModels"],
                  input.modelSelection === undefined
                    ? ((bot.data["modelSelection"] as ModelSelection | null | undefined) ?? null)
                    : input.modelSelection,
                ),
              }),
          ...(input.permission === undefined ? {} : { permission: input.permission }),
          ...(input.memoryEnabled === undefined ? {} : { memoryEnabled: input.memoryEnabled }),
          ...(input.notificationsEnabled === undefined
            ? {}
            : { notificationsEnabled: input.notificationsEnabled }),
          // Only well-formed slugs, once each. The server checks them again on every action.
          ...(input.apps === undefined ? {} : { apps: nextApps }),
          ...(nextAppAccess === undefined ? {} : { appAccess: nextAppAccess }),
          ...(input.inboxAccess === undefined ? {} : { inboxAccess: input.inboxAccess }),
          ...(input.finishCheck === undefined ? {} : { finishCheck: input.finishCheck }),
        },
        updatedAt: now,
      });
      yield* files.write(updated);
      if (permissionChanged) {
        const shells = yield* threads.listProjectThreads({
          projectId: ProjectId.make(botProjectId(bot.id)),
          includeSubagents: true,
        });
        // The record is already right, so a thread that can't change now uses it on its next run.
        yield* Effect.forEach(
          shells,
          (shell) =>
            threads
              .dispatch({
                type: "thread.runtime-mode.set",
                commandId: CommandId.make(`${shell.id}:permission:${now}`),
                threadId: shell.id,
                runtimeMode: input.permission!,
              })
              .pipe(Effect.ignore),
          { discard: true },
        );
      }
      return updated;
    },
    Effect.mapError(asUniversalError("update", "This bot could not be saved. Try again.")),
  );

  const remove = Effect.fn("UniversalBots.remove")(
    function* (id: string) {
      const bot = yield* requireBot("remove", id);
      const folder = yield* botFolder("remove", bot);
      // First, so nothing can start in a bot that's going away, and its webhook stops at once.
      yield* scheduledTasks.deleteForProject(ProjectId.make(botProjectId(bot.id)));
      yield* (
        projects
          .delete({
            commandId: CommandId.make(`${bot.id}:project-delete`),
            projectId: ProjectId.make(botProjectId(bot.id)),
            force: true,
          })
          // A bot that never sent a message has no project yet.
          .pipe(Effect.catchTags({ ProjectNotFoundError: () => Effect.void }))
      );
      yield* fs.remove(folder, { recursive: true, force: true });
      yield* sql`DELETE FROM universal_bot_run_log WHERE bot_id = ${bot.id}`;
      yield* sql`DELETE FROM universal_run_log_cursors WHERE bot_id = ${bot.id}`;
      yield* store.removeOwned("bot", bot.id, null);
    },
    Effect.mapError(asUniversalError("remove", "This bot could not be fully deleted. Try again.")),
  );

  const removeThread = Effect.fn("UniversalBots.removeThread")(
    function* (input: UniversalBotThreadRemoveInput) {
      const bot = yield* requireBot("remove-thread", input.botId);
      const folder = yield* botFolder("remove-thread", bot);
      const projection = yield* threads.getThreadProjection(input.threadId);
      if (projection.thread.projectId !== botProjectId(bot.id))
        return yield* invalid("remove-thread", "This thread isn't one of this bot's.");
      yield* threads.dispatch({
        type: "thread.delete",
        commandId: CommandId.make(`${input.threadId}:delete`),
        threadId: input.threadId,
      });
      // All of a bot's threads share its folder, so this thread's saved copy has to go by name.
      yield* Effect.forEach(
        projection.providerThreads.flatMap((providerThread) => {
          const sessionId = providerThread.nativeThreadRef?.nativeId;
          return sessionId && BOT_SESSION_ID.test(sessionId) ? [sessionId] : [];
        }),
        (sessionId) =>
          fs.remove(path.join(folder, BOT_SESSION_DIRECTORY, `${sessionId}.json`), { force: true }),
        { discard: true },
      );
      if (bot.data["mainThreadId"] !== input.threadId) return;
      const remaining = yield* listProjectThreadShells(threads, {
        projectId: ProjectId.make(botProjectId(bot.id)),
        includeSubagents: false,
      });
      const next = remaining
        // A channel's working thread is private to that channel, so it never becomes the main chat.
        .filter(
          (shell) =>
            shell.id !== input.threadId &&
            shell.archivedAt === null &&
            !isChannelThreadId(shell.id),
        )
        .toSorted(
          (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
        )[0];
      yield* store.update({
        kind: "bot",
        id: bot.id,
        title: bot.title,
        data: { ...bot.data, mainThreadId: next?.id ?? null },
        updatedAt: yield* Clock.currentTimeMillis,
      });
    },
    Effect.mapError(
      asUniversalError("remove-thread", "This thread couldn't be deleted. Try again."),
    ),
  );

  const startThread = Effect.fn("UniversalBots.startThread")(
    function* (raw: UniversalBotThreadInput) {
      const input = yield* decodeThread(raw).pipe(
        Effect.mapError(() => invalid("start-thread", "This message couldn't be sent.")),
      );
      const bot = yield* requireBot("start-thread", input.botId);
      const folder = yield* botFolder("start-thread", bot);
      const asked =
        input.modelSelection ?? (bot.data["modelSelection"] as ModelSelection | null) ?? undefined;
      // The bot's own model gives way to a backup while it rests after a limit.
      const selection =
        asked === undefined || Option.isNone(modelChoice)
          ? asked
          : yield* modelChoice.value.forProject(botProjectId(bot.id), asked);
      if (selection === undefined)
        return yield* invalid("start-thread", "Choose a model for this bot first.");
      const threadId = ThreadId.make(
        `${BOT_THREAD_PREFIX}${botThreadName(bot.id, input.requestId)}`,
      );
      const projectId = ProjectId.make(botProjectId(bot.id));
      yield* files.write(bot);
      yield* projects.bootstrap({
        commandId: CommandId.make(`${bot.id}:project`),
        projectId,
        title: bot.title,
        workspaceRoot: folder,
        defaultModelSelection: selection,
        scripts: [],
      });
      yield* threads.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId,
        title: input.title,
        modelSelection: selection,
        runtimeMode: bot.data["permission"] as UniversalBotPermissionValue,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`${threadId}:first-message`),
        threadId,
        messageId: MessageId.make(`${threadId}:first-message`),
        text: input.firstMessage,
        attachments: [],
        modelSelection: selection,
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
      });
      const now = yield* Clock.currentTimeMillis;
      yield* store.update({
        kind: "bot",
        id: bot.id,
        title: bot.title,
        data: {
          ...bot.data,
          mainThreadId: bot.data["mainThreadId"] ?? threadId,
          modelSelection: bot.data["modelSelection"] ?? selection,
        },
        updatedAt: now,
      });
      return { threadId };
    },
    Effect.mapError(asUniversalError("start-thread", "This message couldn't be sent. Try again.")),
  );

  /** The main chat normally comes from the first message, but a run may be what comes first. */
  const ensureMainThread = Effect.fn("UniversalBots.ensureMainThread")(function* (
    bot: UniversalRecord,
    projectId: ProjectId,
    selection: ModelSelection,
  ) {
    const existing = bot.data["mainThreadId"];
    if (typeof existing === "string") return ThreadId.make(existing);
    const threadId = ThreadId.make(`${BOT_THREAD_PREFIX}${botThreadName(bot.id, "main-chat")}`);
    yield* threads.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`${threadId}:create`),
      threadId,
      projectId,
      title: "Main chat",
      modelSelection: selection,
      runtimeMode: bot.data["permission"] as UniversalBotPermissionValue,
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* store.update({
      kind: "bot",
      id: bot.id,
      title: bot.title,
      data: { ...bot.data, mainThreadId: threadId },
      updatedAt: yield* Clock.currentTimeMillis,
    });
    return threadId;
  });

  const saveAutomation = Effect.fn("UniversalBots.saveAutomation")(
    function* (raw: UniversalBotAutomationSaveInput) {
      const input = yield* decodeAutomation(raw).pipe(
        Effect.mapError(() => invalid("save-automation", "These details aren't valid.")),
      );
      const bot = yield* requireBot("save-automation", input.botId);
      const folder = yield* botFolder("save-automation", bot);
      const selection = bot.data["modelSelection"] as ModelSelection | null | undefined;
      if (!selection) {
        return yield* invalid(
          "save-automation",
          `Choose a model for ${bot.title} first, in Bot settings.`,
        );
      }
      const projectId = ProjectId.make(botProjectId(bot.id));
      const { tasks } = yield* scheduledTasks.list();
      const existing =
        input.id === undefined ? undefined : tasks.find((task) => task.id === input.id);
      if (input.id !== undefined && existing?.projectId !== projectId) {
        return yield* invalid("save-automation", "This automation isn't one of this bot's.");
      }
      yield* files.write(bot);
      yield* projects.bootstrap({
        commandId: CommandId.make(`${bot.id}:project`),
        projectId,
        title: bot.title,
        workspaceRoot: folder,
        defaultModelSelection: selection,
        scripts: [],
      });
      const threadId =
        input.target === "new-thread"
          ? null
          : input.target === "main-chat"
            ? yield* ensureMainThread(bot, projectId, selection)
            : (existing?.threadId ?? null);
      return yield* scheduledTasks.upsert({
        ...(input.id === undefined ? {} : { id: input.id, requireExisting: true }),
        ...(input.requestId === undefined
          ? {}
          : { commandId: CommandId.make(`bot-automation:${bot.id}:${input.requestId}`) }),
        title: input.title,
        prompt: input.prompt,
        enabled: input.enabled,
        schedule: input.schedule,
        projectId,
        threadId,
        // The scheduler keeps a stored mode unless told, so a change of destination must say so.
        ...(input.target === "new-thread"
          ? { threadMode: "new_thread" as const }
          : input.target === "main-chat"
            ? { threadMode: "continue" as const }
            : {}),
        workspaceStrategy: { type: "root" },
        modelSelection: selection,
        runtimeMode: bot.data["permission"] as UniversalBotPermissionValue,
        interactionMode: "default",
        createdBy: "user",
        creationSource: "web",
      });
    },
    // A problem with the schedule itself, such as a time that has passed, is worth showing as it is.
    Effect.catchTags({
      ScheduledTaskError: (cause) =>
        Effect.fail(
          new UniversalError({
            category: "invalid-data",
            operation: "save-automation",
            message: cause.message,
            cause,
          }),
        ),
    }),
    Effect.mapError(
      asUniversalError("save-automation", "This automation couldn't be saved. Try again."),
    ),
  );

  const listSkills = Effect.fn("UniversalBots.listSkills")(
    function* (botId: string) {
      const bot = yield* requireBot("list-skills", botId);
      const folder = yield* botFolder("list-skills", bot);
      const disabled = new Set(disabledSkillsOf(bot));
      const skills = yield* withFiles(listBotSkillFiles(folder));
      return skills.map((skill) => ({
        name: skill.name,
        description: skill.description,
        enabled: !disabled.has(skill.name),
      }));
    },
    Effect.mapError(asUniversalError("list-skills", "This bot's skills could not be read.")),
  );

  const skillText = (bot: UniversalRecord, name: string, text: string) => {
    const parsed = parseBotSkill(text);
    return {
      name,
      description: parsed.description,
      body: parsed.body,
      enabled: !disabledSkillsOf(bot).includes(name),
      revision: textRevision(text),
    };
  };

  const readSkill = Effect.fn("UniversalBots.readSkill")(
    function* (raw: UniversalBotSkillRef) {
      const input = yield* decodeSkillRef(raw).pipe(
        Effect.mapError(() => invalid("read-skill", "This isn't a valid skill name.")),
      );
      const bot = yield* requireBot("read-skill", input.botId);
      const folder = yield* botFolder("read-skill", bot);
      const skill = yield* withFiles(readBotSkillFile(folder, input.name));
      if (!skill) {
        return yield* new UniversalError({
          category: "not-found",
          operation: "read-skill",
          message: "This skill no longer exists.",
        });
      }
      return skillText(bot, input.name, skill.text);
    },
    Effect.mapError(asUniversalError("read-skill", "This skill could not be read.")),
  );

  const writeDisabledSkills = Effect.fn("UniversalBots.writeDisabledSkills")(function* (
    bot: UniversalRecord,
    disabledSkills: ReadonlyArray<string>,
  ) {
    const updated = yield* store.update({
      kind: "bot",
      id: bot.id,
      title: bot.title,
      data: { ...bot.data, disabledSkills },
      updatedAt: yield* Clock.currentTimeMillis,
    });
    yield* files.write(updated);
    return updated;
  });

  const saveSkill = Effect.fn("UniversalBots.saveSkill")(
    function* (raw: UniversalBotSkillSaveInput) {
      const input = yield* decodeSkillSave(raw).pipe(
        Effect.mapError(() =>
          invalid(
            "save-skill",
            "Give the skill a name of lowercase words and hyphens, and keep it under 256 KB.",
          ),
        ),
      );
      const bot = yield* requireBot("save-skill", input.botId);
      const folder = yield* botFolder("save-skill", bot);
      if (input.originalName === null || input.originalName !== input.name) {
        const taken = yield* withFiles(readBotSkillFile(folder, input.name));
        if (taken) {
          return yield* invalid("save-skill", `There is already a skill called ${input.name}.`);
        }
      }
      if (input.originalName !== null) {
        const current = yield* withFiles(readBotSkillFile(folder, input.originalName));
        if (current && textRevision(current.text) !== input.revision) {
          return yield* invalid(
            "save-skill",
            "This bot changed this skill while you were editing. Copy your text, reopen the skill and add it again.",
          );
        }
      }
      if (input.originalName !== null && input.originalName !== input.name) {
        // Moving the folder keeps anything else the skill keeps beside its file.
        const target = yield* withFiles(botSkillFolder(folder, input.name));
        const previous = yield* withFiles(botSkillFolder(folder, input.originalName));
        if (yield* fs.exists(previous)) {
          yield* fs.makeDirectory(path.join(folder, BOT_SKILLS_FOLDER), {
            recursive: true,
            mode: 0o700,
          });
          yield* fs.rename(previous, target);
        }
      }
      const text = yield* writeSkillFile(folder, input);
      const others = disabledSkillsOf(bot).filter(
        (name) => name !== input.name && name !== input.originalName,
      );
      const updated = yield* writeDisabledSkills(
        bot,
        input.enabled ? others : [...others, input.name],
      );
      return skillText(updated, input.name, text);
    },
    Effect.mapError(asUniversalError("save-skill", "This skill could not be saved. Try again.")),
  );

  const removeSkill = Effect.fn("UniversalBots.removeSkill")(
    function* (raw: UniversalBotSkillRef) {
      const input = yield* decodeSkillRef(raw).pipe(
        Effect.mapError(() => invalid("remove-skill", "This isn't a valid skill name.")),
      );
      const bot = yield* requireBot("remove-skill", input.botId);
      const folder = yield* botFolder("remove-skill", bot);
      yield* fs.remove(yield* withFiles(botSkillFolder(folder, input.name)), {
        recursive: true,
        force: true,
      });
      yield* writeDisabledSkills(
        bot,
        disabledSkillsOf(bot).filter((name) => name !== input.name),
      );
    },
    Effect.mapError(asUniversalError("remove-skill", "This skill could not be deleted.")),
  );

  const setSkillEnabled = Effect.fn("UniversalBots.setSkillEnabled")(
    function* (raw: UniversalBotSkillEnabledInput) {
      const input = yield* decodeSkillEnabled(raw).pipe(
        Effect.mapError(() => invalid("set-skill", "This isn't a valid skill name.")),
      );
      const bot = yield* requireBot("set-skill", input.botId);
      const others = disabledSkillsOf(bot).filter((name) => name !== input.name);
      yield* writeDisabledSkills(bot, input.enabled ? others : [...others, input.name]);
    },
    Effect.mapError(asUniversalError("set-skill", "This skill could not be changed.")),
  );

  const ensureStarter = Effect.fn("UniversalBots.ensureStarter")(
    function* (input: UniversalBotStarterInput) {
      if (yield* store.get("setting", BOT_STARTER_MARKER)) return null;
      const starter = yield* create({
        requestId: BOT_STARTER_MARKER,
        name: STARTER_BOT.name,
        avatar: STARTER_BOT.avatar,
        instructions: STARTER_BOT.instructions,
        modelSelection: input.modelSelection,
        permission: "full-access",
      });
      const now = yield* Clock.currentTimeMillis;
      yield* store.save({
        kind: "setting",
        id: BOT_STARTER_MARKER,
        threadId: null,
        title: "Starter bot created",
        data: { botId: starter.id },
        createdAt: now,
        updatedAt: now,
      });
      // Its morning brief, ready but off: the Inbox asks before switching it on. With no model yet,
      // Switch on makes it then.
      if (starter.data["modelSelection"]) {
        yield* makeBrief(starter, false).pipe(
          Effect.catch((error) =>
            Effect.logWarning("The morning brief couldn't be made ready.", error),
          ),
        );
      }
      return starter;
    },
    Effect.mapError(asUniversalError("starter", "The starter bot could not be created.")),
  );

  const starterBot = Effect.gen(function* () {
    const marker = yield* store.get("setting", BOT_STARTER_MARKER);
    const botId = marker?.data["botId"];
    return typeof botId === "string" ? yield* store.get("bot", botId) : undefined;
  });

  const rememberBrief = Effect.fn("UniversalBots.rememberBrief")(function* (
    data: Record<string, unknown>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const current = yield* store.get("setting", MORNING_BRIEF_SETTING);
    if (current) {
      yield* store.update({
        kind: "setting",
        id: MORNING_BRIEF_SETTING,
        title: current.title,
        data: { ...current.data, ...data },
        updatedAt: now,
      });
      return;
    }
    yield* store.save({
      kind: "setting",
      id: MORNING_BRIEF_SETTING,
      threadId: null,
      title: "Morning brief",
      data,
      createdAt: now,
      updatedAt: now,
    });
  });

  /** The brief made for this bot, if it's still there. */
  const briefTask = Effect.fn("UniversalBots.briefTask")(function* (bot: UniversalRecord) {
    const taskId = (yield* store.get("setting", MORNING_BRIEF_SETTING))?.data["taskId"];
    if (typeof taskId !== "string") return undefined;
    const { tasks } = yield* scheduledTasks.list();
    return tasks.find((task) => task.id === taskId && task.projectId === botProjectId(bot.id));
  });

  const makeBrief = Effect.fn("UniversalBots.makeBrief")(function* (
    bot: UniversalRecord,
    enabled: boolean,
  ) {
    const { task } = yield* saveAutomation({
      botId: bot.id,
      // A retry can't make a second one. The one made on Switch on has its own id, since the same
      // id would hand back the brief made off.
      requestId: enabled ? "morning-brief-on" : "morning-brief",
      title: MORNING_BRIEF.title,
      prompt: MORNING_BRIEF.prompt,
      enabled,
      schedule: { type: "fixed_time", timeOfDay: MORNING_BRIEF.timeOfDay },
      target: "new-thread",
    });
    yield* rememberBrief({ taskId: task.id, botId: bot.id });
    return task;
  });

  const briefOffer = Effect.fn("UniversalBots.briefOffer")(
    function* () {
      const none: UniversalBriefOffer = { offered: false, botId: null, botName: null };
      const bot = yield* starterBot;
      if (!bot) return none;
      const setting = yield* store.get("setting", MORNING_BRIEF_SETTING);
      if (typeof setting?.data["answer"] === "string") return none;
      if ((yield* briefTask(bot))?.enabled) return none;
      return { offered: true, botId: bot.id, botName: bot.title };
    },
    Effect.mapError(asUniversalError("brief", "The morning brief couldn't be read.")),
  );

  const decideBrief = Effect.fn("UniversalBots.decideBrief")(
    function* (input: UniversalBriefDecideInput) {
      if (!input.accept) {
        yield* rememberBrief({ answer: "declined" });
        return { enabled: false };
      }
      const bot = yield* starterBot;
      if (!bot) {
        return yield* invalid(
          "brief",
          "The starter bot is no longer here. Make an automation for another bot instead.",
        );
      }
      const existing = yield* briefTask(bot);
      if (existing) yield* scheduledTasks.setEnabled({ id: existing.id, enabled: true });
      else yield* makeBrief(bot, true);
      yield* update({ id: bot.id, inboxAccess: true });
      yield* rememberBrief({ answer: "accepted" });
      return { enabled: true };
    },
    Effect.mapError(
      asUniversalError("brief", "The morning brief couldn't be switched on. Try again."),
    ),
  );

  const readNotes = Effect.fn("UniversalBots.readNotes")(
    function* (id: string) {
      const bot = yield* requireBot("read-notes", id);
      const folder = yield* botFolder("read-notes", bot);
      const file = path.join(folder, BOT_NOTES_FILE);
      const text = (yield* fs.exists(file)) ? yield* fs.readFileString(file) : "";
      return { text, revision: textRevision(text) };
    },
    Effect.mapError(asUniversalError("read-notes", "This bot's notes could not be read.")),
  );

  const writeNotes = Effect.fn("UniversalBots.writeNotes")(
    function* (raw: UniversalBotNotesWriteInput) {
      const input = yield* decodeNotes(raw).pipe(
        Effect.mapError(() => invalid("write-notes", "These notes are too long to save.")),
      );
      const current = yield* readNotes(input.id);
      if (current.revision !== input.revision) {
        return yield* invalid(
          "write-notes",
          "This bot changed its notes while you were editing. Copy your text, reopen the notes and add it again.",
        );
      }
      const bot = yield* requireBot("write-notes", input.id);
      const folder = yield* botFolder("write-notes", bot);
      const file = path.join(folder, BOT_NOTES_FILE);
      yield* fs.writeFileString(`${file}.tmp`, input.text, { mode: 0o600 });
      yield* fs.rename(`${file}.tmp`, file);
      return { text: input.text, revision: textRevision(input.text) };
    },
    Effect.mapError(asUniversalError("write-notes", "These notes could not be saved. Try again.")),
  );

  const generateAvatar = Effect.fn("UniversalBots.generateAvatar")(function* (
    input: UniversalBotAvatarGenerateInput,
  ) {
    const current = yield* settings.getSettings.pipe(
      Effect.mapError(asUniversalError("generate-avatar", "Your settings could not be read.")),
    );
    const openai = Object.values(current.providerInstances).find(
      (instance) =>
        instance.driver === "universalApi" &&
        instance.enabled !== false &&
        (instance.config as { readonly vendor?: unknown } | undefined)?.vendor === "openai",
    );
    const apiKey = openai?.environment?.find(
      (variable) => variable.name === UNIVERSAL_API_KEY_ENV,
    )?.value;
    if (typeof apiKey !== "string" || !apiKey) {
      return yield* new UniversalError({
        category: "unsupported",
        operation: "generate-avatar",
        message:
          "Generating a picture needs an OpenAI API key. Add one under Providers & API keys.",
      });
    }
    const dataUrl = yield* Effect.tryPromise({
      try: (signal) => generateBotAvatarImage({ apiKey, description: input.description, signal }),
      catch: (cause) =>
        new UniversalError({
          category: "unsupported",
          operation: "generate-avatar",
          message:
            cause instanceof BotAvatarImageError
              ? cause.message
              : "This picture could not be made. Try again.",
        }),
    });
    return { dataUrl };
  });

  const usage = Effect.fn("UniversalBots.usage")(
    function* (id: string) {
      const bot = yield* requireBot("usage", id);
      const folder = yield* botFolder("usage", bot);
      const projectId = botProjectId(bot.id);
      const rows = yield* sql<{
        readonly thread_count: number;
        readonly input_tokens: number | null;
        readonly output_tokens: number | null;
        readonly unreported: number | null;
      }>`
        SELECT
          (SELECT COUNT(*) FROM orchestration_v2_projection_threads
            WHERE project_id = ${projectId} AND deleted_at IS NULL
              AND thread_id NOT LIKE ${CHANNEL_THREAD_LIKE}) AS thread_count,
          SUM(json_extract(turn.payload_json, '$.tokenUsage.inputTokens')) AS input_tokens,
          SUM(json_extract(turn.payload_json, '$.tokenUsage.outputTokens')) AS output_tokens,
          SUM(json_extract(turn.payload_json, '$.tokenUsage.outputTokens') IS NULL) AS unreported
        FROM orchestration_v2_projection_provider_turns AS turn
        WHERE turn.thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_threads WHERE project_id = ${projectId}
        )
      `;
      const row = rows[0];
      // API-key bots keep their own count, because they know exactly what each request used.
      const counted = yield* fs
        .readFileString(path.join(folder, BOT_USAGE_FILE))
        .pipe(Effect.flatMap(decodeUsageFile), Effect.option, Effect.map(Option.getOrUndefined));
      const countedInput = counted?.inputTokens ?? 0;
      const countedOutput = counted?.outputTokens ?? 0;
      return {
        threads: row?.thread_count ?? 0,
        inputTokens: (row?.input_tokens ?? 0) + countedInput,
        outputTokens: (row?.output_tokens ?? 0) + countedOutput,
        complete: counted !== undefined || (row?.unreported ?? 0) === 0,
      };
    },
    Effect.mapError(asUniversalError("usage", "This bot's usage could not be read.")),
  );

  const previews = Effect.fn("UniversalBots.previews")(
    function* () {
      return yield* sql<UniversalBotPreview>`
        SELECT
          thread.thread_id AS "threadId",
          message.role AS "role",
          substr(json_extract(message.payload_json, '$.text'), 1, ${BOT_PREVIEW_LENGTH}) AS "text",
          message.updated_at AS "updatedAt"
        FROM orchestration_v2_projection_threads AS thread
        JOIN orchestration_v2_projection_messages AS message ON message.message_id = (
          SELECT candidate.message_id FROM orchestration_v2_projection_messages AS candidate
          WHERE candidate.thread_id = thread.thread_id
            AND candidate.role IN ('user', 'assistant')
            AND COALESCE(json_extract(candidate.payload_json, '$.text'), '') <> ''
          ORDER BY candidate.created_at DESC, candidate.updated_at DESC
          LIMIT 1
        )
        WHERE thread.thread_id LIKE ${`${BOT_THREAD_PREFIX}%`}
          AND thread.thread_id NOT LIKE ${CHANNEL_THREAD_LIKE}
          AND thread.deleted_at IS NULL
      `;
    },
    Effect.mapError(asUniversalError("previews", "Latest messages could not be read.")),
  );

  const readPreviews = previews().pipe(
    Effect.map((list): UniversalBotPreviewsSnapshot => ({ previews: list })),
  );
  const subscribePreviews = () =>
    Stream.concat(
      Stream.fromEffect(readPreviews),
      threads.streamDomainEvents.pipe(
        // A broken event stream is picked up again; until then the list keeps what it has.
        Stream.retry(Schedule.spaced("10 seconds")),
        Stream.mapError(asUniversalError("previews", "Latest messages could not be read.")),
        Stream.filter(changesPreviews),
        Stream.groupedWithin(1000, PREVIEWS_WINDOW),
        // Previews that can't be read now end nothing: the next change sends them again.
        Stream.mapEffect(() =>
          readPreviews.pipe(
            Effect.map((snapshot): ReadonlyArray<UniversalBotPreviewsSnapshot> => [snapshot]),
            Effect.catch((error) =>
              Effect.logWarning("Bot previews couldn't be refreshed.", error).pipe(Effect.as([])),
            ),
          ),
        ),
        Stream.flattenIterable,
      ),
    );

  const adoptStarterModel = Effect.fn("UniversalBots.adoptStarterModel")(
    function* (modelSelection: ModelSelection) {
      const bot = yield* starterBot;
      if (!bot) return null;
      // A model the person chose for it stays.
      if (!bot.data["modelSelection"]) yield* update({ id: bot.id, modelSelection });
      return bot.id;
    },
    Effect.mapError(
      asUniversalError("starter-model", "The starter bot's model couldn't be saved."),
    ),
  );

  return UniversalBots.of({
    create,
    update,
    remove,
    removeThread,
    startThread,
    ensureStarter,
    briefOffer,
    decideBrief,
    adoptStarterModel,
    readNotes,
    writeNotes,
    generateAvatar,
    usage,
    previews,
    subscribePreviews,
    saveAutomation,
    listSkills,
    readSkill,
    saveSkill,
    removeSkill,
    setSkillEnabled,
  });
});

export const layer = Layer.effect(UniversalBots, make);
