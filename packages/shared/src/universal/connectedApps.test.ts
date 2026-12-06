import { describe, expect, it } from "vite-plus/test";

import {
  actionKind,
  actionLabel,
  appAccessFor,
  appLabel,
  appOfAction,
  classifyAppAction,
  cleanAppAccess,
  formatMcpAction,
  isActionSlug,
  isAppSlug,
  isValidAppAction,
  judgeAppRun,
  mcpAppSlugFromName,
  parseMcpAction,
} from "./connectedApps.ts";

describe("which app an action belongs to", () => {
  it("matches the app at the start of the action", () => {
    expect(appOfAction("GMAIL_SEND_EMAIL", ["gmail", "slack"])).toBe("gmail");
    expect(appOfAction("SLACK_SEND_MESSAGE", ["gmail"])).toBeUndefined();
  });

  it("prefers the longest match, so similar names are told apart", () => {
    expect(appOfAction("GOOGLE_MAPS_SEARCH", ["google", "google_maps"])).toBe("google_maps");
    expect(appOfAction("GOOGLE_DOCS_GET", ["google", "google_maps"])).toBe("google");
  });

  it("needs a whole word after the app", () => {
    expect(appOfAction("GMAILER_SEND", ["gmail"])).toBeUndefined();
    expect(appOfAction("GMAIL_", ["gmail"])).toBeUndefined();
    expect(appOfAction("GMAIL", ["gmail"])).toBeUndefined();
  });

  it("knows what slugs and direct MCP actions look like", () => {
    expect(isAppSlug("googlecalendar")).toBe(true);
    expect(isAppSlug("mcp_linear")).toBe(true);
    expect(isAppSlug("Gmail")).toBe(false);
    expect(isAppSlug("../etc")).toBe(false);
    expect(isActionSlug("GMAIL_SEND_EMAIL")).toBe(true);
    expect(isActionSlug("gmail_send")).toBe(false);
    expect(parseMcpAction("mcp_linear:list-issues")).toEqual({
      app: "mcp_linear",
      tool: "list-issues",
    });
    expect(parseMcpAction("mcp_linear:../evil")).toBeUndefined();
    expect(isValidAppAction("mcp_linear:listIssues")).toBe(true);
    expect(isValidAppAction("GMAIL_SEND_EMAIL")).toBe(true);
    expect(isValidAppAction("gmail_send")).toBe(false);
    expect(appOfAction(formatMcpAction("mcp_linear", "listIssues"), ["mcp_linear"])).toBe(
      "mcp_linear",
    );
    expect(appOfAction("mcp_linear:listIssues", ["gmail"])).toBeUndefined();
  });

  it("derives unique mcp_* slugs and readable labels", () => {
    const existing = new Set(["mcp_linear"]);
    expect(mcpAppSlugFromName("Linear", new Set())).toBe("mcp_linear");
    expect(mcpAppSlugFromName("Linear", existing)).toBe("mcp_linear_2");
    expect(appLabel("mcp_local_shop")).toBe("Local shop");
  });
});

