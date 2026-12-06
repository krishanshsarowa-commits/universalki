import {
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
  type UniversalAppRequest,
  type UniversalChannel,
  type UniversalInboxItem,
} from "@t3tools/contracts";
import { botProjectId, channelThreadId } from "@t3tools/shared/universal/chatWorkspace";
import { assert, describe, it } from "vite-plus/test";

import { buildInboxItems, inboxForBot, type InboxSources, type InboxThread } from "./inboxItems.ts";

const NOVA = `bot-${"a".repeat(32)}`;
const ORION = `bot-${"b".repeat(32)}`;
const CHANNEL = `channel-${"c".repeat(32)}`;
const NOW = Date.UTC(2026, 10, 17, 9, 0, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const thread = (overrides: Partial<InboxThread>): InboxThread => ({
  id: "universal-bot:main",
  projectId: botProjectId(NOVA),
  title: "Nova",
  status: "idle",
  latestRunId: null,
  latestRunCompletedAt: null,
  lastError: null,
  pendingRequest: null,
  latestReply: null,
  updatedAt: NOW - 5 * MINUTE,
  archived: false,
  ...overrides,
});

const channel = (overrides: Partial<UniversalChannel>): UniversalChannel => ({
  id: CHANNEL,
  name: "Team room",
  memberIds: [NOVA, ORION],
  leadId: NOVA,
  replyMode: "lead",
  instructions: "",
  notificationsEnabled: true,
  createdAt: NOW - DAY,
  lastSeq: 4,
  lastMessage: null,
  active: null,
  queue: [],
  paused: false,
  ...overrides,
});

const task = (overrides: Partial<ScheduledTask>): ScheduledTask =>
  ({
    id: ScheduledTaskId.make("scheduled-task:morning"),
    title: "Morning brief",
    prompt: "Brief me.",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "08:00" },
    projectId: ProjectId.make(botProjectId(NOVA)),
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { provider: "codex", model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: "2026-11-17T08:00:00.000Z",
    lastRunStatus: "succeeded",
    lastRunError: null,
    runCount: 3,
    ...overrides,
  }) as ScheduledTask;

const sources = (overrides: Partial<InboxSources>): InboxSources => ({
  now: NOW,
  bots: new Map([
    [NOVA, "Nova"],
    [ORION, "Orion"],
  ]),
  threads: [],
  appRequests: [],
  channels: [],
  tasks: [],
  stalls: [],
  seen: new Set(),
  ...overrides,
});

describe("the Inbox", () => {
  it("lists a finished run under Done with its reply on one line", () => {
    const items = buildInboxItems(
      sources({
        threads: [
          thread({
            status: "completed",
            latestRunId: "run-1",
            latestRunCompletedAt: NOW - 2 * MINUTE,
            latestReply: { text: "Found 3 deals\nunder ₹500.", at: NOW - 2 * MINUTE },
          }),
        ],
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.section, item.kind, item.title, item.text, item.seen]),
      [["done:run-1", "done", "finished", "Nova", "Found 3 deals under ₹500.", false]],
    );
  });

  it("leaves out quiet replies, old results, archived threads and threads that aren't a bot's", () => {
    const items = buildInboxItems(
      sources({
        threads: [
          thread({
            status: "completed",
            latestRunId: "quiet",
            latestRunCompletedAt: NOW,
            latestReply: { text: " NOTHING NEW ", at: NOW },
          }),
          thread({
            id: "universal-bot:old",
            status: "completed",
            latestRunId: "old",
            latestRunCompletedAt: NOW - 31 * DAY,
            latestReply: { text: "Ancient", at: NOW - 31 * DAY },
          }),
          thread({
            id: "universal-bot:archived",
            status: "failed",
            latestRunId: "archived",
            archived: true,
          }),
          thread({
            id: "build-thread",
            projectId: "project-build",
            status: "failed",
            latestRunId: "build",
          }),
        ],
      }),
    );
    assert.deepEqual(items, []);
  });

  it("puts waiting approvals and questions under Needs you, and failures under Problems", () => {
    const items = buildInboxItems(
      sources({
        threads: [
          thread({
            pendingRequest: {
              id: "req-1",
              kind: "command",
              createdAt: NOW - MINUTE,
              blocking: true,
            },
          }),
          thread({
            id: "universal-bot:asks",
            pendingRequest: {
              id: "req-2",
              kind: "user_input",
              createdAt: NOW - 2 * MINUTE,
              blocking: true,
            },
          }),
          thread({
            id: "universal-bot:background-question",
            pendingRequest: {
              id: "req-3",
              kind: "user_input",
              createdAt: NOW,
              blocking: false,
            },
          }),
          thread({
            id: "universal-bot:broke",
            status: "failed",
            latestRunId: "run-9",
            latestRunCompletedAt: NOW - 3 * MINUTE,
            lastError: "The key was rejected.",
          }),
        ],
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.section, item.kind, item.text]),
      [
        ["request:req-1", "needs-you", "approval", "Wants your approval."],
        ["request:req-2", "needs-you", "question", "Asked you a question."],
        ["failed:run-9", "problem", "failed", "The key was rejected."],
      ],
    );
  });

  it("says when a failed run is waiting for a model to come off its limit", () => {
    const items = buildInboxItems(
      sources({
        threads: [
          thread({
            id: "universal-bot:limited",
            status: "failed",
            latestRunId: "run-limited",
            latestRunCompletedAt: NOW - MINUTE,
            lastError: "Free usage limit reached.",
          }),
        ],
        // No zone given, so this is 14:20 on this computer's clock.
        waits: new Map([["run-limited", Date.parse("2026-11-28T14:20:00")]]),
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.kind, item.text]),
      [["failed", "Every model this bot uses is at its limit. It tries again at about 14:20."]],
    );
  });

  it("names the channel for a bot asking from its working thread, and doesn't list the turn itself", () => {
    const working = channelThreadId(CHANNEL, ORION);
    const items = buildInboxItems(
      sources({
        channels: [channel({})],
        threads: [
          thread({
            id: working,
            projectId: botProjectId(ORION),
            status: "completed",
            latestRunId: "turn-1",
            latestRunCompletedAt: NOW,
            latestReply: { text: "Done in the channel", at: NOW },
            pendingRequest: { id: "req-4", kind: "command", createdAt: NOW, blocking: true },
          }),
        ],
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.title, item.channelId]),
      [["request:req-4", "Orion in Team room", CHANNEL]],
    );
  });

  it("lists a stalled run under Problems with when it went silent", () => {
    const items = buildInboxItems(
      sources({
        threads: [thread({ status: "running", latestRunId: "run-2" })],
        stalls: [
          {
            runId: "run-2",
            threadId: "universal-bot:main",
            silentSince: NOW - 12 * MINUTE,
            retried: true,
          },
          { runId: "gone", threadId: "universal-bot:deleted", silentSince: NOW, retried: false },
        ],
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.kind, item.silentSince, item.retried]),
      [["stalled:run-2", "stalled", NOW - 12 * MINUTE, true]],
    );
  });

  it("lists connected-app requests, paused channels, new channel replies and automations that failed to start", () => {
    const request: UniversalAppRequest = {
      id: "app-req-1",
      threadId: ThreadId.make("universal-bot:main"),
      botId: NOVA,
      botName: "Nova",
      channelId: null,
      sends: true,
      actions: [
        {
          action: "GMAIL_SEND_EMAIL",
          app: "gmail",
          kind: "send",
          label: "Send an email",
          details: "to: a@b",
        },
      ],
      createdAt: NOW - MINUTE,
    };
    const items = buildInboxItems(
      sources({
        appRequests: [request],
        channels: [
          channel({
            paused: true,
            lastSeq: 7,
            lastMessage: {
              id: "m7",
              seq: 7,
              author: { type: "bot", botId: ORION, name: "Orion" },
              text: "Over to you, Nova.",
              createdAt: NOW - 4 * MINUTE,
            },
            queue: [NOVA],
          }),
          channel({
            id: `channel-${"d".repeat(32)}`,
            name: "Research",
            lastSeq: 2,
            lastMessage: {
              id: "m2",
              seq: 2,
              author: { type: "bot", botId: NOVA, name: "Nova" },
              text: "Here is the summary.",
              createdAt: NOW - 5 * MINUTE,
            },
          }),
          channel({
            id: `channel-${"e".repeat(32)}`,
            name: "Mine",
            lastMessage: {
              id: "m1",
              seq: 1,
              author: { type: "person" },
              text: "Hello",
              createdAt: NOW - 6 * MINUTE,
            },
          }),
        ],
        tasks: [
          task({ lastRunStatus: "failed", lastRunError: "The bot has no model." }),
          task({
            id: ScheduledTaskId.make("scheduled-task:build"),
            projectId: ProjectId.make("project-build"),
            lastRunStatus: "failed",
          }),
        ],
        seen: new Set([`channel:channel-${"d".repeat(32)}:2`]),
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.section, item.kind, item.seen]),
      [
        ["app-request:app-req-1", "needs-you", "app-request", false],
        [`channel-paused:${CHANNEL}:7`, "problem", "channel-paused", false],
        [`channel:channel-${"d".repeat(32)}:2`, "done", "channel", true],
        [
          "automation:scheduled-task:morning:2026-11-17T08:00:00.000Z",
          "problem",
          "automation-failed",
          false,
        ],
      ],
    );
    assert.equal(
      items[0]!.text,
      "Wants to send something through a connected app: GMAIL_SEND_EMAIL",
    );
    assert.equal(items[2]!.text, "Nova: Here is the summary.");
    assert.equal(items[3]!.title, "Nova: Morning brief");
    // Not the scheduler's own words, which name internal ids.
    assert.equal(
      items[3]!.text,
      "Couldn't start. Check that Nova's model is still connected, then try Run now.",
    );
  });

  it("reads to a bot as one line per item since a time, under the Inbox's headings", () => {
    const item = (overrides: Partial<UniversalInboxItem>): UniversalInboxItem => ({
      key: "k",
      section: "done",
      kind: "finished",
      botId: NOVA,
      channelId: null,
      threadId: null,
      runId: null,
      requestId: null,
      title: "Nova",
      text: "Found 3 deals.",
      at: NOW,
      silentSince: null,
      retried: false,
      seen: false,
      ...overrides,
    });
    const text = inboxForBot(
      [
        item({
          key: "a",
          section: "needs-you",
          title: "Comet",
          text: "Wants your approval.",
          at: NOW - MINUTE,
        }),
        item({ key: "b", at: NOW - 2 * MINUTE, seen: true }),
        item({
          key: "c",
          section: "problem",
          title: "Orbit",
          text: "The key was rejected.",
          at: NOW - 3 * MINUTE,
        }),
        item({ key: "d", text: "Too old to tell.", at: NOW - 2 * DAY }),
      ],
      NOW - DAY,
    );
    assert.equal(
      text,
      [
        "The Inbox since 2026-11-16 09:00 UTC, newest first:",
        "",
        "Needs you:",
        "- Comet (2026-11-17 08:59 UTC): Wants your approval.",
        "",
        "Problems:",
        "- Orbit (2026-11-17 08:57 UTC): The key was rejected.",
        "",
        "Done:",
        "- Nova (2026-11-17 08:58 UTC, already seen): Found 3 deals.",
      ].join("\n"),
    );
    assert.equal(inboxForBot([], NOW), "Nothing new in the Inbox since 2026-11-17 09:00 UTC.");
  });

  it("shows handoffs and cross-mode mentions in Inbox using existing kinds without duplicating the thread row", () => {
    const handoffThreadId = ThreadId.make("universal-bot:handoff-1");
    const mentionThreadId = ThreadId.make("universal-bot:mention-1");
    const items = buildInboxItems(
      sources({
        threads: [
          thread({
            id: handoffThreadId,
            projectId: botProjectId(ORION),
            status: "completed",
            latestRunId: "run-h1",
            latestRunCompletedAt: NOW - MINUTE,
            latestReply: { text: "Draft complete.", at: NOW - MINUTE },
          }),
        ],
        handoffs: [
          {
            id: "handoff-1",
            kind: "handoff",
            fromThreadId: ThreadId.make("universal-bot:main"),
            fromBotId: NOVA,
            toBotId: ORION,
            toBotName: "Orion",
            toBotHandle: "orion",
            toThreadId: handoffThreadId,
            rootHandoffId: "handoff-1",
            depth: 1,
            status: "completed",
            prompt: "Draft notes",
            resultSummary: "Draft complete.",
            createdAt: NOW - 2 * MINUTE,
            completedAt: NOW - MINUTE,
          },
          {
            id: "mention-1",
            kind: "mention",
            fromThreadId: ThreadId.make("universal-chat:1"),
            fromBotId: null,
            toBotId: NOVA,
            toBotName: "Nova",
            toBotHandle: "nova",
            toThreadId: mentionThreadId,
            rootHandoffId: "mention-1",
            depth: 0,
            status: "failed",
            prompt: "@nova check this",
            resultSummary: "Choose a model first.",
            createdAt: NOW - 3 * MINUTE,
            completedAt: NOW - 3 * MINUTE,
          },
        ],
      }),
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.section, item.kind, item.title, item.text]),
      [
        ["handoff:handoff-1", "done", "finished", "Nova to Orion (handoff)", "Draft complete."],
        ["handoff:mention-1", "problem", "failed", "Nova (from @mention)", "Choose a model first."],
      ],
    );
  });

  it("shows pending bot factory approval requests under Needs you using the existing approval kind", () => {
    const items = buildInboxItems(
      sources({
        factoryRequests: [
          {
            id: "factory-1",
            threadId: ThreadId.make("universal-bot:architect-1"),
            designerBotId: NOVA,
            designerBotName: "Architect",
            status: "pending",
            proposal: {
              name: "Inbox Scout",
              handle: "inbox-scout",
              avatar: { kind: "preset", id: "comet" },
              instructions: "Triage incoming notes.",
              antiJobs: ["Never delete messages"],
              permission: "approval-required",
              apps: [],
              appAccess: {},
              browserAccess: false,
              skills: [],
              schedules: [],
            },
            createdBotId: null,
            createdAt: NOW - MINUTE,
            decidedAt: null,
          },
          {
            id: "factory-decided",
            threadId: ThreadId.make("universal-bot:architect-1"),
            designerBotId: NOVA,
            designerBotName: "Architect",
            status: "declined",
            proposal: {
              name: "Ignored",
              handle: "ignored",
              avatar: { kind: "preset", id: "comet" },
              instructions: "Ignored.",
              antiJobs: [],
              permission: "approval-required",
              apps: [],
              appAccess: {},
              browserAccess: false,
              skills: [],
              schedules: [],
            },
            createdBotId: null,
            createdAt: NOW - 2 * MINUTE,
            decidedAt: NOW - MINUTE,
          },
        ],
      }),
    );
    assert.deepEqual(
      items.map((item) => [
        item.key,
        item.section,
        item.kind,
        item.title,
        item.text,
        item.requestId,
      ]),
      [
        [
          "factory-request:factory-1",
          "needs-you",
          "approval",
          "Nova",
          "Wants your approval to create bot Inbox Scout (@inbox-scout).",
          "factory-1",
        ],
      ],
    );
  });
});
