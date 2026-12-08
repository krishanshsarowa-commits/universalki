import * as Schema from "effect/Schema";
import { ModelSelection } from "./modelSelection.ts";
import { ProjectId, ScheduledTaskId, ThreadId } from "./baseSchemas.ts";
import { PreviewTabId } from "./preview.ts";
import { ChatFileAttachment, ChatImageAttachment } from "./chatAttachment.ts";
import { ScheduledTask, ScheduledTaskUpsertSchedule } from "./scheduledTask.ts";

export const UniversalPurpose = Schema.Literals(["chat", "agent", "slides", "research"]);
export type UniversalPurpose = typeof UniversalPurpose.Type;
export const UniversalRecordKind = Schema.Literals([
  "conversation",
  "folder",
  "drive",
  "memory",
  "setting",
  "usage",
  "audit",
  "build-archive",
  "revision-archive",
  "template-archive",
  "integration-archive",
  "approval",
  "job",
  "bot",
]);
export type UniversalRecordKind = typeof UniversalRecordKind.Type;
const Identifier = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
export const UniversalRecord = Schema.Struct({
  id: Identifier,
  kind: UniversalRecordKind,
  threadId: Schema.NullOr(Schema.String),
  title: Schema.String.check(Schema.isMaxLength(512)),
  data: Schema.Record(Schema.String, Schema.Unknown),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});
