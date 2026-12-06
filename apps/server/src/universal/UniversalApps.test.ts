import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { INCOGNITO_BROWSER_PROFILE_ID, ProjectId, ThreadId } from "@t3tools/contracts";
import { botProjectId, channelThreadId } from "@t3tools/shared/universal/chatWorkspace";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { forcedProfileFor } from "../preview/PreviewProfilePolicy.ts";
import * as UniversalApps from "./UniversalApps.ts";
import {
  UniversalMcpAppClient,
  type McpAppEndpoint,
  type McpRemoteTool,
} from "./UniversalMcpAppClient.ts";
import * as UniversalStore from "./UniversalStore.ts";

const KEY = "ak_test_project_key_123";
const nova = `bot-${"a".repeat(32)}`;
const orbit = `bot-${"b".repeat(32)}`;
const novaThread = "universal-bot:nova-main";
const orbitThread = "universal-bot:orbit-main";
const buildThread = "build-thread";
const MCP_URL = "https://mcp.composio.dev/session/s-1";

interface FakeAccount {
  id: string;
  status: string;
  alias: string | null;
  toolkit: string;
}

/** A stand-in for Composio's API and its session's MCP endpoint. Records every call. */
function makeComposio(options: { readonly sse?: boolean; readonly linkUrl?: string } = {}) {
  const calls: Array<{ method: string; url: string; key: string | undefined; body: unknown }> = [];
  const executed: Array<unknown> = [];
  const accounts: Array<FakeAccount> = [
    { id: "ca_work", status: "ACTIVE", alias: "work", toolkit: "gmail" },
    { id: "ca_slack", status: "ACTIVE", alias: null, toolkit: "slack" },
    { id: "ca_other_user", status: "ACTIVE", alias: null, toolkit: "github" },
  ];
  let sessions = 0;
  const json = (
    request: Parameters<Parameters<typeof HttpClient.make>[0]>[0],
    body: unknown,
    status = 200,
    headers: Record<string, string> = {},
  ) =>
    HttpClientResponse.fromWeb(
      request,
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", ...headers },
      }),
    );
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const text =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      const body: unknown = text ? JSON.parse(text) : undefined;
      const key = request.headers["x-api-key"];
      calls.push({ method: request.method, url: request.url, key, body });
      if (key !== KEY && !(url.pathname.startsWith("/api") && key === "ak_test_other_key_456")) {
        return json(request, { error: { message: "Invalid API key" } }, 401);
      }
      const path = url.pathname;
      if (request.method === "POST" && path === "/api/v3.1/tool_router/session") {
        sessions += 1;
        const user = (body as { user_id: string }).user_id;
        return json(request, {
          session_id: `s-${sessions}`,
          mcp: { type: "http", url: MCP_URL },
          config: { user_id: user, multi_account: { enable: true } },
        });
      }
      if (request.method === "GET" && path.startsWith("/api/v3.1/tool_router/session/")) {
        return json(request, {
          session_id: path.split("/").at(-1),
          mcp: { type: "http", url: MCP_URL },
          config: { multi_account: { enable: true } },
        });
      }
      if (request.method === "GET" && path === "/api/v3.1/connected_accounts") {
        const wanted = url.searchParams.get("toolkit_slugs")?.split(",");
        return json(request, {
          items: accounts
            // Composio keeps each user's accounts apart; this one belongs to someone else.
            .filter((account) => account.id !== "ca_other_user")
            .filter((account) => !wanted || wanted.includes(account.toolkit))
            .map((account) => ({ ...account, toolkit: { slug: account.toolkit } })),
          next_cursor: null,
        });
      }
      if (request.method === "DELETE" && path.startsWith("/api/v3.1/connected_accounts/")) {
        const id = decodeURIComponent(path.split("/").at(-1)!);
        const index = accounts.findIndex((account) => account.id === id);
        if (index >= 0) accounts.splice(index, 1);
        return json(request, { success: true });
      }
      if (request.method === "POST" && path.endsWith("/link")) {
        return json(request, {
          redirect_url: options.linkUrl ?? "https://connect.composio.dev/link/abc",
        });
      }
      if (request.method === "GET" && path === "/api/v3/toolkits") {
        return json(request, {
          items: [
            { slug: "gmail", name: "Gmail", meta: { description: "Email from Google" } },
            { slug: "googlecalendar", name: "Google Calendar", meta: { description: "Events" } },
            { slug: "slack", name: "Slack", meta: { description: "Team chat" } },
          ],
          next_cursor: null,
        });
      }
      if (request.url === MCP_URL) {
        const message = body as { id?: number; method: string; params?: Record<string, unknown> };
        const answer = (result: unknown) => {
          const frame = { jsonrpc: "2.0", id: message.id, result };
          return options.sse
            ? HttpClientResponse.fromWeb(
                request,
                new Response(`event: message\ndata: ${JSON.stringify(frame)}\n\n`, {
                  status: 200,
                  headers: { "content-type": "text/event-stream", "mcp-session-id": "m-1" },
                }),
              )
            : json(request, frame, 200, { "mcp-session-id": "m-1" });
        };
        if (message.method === "initialize") return answer({ protocolVersion: "2025-06-18" });
        if (message.method === "notifications/initialized") {
          return HttpClientResponse.fromWeb(request, new Response(null, { status: 202 }));
        }
        if (message.method === "tools/list") {
          return answer({
            tools: [
              { name: "COMPOSIO_SEARCH_TOOLS", inputSchema: { type: "object" } },
              {
                name: "COMPOSIO_GET_TOOL_SCHEMAS",
                inputSchema: {
                  type: "object",
                  properties: { tool_slugs: { type: "array", items: { type: "string" } } },
                },
              },
              {
                name: "COMPOSIO_MULTI_EXECUTE_TOOL",
                inputSchema: {
                  type: "object",
                  properties: {
                    tools: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          tool_slug: { type: "string" },
                          arguments: { type: "object" },
                          account: { type: "string" },
                        },
                      },
                    },
                  },
                },
              },
            ],
          });
        }
        if (message.method === "tools/call") {
          const params = message.params as { name: string; arguments: unknown };
          if (params.name === "COMPOSIO_MULTI_EXECUTE_TOOL") executed.push(params.arguments);
          return answer({
            content: [
              { type: "text", text: `${params.name} ran with ${JSON.stringify(params.arguments)}` },
            ],
          });
        }
      }
      return json(request, { error: { message: `No route for ${request.method} ${path}` } }, 404);
    }),
  );
  return { client, calls, executed, accounts, sessionCount: () => sessions };
}

