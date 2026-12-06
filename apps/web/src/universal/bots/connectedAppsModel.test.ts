import type { UniversalApp, UniversalAppRequest } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { appRequestTitle, appRequestsFor, newAppRequests } from "./appRequestModel";
import { accountStatusWords, activeAccountIds, grantableApps } from "./connectedAppsModel";

const gmail: UniversalApp = {
  slug: "gmail",
  name: "Gmail",
  accounts: [
    { id: "ca_1", label: "work", status: "ACTIVE" },
    { id: "ca_2", label: "old", status: "EXPIRED" },
  ],
};
const slack: UniversalApp = {
  slug: "slack",
  name: "Slack",
  accounts: [{ id: "ca_3", label: null, status: "INITIATED" }],
};

const request = (overrides: Partial<UniversalAppRequest> = {}): UniversalAppRequest => ({
  id: "r1",
  threadId: ThreadId.make("universal-bot:t"),
  botId: "bot-x",
  botName: "Nova",
  channelId: null,
  sends: true,
  actions: [
    {
      action: "GMAIL_SEND_EMAIL",
      app: "gmail",
      kind: "send",
      label: "Gmail: Send email",
      details: "{}",
    },
  ],
  createdAt: 1,
  ...overrides,
});

describe("connected apps on the page", () => {
  it("says what each status means", () => {
    expect(accountStatusWords("ACTIVE")).toBe("Connected");
    expect(accountStatusWords("INITIATED")).toBe("Waiting for sign-in");
    expect(accountStatusWords("EXPIRED")).toBe("Needs signing in again");
    expect(accountStatusWords("SOMETHING_NEW")).toBe("Status unknown");
  });

  it("knows which accounts work, and offers bots only apps that do", () => {
    expect(activeAccountIds(gmail)).toEqual(["ca_1"]);
    expect(activeAccountIds(undefined)).toEqual([]);
    expect(grantableApps([gmail, slack]).map((app) => app.slug)).toEqual(["gmail"]);
  });
});

describe("a bot waiting for an answer", () => {
  it("says who wants to do what, and with which app", () => {
    expect(appRequestTitle(request())).toBe("Nova wants to send with Gmail");
    expect(
      appRequestTitle(
        request({
          sends: false,
          actions: [
            {
              action: "NOTION_UPDATE_PAGE",
              app: "notion",
              kind: "change",
              label: "Notion: Update page",
              details: "",
            },
            {
              action: "SLACK_ARCHIVE",
              app: "slack",
              kind: "change",
              label: "Slack: Archive",
              details: "",
            },
          ],
        }),
      ),
    ).toBe("Nova wants to make a change with Notion and Slack");
  });

  it("tells about each request once", () => {
    const first = newAppRequests(new Set(), [request()]);
    expect(first.fresh.map((item) => item.id)).toEqual(["r1"]);
    const again = newAppRequests(first.ids, [request(), request({ id: "r2" })]);
    expect(again.fresh.map((item) => item.id)).toEqual(["r2"]);
  });

  it("shows a request in its own conversation, or its channel", () => {
    const inChannel = request({ id: "r2", channelId: "channel-1" });
    expect(appRequestsFor([request(), inChannel], { threadId: "universal-bot:t" })).toHaveLength(2);
    expect(appRequestsFor([request(), inChannel], { channelId: "channel-1" })).toEqual([inChannel]);
  });
});