export type UniversalRecord = typeof UniversalRecord.Type;
export const UniversalListInput = Schema.Struct({
  metadataOnly: Schema.optional(Schema.Boolean),
  pendingOnly: Schema.optional(Schema.Boolean),
  includeChildren: Schema.optional(Schema.Boolean),
  id: Schema.optional(Identifier),
  kind: Schema.optional(UniversalRecordKind),
  threadId: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  offset: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type UniversalListInput = typeof UniversalListInput.Type;
/** What `universal.records.subscribe` sends: the list now, and again after a change of that kind. */
export const UniversalRecordsSnapshot = Schema.Struct({ records: Schema.Array(UniversalRecord) });
export type UniversalRecordsSnapshot = typeof UniversalRecordsSnapshot.Type;
export const UniversalLegacySnapshot = Schema.Struct({
  format: Schema.Literal("universalki-legacy"),
  version: Schema.Literal(1),
  exportedAt: Schema.optional(Schema.String),
  stores: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)),
});
export const UniversalImportReceipt = Schema.Struct({
  digest: Schema.String,
  imported: Schema.Int,
  skipped: Schema.Int,
  rejected: Schema.Int,
  warnings: Schema.Array(Schema.String),
  replayed: Schema.Boolean,
});
export type UniversalImportReceipt = typeof UniversalImportReceipt.Type;
const ToolData = Schema.Record(Schema.String, Schema.Unknown);
export const UniversalToolCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("plan-slides"), plan: ToolData }),
  Schema.Struct({ type: Schema.Literal("render-slides"), approvalId: Identifier, deck: ToolData }),
  Schema.Struct({
    type: Schema.Literal("artifact"),
    format: Schema.Literals(["html", "document", "sheet", "mindmap"]),
    input: ToolData,
  }),
  Schema.Struct({
    type: Schema.Literal("remember"),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8000)),
  }),
  Schema.Struct({ type: Schema.Literal("forget"), id: Identifier }),
  Schema.Struct({
    type: Schema.Literal("fetch-page"),
    url: Schema.String.check(Schema.isMaxLength(4096)),
  }),
  Schema.Struct({
    type: Schema.Literal("run-code"),
    language: Schema.Literals(["javascript", "python"]),
    code: Schema.String.check(Schema.isMaxLength(100000)),
  }),
]);
export type UniversalToolCommand = typeof UniversalToolCommand.Type;
export const UniversalApprovalDecision = Schema.Struct({
  threadId: Identifier,
  id: Identifier,
  digest: Identifier,
  decision: Schema.Literals(["approved", "denied"]),
});
export type UniversalApprovalDecision = typeof UniversalApprovalDecision.Type;
export const UniversalRemoveInput = Schema.Struct({
  kind: Schema.Literals(["memory", "drive", "conversation"]),
  id: Identifier,
});
export type UniversalRemoveInput = typeof UniversalRemoveInput.Type;
/** How many files the Chat start screen can send with the first message. */
export const UNIVERSAL_CHAT_START_MAX_ATTACHMENTS = 20;
export const UniversalPrepareInput = Schema.Struct({
  requestId: Identifier,
  purpose: UniversalPurpose,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  modelSelection: ModelSelection,
  workflow: Schema.optional(Schema.Literals(["guided", "fast"])),
  importId: Schema.optional(Identifier),
  driveIds: Schema.optional(Schema.Array(Identifier).check(Schema.isMaxLength(20))),
  memoryIds: Schema.optional(Schema.Array(Identifier).check(Schema.isMaxLength(20))),
  /** Sent as the first turn in the same request, so moving between pages cannot lose it. */
  firstMessage: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
  ),
  /** Files uploaded from the Chat start screen, sent with `firstMessage`. */
  firstMessageAttachments: Schema.optional(
    Schema.Array(Schema.Union([ChatImageAttachment, ChatFileAttachment])).check(
      Schema.isMaxLength(UNIVERSAL_CHAT_START_MAX_ATTACHMENTS),
    ),
  ),
});
export type UniversalPrepareInput = typeof UniversalPrepareInput.Type;
/** A bot's picture: one of the built-in characters, or a small image the person added. */
export const UniversalBotAvatar = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("preset"),
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  }),
  Schema.Struct({
    kind: Schema.Literal("image"),
    dataUrl: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(700_000)),
  }),
]);
export type UniversalBotAvatar = typeof UniversalBotAvatar.Type;
export const UniversalBotPermission = Schema.Literals([
  "full-access",
  "auto-accept-edits",
  "approval-required",
]);
export type UniversalBotPermission = typeof UniversalBotPermission.Type;
const BotName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60));
const BotHandle = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(32),
  Schema.isPattern(/^[a-z0-9][a-z0-9-_]{0,31}$/),
);
const BotInstructions = Schema.String.check(Schema.isMaxLength(16_000));
const SkillName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
);
/** A skill a ready-made bot comes with. */
export const UniversalBotTemplateSkill = Schema.Struct({
  name: SkillName,
  description: Schema.String.check(Schema.isMaxLength(1_024)),
  body: Schema.String.check(Schema.isMaxLength(256_000)),
});
export type UniversalBotTemplateSkill = typeof UniversalBotTemplateSkill.Type;
/** An automation a ready-made bot comes with. It always arrives switched off. */
export const UniversalBotTemplateAutomation = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
  schedule: ScheduledTaskUpsertSchedule,
});
export type UniversalBotTemplateAutomation = typeof UniversalBotTemplateAutomation.Type;
export const UniversalBotCreateInput = Schema.Struct({
  requestId: Identifier,
  name: BotName,
  /** Optional lowercase `@handle`; derived uniquely from the bot's name when omitted. */
  handle: Schema.optional(BotHandle),
  avatar: UniversalBotAvatar,
  instructions: BotInstructions,
  modelSelection: Schema.NullOr(ModelSelection),
  /** Models to carry on with, in order, when the main one hits a limit. At most three. */
  backupModels: Schema.optional(Schema.Array(ModelSelection).check(Schema.isMaxLength(3))),
  permission: UniversalBotPermission,
  /** From a template: skills to write into the new bot's folder. */
  skills: Schema.optional(Schema.Array(UniversalBotTemplateSkill).check(Schema.isMaxLength(10))),
  /** From a template: automations to make, switched off. Left out when there's no model. */
  automations: Schema.optional(
    Schema.Array(UniversalBotTemplateAutomation).check(Schema.isMaxLength(5)),
  ),
});
export type UniversalBotCreateInput = typeof UniversalBotCreateInput.Type;
export const UniversalBotUpdateInput = Schema.Struct({
  id: Identifier,
  name: Schema.optional(BotName),
  /** Optional lowercase `@handle` used for cross-mode `@mentions` and bot handoffs. */
  handle: Schema.optional(BotHandle),
  avatar: Schema.optional(UniversalBotAvatar),
  instructions: Schema.optional(BotInstructions),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  /** Models to carry on with, in order, when the main one hits a limit. At most three. */
  backupModels: Schema.optional(Schema.Array(ModelSelection).check(Schema.isMaxLength(3))),
  permission: Schema.optional(UniversalBotPermission),
  memoryEnabled: Schema.optional(Schema.Boolean),
  notificationsEnabled: Schema.optional(Schema.Boolean),
  /** The connected apps switched on for this bot, by Composio toolkit or direct MCP slug. */
  apps: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(200))),
  /** Per-app access level (`"read"` blocks all writes/sends on the server; `"write"` follows normal rules). */
  appAccess: Schema.optional(Schema.Record(Schema.String, Schema.Literals(["read", "write"]))),
  /** Whether this bot may read the person's Inbox, one line per item, for briefs. */
  inboxAccess: Schema.optional(Schema.Boolean),
  /** Whether UniversalKi checks this bot finished a task, and sends it back if not. On by default. */
  finishCheck: Schema.optional(Schema.Boolean),
});
export type UniversalBotUpdateInput = typeof UniversalBotUpdateInput.Type;
export const UniversalBriefOfferInput = Schema.Struct({});
export type UniversalBriefOfferInput = typeof UniversalBriefOfferInput.Type;
/** Whether to ask once about switching on the starter bot's morning brief. */
export const UniversalBriefOffer = Schema.Struct({
  offered: Schema.Boolean,
  botId: Schema.NullOr(Schema.String),
  botName: Schema.NullOr(Schema.String),
});
export type UniversalBriefOffer = typeof UniversalBriefOffer.Type;
export const UniversalBriefDecideInput = Schema.Struct({ accept: Schema.Boolean });
export type UniversalBriefDecideInput = typeof UniversalBriefDecideInput.Type;
export const UniversalBriefDecision = Schema.Struct({ enabled: Schema.Boolean });
export type UniversalBriefDecision = typeof UniversalBriefDecision.Type;
export const UniversalSetupFindsInput = Schema.Struct({});
export type UniversalSetupFindsInput = typeof UniversalSetupFindsInput.Type;
/** What a first start can use on this computer that isn't switched on yet. */
export const UniversalSetupFinds = Schema.Struct({
  /** Where OpenCode is, when it's installed. */
  opencodePath: Schema.NullOr(Schema.String),
  /** Whether Ollama answers, at which address, and its models. */
  ollama: Schema.Struct({
    running: Schema.Boolean,
    baseUrl: Schema.String,
    models: Schema.Array(Schema.String),
  }),
});
export type UniversalSetupFinds = typeof UniversalSetupFinds.Type;
/** The model a first start chose, for Chat and for the starter bot. */
export const UniversalSetupFinishInput = Schema.Struct({ modelSelection: ModelSelection });
export type UniversalSetupFinishInput = typeof UniversalSetupFinishInput.Type;
export const UniversalSetupFinishResult = Schema.Struct({
  starterBotId: Schema.NullOr(Schema.String),
});
export type UniversalSetupFinishResult = typeof UniversalSetupFinishResult.Type;
export const UniversalBotRemoveInput = Schema.Struct({ id: Identifier });
export type UniversalBotRemoveInput = typeof UniversalBotRemoveInput.Type;
export const UniversalBotThreadRemoveInput = Schema.Struct({
  botId: Identifier,
  threadId: ThreadId,
});
export type UniversalBotThreadRemoveInput = typeof UniversalBotThreadRemoveInput.Type;
export const UniversalBotThreadInput = Schema.Struct({
  botId: Identifier,
  requestId: Identifier,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  firstMessage: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
  /** Set when the bot has no model yet, or the person picked another one for this thread. */
  modelSelection: Schema.optional(ModelSelection),
});
export type UniversalBotThreadInput = typeof UniversalBotThreadInput.Type;
export const UniversalBotThreadResult = Schema.Struct({ threadId: ThreadId });
export type UniversalBotThreadResult = typeof UniversalBotThreadResult.Type;
export const UniversalBotStarterInput = Schema.Struct({
  modelSelection: Schema.NullOr(ModelSelection),
});
export type UniversalBotStarterInput = typeof UniversalBotStarterInput.Type;
export const UniversalBotNotesReadInput = Schema.Struct({ id: Identifier });
export type UniversalBotNotesReadInput = typeof UniversalBotNotesReadInput.Type;
export const UniversalBotNotes = Schema.Struct({ text: Schema.String, revision: Schema.String });
export type UniversalBotNotes = typeof UniversalBotNotes.Type;
export const UniversalBotNotesWriteInput = Schema.Struct({
  id: Identifier,
  text: Schema.String.check(Schema.isMaxLength(256_000)),
  /** The revision this edit started from, so a bot's newer notes are never overwritten. */
  revision: Schema.String,
});
export type UniversalBotNotesWriteInput = typeof UniversalBotNotesWriteInput.Type;

