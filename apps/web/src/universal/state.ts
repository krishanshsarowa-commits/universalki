import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";
export const universalRecords = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:records",
  tag: WS_METHODS.universalList,
  staleTimeMs: 0,
  idleTtlMs: 10000,
});
export const universalRecord = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:record",
  tag: WS_METHODS.universalList,
  staleTimeMs: 0,
  idleTtlMs: 10000,
});
export const universalPrepare = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:prepare",
  tag: WS_METHODS.universalPrepare,
});
export const universalDecide = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:decide",
  tag: WS_METHODS.universalDecide,
});
export const universalImport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:import",
  tag: WS_METHODS.universalImport,
});
export const universalExport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:export",
  tag: WS_METHODS.universalExport,
});
export const universalRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:remove",
  tag: WS_METHODS.universalRemove,
});
/** A list of records, sent by the server again whenever one of that kind changes. */
export const universalRecordsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:records-live",
    tag: WS_METHODS.universalRecordsSubscribe,
  },
);
/** Each bot thread's latest message, sent by the server again whenever one changes. */
export const universalBotPreviewsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:bot-previews-live",
    tag: WS_METHODS.universalBotPreviewsSubscribe,
  },
);
export const universalBotRemoveThread = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-remove-thread",
  tag: WS_METHODS.universalBotRemoveThread,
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
export const universalBotStartThread = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-start-thread",
  tag: WS_METHODS.universalBotStartThread,
});
export const universalBotEnsureStarter = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-ensure-starter",
  tag: WS_METHODS.universalBotEnsureStarter,
});
export const universalBotReadNotes = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-read-notes",
  tag: WS_METHODS.universalBotReadNotes,
});
export const universalBotWriteNotes = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-write-notes",
  tag: WS_METHODS.universalBotWriteNotes,
});
export const universalBotReadArchive = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-read-archive",
  tag: WS_METHODS.universalBotReadArchive,
});
export const universalBotRunLog = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-run-log",
  tag: WS_METHODS.universalBotRunLog,
});
/** Learned notes and site notes, kept by the memory review. */
export const universalBotLearnedNotes = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-learned-notes",
  tag: WS_METHODS.universalBotLearnedNotes,
});
export const universalBotEditLearnedNote = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-edit-learned-note",
  tag: WS_METHODS.universalBotEditLearnedNote,
});
/** A chat's latest note changes, sent again whenever they change. */
export const universalBotReviewsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:bot-reviews-live",
    tag: WS_METHODS.universalBotReviewsSubscribe,
  },
);
export const universalBotReviewUndo = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-review-undo",
  tag: WS_METHODS.universalBotReviewUndo,
});
export const universalBotReviewSeen = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-review-seen",
  tag: WS_METHODS.universalBotReviewSeen,
});
export const universalBotGenerateAvatar = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-generate-avatar",
  tag: WS_METHODS.universalBotGenerateAvatar,
});
export const universalBotUsage = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-usage",
  tag: WS_METHODS.universalBotUsage,
});
export const universalBotSaveAutomation = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-save-automation",
  tag: WS_METHODS.universalBotSaveAutomation,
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
export const universalBotSkillOffer = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-skill-offer",
  tag: WS_METHODS.universalBotSkillOffer,
});
export const universalBotSkillDraft = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-skill-draft",
  tag: WS_METHODS.universalBotSkillDraft,
});
export const universalBotWorkflowStart = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-workflow-start",
  tag: WS_METHODS.universalBotWorkflowStart,
});
export const universalBotWorkflowStop = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-workflow-stop",
  tag: WS_METHODS.universalBotWorkflowStop,
});
export const universalBotWorkflowStatus = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-workflow-status",
  tag: WS_METHODS.universalBotWorkflowStatus,
});
export const universalChannelsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:channels-live",
    tag: WS_METHODS.universalChannelsSubscribe,
  },
);
export const universalAppsStatus = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:apps-status",
  tag: WS_METHODS.universalAppsStatus,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});