function makeSecrets() {
  const saved = new Map<string, Uint8Array>();
  const layer = Layer.mock(ServerSecretStore.ServerSecretStore)({
    get: (name) => Effect.sync(() => Option.fromNullishOr(saved.get(name))),
    set: (name, value) =>
      Effect.sync(() => {
        saved.set(name, value);
      }),
    remove: (name) =>
      Effect.sync(() => {
        saved.delete(name);
      }),
  });
  return { saved, layer };
}

const threadsLayer = Layer.mock(ThreadManagement.ThreadManagementService)({
  getThreadShell: (threadId) =>
    Effect.succeed(
      (threadId === buildThread
        ? { id: threadId, projectId: ProjectId.make("project-build") }
        : {
            id: threadId,
            projectId: ProjectId.make(
              botProjectId(
                String(threadId).startsWith("universal-bot:orbit") ||
                  String(threadId).endsWith(orbit)
                  ? orbit
                  : nova,
              ),
            ),
          }) as never,
    ),
});

const base = UniversalStore.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

const addBot = (id: string, data: Record<string, unknown>) =>
  Effect.flatMap(UniversalStore.UniversalStore, (store) =>
    store.save({
      kind: "bot",
      id,
      threadId: null,
      title: id === nova ? "Nova" : "Orbit",
      data: { permission: "full-access", ...data },
      createdAt: 1,
      updatedAt: 1,
    }),
  );