export const UniversalBotArchiveReadInput = Schema.Struct({ id: Identifier });
export type UniversalBotArchiveReadInput = typeof UniversalBotArchiveReadInput.Type;
export const UniversalBotArchiveResult = Schema.Struct({
  text: Schema.String,
  archivedBytes: Schema.Number,
});
export type UniversalBotArchiveResult = typeof UniversalBotArchiveResult.Type;

export const UniversalBotRunLogEntry = Schema.Struct({
  runId: Schema.String,
  threadId: ThreadId,
  title: Schema.String,
  status: Schema.Literals(["completed", "failed"]),
  summary: Schema.String,
  finishedAt: Schema.Number,
});
export type UniversalBotRunLogEntry = typeof UniversalBotRunLogEntry.Type;
export const UniversalBotRunLogInput = Schema.Struct({ botId: Identifier });
export type UniversalBotRunLogInput = typeof UniversalBotRunLogInput.Type;
export const UniversalBotRunLogResult = Schema.Struct({
  entries: Schema.Array(UniversalBotRunLogEntry),
});
export type UniversalBotRunLogResult = typeof UniversalBotRunLogResult.Type;

// Learned notes and site notes, kept by the memory review apart from the bot's own MEMORY.md.
const LearnedNoteId = Schema.String.check(Schema.isPattern(/^[0-9]{1,15}$/));
export const UniversalLearnedNote = Schema.Struct({
  id: LearnedNoteId,
  text: Schema.String,
  /** The website a site note is about; null for any other learned note. */
  site: Schema.NullOr(Schema.String),
  /** review: the memory review wrote it. you: the person wrote or edited it. */
  origin: Schema.Literals(["review", "you"]),
  updatedAt: Schema.Number,
});
export type UniversalLearnedNote = typeof UniversalLearnedNote.Type;
export const UniversalLearnedNotesInput = Schema.Struct({ botId: Identifier });
export type UniversalLearnedNotesInput = typeof UniversalLearnedNotesInput.Type;
export const UniversalLearnedNotesResult = Schema.Struct({
  notes: Schema.Array(UniversalLearnedNote),
});
export type UniversalLearnedNotesResult = typeof UniversalLearnedNotesResult.Type;
export const UniversalLearnedNoteEditInput = Schema.Struct({
  botId: Identifier,
  id: LearnedNoteId,
  /** The new text, which makes it the person's own note; null deletes the note. */
  text: Schema.NullOr(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300))),
});
export type UniversalLearnedNoteEditInput = typeof UniversalLearnedNoteEditInput.Type;
const ReviewedNote = Schema.Struct({ text: Schema.String, site: Schema.NullOr(Schema.String) });
export const UniversalNoteReview = Schema.Struct({
  reviewId: Schema.String,
  botId: Schema.String,
  threadId: ThreadId,
  /** The last run the review read. Save as a skill drafts from it. */
  runId: Schema.String,
  /** applied: the changes are in the bot's notes. undone: the person took them back. */
  status: Schema.Literals(["applied", "undone", "none"]),
  added: Schema.Array(ReviewedNote),
  changed: Schema.Array(Schema.Struct({ before: Schema.String, after: Schema.String })),
  forgotten: Schema.Array(ReviewedNote),
  /** The review thinks a way of working is worth saving as a skill. */
  skill: Schema.NullOr(Schema.Struct({ name: Schema.String, why: Schema.String })),
  at: Schema.Number,
});
export type UniversalNoteReview = typeof UniversalNoteReview.Type;
export const UniversalNoteReviewsInput = Schema.Struct({ threadId: ThreadId });
export type UniversalNoteReviewsInput = typeof UniversalNoteReviewsInput.Type;
export const UniversalNoteReviewsResult = Schema.Struct({
  /** The chat's latest review the person hasn't closed, if it changed something or has a skill. */
  review: Schema.NullOr(UniversalNoteReview),
});
export type UniversalNoteReviewsResult = typeof UniversalNoteReviewsResult.Type;
export const UniversalNoteReviewInput = Schema.Struct({
  reviewId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
});
export type UniversalNoteReviewInput = typeof UniversalNoteReviewInput.Type;
export const UniversalBotAvatarGenerateInput = Schema.Struct({
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1_000)),
});
export type UniversalBotAvatarGenerateInput = typeof UniversalBotAvatarGenerateInput.Type;
export const UniversalBotAvatarGenerateResult = Schema.Struct({ dataUrl: Schema.String });
export type UniversalBotAvatarGenerateResult = typeof UniversalBotAvatarGenerateResult.Type;
export const UniversalBotUsageInput = Schema.Struct({ id: Identifier });
export type UniversalBotUsageInput = typeof UniversalBotUsageInput.Type;
export const UniversalBotUsage = Schema.Struct({
  threads: Schema.Int,
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  /** False when a thread's connection doesn't report usage, so the totals are a lower bound. */
  complete: Schema.Boolean,
});
export type UniversalBotUsage = typeof UniversalBotUsage.Type;
export const UniversalBotPreviewsInput = Schema.Struct({});
export type UniversalBotPreviewsInput = typeof UniversalBotPreviewsInput.Type;
/** A thread's latest message, for the list. Thread rows leave message text out on purpose. */
export const UniversalBotPreview = Schema.Struct({
  threadId: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String,
  updatedAt: Schema.String,
});
export type UniversalBotPreview = typeof UniversalBotPreview.Type;
/** What `universal.bot.previews.subscribe` sends: every bot thread's latest message, again after a change. */
export const UniversalBotPreviewsSnapshot = Schema.Struct({
  previews: Schema.Array(UniversalBotPreview),
});
export type UniversalBotPreviewsSnapshot = typeof UniversalBotPreviewsSnapshot.Type;
/** The model and permission come from the bot on the server, so a client can't choose them. */
export const UniversalBotAutomationSaveInput = Schema.Struct({
  botId: Identifier,
  /** Set when editing. */
  id: Schema.optional(ScheduledTaskId),
  /** Set when creating, so a retry after a dropped connection can't make a second one. */
  requestId: Schema.optional(Identifier),
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
  enabled: Schema.Boolean,
  schedule: ScheduledTaskUpsertSchedule,
  /** `keep` leaves the thread alone, for one a bot bound to the thread it was asked in. */
  target: Schema.Literals(["new-thread", "main-chat", "keep"]),
});
export type UniversalBotAutomationSaveInput = typeof UniversalBotAutomationSaveInput.Type;
export const UniversalBotAutomationResult = Schema.Struct({ task: ScheduledTask });
export type UniversalBotAutomationResult = typeof UniversalBotAutomationResult.Type;
export const UniversalBotSkill = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  enabled: Schema.Boolean,
});
export type UniversalBotSkill = typeof UniversalBotSkill.Type;
export const UniversalBotSkillsInput = Schema.Struct({ botId: Identifier });
export type UniversalBotSkillsInput = typeof UniversalBotSkillsInput.Type;
export const UniversalBotSkillRef = Schema.Struct({ botId: Identifier, name: SkillName });
export type UniversalBotSkillRef = typeof UniversalBotSkillRef.Type;
export const UniversalBotSkillText = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  body: Schema.String,
  enabled: Schema.Boolean,
  revision: Schema.String,
});
export type UniversalBotSkillText = typeof UniversalBotSkillText.Type;
export const UniversalBotSkillSaveInput = Schema.Struct({
  botId: Identifier,
  /** The skill being edited, or null for a new one. */
  originalName: Schema.NullOr(SkillName),
  name: SkillName,
  description: Schema.String.check(Schema.isMaxLength(1_024)),
  body: Schema.String.check(Schema.isMaxLength(256_000)),
  enabled: Schema.Boolean,
  /** The revision this edit started from, so a bot's newer version is never overwritten. */
  revision: Schema.NullOr(Schema.String),
});
export type UniversalBotSkillSaveInput = typeof UniversalBotSkillSaveInput.Type;
export const UniversalBotSkillEnabledInput = Schema.Struct({
  botId: Identifier,
  name: SkillName,
  enabled: Schema.Boolean,
});
export type UniversalBotSkillEnabledInput = typeof UniversalBotSkillEnabledInput.Type;
/** A finished run of one of a bot's threads, for saving how it was done as a skill. */
export const UniversalBotSkillRunInput = Schema.Struct({
  botId: Identifier,
  threadId: ThreadId,
  runId: Identifier,
});
export type UniversalBotSkillRunInput = typeof UniversalBotSkillRunInput.Type;
/** Whether a run is worth saving as a skill: long enough, and which skill it used, if any. */
export const UniversalBotSkillOffer = Schema.Struct({
  runId: Schema.String,
  toolSteps: Schema.Int,
  offered: Schema.Boolean,
  /** One of the bot's skills the run read, which the draft would update. */
  updates: Schema.NullOr(Schema.Struct({ name: Schema.String, description: Schema.String })),
});
export type UniversalBotSkillOffer = typeof UniversalBotSkillOffer.Type;
/** What the bot wrote. Nothing is saved until the person presses Save in the skill editor. */
export const UniversalBotSkillDraft = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  body: Schema.String,
  /** The skill this would replace, as it is now, with the revision a save must start from. */
  updates: Schema.NullOr(UniversalBotSkillText),
});
export type UniversalBotSkillDraft = typeof UniversalBotSkillDraft.Type;
export const UniversalChannelReplyMode = Schema.Literals(["lead", "everyone", "mentions"]);
export type UniversalChannelReplyMode = typeof UniversalChannelReplyMode.Type;
const ChannelName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60));
const ChannelInstructions = Schema.String.check(Schema.isMaxLength(16_000));
const ChannelMembers = Schema.Array(Identifier).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(20),
);
export const UniversalChannelCreateInput = Schema.Struct({
  requestId: Identifier,
  name: ChannelName,
  memberIds: ChannelMembers,
  leadId: Identifier,
  replyMode: UniversalChannelReplyMode,
  instructions: ChannelInstructions,
});
export type UniversalChannelCreateInput = typeof UniversalChannelCreateInput.Type;
/** One of a Council's three new bots. Each needs a model, since it's there to answer. */
export const UniversalCouncilMember = Schema.Struct({
  name: BotName,
  avatar: UniversalBotAvatar,
  instructions: BotInstructions,
  modelSelection: ModelSelection,
});
export type UniversalCouncilMember = typeof UniversalCouncilMember.Type;
/** A channel of three new bots on different providers. The first is the lead, who answers. */
export const UniversalCouncilCreateInput = Schema.Struct({
  requestId: Identifier,
  name: ChannelName,
  instructions: ChannelInstructions,
  permission: UniversalBotPermission,
  members: Schema.Array(UniversalCouncilMember).check(Schema.isMinLength(3), Schema.isMaxLength(3)),
});
export type UniversalCouncilCreateInput = typeof UniversalCouncilCreateInput.Type;
export const UniversalChannelUpdateInput = Schema.Struct({
  id: Identifier,
  name: Schema.optional(ChannelName),
  memberIds: Schema.optional(ChannelMembers),
  leadId: Schema.optional(Identifier),
  replyMode: Schema.optional(UniversalChannelReplyMode),
  instructions: Schema.optional(ChannelInstructions),
  notificationsEnabled: Schema.optional(Schema.Boolean),
});
export type UniversalChannelUpdateInput = typeof UniversalChannelUpdateInput.Type;
export const UniversalChannelRef = Schema.Struct({ id: Identifier });
export type UniversalChannelRef = typeof UniversalChannelRef.Type;
export const UniversalChannelAuthor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("person") }),
  /** The name it had then, so old messages still read right after a rename or a deletion. */
  Schema.Struct({ type: Schema.Literal("bot"), botId: Schema.String, name: Schema.String }),
  Schema.Struct({ type: Schema.Literal("app") }),
]);
export type UniversalChannelAuthor = typeof UniversalChannelAuthor.Type;
export const UniversalChannelMessage = Schema.Struct({
  id: Schema.String,
  seq: Schema.Int,
  author: UniversalChannelAuthor,
  text: Schema.String,
  createdAt: Schema.Number,
  /** The working thread behind a bot's message, where every step it took can be seen. */
  threadId: Schema.optional(ThreadId),
  /** The person stopped this reply, so it may end mid-sentence. */
  stopped: Schema.optional(Schema.Boolean),
  /** An app note saying that something went wrong. */
  failed: Schema.optional(Schema.Boolean),
  /** An app note for the person only, such as the pause notice: the bots never read it. */
  forPerson: Schema.optional(Schema.Boolean),
});
export type UniversalChannelMessage = typeof UniversalChannelMessage.Type;
export const UniversalChannelMessagesInput = Schema.Struct({
  id: Identifier,
  /** Only messages before this one, for reading further back. */
  beforeSeq: Schema.optional(Schema.Int),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
});
export type UniversalChannelMessagesInput = typeof UniversalChannelMessagesInput.Type;
export const UniversalChannelMessagesResult = Schema.Struct({
  /** Oldest first. */
  messages: Schema.Array(UniversalChannelMessage),
  hasMore: Schema.Boolean,
});
export type UniversalChannelMessagesResult = typeof UniversalChannelMessagesResult.Type;
export const UniversalChannelSendInput = Schema.Struct({
  id: Identifier,
  /** Sent again after a dropped connection, this finds the message rather than posting a second. */
  requestId: Identifier,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
});
export type UniversalChannelSendInput = typeof UniversalChannelSendInput.Type;
/** A channel as the app shows it, with what's happening in it now. */
export const UniversalChannel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  memberIds: Schema.Array(Schema.String),
  leadId: Schema.String,
  replyMode: UniversalChannelReplyMode,
  instructions: Schema.String,
  notificationsEnabled: Schema.Boolean,
  createdAt: Schema.Number,
  lastSeq: Schema.Int,
  lastMessage: Schema.NullOr(UniversalChannelMessage),
  /** Whose turn it is, and the message that started it, so what's live is only this turn's. */
  active: Schema.NullOr(
    Schema.Struct({ botId: Schema.String, threadId: ThreadId, promptId: Schema.String }),
  ),
  /** Whose turn comes after that, in order. */
  queue: Schema.Array(Schema.String),
  /** The bots have been passing this between them for a while, and wait to be told to go on. */
  paused: Schema.Boolean,
});
export type UniversalChannel = typeof UniversalChannel.Type;
export const UniversalChannelsInput = Schema.Struct({});
export type UniversalChannelsInput = typeof UniversalChannelsInput.Type;
export const UniversalChannelsResult = Schema.Struct({ channels: Schema.Array(UniversalChannel) });
export type UniversalChannelsResult = typeof UniversalChannelsResult.Type;

