// @effect-diagnostics nodeBuiltinImport:off
/**
 * Connected apps through the owner's own Composio project. The key stays in the server's secret
 * store; the window and the bots never see it. Bots reach their apps through three tools, and every
 * action they run is checked here: it must belong to an app switched on for the bot, a send always
 * waits for the owner's answer, and any other change does too unless the bot has Full access.
 */
import * as NodeCrypto from "node:crypto";

import {
  ThreadId,
  UniversalAppDecisionInput,
  UniversalAppsCatalogInput,
  UniversalAppsConnectInput,
  UniversalAppsDisconnectInput,
  UniversalAppsKeyInput,
  UniversalError,
  UniversalMcpAppAddInput,
  UniversalMcpAppRemoveInput,
  UniversalMcpAppTestInput,
  type UniversalApp,
  type UniversalAppAccount,
  type UniversalAppRequest,
  type UniversalAppRequestAction,
  type UniversalAppRequestsResult,
  type UniversalAppsCatalogItem,
  type UniversalAppsCatalogResult,
  type UniversalAppsConnectResult,
  type UniversalAppsStatus,
  type UniversalBotPermission,
  type UniversalMcpApp,
  type UniversalMcpAppAddResult,
  type UniversalMcpAppTestResult,
  type UniversalMcpAppTool,
} from "@t3tools/contracts";
import {
  botIdOfProject,
  channelIdOfThread,
  isBotId,
} from "@t3tools/shared/universal/chatWorkspace";
import {
  actionKind,
  actionLabel,
  appAccessFor,
  appLabel,
  appOfAction,
  classifyAppAction,
  cleanAppAccess,
  formatMcpAction,
  isAppSlug,
  isValidAppAction,
  judgeAppRun,
  mcpAppSlugFromName,
  parseMcpAction,
  type AppAccessLevel,
  type AppToolAnnotations,
} from "@t3tools/shared/universal/connectedApps";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { setThreadProfileResolver } from "../preview/PreviewProfilePolicy.ts";
import {
  McpRemoteTool,
  UniversalMcpAppClient,
  UniversalMcpAppError,
  makeUniversalMcpAppClient,
  redactSecret,
  validateMcpAppUrl,
  validateMcpAuthHeader,
} from "./UniversalMcpAppClient.ts";
import * as UniversalStore from "./UniversalStore.ts";

const COMPOSIO_ORIGIN = "https://backend.composio.dev";
/** Points the app at a stand-in for Composio, for tests. Only a loopback address is accepted. */
export const COMPOSIO_API_ENV = "UNIVERSALKI_COMPOSIO_API";
const KEY_NAME = "universal-composio-key";
const SESSION_NAME = "universal-composio-session";
const MCP_TOKEN_PREFIX = "universal-mcp-app:";
/** How long a bot waits for the owner's answer before nothing is run. */
const ANSWER_WAIT = "60 minutes";
const REQUEST_TIMEOUT = "30 seconds";
const RUN_TIMEOUT = "10 minutes";
const MAX_RESULT_CHARS = 60_000;
const MAX_DETAILS_CHARS = 4_000;
const MAX_PAGES = 20;
const CATALOG_TTL_MS = 60 * 60 * 1000;
const MCP_PROTOCOL = "2025-06-18";
/** A Composio project key, as its dashboard shows it. */
const PROJECT_KEY = /^ak_[A-Za-z0-9_-]{8,200}$/;

/** Composio's own tools behind the three a bot gets. Its remote code tools are never offered. */
const SEARCH_TOOL = "COMPOSIO_SEARCH_TOOLS";
const SCHEMAS_TOOL = "COMPOSIO_GET_TOOL_SCHEMAS";
const RUN_TOOL = "COMPOSIO_MULTI_EXECUTE_TOOL";

/** Names Composio's list doesn't spell out well, for the Connected apps page. */
const KNOWN_NAMES: Readonly<Record<string, string>> = {
  gmail: "Gmail",
  googlecalendar: "Google Calendar",
  googledrive: "Google Drive",
  googledocs: "Google Docs",
  googlesheets: "Google Sheets",
  github: "GitHub",
  gitlab: "GitLab",
  slack: "Slack",
  notion: "Notion",
  linear: "Linear",
  hubspot: "HubSpot",
  outlook: "Outlook",
  discord: "Discord",
  trello: "Trello",
  asana: "Asana",
  jira: "Jira",
  dropbox: "Dropbox",
  zoom: "Zoom",
  twitter: "X (Twitter)",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  whatsapp: "WhatsApp",
  airtable: "Airtable",
  calendly: "Calendly",
  figma: "Figma",
  stripe: "Stripe",
};

const SessionStored = Schema.fromJsonString(
  Schema.Struct({ userId: Schema.String, sessionId: Schema.String, mcpUrl: Schema.String }),
);
const decodeSessionStored = Schema.decodeUnknownOption(SessionStored);
const encodeSessionStored = Schema.encodeSync(SessionStored);
type SessionInfo = typeof SessionStored.Type;

const SessionResponse = Schema.Struct({
  session_id: Schema.String,
  mcp: Schema.Struct({ url: Schema.String }),
  config: Schema.optional(
    Schema.Struct({
      user_id: Schema.optional(Schema.String),
      multi_account: Schema.optional(
        Schema.Struct({ enable: Schema.optional(Schema.NullOr(Schema.Boolean)) }),
      ),
    }),
  ),
});
const decodeSession = Schema.decodeUnknownEffect(SessionResponse);
const AccountsPage = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      status: Schema.optional(Schema.NullOr(Schema.String)),
      alias: Schema.optional(Schema.NullOr(Schema.String)),
      toolkit: Schema.optional(
        Schema.NullOr(Schema.Struct({ slug: Schema.optional(Schema.String) })),
      ),
    }),
  ),
  next_cursor: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeAccounts = Schema.decodeUnknownEffect(AccountsPage);
