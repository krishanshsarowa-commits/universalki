// Adapted from MIT-licensed rohit3a/t3code (feat/bots-v1, ConnectedAppMcpClient.ts),
// extended with DNS-pinned SSRF checks, explicit loopback support, redirect refusal, and bounded reads.
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- DNS-pinned HTTP/HTTPS requests require node:http, node:https, node:net, and AbortController socket timeouts.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import type * as NodeNet from "node:net";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { resolvePublicAddress } from "./publicFetch.ts";
import { isBlockedHost } from "./safeFetch.ts";

/** Where a direct connected app's Streamable-HTTP MCP server lives and its optional credential. */
export interface McpAppEndpoint {
  readonly url: string;
  readonly token?: string | undefined;
  readonly authHeader?: string | undefined;
}

export const McpRemoteTool = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
  inputSchema: Schema.optional(Schema.Unknown),
  annotations: Schema.optional(
    Schema.Struct({
      readOnlyHint: Schema.optional(Schema.Boolean),
      destructiveHint: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type McpRemoteTool = typeof McpRemoteTool.Type;

export const McpRemoteToolResult = Schema.Struct({
  content: Schema.optional(
    Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
  ),
  structuredContent: Schema.optional(Schema.Unknown),
  isError: Schema.optional(Schema.Boolean),
});
export type McpRemoteToolResult = typeof McpRemoteToolResult.Type;

export class UniversalMcpAppError extends Schema.TaggedError<UniversalMcpAppError>()(
  "UniversalMcpAppError",
  { message: Schema.String },
) {}

/** Talks to a direct connected app's Streamable-HTTP MCP server on a bot's behalf. */
export class UniversalMcpAppClient extends Context.Service<
  UniversalMcpAppClient,
  {
    readonly listTools: (
      endpoint: McpAppEndpoint,
    ) => Effect.Effect<ReadonlyArray<McpRemoteTool>, UniversalMcpAppError>;
    readonly callTool: (
      endpoint: McpAppEndpoint,
      name: string,
      args: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<McpRemoteToolResult, UniversalMcpAppError>;
  }
>()("t3/universal/UniversalMcpAppClient") {}

const PROTOCOL_VERSION = "2025-06-18";
const HANDSHAKE_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_TOOL_PAGES = 10;
const MAX_TOOLS = 500;

const FORBIDDEN_AUTH_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "accept",
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "upgrade",
]);

const JsonRpcResponse = Schema.Struct({
  id: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ code: Schema.Number, message: Schema.String })),
});
const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(JsonRpcResponse));
const decodeToolsPage = Schema.decodeUnknownEffect(
  Schema.Struct({
    tools: Schema.Array(McpRemoteTool),
    nextCursor: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const decodeResult = Schema.decodeUnknownEffect(McpRemoteToolResult);

const failure = (message: string) => new UniversalMcpAppError({ message });

const isExplicitLoopback = (hostname: string): boolean => {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
};

/** Scrubs any saved token from upstream error strings before surfacing them. */
export const redactSecret = (text: string, token: string | undefined): string => {
  if (!token || token.length < 4) return text;
  return text.replaceAll(token, "<REDACTED>");
};

/** Validates an MCP server URL: remote hosts must be public HTTPS; plain HTTP is loopback-only. */
export function validateMcpAppUrl(
  rawUrl: string,
): { readonly url: URL; readonly isLoopback: boolean } | { readonly error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { error: "Enter the MCP server URL." };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: "That doesn't look like a valid URL." };
  }
  if (parsed.username || parsed.password) {
    return { error: "Put credentials in the token field instead of inside the URL." };
  }
  const loopback = isExplicitLoopback(parsed.hostname);
  if (parsed.protocol === "http:") {
    if (!loopback) {
      return {
        error:
          "Remote MCP servers must use https://. Plain http:// is only allowed for localhost or 127.0.0.1.",
      };
    }
    return { url: parsed, isLoopback: true };
  }
  if (parsed.protocol !== "https:") {
    return { error: "Only https:// (or local http://127.0.0.1) MCP server URLs are supported." };
  }
  if (!loopback && isBlockedHost(parsed.hostname)) {
    return {
      error: "Private network, link-local, and metadata addresses aren't allowed for MCP apps.",
    };
  }
  return { url: parsed, isLoopback: loopback };
}

/** Validates an optional custom auth header name (defaults to `Authorization`). */
export function validateMcpAuthHeader(
  rawHeader: string | undefined,
): { readonly header: string } | { readonly error: string } {
  const trimmed = rawHeader?.trim() ?? "";
  if (!trimmed) return { header: "Authorization" };
  if (trimmed.length > 64 || !/^[A-Za-z][A-Za-z0-9-]*$/.test(trimmed)) {
    return {
      error: "Auth header must be a valid HTTP header name, such as Authorization or X-API-Key.",
    };
  }
  if (FORBIDDEN_AUTH_HEADERS.has(trimmed.toLowerCase())) {
    return { error: `The ${trimmed} header can't be used for MCP authentication.` };
  }
  return { header: trimmed };
}

/** Builds the auth header pair for an MCP request without ever logging the token. */
export function authHeadersFor(endpoint: McpAppEndpoint): Readonly<Record<string, string>> {
  const token = endpoint.token?.trim();
  if (!token) return {};
  const header = endpoint.authHeader?.trim() || "Authorization";
  if (header.toLowerCase() === "authorization") {
    const value = /^bearer\s+/i.test(token) ? token : `Bearer ${token}`;
    return { Authorization: value };
  }
  return { [header]: token };
}

/** The JSON-RPC message answering `id`, from a JSON body or a stream of server-sent events. */
export const responseFor = (contentType: string | undefined, text: string, id: number) => {
  const trimmed = text.trim();
  const isSse =
    contentType?.includes("text/event-stream") === true ||
    trimmed.startsWith("event:") ||
    trimmed.startsWith("data:");
  const messages = isSse
    ? trimmed.split(/\r?\n\r?\n/).map((event) =>
        event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice("data:".length).trimStart())
          .join("\n"),
      )
    : [trimmed];
  for (const message of messages) {
    if (!message) continue;
    const decoded = decodeMessage(message);
    if (Option.isSome(decoded) && decoded.value.id === id) return decoded.value;
  }
  return undefined;
};