// The Inbox: what bots did and what they need, built by the server from the state it keeps.
export const UniversalInboxSection = Schema.Literals(["needs-you", "done", "problem"]);
export type UniversalInboxSection = typeof UniversalInboxSection.Type;
export const UniversalInboxKind = Schema.Literals([
  "approval",
  "question",
  "app-request",
  "finished",
  "channel",
  "failed",
  "stalled",
  "automation-failed",
  "channel-paused",
]);
export type UniversalInboxKind = typeof UniversalInboxKind.Type;
export const UniversalInboxItem = Schema.Struct({
  /** Stable for as long as the item means the same thing, so a seen mark sticks to it. */
  key: Schema.String,
  section: UniversalInboxSection,
  kind: UniversalInboxKind,
  botId: Schema.NullOr(Schema.String),
  channelId: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  runId: Schema.NullOr(Schema.String),
  /** A connected-app request, a runtime request or an automation, as the kind says. */
  requestId: Schema.NullOr(Schema.String),
  title: Schema.String,
  /** One line: the reply, the error, or what is being asked. */
  text: Schema.String,
  /** When it happened, in milliseconds. */
  at: Schema.Number,
  /** A stalled run's last sign of life. */
  silentSince: Schema.NullOr(Schema.Number),
  /** A stalled automation was stopped and started once more. */
  retried: Schema.Boolean,
  seen: Schema.Boolean,
});
export type UniversalInboxItem = typeof UniversalInboxItem.Type;
export const UniversalInboxInput = Schema.Struct({});
export type UniversalInboxInput = typeof UniversalInboxInput.Type;
export const UniversalInboxResult = Schema.Struct({ items: Schema.Array(UniversalInboxItem) });
export type UniversalInboxResult = typeof UniversalInboxResult.Type;
export const UniversalInboxMarkSeenInput = Schema.Struct({
  keys: Schema.Array(Schema.String.check(Schema.isMaxLength(512))).check(Schema.isMaxLength(1000)),
  /** Marks every item there is now as seen, in place of the keys. */
  all: Schema.optional(Schema.Boolean),
});
export type UniversalInboxMarkSeenInput = typeof UniversalInboxMarkSeenInput.Type;
export const UniversalInboxStopRunInput = Schema.Struct({ threadId: ThreadId });
export type UniversalInboxStopRunInput = typeof UniversalInboxStopRunInput.Type;

