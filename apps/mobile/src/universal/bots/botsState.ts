import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";

// The phone's view and management of UniversalKi Bots, over the same calls the PC's Bots screens
// use (apps/web/src/universal/state.ts), on the phone's own connection.

/** A kind of record (here: bots), sent again by the PC whenever one changes. */
export const universalRecordsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  { label: "universal:records-live", tag: WS_METHODS.universalRecordsSubscribe },
);

/** Each bot thread's latest message, sent again whenever one changes. */
export const universalBotPreviewsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  { label: "universal:bot-previews-live", tag: WS_METHODS.universalBotPreviewsSubscribe },
);

/** Every channel with what's happening in it now. */
export const universalChannelsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  { label: "universal:channels-live", tag: WS_METHODS.universalChannelsSubscribe },
);

export const universalChannelMessages = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-messages",
  tag: WS_METHODS.universalChannelMessages,
});

export const universalChannelSend = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-send",
  tag: WS_METHODS.universalChannelSend,
});

export const universalChannelStop = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-stop",
  tag: WS_METHODS.universalChannelStop,
});

export const universalBotStartThread = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-start-thread",
  tag: WS_METHODS.universalBotStartThread,
});

export const universalBotCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-create",
  tag: WS_METHODS.universalBotCreate,
});

export const universalBotUpdate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-update",
  tag: WS_METHODS.universalBotUpdate,
});

export const universalBotRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-remove",
  tag: WS_METHODS.universalBotRemove,
});

export const universalBotReadNotes = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-read-notes",
  tag: WS_METHODS.universalBotReadNotes,
});

export const universalBotWriteNotes = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-write-notes",
  tag: WS_METHODS.universalBotWriteNotes,
});

export const universalBotGenerateAvatar = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-generate-avatar",
  tag: WS_METHODS.universalBotGenerateAvatar,
});

export const universalBotUsage = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-usage",
  tag: WS_METHODS.universalBotUsage,
});

export const universalBotListSkills = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-list-skills",
  tag: WS_METHODS.universalBotListSkills,
});

export const universalBotReadSkill = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-read-skill",
  tag: WS_METHODS.universalBotReadSkill,
});

export const universalBotSaveSkill = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-save-skill",
  tag: WS_METHODS.universalBotSaveSkill,
});

export const universalBotRemoveSkill = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-remove-skill",
  tag: WS_METHODS.universalBotRemoveSkill,
});

export const universalBotSetSkillEnabled = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-set-skill-enabled",
  tag: WS_METHODS.universalBotSetSkillEnabled,
});

export const universalAppsStatus = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:apps-status",
  tag: WS_METHODS.universalAppsStatus,
  staleTimeMs: 5_000,
  idleTtlMs: 30_000,
});

export const previewClearProfile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "preview:clear-profile",
  tag: WS_METHODS.previewClearProfile,
});