const withApps = <A, E>(
  composio: ReturnType<typeof makeComposio>,
  secrets: ReturnType<typeof makeSecrets>,
  effect: Effect.Effect<A, E, UniversalApps.UniversalApps | UniversalStore.UniversalStore>,
  mcpClientLayer?: Layer.Layer<UniversalMcpAppClient>,
) =>
  Effect.gen(function* () {
    yield* addBot(nova, { apps: ["gmail", "slack", "../etc"] });
    yield* addBot(orbit, { apps: [], permission: "approval-required" });
    const baseAppLayer = UniversalApps.layer.pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, composio.client)),
      Layer.provide(secrets.layer),
      Layer.provide(threadsLayer),
    );
    const appLayer = mcpClientLayer
      ? baseAppLayer.pipe(Layer.provide(mcpClientLayer))
      : baseAppLayer;
    return yield* effect.pipe(Effect.provide(appLayer));
  }).pipe(Effect.provide(base));

const service = UniversalApps.UniversalApps;

const withKey = Effect.flatMap(service, (apps) => apps.setKey({ key: KEY }));

/** Waits until a request is waiting for an answer. */
const nextRequest = Effect.flatMap(service, (apps) =>
  apps.requests().pipe(
    Stream.map((result) => result.requests[0]),
    Stream.filter((request) => request !== undefined),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  ),
);

describe("the Composio key", () => {
  it.effect("is off until a key is saved", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        assert.deepEqual(yield* apps.status(), {
          configured: false,
          apps: [],
          mcpApps: [],
          problem: null,
        });
        assert.equal(composio.calls.length, 0);
      }),
    );
  });

  it.effect("refuses something that isn't a project key, before calling Composio", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        const failure = yield* apps.setKey({ key: "sk-not-composio" }).pipe(Effect.flip);
        assert.include(failure.message, "start with ak_");
        assert.equal(composio.calls.length, 0);
      }),
    );
  });

  it.effect(
    "is checked with Composio, saved in the secret store, and never sent anywhere else",
    () => {
      const composio = makeComposio();
      const secrets = makeSecrets();
      return withApps(
        composio,
        secrets,
        Effect.gen(function* () {
          const status = yield* withKey;
          assert.isTrue(status.configured);
          assert.equal(new TextDecoder().decode(secrets.saved.get("universal-composio-key")), KEY);
          assert.deepEqual(
            status.apps.map((app) => [
              app.slug,
              app.name,
              app.accounts.map((account) => account.label),
            ]),
            [
              ["gmail", "Gmail", ["work"]],
              ["slack", "Slack", [null]],
            ],
          );
          assert.notInclude(JSON.stringify(status), KEY);
          // Only Composio's own addresses received it.
          for (const call of composio.calls) {
            assert.isTrue(
              new URL(call.url).hostname.endsWith("composio.dev"),
              `${call.url} got the key`,
            );
          }
        }),
      );
    },
  );

  it.effect("says when Composio refuses the key, without repeating it", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        const failure = yield* apps.setKey({ key: "ak_wrong_key_789" }).pipe(Effect.flip);
        assert.include(failure.message, "Composio refused your project key");
        assert.notInclude(failure.message, "ak_wrong_key_789");
        assert.isFalse((yield* apps.status()).configured);
      }),
    );
  });

  it.effect("keeps the same Composio user when the session is made again", () => {
    const composio = makeComposio();
    const secrets = makeSecrets();
    return withApps(
      composio,
      secrets,
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const users = () =>
          composio.calls
            .filter((call) => call.method === "POST" && call.url.endsWith("/tool_router/session"))
            .map((call) => (call.body as { user_id: string }).user_id);
        yield* apps.setKey({ key: KEY });
        const [first, second] = users();
        assert.match(first!, /^universalki_/);
        assert.equal(second, first);
      }),
    );
  });

  it.effect("can be removed, which turns connected apps off", () => {
    const composio = makeComposio();
    const secrets = makeSecrets();
    return withApps(
      composio,
      secrets,
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const status = yield* apps.removeKey();
        assert.isFalse(status.configured);
        assert.isFalse(secrets.saved.has("universal-composio-key"));
      }),
    );
  });
});