// Connected apps: Composio OAuth apps and direct Streamable-HTTP MCP apps. Keys/tokens never leave the server.
export const UniversalAppAccess = Schema.Literals(["read", "write"]);
export type UniversalAppAccess = typeof UniversalAppAccess.Type;
export const UniversalAppSource = Schema.Literals(["composio", "mcp"]);
export type UniversalAppSource = typeof UniversalAppSource.Type;
const AppSlug = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_]{0,63}$/));
const AppAccountId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/));
const AppAccountLabel = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(40),
  Schema.isPattern(/^[^\p{Cc}]+$/u),
);
export const UniversalAppAccount = Schema.Struct({
  id: AppAccountId,
  label: Schema.NullOr(Schema.String),
  /** As Composio reports it: ACTIVE, INITIATED, EXPIRED, FAILED… */
  status: Schema.String,
});
export type UniversalAppAccount = typeof UniversalAppAccount.Type;
export const UniversalApp = Schema.Struct({
  slug: AppSlug,
  name: Schema.String,
  accounts: Schema.Array(UniversalAppAccount),
  /** `"composio"` for Composio-managed apps, `"mcp"` for direct MCP URL connections. */
  source: Schema.optional(UniversalAppSource),
});
export type UniversalApp = typeof UniversalApp.Type;
export const UniversalAppActionKind = Schema.Literals(["read", "draft", "send", "change"]);
export type UniversalAppActionKind = typeof UniversalAppActionKind.Type;
export const UniversalMcpAppTool = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  kind: UniversalAppActionKind,
  readOnlyHint: Schema.optional(Schema.Boolean),
  destructiveHint: Schema.optional(Schema.Boolean),
});
export type UniversalMcpAppTool = typeof UniversalMcpAppTool.Type;
export const UniversalMcpApp = Schema.Struct({
  id: AppAccountId,
  slug: AppSlug,
  name: Schema.String,
  url: Schema.String,
  authHeader: Schema.String,
  hasToken: Schema.Boolean,
  toolCount: Schema.Int,
  readOnlyToolCount: Schema.Int,
  writeToolCount: Schema.Int,
  tools: Schema.Array(UniversalMcpAppTool),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});
