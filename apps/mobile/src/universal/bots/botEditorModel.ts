import type {
  ModelCapabilities,
  ModelSelection,
  ProviderOptionSelection,
  ServerConfig as T3ServerConfig,
  UniversalApp,
  UniversalBotAvatar,
  UniversalBotCreateInput,
  UniversalBotPermission,
  UniversalBotUpdateInput,
} from "@t3tools/contracts";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";
import type { SharedBotTemplate } from "@t3tools/shared/universal/botTemplates";
import { appLabel } from "@t3tools/shared/universal/connectedApps";

import { buildModelOptions, type ModelOption } from "../../lib/modelOptions";
import { DEFAULT_BOT_AVATAR, type PhoneBot } from "./botsModel";

export const BOT_PERMISSION_CHOICES: ReadonlyArray<{
  readonly id: UniversalBotPermission;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "full-access",
    label: "Full access",
    description: "Works on your whole PC without asking.",
  },
  {
    id: "auto-accept-edits",
    label: "Auto-accept edits",
    description: "Changes files on its own, and asks before running commands.",
  },
  {
    id: "approval-required",
    label: "Ask for approval",
    description: "Asks before running commands or changing files.",
  },
];

export interface BotEditorDraft {
  readonly template: SharedBotTemplate | null;
  readonly name: string;
  readonly avatar: UniversalBotAvatar;
  readonly instructions: string;
  readonly modelSelection: ModelSelection | null;
  readonly permission: UniversalBotPermission;
  readonly memoryEnabled: boolean;
  readonly notificationsEnabled: boolean;
  readonly apps: ReadonlyArray<string>;
  readonly inboxAccess: boolean;
}

export function emptyBotDraft(defaultModel: ModelSelection | null): BotEditorDraft {
  return {
    template: null,
    name: "",
    avatar: DEFAULT_BOT_AVATAR,
    instructions: "",
    modelSelection: defaultModel,
    permission: "full-access",
    memoryEnabled: true,
    notificationsEnabled: true,
    apps: [],
    inboxAccess: false,
  };
}

export function botDraftFromBot(bot: PhoneBot): BotEditorDraft {
  return {
    template: null,
    name: bot.name,
    avatar: bot.avatar,
    instructions: bot.instructions,
    modelSelection: bot.modelSelection,
    permission: bot.permissionId,
    memoryEnabled: bot.memoryEnabled,
    notificationsEnabled: bot.notificationsEnabled,
    apps: bot.apps,
    inboxAccess: bot.inboxAccess,
  };
}

/**
 * The same new-bot draft moved to another paired PC: models and connected apps belong to a PC,
 * so the model becomes that PC's default and no apps are switched on.
 */
export function draftForOtherPc(
  draft: BotEditorDraft,
  otherPcDefaultModel: ModelSelection | null,
): BotEditorDraft {
  return { ...draft, modelSelection: otherPcDefaultModel, apps: [] };
}

export function applyTemplateToDraft(
  draft: BotEditorDraft,
  template: SharedBotTemplate | null,
): BotEditorDraft {
  return {
    ...draft,
    template,
    name: template?.name ?? "",
    avatar: template ? { kind: "preset", id: template.picture } : DEFAULT_BOT_AVATAR,
    instructions: template?.instructions ?? "",
  };
}

export function botDraftProblem(draft: BotEditorDraft): string | null {
  const name = draft.name.trim();
  if (!name) return "Give this bot a name.";
  if (name.length > 60) return "The name can be at most 60 characters.";
  if (draft.instructions.length > 16_000) return "Instructions can be at most 16,000 characters.";
  return null;
}

export function botCreateInputFromDraft(
  draft: BotEditorDraft,
  requestId: string,
): UniversalBotCreateInput {
  return {
    requestId,
    name: draft.name.trim(),
    avatar: draft.avatar,
    instructions: draft.instructions,
    modelSelection: draft.modelSelection,
    permission: draft.permission,
    ...(draft.template
      ? {
          skills: draft.template.skills.map(({ name, description, body }) => ({
            name,
            description,
            body,
          })),
          automations: draft.template.automations.map(({ title, prompt, schedule }) => ({
            title,
            prompt,
            schedule,
          })),
        }
      : {}),
  };
}