describe("connecting and disconnecting", () => {
  it.effect("searches Composio's list of apps", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const found = yield* apps.catalog({ search: "google" });
        assert.deepEqual(
          found.apps.map((app) => app.slug),
          ["gmail", "googlecalendar"],
        );
      }),
    );
  });

  it.effect("asks for a label for a second account, and refuses one already in use", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const unlabelled = yield* apps.connect({ app: "gmail" }).pipe(Effect.flip);
        assert.include(unlabelled.message, "Give the new one a label");
        const taken = yield* apps.connect({ app: "gmail", label: "Work" }).pipe(Effect.flip);
        assert.include(taken.message, "already connected");
        const link = yield* apps.connect({ app: "gmail", label: "personal" });
        assert.equal(link.url, "https://connect.composio.dev/link/abc");
        const linked = composio.calls.find((call) => call.url.endsWith("/link"));
        assert.deepEqual(linked?.body, { toolkit: "gmail", alias: "personal" });
      }),
    );
  });

  it.effect("won't open a sign-in address that isn't a web page", () => {
    const composio = makeComposio({ linkUrl: "file:///etc/passwd" });
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const failure = yield* apps.connect({ app: "github" }).pipe(Effect.flip);
        assert.include(failure.message, "won't open");
      }),
    );
  });

  it.effect("disconnects only an account of this installation", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const foreign = yield* apps
          .disconnect({ app: "github", accountId: "ca_other_user" })
          .pipe(Effect.flip);
        assert.equal(foreign.category, "not-found");
        const status = yield* apps.disconnect({ app: "slack", accountId: "ca_slack" });
        assert.deepEqual(
          status.apps.map((app) => app.slug),
          ["gmail"],
        );
        assert.isTrue(
          composio.calls.some(
            (call) =>
              call.method === "DELETE" && call.url.includes("ca_slack?revoke_on_delete=true"),
          ),
        );
      }),
    );
  });
});