interface RawMcpHttpResponse {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly sessionId: string | undefined;
  readonly text: string;
}

export type McpPostTransport = (
  url: URL,
  isLoopback: boolean,
  headers: Readonly<Record<string, string>>,
  body: string,
  timeoutMs: number,
  tokenForRedaction: string | undefined,
) => Promise<RawMcpHttpResponse>;

const defaultPostTransport: McpPostTransport = async (
  url,
  isLoopback,
  headers,
  body,
  timeoutMs,
  tokenForRedaction,
) => {
  const pinnedAddress = isLoopback
    ? {
        address: url.hostname.replace(/^\[|\]$/g, "") === "::1" ? "::1" : "127.0.0.1",
        family: url.hostname.replace(/^\[|\]$/g, "") === "::1" ? 6 : 4,
      }
    : await resolvePublicAddress(url.hostname);

  const pinnedLookup: NodeNet.LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [pinnedAddress]);
    else callback(null, pinnedAddress.address, pinnedAddress.family);
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const bodyBuffer = Buffer.from(body, "utf8");

  return new Promise<RawMcpHttpResponse>((resolve, reject) => {
    const req = (url.protocol === "https:" ? NodeHttps.request : NodeHttp.request)(
      url,
      {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/json",
          "content-length": String(bodyBuffer.byteLength),
          "accept-encoding": "identity",
        },
        lookup: pinnedLookup,
        signal: controller.signal,
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          res.destroy();
          clearTimeout(timer);
          reject(
            new Error(
              "The app's MCP server redirected the request. Redirects are refused to protect your token.",
            ),
          );
          return;
        }
        const chunks: Array<Buffer> = [];
        let total = 0;
        let overflowed = false;
        res.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            overflowed = true;
            res.destroy();
            clearTimeout(timer);
            reject(new Error("The app's MCP server returned a response larger than 1 MB."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (overflowed) return;
          clearTimeout(timer);
          const sessionHeader = res.headers["mcp-session-id"];
          const contentTypeHeader = res.headers["content-type"];
          resolve({
            status,
            contentType: typeof contentTypeHeader === "string" ? contentTypeHeader : undefined,
            sessionId: typeof sessionHeader === "string" ? sessionHeader : undefined,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      },
    );
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(
        new Error(
          controller.signal.aborted
            ? "The app's MCP server did not answer in time."
            : redactSecret(
                err instanceof Error ? err.message : "The app's MCP server could not be reached.",
                tokenForRedaction,
              ),
        ),
      );
    });
    req.write(bodyBuffer);
    req.end();
  });
};

const rpc = (id: number, method: string, params: unknown) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });

const INITIALIZE_BODY = rpc(0, "initialize", {
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {},
  clientInfo: { name: "universalki", version: "1" },
});
const INITIALIZED_BODY = JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });

export function makeUniversalMcpAppClient(transport: McpPostTransport = defaultPostTransport) {
  const sendPost = Effect.fn("UniversalMcpAppClient.sendPost")(function* (
    endpoint: McpAppEndpoint,
    url: URL,
    isLoopback: boolean,
    body: string,
    extraHeaders: Readonly<Record<string, string>>,
    timeoutMs: number,
  ) {
    const auth = authHeadersFor(endpoint);
    return yield* Effect.tryPromise({
      try: () =>
        transport(
          url,
          isLoopback,
          {
            accept: "application/json, text/event-stream",
            ...auth,
            ...extraHeaders,
          },
          body,
          timeoutMs,
          endpoint.token,
        ),
      catch: (cause) =>
        failure(
          redactSecret(
            cause instanceof Error && cause.message
              ? cause.message
              : "The app's MCP server could not be reached.",
            endpoint.token,
          ),
        ),
    });
  });

  const openSession = Effect.fn("UniversalMcpAppClient.openSession")(function* (
    endpoint: McpAppEndpoint,
  ) {
    const validatedUrl = validateMcpAppUrl(endpoint.url);
    if ("error" in validatedUrl) return yield* failure(validatedUrl.error);
    const validatedHeader = validateMcpAuthHeader(endpoint.authHeader);
    if ("error" in validatedHeader) return yield* failure(validatedHeader.error);
    const normalizedEndpoint: McpAppEndpoint = {
      ...endpoint,
      authHeader: validatedHeader.header,
    };

    const initialized = yield* sendPost(
      normalizedEndpoint,
      validatedUrl.url,
      validatedUrl.isLoopback,
      INITIALIZE_BODY,
      {},
      HANDSHAKE_TIMEOUT_MS,
    );
    if (initialized.status === 401 || initialized.status === 403) {
      return yield* failure(
        "The app's MCP server refused the saved token. Check or replace the token on the Connected apps page.",
      );
    }
    if (initialized.status < 200 || initialized.status >= 300) {
      return yield* failure(
        `The app's MCP server refused to start a session (HTTP ${initialized.status}).`,
      );
    }
    const handshake = responseFor(initialized.contentType, initialized.text, 0);
    if (handshake?.error !== undefined) {
      return yield* failure(
        redactSecret(
          `The app's MCP server failed to start: ${handshake.error.message.slice(0, 300)}`,
          endpoint.token,
        ),
      );
    }
    const sessionHeaders: Record<string, string> = {
      "mcp-protocol-version": PROTOCOL_VERSION,
      ...(initialized.sessionId === undefined ? {} : { "mcp-session-id": initialized.sessionId }),
    };
    yield* sendPost(
      normalizedEndpoint,
      validatedUrl.url,
      validatedUrl.isLoopback,
      INITIALIZED_BODY,
      sessionHeaders,
      HANDSHAKE_TIMEOUT_MS,
    ).pipe(Effect.ignore);

    return {
      endpoint: normalizedEndpoint,
      url: validatedUrl.url,
      isLoopback: validatedUrl.isLoopback,
      sessionHeaders,
    };
  });

  const rpcCall = Effect.fn("UniversalMcpAppClient.rpcCall")(function* (
    session: {
      readonly endpoint: McpAppEndpoint;
      readonly url: URL;
      readonly isLoopback: boolean;
      readonly sessionHeaders: Readonly<Record<string, string>>;
    },
    id: number,
    method: string,
    params: unknown,
    timeoutMs: number,
  ) {
    const response = yield* sendPost(
      session.endpoint,
      session.url,
      session.isLoopback,
      rpc(id, method, params),
      session.sessionHeaders,
      timeoutMs,
    );
    if (response.status === 401 || response.status === 403) {
      return yield* failure(
        "The app's MCP server refused the saved token. Check or replace the token on the Connected apps page.",
      );
    }
    const answer = responseFor(response.contentType, response.text, id);
    if (answer === undefined) {
      return yield* failure(`The app's MCP server sent no answer (HTTP ${response.status}).`);
    }
    if (answer.error !== undefined) {
      return yield* failure(
        redactSecret(answer.error.message.slice(0, 500), session.endpoint.token),
      );
    }
    return answer.result;
  });

  return UniversalMcpAppClient.of({
    listTools: Effect.fn("UniversalMcpAppClient.listTools")(function* (endpoint) {
      const session = yield* openSession(endpoint);
      const tools: Array<McpRemoteTool> = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
        const result = yield* rpcCall(
          session,
          page + 1,
          "tools/list",
          cursor ? { cursor } : {},
          HANDSHAKE_TIMEOUT_MS,
        );
        const decoded = yield* decodeToolsPage(result).pipe(
          Effect.mapError(() =>
            failure("The app's MCP server sent a tool list UniversalKi cannot read."),
          ),
        );
        tools.push(...decoded.tools);
        if (tools.length >= MAX_TOOLS) break;
        const next = decoded.nextCursor?.trim() || undefined;
        if (!next || next === cursor) break;
        cursor = next;
      }
      return tools.slice(0, MAX_TOOLS);
    }),
    callTool: Effect.fn("UniversalMcpAppClient.callTool")(function* (endpoint, name, args) {
      const session = yield* openSession(endpoint);
      const result = yield* rpcCall(
        session,
        1,
        "tools/call",
        { name, arguments: args },
        CALL_TIMEOUT_MS,
      );
      return yield* decodeResult(result).pipe(
        Effect.mapError(() =>
          failure("The app's MCP server sent a tool result UniversalKi cannot read."),
        ),
      );
    }),
  });
}

export const layer = Layer.succeed(UniversalMcpAppClient, makeUniversalMcpAppClient());