const ToolkitsPage = Schema.Struct({
  items: Schema.optional(
    Schema.Array(
      Schema.Struct({
        slug: Schema.optional(Schema.String),
        name: Schema.optional(Schema.NullOr(Schema.String)),
        meta: Schema.optional(
          Schema.NullOr(
            Schema.Struct({ description: Schema.optional(Schema.NullOr(Schema.String)) }),
          ),
        ),
      }),
    ),
  ),
  next_cursor: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeToolkits = Schema.decodeUnknownEffect(ToolkitsPage);
const LinkResponse = Schema.Struct({ redirect_url: Schema.String });
const decodeLink = Schema.decodeUnknownEffect(LinkResponse);
const decodeKeyInput = Schema.decodeUnknownEffect(UniversalAppsKeyInput);
const decodeCatalogInput = Schema.decodeUnknownEffect(UniversalAppsCatalogInput);
const decodeConnectInput = Schema.decodeUnknownEffect(UniversalAppsConnectInput);
const decodeDisconnectInput = Schema.decodeUnknownEffect(UniversalAppsDisconnectInput);
const decodeDecisionInput = Schema.decodeUnknownEffect(UniversalAppDecisionInput);
const decodeMcpAddInput = Schema.decodeUnknownEffect(UniversalMcpAppAddInput);
const decodeMcpTestInput = Schema.decodeUnknownEffect(UniversalMcpAppTestInput);
const decodeMcpRemoveInput = Schema.decodeUnknownEffect(UniversalMcpAppRemoveInput);
const StoredMcpTools = Schema.fromJsonString(Schema.Array(McpRemoteTool));
const decodeStoredMcpTools = Schema.decodeUnknownOption(StoredMcpTools);
const encodeStoredMcpTools = Schema.encodeSync(StoredMcpTools);
const formatJsonPretty = (value: unknown): string => JSON.stringify(value, null, 2) ?? "{}";
const isUniversalError = Schema.is(UniversalError);
const isMcpAppError = Schema.is(UniversalMcpAppError);
const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

interface McpAppRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly url: string;
  readonly auth_header: string;
  readonly has_token: number;
  readonly cached_tools_json: string;
  readonly created_at: number;
  readonly updated_at: number;
}

const summarizeMcpTools = (
  slug: string,
  tools: ReadonlyArray<McpRemoteTool>,
): {
  readonly tools: ReadonlyArray<UniversalMcpAppTool>;
  readonly toolCount: number;
  readonly readOnlyToolCount: number;
  readonly writeToolCount: number;
} => {
  const publicTools = tools.map((tool): UniversalMcpAppTool => {
    const kind = classifyAppAction(formatMcpAction(slug, tool.name), slug, tool.annotations);
    return {
      name: tool.name,
      description: (tool.description ?? "").trim().slice(0, 300),
      kind,
      ...(tool.annotations?.readOnlyHint === undefined
        ? {}
        : { readOnlyHint: tool.annotations.readOnlyHint }),
      ...(tool.annotations?.destructiveHint === undefined
        ? {}
        : { destructiveHint: tool.annotations.destructiveHint }),
    };
  });
  const readOnlyToolCount = publicTools.filter((tool) => tool.kind === "read").length;
  return {
    tools: publicTools,
    toolCount: publicTools.length,
    readOnlyToolCount,
    writeToolCount: publicTools.length - readOnlyToolCount,
  };
};

const parseCachedMcpTools = (json: string): ReadonlyArray<McpRemoteTool> =>
  Option.getOrElse(decodeStoredMcpTools(json), () => []);

const rowToMcpApp = (row: McpAppRow): UniversalMcpApp => {
  const summary = summarizeMcpTools(row.slug, parseCachedMcpTools(row.cached_tools_json));
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    url: row.url,
    authHeader: row.auth_header,
    hasToken: row.has_token !== 0,
    ...summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const hostOfUrl = (raw: string): string => {
  try {
    return new URL(raw).host || raw;
  } catch {
    return raw;
  }
};

/** What an action would run with, laid out for the person deciding. */
const describeArguments = (item: AppActionInput): string =>
  JSON.stringify(
    { ...(item.account ? { account: item.account } : {}), ...item.arguments },
    null,
    2,
  ) ?? "{}";

type Account = (typeof AccountsPage.Type)["items"][number];

/** What a bot asks to run: an action, what to run it with, and which account when there are several. */
export interface AppActionInput {
  readonly action: string;
  readonly arguments?: Readonly<Record<string, unknown>> | undefined;
  readonly account?: string | undefined;
}

const BOT_PERMISSIONS: ReadonlyArray<UniversalBotPermission> = [
  "full-access",
  "auto-accept-edits",
  "approval-required",
];

const appName = (slug: string, known?: ReadonlyMap<string, string>): string =>
  known?.get(slug) ?? KNOWN_NAMES[slug] ?? appLabel(slug);

const shorten = (text: string, limit: number): string =>
  text.length > limit ? `${text.slice(0, limit)}\n…(${text.length - limit} more characters)` : text;

/** A loopback stand-in's origin, or Composio's. */
const resolveOrigin = (override: string | undefined): string => {
  if (!override) return COMPOSIO_ORIGIN;
  try {
    const url = new URL(override);
    if (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]")
    ) {
      return url.origin;
    }
  } catch {
    // Not a URL: Composio's own address is used.
  }
  return COMPOSIO_ORIGIN;
};

/** Only Composio's hosts, or the stand-in that tests name, may receive the key. */
const trustedUrl = (value: string, origin: string): boolean => {
  try {
    const url = new URL(value);
    if (url.origin === origin) return true;
    return (
      url.protocol === "https:" &&
      (url.hostname === "composio.dev" || url.hostname.endsWith(".composio.dev"))
    );
  } catch {
    return false;
  }
};

/** A sign-in page opens in the person's own browser, so it must be a web address. */
const openableUrl = (value: string, origin: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.origin === origin;
  } catch {
    return false;
  }
};

/** Composio's error text, without anything that could be a key. */
const composioMessage = (body: unknown): string | undefined => {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;
  const error = record["error"];
  const candidates = [
    typeof error === "object" && error ? (error as Record<string, unknown>)["message"] : error,
    record["message"],
    record["detail"],
  ];
  const text = candidates.find(
    (value): value is string => typeof value === "string" && value !== "",
  );
  return text ? text.replaceAll(/ak_[A-Za-z0-9_-]+/g, "ak_…").slice(0, 300) : undefined;
};

/** MCP over HTTP answers in JSON or as server-sent events. This finds the answer to `id`. */
export const parseMcpAnswer = (text: string, id: number): Record<string, unknown> | undefined => {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const parse = (value: string): Record<string, unknown> | undefined => {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : undefined;
    } catch {
      return undefined;
    }
  };
  if (trimmed.startsWith("{")) return parse(trimmed);
  const frames = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .flatMap((line) => {
      const frame = parse(line.slice(5).trim());
      return frame ? [frame] : [];
    });
  return frames.findLast((frame) => frame["id"] === id) ?? frames.at(-1);
};

/** The text of an MCP tool result, as a bot reads it. */
const toolResultText = (result: unknown): { readonly text: string; readonly isError: boolean } => {
  if (!result || typeof result !== "object") return { text: "", isError: true };
  const record = result as Record<string, unknown>;
  const content = Array.isArray(record["content"]) ? record["content"] : [];
  const text = content
    .flatMap((part: unknown) =>
      part &&
      typeof part === "object" &&
      typeof (part as Record<string, unknown>)["text"] === "string"
        ? [(part as Record<string, unknown>)["text"] as string]
        : [],
    )
    .join("\n");
  return { text, isError: record["isError"] === true };
};

/** The name of an array property in a tool's input schema, matching `pattern`. */
const arrayProperty = (schema: unknown, pattern: RegExp): string | undefined => {
  if (!schema || typeof schema !== "object") return undefined;
  const properties = (schema as Record<string, unknown>)["properties"];
  if (!properties || typeof properties !== "object") return undefined;
  return Object.entries(properties as Record<string, unknown>).find(
    ([name, value]) =>
      pattern.test(name) &&
      value !== null &&
      typeof value === "object" &&
      (value as Record<string, unknown>)["type"] === "array",
  )?.[0];
};

/** The property an item of Composio's run tool uses to pick an account, when it has one. */
const accountProperty = (schema: unknown): string | undefined => {
  if (!schema || typeof schema !== "object") return undefined;
  const properties = (schema as Record<string, unknown>)["properties"];
  const tools =
    properties && typeof properties === "object"
      ? (properties as Record<string, unknown>)["tools"]
      : undefined;
  const items =
    tools && typeof tools === "object" ? (tools as Record<string, unknown>)["items"] : undefined;
  const itemProperties =
    items && typeof items === "object"
      ? (items as Record<string, unknown>)["properties"]
      : undefined;
  if (!itemProperties || typeof itemProperties !== "object") return undefined;
  return Object.keys(itemProperties).find((name) => /account/i.test(name));
};

interface BotContext {
  readonly botId: string;
  readonly name: string;
  readonly apps: ReadonlyArray<string>;
  readonly appAccess: Readonly<Record<string, AppAccessLevel>>;
  readonly permission: UniversalBotPermission;
  readonly channelId: string | null;
}

interface Pending {
  readonly request: UniversalAppRequest;
  readonly answer: Deferred.Deferred<boolean>;
}

export class UniversalApps extends Context.Service<
  UniversalApps,
  {
    readonly status: () => Effect.Effect<UniversalAppsStatus, UniversalError>;
    readonly setKey: (
      input: UniversalAppsKeyInput,
    ) => Effect.Effect<UniversalAppsStatus, UniversalError>;
    readonly removeKey: () => Effect.Effect<UniversalAppsStatus, UniversalError>;
    readonly catalog: (
      input: UniversalAppsCatalogInput,
    ) => Effect.Effect<UniversalAppsCatalogResult, UniversalError>;
    readonly connect: (
      input: UniversalAppsConnectInput,
    ) => Effect.Effect<UniversalAppsConnectResult, UniversalError>;
    readonly disconnect: (
      input: UniversalAppsDisconnectInput,
    ) => Effect.Effect<UniversalAppsStatus, UniversalError>;
    readonly addMcpApp: (
      input: UniversalMcpAppAddInput,
    ) => Effect.Effect<UniversalMcpAppAddResult, UniversalError>;
    readonly testMcpApp: (
      input: UniversalMcpAppTestInput,
    ) => Effect.Effect<UniversalMcpAppTestResult, UniversalError>;
    readonly removeMcpApp: (
      input: UniversalMcpAppRemoveInput,
    ) => Effect.Effect<UniversalAppsStatus, UniversalError>;
    readonly decide: (input: UniversalAppDecisionInput) => Effect.Effect<void, UniversalError>;
    readonly requests: () => Stream.Stream<UniversalAppRequestsResult, UniversalError>;
    /** The bot tools. Each acts for the bot whose thread called it. */
    readonly findActions: (
      threadId: string,
      input: { readonly task: string; readonly app?: string | undefined },
    ) => Effect.Effect<string, UniversalError>;
    readonly actionDetails: (
      threadId: string,
      input: { readonly actions: ReadonlyArray<string> },
    ) => Effect.Effect<string, UniversalError>;
    readonly runActions: (
      threadId: string,
      input: { readonly actions: ReadonlyArray<AppActionInput> },
    ) => Effect.Effect<string, UniversalError>;
  }