describe("what an action does", () => {
  it.each([
    ["GMAIL_FETCH_EMAILS", "gmail", "read"],
    ["GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "gmail", "read"],
    ["GOOGLECALENDAR_EVENTS_LIST", "googlecalendar", "read"],
    ["SLACK_SEARCH_MESSAGES", "slack", "read"],
    ["REDDIT_GET_POST", "reddit", "read"],
    ["GMAIL_LIST_DRAFTS", "gmail", "read"],
    ["GMAIL_CREATE_EMAIL_DRAFT", "gmail", "draft"],
    ["GMAIL_SEND_EMAIL", "gmail", "send"],
    ["GMAIL_SEND_DRAFT", "gmail", "send"],
    ["GMAIL_REPLY_TO_THREAD", "gmail", "send"],
    ["SLACK_CHAT_POST_MESSAGE", "slack", "send"],
    ["GOOGLECALENDAR_CREATE_EVENT", "googlecalendar", "send"],
    ["GITHUB_CREATE_AN_ISSUE", "github", "send"],
    ["GITHUB_CREATE_AN_ISSUE_COMMENT", "github", "send"],
    ["GOOGLEDRIVE_SHARE_FILE", "googledrive", "send"],
    ["STRIPE_CREATE_REFUND", "stripe", "send"],
    ["GOOGLECALENDAR_DELETE_EVENT", "googlecalendar", "change"],
    ["NOTION_CREATE_NOTION_PAGE", "notion", "change"],
    ["GITHUB_STAR_A_REPOSITORY", "github", "change"],
    ["SOMEAPP_DO_SOMETHING_NEW_AND_UNKNOWN", "someapp", "change"],
    ["mcp_linear:listIssues", "mcp_linear", "read"],
    ["mcp_linear:search-docs", "mcp_linear", "read"],
    ["mcp_linear:createDraft", "mcp_linear", "draft"],
    ["mcp_linear:sendNotification", "mcp_linear", "send"],
    ["mcp_linear:updateIssue", "mcp_linear", "change"],
    ["mcp_linear:mysteryOp", "mcp_linear", "change"],
  ] as const)("%s is a %s… %s", (action, app, kind) => {
    expect(actionKind(action, app)).toBe(kind);
  });

  it("treats a name it can't read as a change, never a read", () => {
    expect(actionKind("", undefined)).toBe("change");
    expect(actionKind("GMAIL_", "gmail")).toBe("change");
  });

  it("reads the words after the app, so an app's own name can't make a send look like a read", () => {
    expect(actionKind("LISTMONK_SEND_CAMPAIGN", "listmonk")).toBe("send");
    expect(actionKind("GETRESPONSE_SEND_NEWSLETTER", "getresponse")).toBe("send");
  });

  it("respects MCP tool annotations while never downgrading sends or trusting destructive hints", () => {
    expect(classifyAppAction("mcp_app:whoami", "mcp_app", { readOnlyHint: true })).toBe("read");
    expect(classifyAppAction("mcp_app:get_order", "mcp_app", { readOnlyHint: false })).toBe(
      "change",
    );
    expect(
      classifyAppAction("mcp_app:list_items", "mcp_app", {
        readOnlyHint: true,
        destructiveHint: true,
      }),
    ).toBe("change");
    expect(classifyAppAction("mcp_app:send_email", "mcp_app", { readOnlyHint: true })).toBe("send");
    expect(classifyAppAction("mcp_app:opaque_tool", "mcp_app", undefined)).toBe("change");
  });

  it("names an action readably", () => {
    expect(actionLabel("GMAIL_SEND_EMAIL", "gmail")).toBe("Send email");
    expect(actionLabel("mcp_shop:sendReceipt", "mcp_shop")).toBe("Send receipt");
  });
});

describe("what happens when a bot runs actions", () => {
  it("runs reads and drafts on every permission level when access is write", () => {
    for (const permission of ["full-access", "auto-accept-edits", "approval-required"] as const) {
      expect(
        judgeAppRun(["GMAIL_FETCH_EMAILS", "GMAIL_CREATE_EMAIL_DRAFT"], ["gmail"], permission)
          .verdict,
      ).toEqual({ type: "run" });
    }
  });

  it("always asks before a send in write mode, Full access included", () => {
    for (const permission of ["full-access", "auto-accept-edits", "approval-required"] as const) {
      expect(judgeAppRun(["GMAIL_SEND_EMAIL"], ["gmail"], permission).verdict).toEqual({
        type: "ask",
        sends: true,
      });
    }
    // One send among reads still asks.
    expect(
      judgeAppRun(["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"], ["gmail"], "full-access").verdict,
    ).toEqual({ type: "ask", sends: true });
  });

  it("runs other changes on Full access and asks on the other levels", () => {
    expect(judgeAppRun(["NOTION_UPDATE_PAGE"], ["notion"], "full-access").verdict).toEqual({
      type: "run",
    });
    expect(judgeAppRun(["NOTION_UPDATE_PAGE"], ["notion"], "auto-accept-edits").verdict).toEqual({
      type: "ask",
      sends: false,
    });
    expect(judgeAppRun(["NOTION_UPDATE_PAGE"], ["notion"], "approval-required").verdict).toEqual({
      type: "ask",
      sends: false,
    });
  });

  it("physically denies drafts, writes, sends, and unknown/unannotated MCP tools in read-only mode", () => {
    const readOnly = { appAccess: { gmail: "read" as const, mcp_shop: "read" as const } };
    expect(judgeAppRun(["GMAIL_FETCH_EMAILS"], ["gmail"], "full-access", readOnly).verdict).toEqual(
      { type: "run" },
    );
    expect(
      judgeAppRun(["GMAIL_CREATE_EMAIL_DRAFT"], ["gmail"], "full-access", readOnly).verdict,
    ).toEqual({
      type: "deny",
      reason: "read-only",
      actions: ["GMAIL_CREATE_EMAIL_DRAFT"],
    });
    expect(judgeAppRun(["GMAIL_SEND_EMAIL"], ["gmail"], "full-access", readOnly).verdict).toEqual({
      type: "deny",
      reason: "read-only",
      actions: ["GMAIL_SEND_EMAIL"],
    });
    // Unannotated opaque MCP tool fails closed in read-only mode.
    expect(
      judgeAppRun(["mcp_shop:sync_orders"], ["mcp_shop"], "full-access", readOnly).verdict,
    ).toEqual({
      type: "deny",
      reason: "read-only",
      actions: ["mcp_shop:sync_orders"],
    });
    // Explicitly annotated readOnlyHint: false blocks even a get_* name in read-only mode.
    expect(
      judgeAppRun(["mcp_shop:get_and_charge"], ["mcp_shop"], "full-access", {
        ...readOnly,
        toolAnnotations: { "mcp_shop:get_and_charge": { readOnlyHint: false } },
      }).verdict,
    ).toEqual({
      type: "deny",
      reason: "read-only",
      actions: ["mcp_shop:get_and_charge"],
    });
    // Explicitly annotated readOnlyHint: true allows an opaque read-only tool.
    expect(
      judgeAppRun(["mcp_shop:whoami"], ["mcp_shop"], "full-access", {
        ...readOnly,
        toolAnnotations: { "mcp_shop:whoami": { readOnlyHint: true } },
      }).verdict,
    ).toEqual({ type: "run" });
  });

  it("refuses the whole request when any action is outside the bot's apps", () => {
    const judged = judgeAppRun(
      ["GMAIL_FETCH_EMAILS", "SLACK_SEND_MESSAGE"],
      ["gmail"],
      "full-access",
    );
    expect(judged.verdict).toEqual({ type: "refuse", actions: ["SLACK_SEND_MESSAGE"] });
    expect(judgeAppRun(["GMAIL_FETCH_EMAILS"], [], "full-access").verdict.type).toBe("refuse");
  });

  it("refuses an empty request and a malformed name", () => {
    expect(judgeAppRun([], ["gmail"], "full-access").verdict.type).toBe("refuse");
    expect(judgeAppRun(["gmail_fetch_emails"], ["gmail"], "full-access").verdict).toEqual({
      type: "refuse",
      actions: ["gmail_fetch_emails"],
    });
  });

  it("defaults upgraded bots without appAccess to write and cleans invalid entries", () => {
    expect(appAccessFor("gmail", undefined)).toBe("write");
    expect(appAccessFor("gmail", { gmail: "read" })).toBe("read");
    expect(cleanAppAccess(["gmail"], { gmail: "read", slack: "read", bad: "admin" })).toEqual({
      gmail: "read",
    });
  });
});