describe("a bot using its apps", () => {
  it.effect("is only for bots", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const failure = yield* apps
          .runActions(buildThread, { actions: [{ action: "GMAIL_FETCH_EMAILS" }] })
          .pipe(Effect.flip);
        assert.equal(failure.category, "forbidden");
      }),
    );
  });

  it.effect("tells a bot with no apps switched on how to get some", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const said = yield* apps.findActions(orbitThread, { task: "read my email" });
        assert.include(said, "No connected apps are switched on for Orbit");
      }),
    );
  });

  it.effect("finds actions and says which apps and accounts it may use", () => {
    const composio = makeComposio({ sse: true });
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const said = yield* apps.findActions(novaThread, {
          task: "read my latest email",
          app: "gmail",
        });
        assert.include(said, "Gmail [gmail]: work (active)");
        assert.include(said, "Slack [slack]");
        assert.include(
          said,
          'COMPOSIO_SEARCH_TOOLS ran with {"queries":[{"use_case":"read my latest email (in Gmail)"}]}',
        );
      }),
    );
  });

  it.effect("reads action details with the argument name Composio's own schema gives", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const said = yield* apps.actionDetails(novaThread, { actions: ["GMAIL_SEND_EMAIL"] });
        assert.include(said, '"tool_slugs":["GMAIL_SEND_EMAIL"]');
        const outside = yield* apps.actionDetails(novaThread, { actions: ["GITHUB_LIST_ISSUES"] });
        assert.include(outside, "Not one of your apps' actions: GITHUB_LIST_ISSUES");
      }),
    );
  });

  it.effect("runs a read straight away", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const said = yield* apps.runActions(novaThread, {
          actions: [
            { action: "GMAIL_FETCH_EMAILS", arguments: { max_results: 2 }, account: "work" },
          ],
        });
        assert.include(said, "COMPOSIO_MULTI_EXECUTE_TOOL ran");
        assert.deepEqual(composio.executed, [
          {
            tools: [
              { tool_slug: "GMAIL_FETCH_EMAILS", arguments: { max_results: 2 }, account: "work" },
            ],
            sync_response_to_workbench: false,
          },
        ]);
      }),
    );
  });

  it.effect("refuses an app that isn't switched on for it, and runs nothing", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const said = yield* apps.runActions(novaThread, {
          actions: [{ action: "GMAIL_FETCH_EMAILS" }, { action: "GITHUB_CREATE_AN_ISSUE" }],
        });
        assert.include(
          said,
          "Nothing was run. Not one of your apps' actions: GITHUB_CREATE_AN_ISSUE",
        );
        assert.deepEqual(composio.executed, []);
      }),
    );
  });

  it.effect("never runs Composio's own tools, its remote code tools included", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const said = yield* apps.runActions(novaThread, {
          actions: [{ action: "COMPOSIO_REMOTE_WORKBENCH", arguments: { code_to_execute: "x" } }],
        });
        assert.include(said, "Composio's own tools can't be run here");
        assert.deepEqual(composio.executed, []);
      }),
    );
  });

  it.effect("asks before a send even on Full access, and runs it once approved", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const running = yield* apps
          .runActions(novaThread, {
            actions: [
              {
                action: "GMAIL_SEND_EMAIL",
                arguments: { to: "sam@example.com", subject: "Hi", body: "Hello" },
                account: "work",
              },
            ],
          })
          .pipe(Effect.forkScoped);
        const request = yield* nextRequest;
        assert.equal(request.botName, "Nova");
        assert.isTrue(request.sends);
        assert.equal(request.threadId, ThreadId.make(novaThread));
        assert.isNull(request.channelId);
        assert.equal(request.actions[0]?.label, "Gmail: Send email");
        assert.include(request.actions[0]?.details, "sam@example.com");
        assert.include(request.actions[0]?.details, '"account": "work"');
        assert.deepEqual(composio.executed, []);
        yield* apps.decide({ id: request.id, approve: true });
        const said = yield* Fiber.join(running);
        assert.include(said, "COMPOSIO_MULTI_EXECUTE_TOOL ran");
        assert.equal(composio.executed.length, 1);
        // Answered, so it's gone and can't be approved again.
        const again = yield* apps.decide({ id: request.id, approve: true }).pipe(Effect.flip);
        assert.equal(again.category, "not-found");
      }).pipe(Effect.scoped),
    );
  });

  it.effect("runs nothing when the person declines", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const running = yield* apps
          .runActions(novaThread, { actions: [{ action: "SLACK_SEND_MESSAGE", arguments: {} }] })
          .pipe(Effect.forkScoped);
        const request = yield* nextRequest;
        yield* apps.decide({ id: request.id, approve: false });
        assert.include(yield* Fiber.join(running), "The person declined, so nothing was run");
        assert.deepEqual(composio.executed, []);
      }).pipe(Effect.scoped),
    );
  });

  it.effect("drops the request when the bot stops waiting", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const running = yield* apps
          .runActions(novaThread, { actions: [{ action: "GMAIL_SEND_EMAIL", arguments: {} }] })
          .pipe(Effect.forkScoped);
        const request = yield* nextRequest;
        yield* Fiber.interrupt(running);
        const left = yield* apps.requests().pipe(Stream.runHead, Effect.map(Option.getOrThrow));
        assert.deepEqual(left.requests, []);
        const late = yield* apps.decide({ id: request.id, approve: true }).pipe(Effect.flip);
        assert.equal(late.category, "not-found");
        assert.deepEqual(composio.executed, []);
      }).pipe(Effect.scoped),
    );
  });

  it.effect("runs other changes on Full access, and asks below it", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        const store = yield* UniversalStore.UniversalStore;
        yield* withKey;
        yield* apps.runActions(novaThread, { actions: [{ action: "SLACK_ARCHIVE_CHANNEL" }] });
        assert.equal(composio.executed.length, 1);
        yield* store.update({
          kind: "bot",
          id: orbit,
          title: "Orbit",
          data: { permission: "auto-accept-edits", apps: ["slack"] },
          updatedAt: 2,
        });
        const running = yield* apps
          .runActions(orbitThread, { actions: [{ action: "SLACK_ARCHIVE_CHANNEL" }] })
          .pipe(Effect.forkScoped);
        const request = yield* nextRequest;
        assert.isFalse(request.sends);
        assert.equal(composio.executed.length, 1);
        yield* apps.decide({ id: request.id, approve: true });
        yield* Fiber.join(running);
        assert.equal(composio.executed.length, 2);
      }).pipe(Effect.scoped),
    );
  });

  it.effect("names the channel when the bot is working in one", () => {
    const composio = makeComposio();
    const channel = `channel-${"c".repeat(32)}`;
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        const apps = yield* service;
        yield* withKey;
        const running = yield* apps
          .runActions(channelThreadId(channel, nova), {
            actions: [{ action: "GMAIL_SEND_EMAIL", arguments: {} }],
          })
          .pipe(Effect.forkScoped);
        const request = yield* nextRequest;
        assert.equal(request.channelId, channel);
        yield* Fiber.interrupt(running);
      }).pipe(Effect.scoped),
    );
  });
});