>()("t3/universal/UniversalApps") {}

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const store = yield* UniversalStore.UniversalStore;
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const client = yield* HttpClient.HttpClient;
  const mcpAppClient = Option.getOrElse(yield* Effect.serviceOption(UniversalMcpAppClient), () =>
    makeUniversalMcpAppClient(),
  );
  const override = yield* Config.option(Config.String(COMPOSIO_API_ENV)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const origin = resolveOrigin(Option.getOrUndefined(override));
  const v3 = `${origin}/api/v3`;
  const v31 = `${origin}/api/v3.1`;

  const pending = new Map<string, Pending>();
  const requestChanges = yield* PubSub.sliding<void>(1);
  /** Names learned from Composio's list, for apps it names better than their slugs. */
  const knownNames = new Map<string, string>();
  let catalogCache:
    | {
        readonly key: string;
        readonly at: number;
        readonly items: ReadonlyArray<UniversalAppsCatalogItem>;
      }
    | undefined;
  /** One MCP connection to the session's endpoint, opened when first needed. */
  let mcpConnection: { readonly url: string; readonly id: string | undefined } | undefined;
  let mcpTools:
    | { readonly url: string; readonly schemas: ReadonlyMap<string, unknown> }
    | undefined;
  let rpcId = 0;

  const failure = (
    category: UniversalError["category"],
    operation: string,
    message: string,
    cause?: unknown,
  ) =>
    new UniversalError({ category, operation, message, ...(cause === undefined ? {} : { cause }) });

  const asFailure = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : isMcpAppError(cause)
        ? failure("storage", operation, cause.message, cause)
        : failure("storage", operation, message, cause);

  const readSecret = (name: string, message = "Your Composio key couldn't be read.") =>
    secrets.get(name).pipe(
      Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))),
      Effect.mapError((cause) => failure("storage", "apps-key", message, cause)),
    );
  const writeSecret = (
    name: string,
    value: string,
    message = "Your Composio key couldn't be saved.",
  ) =>
    secrets
      .set(name, new TextEncoder().encode(value))
      .pipe(Effect.mapError((cause) => failure("storage", "apps-key", message, cause)));
  const forget = (name: string) => secrets.remove(name).pipe(Effect.ignore);

  const listMcpAppRows = Effect.fn("UniversalApps.listMcpAppRows")(function* () {
    return yield* sql<McpAppRow>`
      SELECT id, slug, name, url, auth_header, has_token, cached_tools_json, created_at, updated_at
      FROM universal_mcp_apps
      ORDER BY name COLLATE NOCASE ASC
    `.pipe(Effect.mapError(asFailure("apps-mcp-list", "Direct MCP apps couldn't be read.")));
  });

  const mcpRowById = Effect.fn("UniversalApps.mcpRowById")(function* (id: string) {
    const rows = yield* sql<McpAppRow>`
      SELECT id, slug, name, url, auth_header, has_token, cached_tools_json, created_at, updated_at
      FROM universal_mcp_apps
      WHERE id = ${id}
      LIMIT 1
    `.pipe(Effect.mapError(asFailure("apps-mcp-read", "This MCP app couldn't be read.")));
    return rows[0];
  });

  const mcpRowsBySlug = Effect.fn("UniversalApps.mcpRowsBySlug")(function* () {
    const rows = yield* listMcpAppRows();
    return new Map<string, McpAppRow>(rows.map((row) => [row.slug, row]));
  });

  const loadMcpEndpoint = Effect.fn("UniversalApps.loadMcpEndpoint")(function* (row: McpAppRow) {
    const token =
      row.has_token !== 0
        ? Option.getOrUndefined(
            yield* readSecret(
              `${MCP_TOKEN_PREFIX}${row.id}`,
              "This MCP app's token couldn't be read.",
            ),
          )?.trim() || undefined
        : undefined;
    return {
      url: row.url,
      authHeader: row.auth_header,
      ...(token === undefined ? {} : { token }),
    };
  });

  const refreshMcpRowTools = Effect.fn("UniversalApps.refreshMcpRowTools")(function* (
    row: McpAppRow,
  ) {
    const endpoint = yield* loadMcpEndpoint(row);
    const tools = yield* mcpAppClient
      .listTools(endpoint)
      .pipe(
        Effect.mapError(asFailure("apps-mcp-tools", "The MCP app's tools couldn't be loaded.")),
      );
    const now = yield* Clock.currentTimeMillis;
    const serialized = encodeStoredMcpTools(tools);
    yield* sql`
      UPDATE universal_mcp_apps
      SET cached_tools_json = ${serialized}, updated_at = ${now}
      WHERE id = ${row.id}
    `.pipe(Effect.ignore);
    return tools;
  });

  const mcpToolsForRow = Effect.fn("UniversalApps.mcpToolsForRow")(function* (
    row: McpAppRow,
    forceRefresh = false,
  ) {
    if (!forceRefresh) {
      const cached = parseCachedMcpTools(row.cached_tools_json);
      if (cached.length > 0) return cached;
    }
    return yield* refreshMcpRowTools(row);
  });

  const savedKey = Effect.fn("UniversalApps.savedKey")(function* () {
    return Option.getOrUndefined(yield* readSecret(KEY_NAME))?.trim() || undefined;
  });

  const requireKey = Effect.fn("UniversalApps.requireKey")(function* (operation: string) {
    const key = yield* savedKey();
    if (!key) {
      return yield* failure(
        "unsupported",
        operation,
        "Connected apps aren't set up. Add your Composio project key on the Connected apps page.",
      );
    }
    return key;
  });

  /** A call to Composio's API. Its answer, or a failure that says what Composio said. */
  const composio = Effect.fn("UniversalApps.composio")(function* (
    operation: string,
    key: string,
    method: "GET" | "POST" | "DELETE",
    url: string,
    body?: unknown,
  ) {
    let request = HttpClientRequest.make(method)(url).pipe(
      HttpClientRequest.setHeaders({ "x-api-key": key, accept: "application/json" }),
    );
    if (body !== undefined) request = request.pipe(HttpClientRequest.bodyJsonUnsafe(body));
    const response = yield* client.execute(request).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((cause) =>
        failure(
          "storage",
          operation,
          "Composio couldn't be reached. Check your connection.",
          cause,
        ),
      ),
    );
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const parsed = Option.getOrUndefined(parseJson(text));
    if (response.status === 401 || response.status === 403) {
      return yield* failure(
        "forbidden",
        operation,
        `Composio refused your project key${composioMessage(parsed) ? `: ${composioMessage(parsed)}` : "."}`,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* failure(
        response.status === 404 ? "not-found" : "storage",
        operation,
        `Composio said: ${composioMessage(parsed) ?? `HTTP ${response.status}`}`,
      );
    }
    return parsed;
  });

  const storedSession = Effect.fn("UniversalApps.storedSession")(function* () {
    const raw = Option.getOrUndefined(yield* readSecret(SESSION_NAME));
    return raw === undefined ? undefined : Option.getOrUndefined(decodeSessionStored(raw));
  });

  const newSession = Effect.fn("UniversalApps.newSession")(function* (key: string, userId: string) {
    const created = yield* composio("apps-session", key, "POST", `${v31}/tool_router/session`, {
      user_id: userId,
      // Sign-ins start from the Connected apps page, so the session doesn't manage connections.
      manage_connections: {
        enable: false,
        enable_wait_for_connections: false,
        enable_connection_removal: false,
      },
      multi_account: {
        enable: true,
        max_accounts_per_toolkit: 5,
        require_explicit_selection: true,
      },
    }).pipe(
      Effect.flatMap(decodeSession),
      Effect.mapError(asFailure("apps-session", "Composio's answer couldn't be read.")),
    );
    if (!trustedUrl(created.mcp.url, origin)) {
      return yield* failure(
        "forbidden",
        "apps-session",
        "Composio gave an address the app doesn't trust.",
      );
    }
    const info: SessionInfo = {
      userId: created.config?.user_id ?? userId,
      sessionId: created.session_id,
      mcpUrl: created.mcp.url,
    };
    yield* writeSecret(SESSION_NAME, encodeSessionStored(info));
    return info;
  });

  /** The installation's Composio session: the saved one while Composio still has it, or a new one. */
  const ensureSession = Effect.fn("UniversalApps.ensureSession")(function* (key: string) {
    const stored = yield* storedSession();
    if (stored) {
      const existing = yield* composio(
        "apps-session",
        key,
        "GET",
        `${v31}/tool_router/session/${encodeURIComponent(stored.sessionId)}`,
      ).pipe(
        Effect.flatMap(decodeSession),
        Effect.asSome,
        Effect.catchIf(
          (error) => isUniversalError(error) && error.category === "not-found",
          () => Effect.succeedNone,
        ),
        Effect.mapError(asFailure("apps-session", "Composio's answer couldn't be read.")),
      );
      if (Option.isSome(existing) && trustedUrl(existing.value.mcp.url, origin)) {
        if (existing.value.mcp.url !== stored.mcpUrl) {
          const info = { ...stored, mcpUrl: existing.value.mcp.url };
          yield* writeSecret(SESSION_NAME, encodeSessionStored(info));
          return info;
        }
        return stored;
      }
      // Connections belong to the Composio user, so a new session for the same user keeps them all.
      return yield* newSession(key, stored.userId);
    }
    return yield* newSession(key, `universalki_${NodeCrypto.randomUUID()}`);
  });

  const listAccounts = Effect.fn("UniversalApps.listAccounts")(function* (
    key: string,
    session: SessionInfo,
    apps?: ReadonlyArray<string>,
  ) {
    const accounts: Array<Account> = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ limit: "50", user_ids: session.userId });
      if (apps && apps.length > 0) params.set("toolkit_slugs", apps.join(","));
      if (cursor) params.set("cursor", cursor);
      const body = yield* composio(
        "apps-accounts",
        key,
        "GET",
        `${v31}/connected_accounts?${params}`,
      ).pipe(
        Effect.flatMap(decodeAccounts),
        Effect.mapError(
          asFailure("apps-accounts", "Composio's list of accounts couldn't be read."),
        ),
      );
      accounts.push(...body.items);
      const next = body.next_cursor || undefined;
      if (!next || next === cursor) break;
      cursor = next;
    }
    return accounts;
  });

  const slugOf = (account: Account): string | undefined => {
    const slug = account.toolkit?.slug?.toLowerCase();
    return isAppSlug(slug) ? slug : undefined;
  };

  const groupAccounts = (accounts: ReadonlyArray<Account>): ReadonlyArray<UniversalApp> => {
    const bySlug = new Map<string, Array<UniversalAppAccount>>();
    for (const account of accounts) {
      const slug = slugOf(account);
      if (!slug || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(account.id)) continue;
      const list = bySlug.get(slug) ?? [];
      list.push({
        id: account.id,
        label: account.alias?.trim() || null,
        status: account.status?.toUpperCase() || "UNKNOWN",
      });
      bySlug.set(slug, list);
    }
    return [...bySlug.entries()]
      .map(([slug, list]): UniversalApp => ({
        slug,
        name: appName(slug, knownNames),
        accounts: list,
        source: "composio",
      }))
      .toSorted((a, b) => a.name.localeCompare(b.name));
  };

  const mcpAppsAsUniversal = (
    mcpApps: ReadonlyArray<UniversalMcpApp>,
  ): ReadonlyArray<UniversalApp> =>
    mcpApps.map((app) => ({
      slug: app.slug,
      name: app.name,
      source: "mcp",
      accounts: [{ id: app.id, label: hostOfUrl(app.url), status: "ACTIVE" }],
    }));

  const status = Effect.fn("UniversalApps.status")(
    function* () {
      const mcpRows = yield* listMcpAppRows();
      const mcpApps = mcpRows.map(rowToMcpApp);
      const mcpUniversal = mcpAppsAsUniversal(mcpApps);
      const key = yield* savedKey();
      if (!key) {
        return {
          configured: false,
          apps: mcpUniversal,
          mcpApps,
          problem: null,
        } satisfies UniversalAppsStatus;
      }
      return yield* Effect.gen(function* () {
        const session = yield* ensureSession(key);
        const composioApps = groupAccounts(yield* listAccounts(key, session));
        const combined = [...composioApps, ...mcpUniversal].toSorted((a, b) =>
          a.name.localeCompare(b.name),
        );
        return {
          configured: true,
          apps: combined,
          mcpApps,
          problem: null,
        } satisfies UniversalAppsStatus;
      }).pipe(
        Effect.catchIf(isUniversalError, (error) =>
          Effect.succeed({
            configured: true,
            apps: mcpUniversal,
            mcpApps,
            problem: error.message,
          } satisfies UniversalAppsStatus),
        ),
      );
    },
    Effect.mapError(asFailure("apps-status", "Connected apps couldn't be read.")),
  );

  const addMcpApp = Effect.fn("UniversalApps.addMcpApp")(
    function* (raw: UniversalMcpAppAddInput) {
      const input = yield* decodeMcpAddInput(raw).pipe(
        Effect.mapError(() =>
          failure("invalid-data", "apps-mcp-add", "Enter a name and valid MCP server URL."),
        ),
      );
      const name = input.name.trim();
      if (!name) {
        return yield* failure("invalid-data", "apps-mcp-add", "Give this MCP app a name.");
      }
      const validatedUrl = validateMcpAppUrl(input.url);
      if ("error" in validatedUrl) {
        return yield* failure("invalid-data", "apps-mcp-add", validatedUrl.error);
      }
      const validatedHeader = validateMcpAuthHeader(input.authHeader);
      if ("error" in validatedHeader) {
        return yield* failure("invalid-data", "apps-mcp-add", validatedHeader.error);
      }
      const normalizedUrl = validatedUrl.url.toString();
      const token = input.token?.trim() || undefined;
      // Connect and fetch tools before saving anything so bad URLs or tokens fail immediately.
      const tools = yield* mcpAppClient
        .listTools({
          url: normalizedUrl,
          authHeader: validatedHeader.header,
          ...(token === undefined ? {} : { token }),
        })
        .pipe(Effect.mapError(asFailure("apps-mcp-add", "This MCP server couldn't be reached.")));

      const existing = yield* listMcpAppRows();
      const existingSlugs = new Set<string>([
        ...existing.map((row) => row.slug),
        ...Object.keys(KNOWN_NAMES),
      ]);
      const id = `mcp-${NodeCrypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
      const slug = mcpAppSlugFromName(name, existingSlugs);
      const now = yield* Clock.currentTimeMillis;
      const serializedTools = encodeStoredMcpTools(tools);

      if (token !== undefined) {
        yield* writeSecret(
          `${MCP_TOKEN_PREFIX}${id}`,
          token,
          "This MCP app's token couldn't be saved.",
        );
      }
      yield* sql`
        INSERT INTO universal_mcp_apps (
          id, slug, name, url, auth_header, has_token, cached_tools_json, created_at, updated_at
        ) VALUES (
          ${id}, ${slug}, ${name}, ${normalizedUrl}, ${validatedHeader.header}, ${token === undefined ? 0 : 1}, ${serializedTools}, ${now}, ${now}
        )
      `.pipe(
        Effect.tapError(() =>
          token !== undefined ? forget(`${MCP_TOKEN_PREFIX}${id}`) : Effect.void,
        ),
        Effect.mapError(asFailure("apps-mcp-add", "This MCP app couldn't be saved.")),
      );

      const app = rowToMcpApp({
        id,
        slug,
        name,
        url: normalizedUrl,
        auth_header: validatedHeader.header,
        has_token: token === undefined ? 0 : 1,
        cached_tools_json: serializedTools,
        created_at: now,
        updated_at: now,
      });
      return { app } satisfies UniversalMcpAppAddResult;
    },
    Effect.mapError(asFailure("apps-mcp-add", "This MCP app couldn't be added.")),
  );

  const testMcpApp = Effect.fn("UniversalApps.testMcpApp")(
    function* (raw: UniversalMcpAppTestInput) {
      const input = yield* decodeMcpTestInput(raw).pipe(
        Effect.mapError(() =>
          failure("invalid-data", "apps-mcp-test", "Provide an MCP app id or server URL to test."),
        ),
      );
      if (input.id) {
        const row = yield* mcpRowById(input.id);
        if (!row) {
          return yield* failure("not-found", "apps-mcp-test", "That MCP app is no longer saved.");
        }
        const tools = yield* refreshMcpRowTools(row);
        const summary = summarizeMcpTools(row.slug, tools);
        return { ok: true, ...summary } satisfies UniversalMcpAppTestResult;
      }
      if (!input.url) {
        return yield* failure("invalid-data", "apps-mcp-test", "Enter an MCP server URL to test.");
      }
      const validatedUrl = validateMcpAppUrl(input.url);
      if ("error" in validatedUrl) {
        return yield* failure("invalid-data", "apps-mcp-test", validatedUrl.error);
      }
      const validatedHeader = validateMcpAuthHeader(input.authHeader);
      if ("error" in validatedHeader) {
        return yield* failure("invalid-data", "apps-mcp-test", validatedHeader.error);
      }
      const token = input.token?.trim() || undefined;
      const tools = yield* mcpAppClient
        .listTools({
          url: validatedUrl.url.toString(),
          authHeader: validatedHeader.header,
          ...(token === undefined ? {} : { token }),
        })
        .pipe(Effect.mapError(asFailure("apps-mcp-test", "This MCP server couldn't be reached.")));
      const summary = summarizeMcpTools("mcp_preview", tools);
      return { ok: true, ...summary } satisfies UniversalMcpAppTestResult;
    },
    Effect.mapError(asFailure("apps-mcp-test", "This MCP server couldn't be tested.")),
  );

  const removeMcpApp = Effect.fn("UniversalApps.removeMcpApp")(
    function* (raw: UniversalMcpAppRemoveInput) {
      const input = yield* decodeMcpRemoveInput(raw).pipe(
        Effect.mapError(() =>
          failure("invalid-data", "apps-mcp-remove", "That MCP app isn't valid."),
        ),
      );
      const row = yield* mcpRowById(input.id);
      if (!row) {
        return yield* failure("not-found", "apps-mcp-remove", "That MCP app is already removed.");
      }
      yield* sql`DELETE FROM universal_mcp_apps WHERE id = ${row.id}`.pipe(
        Effect.mapError(asFailure("apps-mcp-remove", "This MCP app couldn't be removed.")),
      );
      yield* forget(`${MCP_TOKEN_PREFIX}${row.id}`);
      return yield* status();
    },
    Effect.mapError(asFailure("apps-mcp-remove", "This MCP app couldn't be removed.")),
  );

  const resetConnection = Effect.sync(() => {
    mcpConnection = undefined;
    mcpTools = undefined;
    catalogCache = undefined;
  });

  const setKey = Effect.fn("UniversalApps.setKey")(
    function* (raw: UniversalAppsKeyInput) {
      const input = yield* decodeKeyInput(raw).pipe(
        Effect.mapError(() =>
          failure("invalid-data", "apps-key", "Enter your Composio project key."),
        ),
      );
      const key = input.key.trim();
      if (!PROJECT_KEY.test(key)) {
        return yield* failure(
          "invalid-data",
          "apps-key",
          "That doesn't look like a Composio project key. They start with ak_.",
        );
      }
      // A session made with the key proves it works before it's saved.
      const stored = yield* storedSession();
      yield* resetConnection;
      yield* newSession(key, stored?.userId ?? `universalki_${NodeCrypto.randomUUID()}`);
      yield* writeSecret(KEY_NAME, key);
      return yield* status();
    },
    Effect.mapError(asFailure("apps-key", "Your Composio key couldn't be saved.")),
  );

  const removeKey = Effect.fn("UniversalApps.removeKey")(
    function* () {
      yield* forget(KEY_NAME);
      yield* resetConnection;
      return yield* status();
    },
    Effect.mapError(asFailure("apps-key", "Your Composio key couldn't be removed.")),
  );

  const loadCatalog = Effect.fn("UniversalApps.loadCatalog")(function* (key: string) {
    const now = yield* Clock.currentTimeMillis;
    if (catalogCache && catalogCache.key === key && now - catalogCache.at < CATALOG_TTL_MS) {
      return catalogCache.items;
    }
    const items: Array<UniversalAppsCatalogItem> = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ limit: "500", sort_by: "usage" });
      if (cursor) params.set("cursor", cursor);
      const body = yield* composio("apps-catalog", key, "GET", `${v3}/toolkits?${params}`).pipe(
        Effect.flatMap(decodeToolkits),
        Effect.mapError(asFailure("apps-catalog", "Composio's list of apps couldn't be read.")),
      );
      for (const item of body.items ?? []) {
        const slug = item.slug?.toLowerCase();
        if (!isAppSlug(slug)) continue;
        const name = item.name?.trim() || appName(slug);
        knownNames.set(slug, name);
        items.push({ slug, name, description: item.meta?.description?.trim().slice(0, 300) ?? "" });
      }
      const next = body.next_cursor || undefined;
      if (!next || next === cursor) break;
      cursor = next;
    }
    catalogCache = { key, at: now, items };
    return items;
  });

  const catalog = Effect.fn("UniversalApps.catalog")(
    function* (raw: UniversalAppsCatalogInput) {
      const input = yield* decodeCatalogInput(raw).pipe(
        Effect.mapError(() => failure("invalid-data", "apps-catalog", "That search isn't valid.")),
      );
      const key = yield* requireKey("apps-catalog");
      const items = yield* loadCatalog(key);
      const search = input.search.trim().toLowerCase();
      const found = search
        ? items.filter(
            (item) =>
              item.slug.includes(search) ||
              item.name.toLowerCase().includes(search) ||
              item.description.toLowerCase().includes(search),
          )
        : items;
      return { apps: found.slice(0, 40) };
    },
    Effect.mapError(asFailure("apps-catalog", "Composio's list of apps couldn't be read.")),
  );

  const connect = Effect.fn("UniversalApps.connect")(
    function* (raw: UniversalAppsConnectInput) {
      const input = yield* decodeConnectInput(raw).pipe(
        Effect.mapError(() =>
          failure(
            "invalid-data",
            "apps-connect",
            "Choose an app, and keep a label to 40 characters.",
          ),
        ),
      );
      const key = yield* requireKey("apps-connect");
      const session = yield* ensureSession(key);
      const accounts = (yield* listAccounts(key, session, [input.app])).filter(
        (account) => slugOf(account) === input.app,
      );
      const label = input.label?.trim() || undefined;
      const active = accounts.filter(
        (account) => (account.status ?? "").toUpperCase() === "ACTIVE",
      );
      if (!label && active.length > 0) {
        return yield* failure(
          "invalid-data",
          "apps-connect",
          `${appName(input.app, knownNames)} already has an account. Give the new one a label, such as work or personal, so they're told apart.`,
        );
      }
      if (label) {
        const sameLabel = accounts.filter(
          (account) => account.alias?.trim().toLowerCase() === label.toLowerCase(),
        );
        if (sameLabel.some((account) => (account.status ?? "").toUpperCase() === "ACTIVE")) {
          return yield* failure(
            "invalid-data",
            "apps-connect",
            `An account labelled ${label} is already connected. Choose another label.`,
          );
        }
        // A sign-in that was never finished, or one that stopped working, makes way for the new one.
        for (const account of sameLabel) {
          yield* composio(
            "apps-connect",
            key,
            "DELETE",
            `${v31}/connected_accounts/${encodeURIComponent(account.id)}?revoke_on_delete=true`,
          ).pipe(Effect.ignore);
        }
      }
      const link = yield* composio(
        "apps-connect",
        key,
        "POST",
        `${v31}/tool_router/session/${encodeURIComponent(session.sessionId)}/link`,
        { toolkit: input.app, ...(label ? { alias: label } : {}) },
      ).pipe(
        Effect.flatMap(decodeLink),
        Effect.mapError(asFailure("apps-connect", "Composio's answer couldn't be read.")),
      );
      if (!openableUrl(link.redirect_url, origin)) {
        return yield* failure(
          "forbidden",
          "apps-connect",
          "Composio gave a sign-in address the app won't open.",
        );
      }
      return { url: link.redirect_url };
    },
    Effect.mapError(asFailure("apps-connect", "This app couldn't be connected. Try again.")),
  );

  const disconnect = Effect.fn("UniversalApps.disconnect")(
    function* (raw: UniversalAppsDisconnectInput) {
      const input = yield* decodeDisconnectInput(raw).pipe(
        Effect.mapError(() =>
          failure("invalid-data", "apps-disconnect", "That account isn't valid."),
        ),
      );
      const key = yield* requireKey("apps-disconnect");
      const session = yield* ensureSession(key);
      const accounts = yield* listAccounts(key, session, [input.app]);
      // Only an account of this installation's user, for this app, is removed.
      const account = accounts.find(
        (candidate) => candidate.id === input.accountId && slugOf(candidate) === input.app,
      );
      if (!account) {
        return yield* failure(
          "not-found",
          "apps-disconnect",
          "That account is no longer connected.",
        );
      }
      yield* composio(
        "apps-disconnect",
        key,
        "DELETE",
        `${v31}/connected_accounts/${encodeURIComponent(account.id)}?revoke_on_delete=true`,
      );
      return yield* status();
    },
    Effect.mapError(
      asFailure("apps-disconnect", "This account couldn't be disconnected. Try again."),
    ),
  );

  const mcpPost = Effect.fn("UniversalApps.mcpPost")(function* (
    key: string,
    url: string,
    sessionHeader: string | undefined,
    message: Record<string, unknown>,
    timeout: Duration.Input,
  ) {
    const response = yield* client
      .execute(
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeaders({
            "x-api-key": key,
            accept: "application/json, text/event-stream",
            ...(sessionHeader ? { "mcp-session-id": sessionHeader } : {}),
          }),
          HttpClientRequest.bodyJsonUnsafe(message),
        ),
      )
      .pipe(
        Effect.timeout(timeout),
        Effect.mapError((cause) =>
          failure(
            "storage",
            "apps-tool",
            "Composio couldn't be reached. Check your connection.",
            cause,
          ),
        ),
      );
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const header = response.headers["mcp-session-id"];
    return {
      status: response.status,
      text,
      sessionId: typeof header === "string" ? header : undefined,
    };
  });

  const openMcp = Effect.fn("UniversalApps.openMcp")(function* (key: string, url: string) {
    if (mcpConnection?.url === url) return mcpConnection;
    rpcId += 1;
    const opened = yield* mcpPost(
      key,
      url,
      undefined,
      {
        jsonrpc: "2.0",
        id: rpcId,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL,
          capabilities: {},
          clientInfo: { name: "universalki", version: "1" },
        },
      },
      REQUEST_TIMEOUT,
    );
    if (opened.status < 200 || opened.status >= 300) {
      return yield* failure(
        "storage",
        "apps-tool",
        `Composio's tools didn't answer (HTTP ${opened.status}).`,
      );
    }
    yield* mcpPost(
      key,
      url,
      opened.sessionId,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      REQUEST_TIMEOUT,
    ).pipe(Effect.ignore);
    mcpConnection = { url, id: opened.sessionId };
    return mcpConnection;
  });

  /** One request to Composio's tools. A connection Composio has forgotten is opened again once. */
  const mcpRequest = Effect.fn("UniversalApps.mcpRequest")(function* (
    key: string,
    session: SessionInfo,
    method: string,
    params: Record<string, unknown>,
    timeout: Duration.Input,
  ) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const connection = yield* openMcp(key, session.mcpUrl);
      rpcId += 1;
      const id = rpcId;
      const answer = yield* mcpPost(
        key,
        session.mcpUrl,
        connection.id,
        { jsonrpc: "2.0", id, method, params },
        timeout,
      );
      if ((answer.status === 404 || answer.status === 400) && attempt === 0) {
        mcpConnection = undefined;
        continue;
      }
      if (answer.status === 401 || answer.status === 403) {
        return yield* failure("forbidden", "apps-tool", "Composio refused your project key.");
      }
      const frame = parseMcpAnswer(answer.text, id);
      if (!frame) {
        return yield* failure(
          "storage",
          "apps-tool",
          `Composio's tools gave no answer (HTTP ${answer.status}).`,
        );
      }
      const error = frame["error"];
      if (error && typeof error === "object") {
        const message = (error as Record<string, unknown>)["message"];
        return yield* failure(
          "invalid-data",
          "apps-tool",
          `Composio said: ${typeof message === "string" ? message.slice(0, 500) : "the request failed"}`,
        );
      }
      return frame["result"];
    }
    return yield* failure("storage", "apps-tool", "Composio's tools didn't answer.");
  });

  /** Composio's tools and their input schemas, read once per session endpoint. */
  const toolSchemas = Effect.fn("UniversalApps.toolSchemas")(function* (
    key: string,
    session: SessionInfo,
  ) {
    if (mcpTools?.url === session.mcpUrl) return mcpTools.schemas;
    const listed = yield* mcpRequest(key, session, "tools/list", {}, REQUEST_TIMEOUT);
    const tools =
      listed &&
      typeof listed === "object" &&
      Array.isArray((listed as Record<string, unknown>)["tools"])
        ? ((listed as Record<string, unknown>)["tools"] as ReadonlyArray<unknown>)
        : [];
    const schemas = new Map<string, unknown>();
    for (const tool of tools) {
      if (!tool || typeof tool !== "object") continue;
      const record = tool as Record<string, unknown>;
      if (typeof record["name"] === "string") schemas.set(record["name"], record["inputSchema"]);
    }
    mcpTools = { url: session.mcpUrl, schemas };
    return schemas;
  });

  const callTool = Effect.fn("UniversalApps.callTool")(function* (
    key: string,
    session: SessionInfo,
    name: string,
    args: Record<string, unknown>,
    timeout: Duration.Input,
  ) {
    const result = yield* mcpRequest(
      key,
      session,
      "tools/call",
      { name, arguments: args },
      timeout,
    );
    const { text, isError } = toolResultText(result);
    const bounded = shorten(text, MAX_RESULT_CHARS);
    return isError ? `The app reported a problem:\n${bounded}` : bounded;
  });

  const botFor = Effect.fn("UniversalApps.botFor")(function* (threadId: string) {
    const shell = yield* threads
      .getThreadShell(ThreadId.make(threadId))
      .pipe(
        Effect.mapError((cause) =>
          failure("not-found", "apps-tool", "This conversation couldn't be found.", cause),
        ),
      );
    const botId = botIdOfProject(shell?.projectId);
    if (!botId) {
      return yield* failure(
        "forbidden",
        "apps-tool",
        "Connected apps are only for UniversalKi bots, in a bot's own chat or channel.",
      );
    }
    const bot = yield* store.get("bot", botId);
    if (!bot) return yield* failure("not-found", "apps-tool", "This bot no longer exists.");
    const rawApps = bot.data["apps"];
    const apps = Array.isArray(rawApps) ? rawApps.filter(isAppSlug) : [];
    const appAccess = cleanAppAccess(apps, bot.data["appAccess"]);
    const rawPermission = bot.data["permission"];
    const permission =
      BOT_PERMISSIONS.find((candidate) => candidate === rawPermission) ?? "approval-required";
    return {
      botId,
      name: bot.title,
      apps,
      appAccess,
      permission,
      channelId: channelIdOfThread(threadId) ?? null,
    } satisfies BotContext;
  });

  const noApps = (bot: BotContext) =>
    `No connected apps are switched on for ${bot.name}. Ask the person to switch one on in your Bot settings, under Connected apps. They connect apps on the Connected apps page.`;

  /** The apps a bot may use, their access mode, and their accounts, said at the top of what it reads. */
  const appsLine = Effect.fn("UniversalApps.appsLine")(function* (
    bot: BotContext,
    mcpBySlug: ReadonlyMap<string, McpAppRow>,
    composioSession: { readonly key: string; readonly session: SessionInfo } | undefined,
  ) {
    const composioSlugs = bot.apps.filter((slug) => !mcpBySlug.has(slug));
    const accounts =
      composioSession && composioSlugs.length > 0
        ? yield* listAccounts(composioSession.key, composioSession.session, composioSlugs).pipe(
            Effect.orElseSucceed(() => []),
          )
        : [];
    const parts = bot.apps.map((app) => {
      const readOnlyTag = appAccessFor(app, bot.appAccess) === "read" ? " [read-only]" : "";
      const mcpRow = mcpBySlug.get(app);
      if (mcpRow) {
        return `${mcpRow.name} [${app}]: ${hostOfUrl(mcpRow.url)} (direct MCP)${readOnlyTag}`;
      }
      const own = accounts.filter((account) => slugOf(account) === app);
      const list = own
        .map(
          (account) =>
            `${account.alias?.trim() || account.id} (${(account.status ?? "unknown").toLowerCase()})`,
        )
        .join(", ");
      return `${appName(app, knownNames)} [${app}]: ${list || "not connected"}${readOnlyTag}`;
    });
    return `Apps you may use, with their accounts: ${parts.join("; ")}. Actions from any other app are refused; apps marked read-only refuse all writes, drafts, and sends. With more than one account for an app, name the account by its label in "account".`;
  });

  const findActions = Effect.fn("UniversalApps.findActions")(
    function* (
      threadId: string,
      input: { readonly task: string; readonly app?: string | undefined },
    ) {
      const bot = yield* botFor(threadId);
      if (bot.apps.length === 0) return noApps(bot);
      const mcpBySlug = yield* mcpRowsBySlug();
      const targetApps = input.app && bot.apps.includes(input.app) ? [input.app] : [...bot.apps];
      const targetMcp = targetApps.flatMap((slug) => {
        const row = mcpBySlug.get(slug);
        return row ? [row] : [];
      });
      const targetComposio = targetApps.filter((slug) => !mcpBySlug.has(slug));

      const sections: Array<string> = [];
      const queryWords = input.task
        .trim()
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 2);

      for (const row of targetMcp) {
        const tools = yield* mcpToolsForRow(row);
        const isReadOnly = appAccessFor(row.slug, bot.appAccess) === "read";
        const classified = tools.map((tool) => {
          const action = formatMcpAction(row.slug, tool.name);
          const kind = classifyAppAction(action, row.slug, tool.annotations);
          return { action, tool, kind };
        });
        const visible = isReadOnly
          ? classified.filter((entry) => entry.kind === "read")
          : classified;
        const hiddenCount = classified.length - visible.length;
        const matched =
          queryWords.length === 0
            ? visible
            : visible.filter((entry) => {
                const hay = `${entry.tool.name} ${entry.tool.description ?? ""}`.toLowerCase();
                return queryWords.some((word) => hay.includes(word));
              });
        const shown = (matched.length > 0 ? matched : visible).slice(0, 30);
        const lines = shown.map(
          (entry) =>
            `- ${entry.action} [${entry.kind}]${entry.tool.description ? `: ${entry.tool.description.trim().slice(0, 180)}` : ""}`,
        );
        const header = `${row.name} [${row.slug}] (${isReadOnly ? "read-only" : "read & write"}):`;
        const note =
          isReadOnly && hiddenCount > 0
            ? `\n(${hiddenCount} write/send ${hiddenCount === 1 ? "tool is" : "tools are"} hidden because ${row.name} is set to Read-only for ${bot.name}.)`
            : "";
        sections.push(
          `${header}\n${lines.length > 0 ? lines.join("\n") : "(No read-only tools available.)"}${note}`,
        );
      }

      let composioSession: { readonly key: string; readonly session: SessionInfo } | undefined;
      if (targetComposio.length > 0) {
        const key = targetMcp.length > 0 ? yield* savedKey() : yield* requireKey("apps-tool");
        if (key) {
          const session = yield* ensureSession(key);
          composioSession = { key, session };
          const app = input.app && targetComposio.includes(input.app) ? input.app : undefined;
          const task = `${input.task.trim().slice(0, 1_000)}${app ? ` (in ${appName(app, knownNames)})` : ""}`;
          const found = yield* callTool(
            key,
            session,
            SEARCH_TOOL,
            { queries: [{ use_case: task }] },
            REQUEST_TIMEOUT,
          );
          const readOnlyComposio = targetComposio.filter(
            (slug) => appAccessFor(slug, bot.appAccess) === "read",
          );
          const readOnlyNote =
            readOnlyComposio.length > 0
              ? `\n\nNote: ${readOnlyComposio.map((slug) => appName(slug, knownNames)).join(", ")} ${readOnlyComposio.length === 1 ? "is" : "are"} set to Read-only for ${bot.name}; write, draft, and send actions will be refused.`
              : "";
          sections.push(`${found}${readOnlyNote}`);
        }
      }

      const headerLine = yield* appsLine(bot, mcpBySlug, composioSession);
      return `${headerLine}\n\n${sections.join("\n\n")}`;
    },
    Effect.mapError(asFailure("apps-tool", "The app's actions couldn't be searched.")),
  );

  const actionDetails = Effect.fn("UniversalApps.actionDetails")(
    function* (threadId: string, input: { readonly actions: ReadonlyArray<string> }) {
      const bot = yield* botFor(threadId);
      if (bot.apps.length === 0) return noApps(bot);
      const outside = input.actions.filter(
        (action) => !isValidAppAction(action) || appOfAction(action, bot.apps) === undefined,
      );
      if (outside.length > 0 || input.actions.length === 0) {
        return `Not one of your apps' actions: ${outside.join(", ") || "none given"}. You may use: ${bot.apps.join(", ")}.`;
      }
      const mcpBySlug = yield* mcpRowsBySlug();
      const mcpParts: Array<string> = [];
      const composioActions: Array<string> = [];
      const readOnlyBlocked: Array<string> = [];

      for (const action of input.actions) {
        const parsed = parseMcpAction(action);
        if (parsed) {
          const row = mcpBySlug.get(parsed.app);
          if (!row) {
            return `Direct MCP app "${parsed.app}" is no longer connected.`;
          }
          let tools = yield* mcpToolsForRow(row);
          let tool = tools.find((candidate) => candidate.name === parsed.tool);
          if (!tool) {
            tools = yield* refreshMcpRowTools(row);
            tool = tools.find((candidate) => candidate.name === parsed.tool);
          }
          if (!tool) {
            return `Unknown tool "${parsed.tool}" on ${row.name}. Use apps_find_actions to list available tools.`;
          }
          const kind = classifyAppAction(action, row.slug, tool.annotations);
          if (appAccessFor(row.slug, bot.appAccess) === "read" && kind !== "read") {
            readOnlyBlocked.push(action);
            continue;
          }
          mcpParts.push(
            formatJsonPretty({
              action,
              app: row.name,
              kind,
              description: tool.description ?? "",
              inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
            }),
          );
        } else {
          const slug = appOfAction(action, bot.apps);
          if (
            slug !== undefined &&
            appAccessFor(slug, bot.appAccess) === "read" &&
            actionKind(action, slug) !== "read"
          ) {
            readOnlyBlocked.push(action);
            continue;
          }
          composioActions.push(action);
        }
      }

      if (readOnlyBlocked.length > 0) {
        return `Read-only access blocks details for write/send actions: ${readOnlyBlocked.join(", ")}. Ask the person to switch the app to Read & Write in Bot settings if they want you to make changes.`;
      }

      const sections = [...mcpParts];
      if (composioActions.length > 0) {
        const key = yield* requireKey("apps-tool");
        const session = yield* ensureSession(key);
        const schemas = yield* toolSchemas(key, session);
        const property = arrayProperty(schemas.get(SCHEMAS_TOOL), /tool|slug/i) ?? "tool_slugs";
        sections.push(
          yield* callTool(
            key,
            session,
            SCHEMAS_TOOL,
            { [property]: composioActions },
            REQUEST_TIMEOUT,
          ),
        );
      }
      return shorten(sections.join("\n\n"), MAX_RESULT_CHARS);
    },
    Effect.mapError(asFailure("apps-tool", "The action's details couldn't be read.")),
  );

  const publishRequests = PubSub.publish(requestChanges, undefined).pipe(Effect.asVoid);

  const requestsNow = (): UniversalAppRequestsResult => ({
    requests: [...pending.values()]
      .map((entry) => entry.request)
      .toSorted((a, b) => a.createdAt - b.createdAt),
  });

  /** Waits for the owner's answer. True only when they approve; Stop or an hour's silence is no. */
  const askOwner = Effect.fn("UniversalApps.askOwner")(function* (
    threadId: string,
    bot: BotContext,
    sends: boolean,
    actions: ReadonlyArray<UniversalAppRequestAction>,
  ) {
    const answer = yield* Deferred.make<boolean>();
    const request: UniversalAppRequest = {
      id: `app-request-${NodeCrypto.randomUUID()}`,
      threadId: ThreadId.make(threadId),
      botId: bot.botId,
      botName: bot.name,
      channelId: bot.channelId,
      sends,
      actions: [...actions],
      createdAt: yield* Clock.currentTimeMillis,
    };
    // Shown and taken away as one: a bot stopped at any moment never leaves a card that does nothing.
    return yield* Effect.acquireUseRelease(
      Effect.suspend(() => {
        pending.set(request.id, { request, answer });
        return publishRequests;
      }),
      () =>
        Deferred.await(answer).pipe(
          Effect.timeoutOption(ANSWER_WAIT),
          Effect.map((decided) =>
            Option.isSome(decided) ? (decided.value ? "approved" : "declined") : "unanswered",
          ),
        ),
      () =>
        Effect.suspend(() => {
          pending.delete(request.id);
          return publishRequests;
        }),
    );
  });

  const runActions = Effect.fn("UniversalApps.runActions")(
    function* (threadId: string, input: { readonly actions: ReadonlyArray<AppActionInput> }) {
      const bot = yield* botFor(threadId);
      if (bot.apps.length === 0) return noApps(bot);
      const names = input.actions.map((item) => item.action);
      // Composio's own tools, its remote code tools among them, aren't app actions.
      if (names.some((name) => name.toUpperCase().startsWith("COMPOSIO_"))) {
        return "Composio's own tools can't be run here. Find an app's action with apps_find_actions and run that.";
      }

      const mcpBySlug = yield* mcpRowsBySlug();
      const toolAnnotations: Record<string, AppToolAnnotations | undefined> = {};
      const resolvedMcpCalls = new Map<
        number,
        { readonly row: McpAppRow; readonly toolName: string }
      >();

      for (const [index, item] of input.actions.entries()) {
        const parsed = parseMcpAction(item.action);
        if (!parsed) continue;
        if (!bot.apps.includes(parsed.app)) continue;
        const row = mcpBySlug.get(parsed.app);
        if (!row) {
          return `Nothing was run. Direct MCP app "${parsed.app}" is no longer connected.`;
        }
        let tools = yield* mcpToolsForRow(row);
        let tool = tools.find((candidate) => candidate.name === parsed.tool);
        if (!tool) {
          tools = yield* refreshMcpRowTools(row);
          tool = tools.find((candidate) => candidate.name === parsed.tool);
        }
        if (!tool) {
          return `Nothing was run. Unknown tool "${parsed.tool}" on ${row.name}. Use apps_find_actions to list available tools.`;
        }
        toolAnnotations[item.action] = tool.annotations;
        resolvedMcpCalls.set(index, { row, toolName: tool.name });
      }

      const judged = judgeAppRun(names, bot.apps, bot.permission, {
        appAccess: bot.appAccess,
        toolAnnotations,
      });
      if (judged.verdict.type === "refuse") {
        return `Nothing was run. Not one of your apps' actions: ${judged.verdict.actions.join(", ") || "none given"}. You may use: ${bot.apps.join(", ")}.`;
      }
      if (judged.verdict.type === "deny") {
        const blockedApps = [
          ...new Set(
            judged.verdict.actions
              .map((action) => appOfAction(action, bot.apps))
              .filter((slug): slug is string => slug !== undefined)
              .map((slug) => mcpBySlug.get(slug)?.name ?? appName(slug, knownNames)),
          ),
        ];
        return `Nothing was run. ${blockedApps.join(", ")} ${blockedApps.length === 1 ? "is" : "are"} set to Read-only for ${bot.name}, so ${judged.verdict.actions.join(", ")} cannot run. Ask the person to switch ${blockedApps.length === 1 ? "it" : "them"} to Read & Write in Bot settings if they want you to make changes.`;
      }

      const composioItems = input.actions.filter((_, index) => !resolvedMcpCalls.has(index));
      let composioSession: { readonly key: string; readonly session: SessionInfo } | undefined;
      if (composioItems.length > 0) {
        const key = yield* requireKey("apps-tool");
        const session = yield* ensureSession(key);
        composioSession = { key, session };
      }

      if (judged.verdict.type === "ask") {
        const described = input.actions.map((item, index): UniversalAppRequestAction => {
          const check = judged.checks[index]!;
          const slug = check.app ?? "";
          const displayApp = mcpBySlug.get(slug)?.name ?? appName(slug, knownNames);
          return {
            action: item.action,
            app: slug,
            kind: check.kind,
            label: `${displayApp}: ${actionLabel(item.action, check.app)}`,
            details: shorten(describeArguments(item), MAX_DETAILS_CHARS),
          };
        });
        const answer = yield* askOwner(threadId, bot, judged.verdict.sends, described);
        if (answer === "declined")
          return "The person declined, so nothing was run. Don't try again unless they ask.";
        if (answer === "unanswered") return "Nobody answered within an hour, so nothing was run.";
      }

      const outputs: Array<string> = [];
      if (composioSession && composioItems.length > 0) {
        const schemas = yield* toolSchemas(composioSession.key, composioSession.session).pipe(
          Effect.orElseSucceed(() => new Map<string, unknown>()),
        );
        const accountKey = accountProperty(schemas.get(RUN_TOOL)) ?? "account";
        const tools = composioItems.map((item) => ({
          tool_slug: item.action,
          arguments: item.arguments ?? {},
          ...(item.account ? { [accountKey]: item.account } : {}),
        }));
        outputs.push(
          yield* callTool(
            composioSession.key,
            composioSession.session,
            RUN_TOOL,
            { tools, sync_response_to_workbench: false },
            RUN_TIMEOUT,
          ),
        );
      }

      for (const [index, resolved] of resolvedMcpCalls.entries()) {
        const item = input.actions[index]!;
        const endpoint = yield* loadMcpEndpoint(resolved.row);
        const result = yield* mcpAppClient
          .callTool(endpoint, resolved.toolName, item.arguments ?? {})
          .pipe(
            Effect.mapError(
              asFailure("apps-tool", `${resolved.row.name} couldn't run ${resolved.toolName}.`),
            ),
          );
        const textParts = (result.content ?? []).flatMap((part) =>
          typeof part.text === "string" ? [part.text] : [],
        );
        const rawText =
          textParts.length > 0
            ? textParts.join("\n")
            : result.structuredContent !== undefined
              ? formatJsonPretty(result.structuredContent)
              : "";
        const safeText = shorten(redactSecret(rawText, endpoint.token), MAX_RESULT_CHARS);
        outputs.push(result.isError ? `The app reported a problem:\n${safeText}` : safeText);
      }

      return shorten(outputs.join("\n\n"), MAX_RESULT_CHARS);
    },
    Effect.mapError(asFailure("apps-tool", "The app's actions couldn't be run.")),
  );

  const decide = Effect.fn("UniversalApps.decide")(
    function* (raw: UniversalAppDecisionInput) {
      const input = yield* decodeDecisionInput(raw).pipe(
        Effect.mapError(() => failure("invalid-data", "apps-decide", "That answer isn't valid.")),
      );
      const entry = pending.get(input.id);
      if (!entry) {
        return yield* failure(
          "not-found",
          "apps-decide",
          "This request has already been answered, or the bot stopped waiting.",
        );
      }
      yield* Deferred.succeed(entry.answer, input.approve);
    },
    Effect.mapError(asFailure("apps-decide", "Your answer couldn't be given. Try again.")),
  );

  const requests = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before reading, so a request made while reading isn't missed.
        const subscription = yield* PubSub.subscribe(requestChanges);
        return Stream.concat(
          Stream.fromEffect(Effect.sync(requestsNow)),
          Stream.fromSubscription(subscription).pipe(
            Stream.mapEffect(() => Effect.sync(requestsNow)),
          ),
        );
      }),
    );

  // Each bot's private browser: its threads' tabs open in a profile named after the bot.
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      setThreadProfileResolver((threadId) =>
        threads.getThreadShell(ThreadId.make(threadId)).pipe(
          Effect.map((shell) => {
            const botId = botIdOfProject(shell?.projectId);
            return botId && isBotId(botId) ? botId : undefined;
          }),
          Effect.orElseSucceed(() => undefined),
        ),
      ),
    ),
    () => Effect.sync(() => setThreadProfileResolver(undefined)),
  );

  return UniversalApps.of({
    status,
    setKey,
    removeKey,
    catalog,
    connect,
    disconnect,
    addMcpApp,
    testMcpApp,
    removeMcpApp,
    decide,
    requests,
    findActions,
    actionDetails,
    runActions,
  });
});

export const layer = Layer.effect(UniversalApps, make);

/** With the real HTTP client, for the server. */
export const layerLive = layer.pipe(Layer.provide(FetchHttpClient.layer));

// Exposed for tests.
export const internals = { resolveOrigin, trustedUrl, composioMessage, actionKind };