export type UniversalMcpApp = typeof UniversalMcpApp.Type;
export const UniversalMcpAppAddInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_048)),
  token: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  authHeader: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
});
export type UniversalMcpAppAddInput = typeof UniversalMcpAppAddInput.Type;
export const UniversalMcpAppAddResult = Schema.Struct({
  app: UniversalMcpApp,
});
export type UniversalMcpAppAddResult = typeof UniversalMcpAppAddResult.Type;
export const UniversalMcpAppTestInput = Schema.Struct({
  /** When testing an already-saved direct MCP app (uses its sealed token and refreshes tools). */
  id: Schema.optional(AppAccountId),
  /** When testing an unsaved endpoint directly. */
  url: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_048))),
  token: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  authHeader: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
});
export type UniversalMcpAppTestInput = typeof UniversalMcpAppTestInput.Type;
export const UniversalMcpAppTestResult = Schema.Struct({
  ok: Schema.Boolean,
  toolCount: Schema.Int,
  readOnlyToolCount: Schema.Int,
  writeToolCount: Schema.Int,
  tools: Schema.Array(UniversalMcpAppTool),
});
export type UniversalMcpAppTestResult = typeof UniversalMcpAppTestResult.Type;
export const UniversalMcpAppRemoveInput = Schema.Struct({
  id: AppAccountId,
});
export type UniversalMcpAppRemoveInput = typeof UniversalMcpAppRemoveInput.Type;
export const UniversalAppsStatusInput = Schema.Struct({});
export type UniversalAppsStatusInput = typeof UniversalAppsStatusInput.Type;
export const UniversalAppsStatus = Schema.Struct({
  /** A Composio project key is saved. */
  configured: Schema.Boolean,
  apps: Schema.Array(UniversalApp),
  /** Direct Streamable-HTTP MCP apps connected without Composio. */
  mcpApps: Schema.optional(Schema.Array(UniversalMcpApp)),
  /** Why the Composio list couldn't be read just now, with a key saved. */
  problem: Schema.NullOr(Schema.String),
});
export type UniversalAppsStatus = typeof UniversalAppsStatus.Type;
export const UniversalAppsKeyInput = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(400)),
});
export type UniversalAppsKeyInput = typeof UniversalAppsKeyInput.Type;
export const UniversalAppsCatalogInput = Schema.Struct({
  search: Schema.String.check(Schema.isMaxLength(80)),
});
export type UniversalAppsCatalogInput = typeof UniversalAppsCatalogInput.Type;
export const UniversalAppsCatalogItem = Schema.Struct({
  slug: AppSlug,
  name: Schema.String,
  description: Schema.String,
});
export type UniversalAppsCatalogItem = typeof UniversalAppsCatalogItem.Type;
export const UniversalAppsCatalogResult = Schema.Struct({
  apps: Schema.Array(UniversalAppsCatalogItem),
});
export type UniversalAppsCatalogResult = typeof UniversalAppsCatalogResult.Type;
export const UniversalAppsConnectInput = Schema.Struct({
  app: AppSlug,
  label: Schema.optional(AppAccountLabel),
});
export type UniversalAppsConnectInput = typeof UniversalAppsConnectInput.Type;
export const UniversalAppsConnectResult = Schema.Struct({ url: Schema.String });
export type UniversalAppsConnectResult = typeof UniversalAppsConnectResult.Type;
export const UniversalAppsDisconnectInput = Schema.Struct({
  app: AppSlug,
  accountId: AppAccountId,
});
export type UniversalAppsDisconnectInput = typeof UniversalAppsDisconnectInput.Type;