export const universalAppsSetKey = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-set-key",
  tag: WS_METHODS.universalAppsSetKey,
});
export const universalAppsRemoveKey = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-remove-key",
  tag: WS_METHODS.universalAppsRemoveKey,
});
export const universalAppsCatalog = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-catalog",
  tag: WS_METHODS.universalAppsCatalog,
});
export const universalAppsConnect = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-connect",
  tag: WS_METHODS.universalAppsConnect,
});
export const universalAppsDisconnect = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-disconnect",
  tag: WS_METHODS.universalAppsDisconnect,
});
export const universalAppsMcpAdd = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-mcp-add",
  tag: WS_METHODS.universalAppsMcpAdd,
});
export const universalAppsMcpTest = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-mcp-test",
  tag: WS_METHODS.universalAppsMcpTest,
});
export const universalAppsMcpRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-mcp-remove",
  tag: WS_METHODS.universalAppsMcpRemove,
});
export const universalAppsDecide = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:apps-decide",
  tag: WS_METHODS.universalAppsDecide,
});
/** Bots waiting for the person's answer before running app actions. */
export const universalAppRequestsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:app-requests-live",
    tag: WS_METHODS.universalAppRequestsSubscribe,
  },
);
/** Outgoing bot handoffs and cross-mode `@mentions` from a thread. */
export const universalBotHandoffsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:bot-handoffs-live",
    tag: WS_METHODS.universalBotHandoffsSubscribe,
  },
);
/** Ensures the built-in Bot Designer (Architect) exists when the user clicks Design a bot. */
export const universalBotDesignerEnsure = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-designer-ensure",
  tag: WS_METHODS.universalBotDesignerEnsure,
});
/** Pending bot creation approval cards from Architect, kept live by the server. */
export const universalBotFactoryRequestsLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:bot-factory-requests-live",
    tag: WS_METHODS.universalBotFactoryRequestsSubscribe,
  },
);
export const universalBotFactoryDecide = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-factory-decide",
  tag: WS_METHODS.universalBotFactoryDecide,
});
/** Everything bots did and need, built and kept up to date by the server. */
/** Asked once, when the Inbox opens: whether to offer the starter bot's morning brief. */
export const universalBriefOffer = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:brief-offer",
  tag: WS_METHODS.universalBriefOffer,
  staleTimeMs: 0,
  idleTtlMs: 10000,
});
export const universalBriefDecide = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:brief-decide",
  tag: WS_METHODS.universalBriefDecide,
});
/** Asked when the start panel shows, and again on Check again. */
export const universalSetupFinds = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "universal:setup-finds",
  tag: WS_METHODS.universalSetupFinds,
  staleTimeMs: 0,
  idleTtlMs: 10000,
});
export const universalSetupFinish = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:setup-finish",
  tag: WS_METHODS.universalSetupFinish,
});
export const universalInboxLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:inbox-live",
    tag: WS_METHODS.universalInboxSubscribe,
  },
);
export const universalInboxMarkSeen = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:inbox-mark-seen",
  tag: WS_METHODS.universalInboxMarkSeen,
});
export const universalInboxStopRun = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:inbox-stop-run",
  tag: WS_METHODS.universalInboxStopRun,
});
export const universalChannelCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-create",
  tag: WS_METHODS.universalChannelCreate,
});
export const universalCouncilCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:council-create",
  tag: WS_METHODS.universalCouncilCreate,
});
export const universalChannelUpdate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-update",
  tag: WS_METHODS.universalChannelUpdate,
});
export const universalChannelRemove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-remove",
  tag: WS_METHODS.universalChannelRemove,
});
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
export const universalChannelContinue = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:channel-continue",
  tag: WS_METHODS.universalChannelContinue,
});
/** One read when a notification needs them, rather than polling behind a closed window. */
export const universalListOnce = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:list-once",
  tag: WS_METHODS.universalList,
});
export const universalBotPreviewsOnce = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:bot-previews-once",
  tag: WS_METHODS.universalBotPreviews,
});
/** Live local-only Linux AppImage update status, pushed whenever state changes. */
export const universalUpdatesLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:updates-live",
    tag: WS_METHODS.universalUpdatesSubscribe,
  },
);
export const universalUpdatesStatus = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-status",
  tag: WS_METHODS.universalUpdatesStatus,
});
export const universalUpdatesConfigure = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-configure",
  tag: WS_METHODS.universalUpdatesConfigure,
});
export const universalUpdatesInstallHome = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-install-home",
  tag: WS_METHODS.universalUpdatesInstallHome,
});
export const universalUpdatesStart = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-start",
  tag: WS_METHODS.universalUpdatesStart,
});
export const universalUpdatesCancel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-cancel",
  tag: WS_METHODS.universalUpdatesCancel,
});
export const universalUpdatesRollback = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-rollback",
  tag: WS_METHODS.universalUpdatesRollback,
});
export const universalUpdatesDismissOutcome = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:updates-dismiss-outcome",
  tag: WS_METHODS.universalUpdatesDismissOutcome,
});
/** Live no-Tailscale remote HTTPS tunnel status (Cloudflare Tunnel / custom HTTPS). */
export const universalTunnelLive = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "universal:tunnel-live",
    tag: WS_METHODS.universalTunnelSubscribe,
  },
);
export const universalTunnelStatus = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:tunnel-status",
  tag: WS_METHODS.universalTunnelStatus,
});
export const universalTunnelConfigure = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "universal:tunnel-configure",
  tag: WS_METHODS.universalTunnelConfigure,
});