export function botUpdateInputFromDraft(
  botId: string,
  draft: BotEditorDraft,
): UniversalBotUpdateInput {
  return {
    id: botId,
    name: draft.name.trim(),
    avatar: draft.avatar,
    instructions: draft.instructions,
    modelSelection: draft.modelSelection,
    permission: draft.permission,
    memoryEnabled: draft.memoryEnabled,
    notificationsEnabled: draft.notificationsEnabled,
    apps: [...draft.apps],
    inboxAccess: draft.inboxAccess,
  };
}

export function formatBotTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

/** Keeps only options valid for the newly selected model so switching preserves compatible thinking levels. */
export function carryCompatibleMobileOptions(
  capabilities: ModelCapabilities | null | undefined,
  previousOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (!capabilities || !previousOptions || previousOptions.length === 0) return undefined;
  const descriptors = getProviderOptionDescriptors({ caps: capabilities, selections: [] });
  const byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const kept = previousOptions.filter((option) => {
    const descriptor = byId.get(option.id);
    if (!descriptor) return false;
    if (descriptor.type === "boolean") return typeof option.value === "boolean";
    return (
      typeof option.value === "string" &&
      descriptor.options.some((choice) => choice.id === option.value)
    );
  });
  return kept.length > 0 ? kept : undefined;
}

/**
 * Available models for a bot on the given PC, matching the PC's Chat/Bots provider list
 * (API-key providers plus non-excluded signed-in providers).
 */
export function buildBotModelOptions(
  serverConfig: T3ServerConfig | null | undefined,
  currentSelection: ModelSelection | null,
): ReadonlyArray<ModelOption> {
  if (!serverConfig) return [];
  const excluded = new Set<string>(serverConfig.settings?.universalChatExcludedInstances ?? []);
  const all = buildModelOptions(serverConfig, currentSelection, undefined, null);
  return all.filter(
    (option) =>
      option.providerDriver === "universalApi" || !excluded.has(option.selection.instanceId),
  );
}

/** Default model for a newly created bot: PC's Chat default if ready, else first available model. */
export function resolveDefaultBotModelSelection(
  serverConfig: T3ServerConfig | null | undefined,
): ModelSelection | null {
  if (!serverConfig) return null;
  const options = buildBotModelOptions(serverConfig, null);
  const saved = serverConfig.settings?.universalChatModelSelection ?? null;
  if (
    saved &&
    options.some(
      (option) =>
        option.selection.instanceId === saved.instanceId &&
        option.selection.model === saved.model &&
        !option.isUnavailable,
    )
  ) {
    return saved;
  }
  const preferred =
    options.find((option) => option.isDefault && !option.isUnavailable) ??
    options.find((option) => !option.isUnavailable);
  return preferred?.selection ?? null;
}

export interface ConnectedAppToggleRow {
  readonly slug: string;
  readonly name: string;
  readonly connected: boolean;
}

/** Connected apps available to grant to a bot, plus any disconnected ones still switched on. */
export function botConnectedAppRows(
  apps: ReadonlyArray<UniversalApp>,
  chosen: ReadonlyArray<string>,
): ReadonlyArray<ConnectedAppToggleRow> {
  const connected = apps.filter((app) =>
    app.accounts.some((account) => account.status === "ACTIVE"),
  );
  return [
    ...connected.map((app) => ({ slug: app.slug, name: app.name, connected: true })),
    ...chosen
      .filter((slug) => !connected.some((app) => app.slug === slug))
      .map((slug) => ({
        slug,
        name: apps.find((app) => app.slug === slug)?.name ?? appLabel(slug),
        connected: false,
      })),
  ];
}

export function templateExtrasSummary(
  template: SharedBotTemplate,
  hasModel: boolean,
): ReadonlyArray<string> {
  return [
    ...(template.skills.length > 0
      ? [
          `Comes with ${template.skills.length === 1 ? "a skill" : "skills"}: ${template.skills.map((skill) => skill.name).join(", ")}.`,
        ]
      : []),
    ...template.automations.map((automation) =>
      hasModel
        ? `Comes with an automation, switched off: ${automation.title}, ${automation.when}.`
        : `Its automation (${automation.title}) needs a model, so choose one to include it.`,
    ),
    "No connected apps until you switch them on.",
    ...(template.note ? [template.note] : []),
  ];
}