export const UniversalAppRequestAction = Schema.Struct({
  action: Schema.String,
  app: Schema.String,
  kind: UniversalAppActionKind,
  label: Schema.String,
  /** What it would run with, shortened for reading. */
  details: Schema.String,
});
export type UniversalAppRequestAction = typeof UniversalAppRequestAction.Type;
/** A bot waiting for the owner's answer before running app actions. Lives only while it waits. */
export const UniversalAppRequest = Schema.Struct({
  id: Identifier,
  threadId: ThreadId,
  botId: Identifier,
  botName: Schema.String,
  /** Set when the bot is working in a channel, so the channel shows the card. */
  channelId: Schema.NullOr(Schema.String),
  /** Something would reach another person or move money. */
  sends: Schema.Boolean,
  actions: Schema.Array(UniversalAppRequestAction),
  createdAt: Schema.Number,
});
export type UniversalAppRequest = typeof UniversalAppRequest.Type;
export const UniversalAppRequestsInput = Schema.Struct({});
export type UniversalAppRequestsInput = typeof UniversalAppRequestsInput.Type;
export const UniversalAppRequestsResult = Schema.Struct({
  requests: Schema.Array(UniversalAppRequest),
});
export type UniversalAppRequestsResult = typeof UniversalAppRequestsResult.Type;
export const UniversalAppDecisionInput = Schema.Struct({ id: Identifier, approve: Schema.Boolean });
export type UniversalAppDecisionInput = typeof UniversalAppDecisionInput.Type;
export const UniversalBotWorkflowTargetInput = Schema.Struct({
  threadId: ThreadId,
  tabId: PreviewTabId,
});
export type UniversalBotWorkflowTargetInput = typeof UniversalBotWorkflowTargetInput.Type;

export const UniversalBotHandoffKind = Schema.Literals(["handoff", "mention"]);
export type UniversalBotHandoffKind = typeof UniversalBotHandoffKind.Type;
export const UniversalBotHandoffStatus = Schema.Literals([
  "pending",
  "working",
  "completed",
  "failed",
]);
export type UniversalBotHandoffStatus = typeof UniversalBotHandoffStatus.Type;
export const UniversalBotHandoff = Schema.Struct({
  id: Schema.String,
  kind: UniversalBotHandoffKind,
  fromThreadId: ThreadId,
  fromBotId: Schema.NullOr(Schema.String),
  toBotId: Schema.String,
  toBotName: Schema.String,
  toBotHandle: Schema.String,
  toThreadId: ThreadId,
  rootHandoffId: Schema.NullOr(Schema.String),
  depth: Schema.Int,
  status: UniversalBotHandoffStatus,
  prompt: Schema.String,
  resultSummary: Schema.NullOr(Schema.String),
  createdAt: Schema.Number,
  completedAt: Schema.NullOr(Schema.Number),
});
export type UniversalBotHandoff = typeof UniversalBotHandoff.Type;
export const UniversalBotHandoffsInput = Schema.Struct({
  threadId: ThreadId,
});
export type UniversalBotHandoffsInput = typeof UniversalBotHandoffsInput.Type;
export const UniversalBotHandoffsResult = Schema.Struct({
  handoffs: Schema.Array(UniversalBotHandoff),
});
export type UniversalBotHandoffsResult = typeof UniversalBotHandoffsResult.Type;

export const UniversalBotFactoryScheduleSpec = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: Schema.String.check(Schema.isPattern(/^([01]?\d|2[0-3]):([0-5]\d)$/)),
    weekdays: Schema.optional(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(60_000)),
  }),
]);
export type UniversalBotFactoryScheduleSpec = typeof UniversalBotFactoryScheduleSpec.Type;

export const UniversalBotFactorySkill = Schema.Struct({
  name: SkillName,
  description: Schema.String.check(Schema.isMaxLength(1_024)),
  body: Schema.String.check(Schema.isMaxLength(64_000)),
});
export type UniversalBotFactorySkill = typeof UniversalBotFactorySkill.Type;

export const UniversalBotFactorySchedule = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
  enabled: Schema.Boolean,
  schedule: UniversalBotFactoryScheduleSpec,
});
export type UniversalBotFactorySchedule = typeof UniversalBotFactorySchedule.Type;

export const UniversalBotFactoryProposal = Schema.Struct({
  name: BotName,
  handle: BotHandle,
  avatar: UniversalBotAvatar,
  instructions: BotInstructions,
  antiJobs: Schema.Array(Schema.String.check(Schema.isMaxLength(300))).check(
    Schema.isMaxLength(12),
  ),
  permission: UniversalBotPermission,
  apps: Schema.Array(Schema.String).check(Schema.isMaxLength(50)),
  appAccess: Schema.Record(Schema.String, Schema.Literals(["read", "write"])),
  browserAccess: Schema.Boolean,
  skills: Schema.Array(UniversalBotFactorySkill).check(Schema.isMaxLength(5)),
  schedules: Schema.Array(UniversalBotFactorySchedule).check(Schema.isMaxLength(5)),
});
export type UniversalBotFactoryProposal = typeof UniversalBotFactoryProposal.Type;

export const UniversalBotFactoryRequestStatus = Schema.Literals([
  "pending",
  "approved",
  "declined",
  "expired",
]);
export type UniversalBotFactoryRequestStatus = typeof UniversalBotFactoryRequestStatus.Type;

export const UniversalBotFactoryRequest = Schema.Struct({
  id: Identifier,
  threadId: ThreadId,
  designerBotId: Identifier,
  designerBotName: Schema.String,
  status: UniversalBotFactoryRequestStatus,
  proposal: UniversalBotFactoryProposal,
  createdBotId: Schema.NullOr(Schema.String),
  createdAt: Schema.Number,
  decidedAt: Schema.NullOr(Schema.Number),
});
export type UniversalBotFactoryRequest = typeof UniversalBotFactoryRequest.Type;

