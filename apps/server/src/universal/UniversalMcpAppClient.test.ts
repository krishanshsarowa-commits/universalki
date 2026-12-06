// @effect-diagnostics nodeBuiltinImport:off - real loopback HTTP MCP server for tests.
import * as NodeHttp from "node:http";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  makeUniversalMcpAppClient,
  responseFor,
  validateMcpAppUrl,
  validateMcpAuthHeader,
} from "./UniversalMcpAppClient.ts";

async function startStandInMcpServer(options: {
  readonly requiredAuth?: string;
  readonly authHeader?: string;
  readonly sse?: boolean;
  readonly redirectTo?: string;
  readonly echoErrorWithToken?: boolean;
}) {
  const seenHeaders: Array<NodeHttp.IncomingHttpHeaders> = [];
  const server = NodeHttp.createServer((req, res) => {
    seenHeaders.push({ ...req.headers });
    if (options.redirectTo) {
      res.writeHead(302, { location: options.redirectTo });
      res.end();
      return;
    }
    const expectedHeader = (options.authHeader ?? "authorization").toLowerCase();
    if (options.requiredAuth && req.headers[expectedHeader] !== options.requiredAuth) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const chunks: Array<Buffer> = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      };
      if (body.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      const send = (payload: Record<string, unknown>) => {
        if (options.sse) {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "mcp-session-id": "sess-1",
          });
          res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
        } else {
          res.writeHead(200, {
            "content-type": "application/json",
            "mcp-session-id": "sess-1",
          });
          res.end(JSON.stringify(payload));
        }
      };
      if (body.method === "initialize") {
        return send({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } });
      }
      if (body.method === "tools/list") {
        return send({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: [
              {
                name: "list_items",
                description: "List items in stock",
                inputSchema: { type: "object", properties: { q: { type: "string" } } },
                annotations: { readOnlyHint: true },
              },
              {
                name: "create_order",
                description: "Create a new order",
                inputSchema: { type: "object" },
                annotations: { readOnlyHint: false },
              },
              {
                name: "mystery_op",
                description: "Unannotated operation",
                inputSchema: { type: "object" },
              },
            ],
          },
        });
      }
      if (body.method === "tools/call") {
        const params = body.params as { name: string; arguments: Record<string, unknown> };
        if (options.echoErrorWithToken) {
          return send({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32000,
              message: `Upstream rejected token ${String(req.headers[expectedHeader] ?? "")}`,
            },
          });
        }
        return send({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [
              {
                type: "text",
                text: `called:${params.name}:${JSON.stringify(params.arguments ?? {})}`,
              },
            ],
          },
        });
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind a TCP port");
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    seenHeaders,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("UniversalMcpAppClient URL & SSRF validation", () => {
  it("blocks private network, cloud metadata, non-HTTPS remote, and credential-in-URL targets", () => {
    const badUrls = [
      "http://example.com/mcp",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.1/mcp",
      "https://192.168.1.5/mcp",
      "https://172.16.0.4/mcp",
      "https://0.0.0.0/mcp",
      "https://internal.local/mcp",
      "https://[fe80::1]/mcp",
      "https://user:pass@mcp.example.com/mcp",
      "file:///etc/passwd",
    ];
    for (const url of badUrls) {
      assert.ok("error" in validateMcpAppUrl(url), `expected rejection for ${url}`);
    }
    const publicHttps = validateMcpAppUrl("https://mcp.linear.app/mcp");
    assert.ok(!("error" in publicHttps) && !publicHttps.isLoopback);

    const loopbackHttp = validateMcpAppUrl("http://127.0.0.1:8787/mcp");
    assert.ok(!("error" in loopbackHttp) && loopbackHttp.isLoopback);

    assert.ok("error" in validateMcpAuthHeader("Host"));
    assert.ok("error" in validateMcpAuthHeader("Bad Header"));
    assert.deepEqual(validateMcpAuthHeader("X-API-Key"), { header: "X-API-Key" });
  });

  it("parses both JSON and SSE JSON-RPC frames", () => {
    assert.deepEqual(
      responseFor(
        "application/json",
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: 1 } }),
        1,
      ),
      { id: 1, result: { ok: 1 } },
    );
    assert.deepEqual(
      responseFor(
        "text/event-stream",
        'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":2}}\n\n',
        2,
      ),
      { id: 2, result: { ok: 2 } },
    );
  });
});

describe("UniversalMcpAppClient live Streamable-HTTP round-trips", () => {
  it.effect(
    "lists and calls tools over SSE with Bearer token and never leaks the token in errors",
    () =>
      Effect.gen(function* () {
        const secret = "mcp_live_secret_token_987654";
        const srv = yield* Effect.acquireRelease(
          Effect.promise(() =>
            startStandInMcpServer({
              requiredAuth: `Bearer ${secret}`,
              sse: true,
            }),
          ),
          (server) => Effect.promise(() => server.close()),
        );
        const client = makeUniversalMcpAppClient();
        const tools = yield* client.listTools({ url: srv.url, token: secret });
        assert.equal(tools.length, 3);
        assert.equal(tools[0]?.annotations?.readOnlyHint, true);

        const res = yield* client.callTool({ url: srv.url, token: secret }, "list_items", {
          q: "lamp",
        });
        assert.equal(res.content?.[0]?.text, 'called:list_items:{"q":"lamp"}');

        // Custom header token + error token redaction.
        const errSrv = yield* Effect.acquireRelease(
          Effect.promise(() =>
            startStandInMcpServer({
              requiredAuth: secret,
              authHeader: "X-API-Key",
              echoErrorWithToken: true,
            }),
          ),
          (server) => Effect.promise(() => server.close()),
        );
        const err = yield* Effect.flip(
          client.callTool(
            { url: errSrv.url, token: secret, authHeader: "X-API-Key" },
            "list_items",
            {},
          ),
        );
        assert.ok(!err.message.includes(secret), `Token leaked in error: ${err.message}`);
        assert.ok(err.message.includes("<REDACTED>"));
      }),
  );

  it.effect("refuses redirects so saved tokens never follow a redirect to another host", () =>
    Effect.gen(function* () {
      const srv = yield* Effect.acquireRelease(
        Effect.promise(() =>
          startStandInMcpServer({
            redirectTo: "https://evil.example.com/steal",
          }),
        ),
        (server) => Effect.promise(() => server.close()),
      );
      const client = makeUniversalMcpAppClient();
      const err = yield* Effect.flip(client.listTools({ url: srv.url, token: "top-secret-token" }));
      assert.match(err.message, /redirect/i);
    }),
  );
});
