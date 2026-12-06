import type {
  EnvironmentId,
  UniversalAppRequest,
  UniversalBotSkillOffer,
  UniversalChannel,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { describe, expect, it } from "vite-plus/test";

import type { PhoneBot } from "../bots/botsModel";
import { alertFor } from "../alerts/alertsModel";
import {
  appRequestItem,
  appRequestTitle,
  briefItem,
  pausedChannelItem,
  setAsideId,
  skillOfferCandidates,
  skillOfferItem,
  sortWaiting,
  threadIsWaiting,
  threadWaitingItems,
  type WaitingContext,
} from "./waitingModel";

const ENV = "env-1" as EnvironmentId;
const BOT_ID = "bot-0123456789abcdef0123456789abcdef";
const BOT_PROJECT = `universal-project:${BOT_ID}`;
const BUILD_PROJECT = "project-build";
const NOW = Date.parse("2026-11-20T12:00:00.000Z");

const scout: PhoneBot = {
  id: BOT_ID,
  name: "Scout",
  avatar: { kind: "preset", id: "nebula" },
  instructions: "",
  projectId: BOT_PROJECT,
  modelSelection: null,
  model: "opencode/hy4-flash-free",
  thinkingLabel: null,
  permissionId: "approval-required",
  permission: "Supervised",
  memoryEnabled: true,
  notificationsEnabled: true,
  apps: [],
  inboxAccess: false,
  createdAt: 1,
};

const thread = (overrides: Record<string, unknown>): EnvironmentThreadShell =>
  ({
    environmentId: ENV,
    id: "thread-1",
    projectId: BUILD_PROJECT,
    title: "Fix the login test",
    interactionMode: "default",
    lineage: { parentThreadId: null, relationshipToParent: null },
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    archivedAt: null,
    updatedAt: "2026-11-20T11:00:00.000Z",
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

const context: WaitingContext = {
  environmentId: ENV,
  projectTitles: new Map([[BUILD_PROJECT, "phone-test-project"]]),
  threadTitles: new Map([["thread-1", "Fix the login test"]]),
  bots: [scout],
  channels: [],
};

it("opens the requesting conversation for a key and keeps the details out of the title", () => {
  const [item] = threadWaitingItems(
    {
      thread: thread({
        projectId: BOT_PROJECT,
        hasPendingUserInput: true,
        source: {
          pendingRuntimeRequest: {
            id: "secret-1",
            secretRequest: {
              label: "Weather API key",
              reason: "Needed to read the forecast",
            },
          },
        },
      }),
      requests: null,
    },
    context,
  );
  expect(item).toMatchObject({
    what: "Needs a password or key",
    detail: { kind: "rows", rows: [["Weather API key", "Needed to read the forecast"]] },
    action: { kind: "open", label: "Answer" },
  });
  const alert = alertFor(item!, "universalki");
  expect(alert.title).toBe("Scout needs a password or key");
  expect(alert.text).toContain("Weather API key");
});

const approvalRequests = (live = true): PendingThreadRequests =>
  ({
    approvals: [
      {
        requestId: "request-1",
        requestKind: "command",
        createdAt: "2026-11-20T11:58:00.000Z",
        detail: "npm test -- --watch=false",
        responseCapability: live ? "live" : "not_resumable",
      },
    ],
    userInputs: [],
  }) as unknown as PendingThreadRequests;

describe("Waiting for you", () => {
  it("asks for a Build approval with what it would run, decided on the card", () => {
    const shell = thread({ hasPendingApprovals: true });
    expect(threadIsWaiting(shell)).toBe(true);
    const [item] = threadWaitingItems({ thread: shell, requests: approvalRequests() }, context);
    expect(item).toMatchObject({
      who: "phone-test-project",
      where: "Fix the login test",
      what: "Wants to run a command",
      detail: { kind: "code", text: "npm test -- --watch=false" },
      action: { kind: "approval", threadId: "thread-1", requestId: "request-1" },
      open: { kind: "thread", threadId: "thread-1" },
      picture: { kind: "project" },
    });
    // A request the agent can no longer take an answer to only opens the conversation.
    const [stale] = threadWaitingItems(
      { thread: shell, requests: approvalRequests(false) },
      context,
    );
    expect(stale?.action).toEqual({ kind: "open", label: "Open" });
  });

  it("shows a card while a thread's details load, and counts it once", () => {
    const items = threadWaitingItems(
      { thread: thread({ hasPendingApprovals: true }), requests: null },
      context,
    );
    expect(items.map((item) => [item.what, item.action])).toEqual([
      ["Wants your approval", { kind: "open", label: "Open" }],
    ]);
  });

  it("names a helper's request and opens its parent", () => {
    const helper = thread({
      id: "helper-1",
      title: "Read the auth code",
      hasPendingApprovals: true,
      lineage: { parentThreadId: "thread-1", relationshipToParent: "subagent" },
    });
    const [item] = threadWaitingItems(
      {
        thread: helper,
        requests: {
          approvals: [
            {
              requestId: "request-2",
              requestKind: "file-change",
              createdAt: "2026-11-20T11:59:00.000Z",
              detail: "src/auth/session.ts",
              responseCapability: "live",
            },
          ],
          userInputs: [],
        } as unknown as PendingThreadRequests,
      },
      context,
    );
    expect(item).toMatchObject({
      where: "Fix the login test",
      what: "A helper wants to change a file",
      open: { kind: "thread", threadId: "thread-1" },
    });
  });

  it("opens the conversation for a bot's question and a plan to review", () => {
    const question = thread({
      id: "bot-thread",
      projectId: BOT_PROJECT,
      title: "Dentist booking",
      hasPendingUserInput: true,
    });
    const [asked] = threadWaitingItems(
      {
        thread: question,
        requests: {
          approvals: [],
          userInputs: [
            {
              requestId: "request-3",
              createdAt: "2026-11-20T11:30:00.000Z",
              questions: [
                { id: "q1", header: "Day", question: "Thursday or Friday?", options: [] },
              ],
              responseCapability: "live",
              dismissible: false,
            },
          ],
        } as unknown as PendingThreadRequests,
      },
      context,
    );
    expect(asked).toMatchObject({
      who: "Scout",
      where: "Dentist booking",
      what: "Asked you a question",
      detail: { kind: "quote", text: "Thursday or Friday?" },
      action: { kind: "open", label: "Answer" },
      picture: { kind: "bot", avatar: { kind: "preset", id: "nebula" } },
    });

    const plan = thread({ interactionMode: "plan", hasActionableProposedPlan: true });
    expect(threadWaitingItems({ thread: plan, requests: null }, context)[0]).toMatchObject({
      what: "Has a plan for you to review",
      action: { kind: "open", label: "Review the plan" },
    });
    // Still being written: not yet waiting.
    expect(
      threadIsWaiting(
        thread({
          interactionMode: "plan",
          hasActionableProposedPlan: true,
          latestRun: { runId: "r", status: "running" },
        }),
      ),
    ).toBe(false);
  });

  it("leaves out Chat's threads and archived ones", () => {
    expect(
      threadIsWaiting(
        thread({
          projectId: "universal-project:chat-0123456789abcdef0123456789abcdef",
          hasPendingApprovals: true,
        }),
      ),
    ).toBe(false);
    expect(
      threadIsWaiting(
        thread({ archivedAt: "2026-11-19T00:00:00.000Z", hasPendingApprovals: true }),
      ),
    ).toBe(false);
  });

  it("asks before a bot sends through a connected app", () => {
    const request = {
      id: "app-request-1",
      threadId: "bot-thread",
      botId: BOT_ID,
      botName: "Scout",
      channelId: null,
      sends: true,
      actions: [
        {
          action: "GMAIL_SEND_EMAIL",
          app: "gmail",
          kind: "send",
          label: "Gmail: Send email",
          details: JSON.stringify({
            to: "office@school.example",
            subject: "Absent on Friday",
            body: "My child is unwell today.",
          }),
        },
      ],
      createdAt: NOW - 4 * 60_000,
    } as unknown as UniversalAppRequest;
    const item = appRequestItem(request, context);
    expect(item).toMatchObject({
      who: "Scout",
      what: "Wants to send with Gmail",
      detail: {
        kind: "rows",
        rows: [
          ["To", "office@school.example"],
          ["Subject", "Absent on Friday"],
        ],
      },
      action: { kind: "app-send", requestId: "app-request-1", sends: true },
      open: { kind: "thread", threadId: "bot-thread" },
    });
    expect(alertFor(item, "universalki").text).toBe(
      "To: office@school.example · Subject: Absent on Friday",
    );
    expect(appRequestTitle(request)).toBe("Scout wants to send with Gmail");
    expect(appRequestTitle({ ...request, sends: false })).toBe(
      "Scout wants to make a change with Gmail",
    );
  });

  it("asks a paused channel to carry on, and offers the morning brief", () => {
    const channel = {
      id: "channel-0123456789abcdef0123456789abcdef",
      name: "Morning team",
      memberIds: [BOT_ID],
      leadId: BOT_ID,
      createdAt: 1,
      lastSeq: 22,
      lastMessage: null,
      active: null,
      queue: [],
      paused: true,
    } as unknown as UniversalChannel;
    expect(pausedChannelItem(channel, context)).toMatchObject({
      who: "Morning team",
      what: "Paused after 10 turns between the bots",
      action: { kind: "channel-paused", channelId: channel.id },
    });
    expect(pausedChannelItem({ ...channel, paused: false }, context)).toBeNull();

    expect(briefItem({ offered: true, botId: BOT_ID, botName: "Scout" }, context)).toMatchObject({
      what: "Switch on a morning brief?",
      action: { kind: "brief", botName: "Scout" },
      at: 0,
    });
    expect(briefItem({ offered: false, botId: null, botName: null }, context)).toBeNull();
  });

  it("offers to save a long finished bot run as a skill, for a week", () => {
    const finished = (completedAt: string, id = "bot-thread") =>
      thread({
        id,
        projectId: BOT_PROJECT,
        title: "Solar panel prices",
        latestRun: { runId: `run-${id}`, status: "completed", completedAt },
      });
    const candidates = skillOfferCandidates(
      [
        finished("2026-11-20T10:00:00.000Z"),
        finished("2026-11-01T10:00:00.000Z", "old"),
        finished(
          "2026-11-20T10:00:00.000Z",
          `universal-bot:channel-0123456789abcdef0123456789abcdef:${BOT_ID}`,
        ),
        thread({
          latestRun: {
            runId: "build",
            status: "completed",
            completedAt: "2026-11-20T10:00:00.000Z",
          },
        }),
      ],
      NOW,
    );
    expect(candidates.map((candidate) => candidate.threadId)).toEqual(["bot-thread"]);
    const offer: UniversalBotSkillOffer = {
      runId: "run-bot-thread",
      toolSteps: 14,
      offered: true,
      updates: null,
    };
    expect(skillOfferItem(candidates[0]!, offer, context)).toMatchObject({
      who: "Scout",
      where: "Solar panel prices",
      what: "Took 14 steps. Save how it did this as a skill?",
      action: { kind: "skill", runId: "run-bot-thread", offerKey: `${ENV}:run-bot-thread` },
    });
    expect(skillOfferItem(candidates[0]!, { ...offer, offered: false }, context)).toBeNull();
  });

  it("puts the newest first and offers without a time last", () => {
    const at = (key: string, value: number) => ({ key, at: value }) as never;
    expect(
      sortWaiting([at("brief", 0), at("old", 10), at("new", 20)]).map((item) => item.key),
    ).toEqual(["new", "old", "brief"]);
  });

  it("keeps set-aside offers as short, stable ids", () => {
    expect(setAsideId("env-1:run-a")).toBe(setAsideId("env-1:run-a"));
    expect(setAsideId("env-1:run-a")).not.toBe(setAsideId("env-1:run-b"));
    expect(setAsideId("env-1:run-a")).toMatch(/^[0-9a-f]{8}$/);
  });
});