export const UniversalBotDesignerEnsureInput = Schema.Struct({
  modelSelection: Schema.NullOr(ModelSelection),
});
export type UniversalBotDesignerEnsureInput = typeof UniversalBotDesignerEnsureInput.Type;

export const UniversalBotFactoryRequestsInput = Schema.Struct({});
export type UniversalBotFactoryRequestsInput = typeof UniversalBotFactoryRequestsInput.Type;

export const UniversalBotFactoryRequestsResult = Schema.Struct({
  requests: Schema.Array(UniversalBotFactoryRequest),
});
export type UniversalBotFactoryRequestsResult = typeof UniversalBotFactoryRequestsResult.Type;

export const UniversalBotFactoryDecideInput = Schema.Struct({
  id: Identifier,
  approve: Schema.Boolean,
  /** Optional revision note sent back to Architect when declining. */
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
});
export type UniversalBotFactoryDecideInput = typeof UniversalBotFactoryDecideInput.Type;

export const UniversalUpdatePhase = Schema.Literals([
  "idle",
  "available",
  "draining",
  "backing-up",
  "probing",
  "swapping",
  "relaunching",
  "rolled-back",
  "failed",
  "succeeded",
]);
export type UniversalUpdatePhase = typeof UniversalUpdatePhase.Type;

export const UniversalUpdateCandidate = Schema.Struct({
  version: Schema.String,
  fileName: Schema.String,
  filePath: Schema.String,
  sha256: Schema.String,
  sizeBytes: Schema.Number,
});
export type UniversalUpdateCandidate = typeof UniversalUpdateCandidate.Type;

export const UniversalUpdateBackupSummary = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  createdAt: Schema.Number,
  path: Schema.String,
});
export type UniversalUpdateBackupSummary = typeof UniversalUpdateBackupSummary.Type;

export const UniversalUpdateOutcome = Schema.Struct({
  outcome: Schema.Literals(["updated", "rolled-back", "failed"]),
  fromVersion: Schema.String,
  toVersion: Schema.String,
  reason: Schema.NullOr(Schema.String),
  at: Schema.Number,
});
export type UniversalUpdateOutcome = typeof UniversalUpdateOutcome.Type;

export const UniversalLocalUpdateStatus = Schema.Struct({
  supported: Schema.Boolean,
  currentVersion: Schema.String,
  installDir: Schema.String,
  installedAppImage: Schema.Boolean,
  runningFromLocalAppImage: Schema.Boolean,
  previousVersion: Schema.NullOr(Schema.String),
  canRollback: Schema.Boolean,
  releaseDir: Schema.NullOr(Schema.String),
  candidate: Schema.NullOr(UniversalUpdateCandidate),
  unverifiedReason: Schema.NullOr(Schema.String),
  phase: UniversalUpdatePhase,
  draining: Schema.Boolean,
  activeRuns: Schema.Number,
  message: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastOutcome: Schema.NullOr(UniversalUpdateOutcome),
  backups: Schema.Array(UniversalUpdateBackupSummary),
  desktopEntryInstalled: Schema.Boolean,
});
export type UniversalLocalUpdateStatus = typeof UniversalLocalUpdateStatus.Type;

export const UniversalUpdatesStatusInput = Schema.Struct({});
export type UniversalUpdatesStatusInput = typeof UniversalUpdatesStatusInput.Type;

export const UniversalUpdatesConfigureInput = Schema.Struct({
  releaseDir: Schema.NullOr(Schema.String.check(Schema.isMaxLength(2000))),
});
export type UniversalUpdatesConfigureInput = typeof UniversalUpdatesConfigureInput.Type;

export const UniversalUpdatesInstallHomeInput = Schema.Struct({
  sourceAppImagePath: Schema.optional(Schema.String.check(Schema.isMaxLength(2000))),
});
export type UniversalUpdatesInstallHomeInput = typeof UniversalUpdatesInstallHomeInput.Type;

export const UniversalUpdatesStartInput = Schema.Struct({
  candidatePath: Schema.optional(Schema.String.check(Schema.isMaxLength(2000))),
});
export type UniversalUpdatesStartInput = typeof UniversalUpdatesStartInput.Type;

export const UniversalUpdatesActionInput = Schema.Struct({});
export type UniversalUpdatesActionInput = typeof UniversalUpdatesActionInput.Type;

export const UniversalTunnelMode = Schema.Literals(["off", "quick", "named", "custom"]);
export type UniversalTunnelMode = typeof UniversalTunnelMode.Type;

export const UniversalTunnelPhase = Schema.Literals([
  "off",
  "installing",
  "starting",
  "running",
  "stopping",
  "error",
]);
export type UniversalTunnelPhase = typeof UniversalTunnelPhase.Type;

export const UniversalRemoteTunnelStatus = Schema.Struct({
  mode: UniversalTunnelMode,
  phase: UniversalTunnelPhase,
  publicUrl: Schema.NullOr(Schema.String),
  configuredUrl: Schema.NullOr(Schema.String),
  hasNamedToken: Schema.Boolean,
  cloudflaredInstalled: Schema.Boolean,
  cloudflaredVersion: Schema.NullOr(Schema.String),
  installStage: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type UniversalRemoteTunnelStatus = typeof UniversalRemoteTunnelStatus.Type;

export const UniversalTunnelStatusInput = Schema.Struct({});
export type UniversalTunnelStatusInput = typeof UniversalTunnelStatusInput.Type;

export const UniversalTunnelConfigureInput = Schema.Struct({
  mode: UniversalTunnelMode,
  publicUrl: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(2000)))),
  namedToken: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(4000)))),
});
export type UniversalTunnelConfigureInput = typeof UniversalTunnelConfigureInput.Type;

export const UniversalPrepareResult = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  workspaceRoot: Schema.String,
});
export type UniversalPrepareResult = typeof UniversalPrepareResult.Type;
export class UniversalError extends Schema.TaggedError<UniversalError>()("UniversalError", {
  category: Schema.Literals([
    "invalid-data",
    "storage",
    "not-found",
    "forbidden",
    "pending",
    "declined",
    "unsupported",
  ]),
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