describe("a bot's private browser", () => {
  it.effect("opens a bot's tabs in the bot's own profile, and others as asked", () => {
    const composio = makeComposio();
    return withApps(
      composio,
      makeSecrets(),
      Effect.gen(function* () {
        assert.deepEqual(yield* forcedProfileFor(novaThread), Option.some(nova));
        assert.deepEqual(
          yield* forcedProfileFor(channelThreadId(`channel-${"c".repeat(32)}`, orbit)),
          Option.some(orbit),
        );
        assert.deepEqual(yield* forcedProfileFor(buildThread), Option.none());
      }),
    );
  });

  it.effect(
    "falls back to incognito rather than the owner's profile when a bot can't be found",
    () =>
      Effect.gen(function* () {
        // No UniversalKi service running, so nothing has said which bot a thread belongs to.
        assert.deepEqual(
          yield* forcedProfileFor("universal-bot:unknown"),
          Option.some(INCOGNITO_BROWSER_PROFILE_ID),
        );
      }),
  );
});

describe("reading Composio's tool answers", () => {
  it("reads JSON and server-sent events", () => {
    assert.deepEqual(UniversalApps.parseMcpAnswer('{"id":1,"result":{}}', 1), {
      id: 1,
      result: {},
    });
    assert.deepEqual(
      UniversalApps.parseMcpAnswer(
        'event: message\ndata: {"id":2}\n\ndata: {"id":3,"result":1}\n',
        3,
      ),
      { id: 3, result: 1 },
    );
    assert.isUndefined(UniversalApps.parseMcpAnswer("", 1));
  });

  it("trusts only Composio and a loopback stand-in", () => {
    const { resolveOrigin, trustedUrl } = UniversalApps.internals;
    assert.equal(resolveOrigin("http://127.0.0.1:9000"), "http://127.0.0.1:9000");
    assert.equal(resolveOrigin("http://example.com"), "https://backend.composio.dev");
    assert.isTrue(trustedUrl("https://mcp.composio.dev/x", "https://backend.composio.dev"));
    assert.isFalse(trustedUrl("https://composio.dev.evil.com/x", "https://backend.composio.dev"));
    assert.isFalse(trustedUrl("http://mcp.composio.dev/x", "https://backend.composio.dev"));
  });
});

describe("per-bot read-only mode and direct MCP apps (Bucket 3)", () => {
  const fakeMcpTools: ReadonlyArray<McpRemoteTool> = [
    {
      name: "list_items",
      description: "List catalog items",
      inputSchema: { type: "object", properties: { status: { type: "string" } } },
      annotations: { readOnlyHint: true },
    },
    {
      name: "update_item",
      description: "Update a catalog item",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
      annotations: { readOnlyHint: false },
    },
    {
      name: "send_receipt",
      description: "Send receipt email to customer",
      inputSchema: { type: "object", properties: { to: { type: "string" } } },
      annotations: { readOnlyHint: false },
    },
    {
      name: "mystery_sync",
      description: "Unannotated operation",
      inputSchema: { type: "object" },
    },
  ];

  function makeFakeMcpClient() {
    const calls: Array<{ endpoint: McpAppEndpoint; name: string; args: Record<string, unknown> }> =
      [];
    const layer = Layer.succeed(
      UniversalMcpAppClient,
      UniversalMcpAppClient.of({
        listTools: () => Effect.succeed(fakeMcpTools),
        callTool: (endpoint, name, args) =>
          Effect.sync(() => {
            calls.push({ endpoint, name, args: { ...args } });
            return {
              content: [{ type: "text", text: `mcp-ok:${name}:${JSON.stringify(args)}` }],
            };
          }),
      }),
    );
    return { calls, layer };
  }

  it.effect(
    "adds a direct MCP app without Composio, seals the token, enforces Read-only fail-closed, and asks for sends in Read & Write",
    () => {
      const composio = makeComposio();
      const secrets = makeSecrets();
      const fakeMcp = makeFakeMcpClient();
      const SECRET_TOKEN = "mcp_secret_never_show_998877";
      return withApps(
        composio,
        secrets,
        Effect.gen(function* () {
          const apps = yield* UniversalApps.UniversalApps;
          const store = yield* UniversalStore.UniversalStore;

          // SSRF private/metadata URL is rejected outright.
          const ssrfErr = yield* Effect.flip(
            apps.addMcpApp({
              name: "BadMetadata",
              url: "https://169.254.169.254/latest/meta-data",
              token: SECRET_TOKEN,
            }),
          );
          assert.match(ssrfErr.message, /private|metadata|not allowed/i);

          // Add direct MCP app WITHOUT configuring Composio at all.
          const { app } = yield* apps.addMcpApp({
            name: "Local Shop",
            url: "http://127.0.0.1:43210/mcp",
            token: SECRET_TOKEN,
          });
          assert.equal(app.slug, "mcp_local_shop");
          assert.equal(app.hasToken, true);
          assert.equal(app.toolCount, 4);
          assert.equal(app.readOnlyToolCount, 1);
          assert.equal(app.writeToolCount, 3);
          assert.isFalse(JSON.stringify(app).includes(SECRET_TOKEN));

          // Token is sealed in ServerSecretStore under universal-mcp-app:<id>, never in status().
          assert.equal(
            new TextDecoder().decode(secrets.saved.get(`universal-mcp-app:${app.id}`)),
            SECRET_TOKEN,
          );
          const status = yield* apps.status();
          assert.equal(status.configured, false);
          assert.isTrue(
            status.apps.some((entry) => entry.slug === "mcp_local_shop" && entry.source === "mcp"),
          );
          assert.isFalse(JSON.stringify(status).includes(SECRET_TOKEN));

          // Grant Nova read-only access to Local Shop + Gmail (Composio).
          const existingNova = yield* store.get("bot", nova);
          yield* store.update({
            kind: "bot",
            id: nova,
            title: "Nova",
            data: {
              ...existingNova!.data,
              apps: ["gmail", app.slug],
              appAccess: { gmail: "read", [app.slug]: "read" },
            },
            updatedAt: 2,
          });

          // Discovery hides write/send tools on Read-only direct MCP app.
          const found = yield* apps.findActions(novaThread, { task: "items", app: app.slug });
          assert.isTrue(found.includes(`${app.slug}:list_items`));
          assert.isFalse(found.includes(`${app.slug}:update_item`));
          assert.isFalse(found.includes(`${app.slug}:send_receipt`));
          assert.isTrue(found.includes("Read-only"));

          // Read tool runs immediately with sealed token injected server-side.
          const readRes = yield* apps.runActions(novaThread, {
            actions: [{ action: `${app.slug}:list_items`, arguments: { status: "open" } }],
          });
          assert.equal(readRes, 'mcp-ok:list_items:{"status":"open"}');
          assert.equal(fakeMcp.calls.at(-1)?.endpoint.token, SECRET_TOKEN);

          // Write, send, and unannotated opaque MCP actions are physically denied with NO approval card!
          const blockedWrite = yield* apps.runActions(novaThread, {
            actions: [{ action: `${app.slug}:update_item`, arguments: { id: "1" } }],
          });
          assert.match(blockedWrite, /Read-only/);
          const blockedSend = yield* apps.runActions(novaThread, {
            actions: [{ action: `${app.slug}:send_receipt`, arguments: { to: "a@b.com" } }],
          });
          assert.match(blockedSend, /Read-only/);
          const blockedOpaque = yield* apps.runActions(novaThread, {
            actions: [{ action: `${app.slug}:mystery_sync`, arguments: {} }],
          });
          assert.match(blockedOpaque, /Read-only/);
          // Composio draft/send also blocked on read-only Gmail without touching Composio or asking.
          const blockedGmail = yield* apps.runActions(novaThread, {
            actions: [{ action: "GMAIL_CREATE_EMAIL_DRAFT", arguments: {} }],
          });
          assert.match(blockedGmail, /Read-only/);
          assert.equal(fakeMcp.calls.length, 1);

          // Switch Local Shop to Read & Write on Nova (Full access).
          yield* store.update({
            kind: "bot",
            id: nova,
            title: "Nova",
            data: {
              ...existingNova!.data,
              apps: ["gmail", app.slug],
              appAccess: { gmail: "read", [app.slug]: "write" },
            },
            updatedAt: 3,
          });

          // Write runs immediately on Full access.
          const writeRes = yield* apps.runActions(novaThread, {
            actions: [{ action: `${app.slug}:update_item`, arguments: { id: "42" } }],
          });
          assert.equal(writeRes, 'mcp-ok:update_item:{"id":"42"}');

          // Send ALWAYS asks for approval even on Full access!
          const sendFiber = yield* apps
            .runActions(novaThread, {
              actions: [{ action: `${app.slug}:send_receipt`, arguments: { to: "a@b.com" } }],
            })
            .pipe(Effect.forkScoped);
          const pendingReq = yield* nextRequest;
          assert.equal(pendingReq.sends, true);
          assert.equal(pendingReq.actions[0]?.label, "Local Shop: Send receipt");
          yield* apps.decide({ id: pendingReq.id, approve: true });
          const sendRes = yield* Fiber.join(sendFiber);
          assert.equal(sendRes, 'mcp-ok:send_receipt:{"to":"a@b.com"}');

          // Test & Remove clean up SQLite row and sealed secret.
          const tested = yield* apps.testMcpApp({ id: app.id });
          assert.equal(tested.ok, true);
          assert.equal(tested.toolCount, 4);
          const afterRemove = yield* apps.removeMcpApp({ id: app.id });
          assert.equal(afterRemove.mcpApps?.length, 0);
          assert.isFalse(secrets.saved.has(`universal-mcp-app:${app.id}`));
        }).pipe(Effect.scoped),
        fakeMcp.layer,
      );
    },
  );
});
