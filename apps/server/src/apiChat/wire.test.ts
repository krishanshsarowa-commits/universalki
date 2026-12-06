import { assert, describe, it } from "@effect/vitest";

import { fuseResults, parseDuckDuckGoLite, parseRss, relevanceOf, searchWeb } from "./search.ts";
import { listApiModels, resolveApiEndpoint } from "./vendors.ts";
import { ApiChatFailure, streamChat, type WireEvent, type WireRequest } from "./wire.ts";

const KEY = "sk-unit-test-key-0123456789";

const sseBody = (events: ReadonlyArray<unknown>, trailer = "") =>
  [...events.map((event) => `data: ${JSON.stringify(event)}\n\n`), trailer].join("");

function collect(handler: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit; body: any }> = [];
  const transport = (async (url: string, init: RequestInit = {}) => {
    calls.push({
      url: String(url),
      init,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return handler(String(url), init);
  }) as unknown as typeof fetch;
  return { calls, transport };
}

const request: WireRequest = {
  model: "the-model",
  system: "Be brief.",
  messages: [
    { role: "user", parts: [{ type: "text", text: "Weather?" }] },
    {
      role: "assistant",
      text: "Checking.",
      toolCalls: [
        { id: "call-1", name: "web_search", input: { query: "weather" }, signature: "sig" },
      ],
    },
    {
      role: "tool",
      toolCallId: "call-1",
      toolName: "web_search",
      content: "Sunny",
      isError: false,
    },
    {
      role: "tool",
      toolCallId: "call-2",
      toolName: "read_page",
      content: "Refused",
      isError: true,
    },
  ],
  tools: [
    {
      name: "web_search",
      description: "Search",
      inputSchema: {
        $schema: "http://json-schema.org/draft-07/schema#",
        type: "object",
        additionalProperties: false,
        properties: { query: { type: "string", const: "x" } },
        required: ["query"],
      },
    },
  ],
};

async function events(
  vendor: Parameters<typeof resolveApiEndpoint>[0]["vendor"],
  handler: (url: string, init: RequestInit) => Response,
) {
  const { calls, transport } = collect(handler);
  const out: Array<WireEvent> = [];
  for await (const event of streamChat(
    resolveApiEndpoint({ vendor, apiKey: KEY }),
    request,
    new AbortController().signal,
    transport,
  )) {
    out.push(event);
  }
  return { calls, out };
}

/** The same, with a request of the test's own. */
async function drain(
  vendor: Parameters<typeof resolveApiEndpoint>[0]["vendor"],
  wireRequest: WireRequest,
  handler: (url: string, init: RequestInit) => Response,
) {
  const { calls, transport } = collect(handler);
  const out: Array<WireEvent> = [];
  for await (const event of streamChat(
    resolveApiEndpoint({ vendor, apiKey: KEY }),
    wireRequest,
    new AbortController().signal,
    transport,
  )) {
    out.push(event);
  }
  return { calls, out };
}

const openAiAnswer = () =>
  new Response(
    sseBody(
      [
        { choices: [{ delta: { content: "Hi" } }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ],
      "data: [DONE]\n\n",
    ),
  );
const googleAnswer = () =>
  new Response(
    sseBody([{ candidates: [{ content: { parts: [{ text: "Hi" }] }, finishReason: "STOP" }] }]),
  );

describe("models that cannot use tools", () => {
  it("answers without tools, telling the model it has none", async () => {
    let attempts = 0;
    const { calls, out } = await events("ollama", () => {
      attempts += 1;
      return attempts === 1
        ? Response.json(
            {
              error: { message: "registry.ollama.ai/library/gemma3:latest does not support tools" },
            },
            { status: 400 },
          )
        : openAiAnswer();
    });
    assert.equal(calls.length, 2);
    assert.isDefined(calls[0]!.body.tools);
    assert.isUndefined(calls[1]!.body.tools);
    assert.include(calls[1]!.body.messages[0].content, "Tools are not available");
    assert.deepEqual(out.at(-1), { type: "finish", reason: "stop" });
  });

  it("recognizes OpenRouter's wording and Gemini's", async () => {
    let attempts = 0;
    const openRouter = await events("openrouter", () => {
      attempts += 1;
      return attempts === 1
        ? Response.json(
            { error: { message: "No endpoints found that support tool use." } },
            { status: 404 },
          )
        : openAiAnswer();
    });
    assert.isUndefined(openRouter.calls[1]!.body.tools);
    attempts = 0;
    const google = await events("google", () => {
      attempts += 1;
      return attempts === 1
        ? Response.json(
            { error: { message: "Function calling is not enabled for this model" } },
            { status: 400 },
          )
        : googleAnswer();
    });
    assert.isUndefined(google.calls[1]!.body.tools);
    assert.include(
      google.calls[1]!.body.systemInstruction.parts[0].text,
      "Tools are not available",
    );
  });

  it("does not retry a failure that has nothing to do with tools", async () => {
    const { transport, calls } = collect(() =>
      Response.json({ error: { message: "tool budget exceeded for this key" } }, { status: 401 }),
    );
    let failure: unknown;
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor: "openai", apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        // Drain.
      }
    } catch (cause) {
      failure = cause;
    }
    assert.equal((failure as ApiChatFailure).kind, "invalid-key");
    assert.equal(calls.length, 1);
  });
});

describe("reasoning on OpenAI-compatible services", () => {
  const withReasoning = (reasoning: { text: string; details: ReadonlyArray<unknown> }) => ({
    ...request,
    messages: [
      { role: "user" as const, parts: [{ type: "text" as const, text: "Hi" }] },
      { role: "assistant" as const, text: "Hello", toolCalls: [], reasoning },
      { role: "user" as const, parts: [{ type: "text" as const, text: "Again" }] },
    ],
  });

  it("hands over reasoning as it arrives", async () => {
    const { out } = await events(
      "openrouter",
      () =>
        new Response(
          sseBody(
            [
              {
                choices: [
                  {
                    delta: {
                      reasoning: "Hmm",
                      reasoning_details: [{ type: "reasoning.encrypted", data: "x" }],
                    },
                  },
                ],
              },
              { choices: [{ delta: { content: "Hi" }, finish_reason: "stop" }] },
            ],
            "data: [DONE]\n\n",
          ),
        ),
    );
    assert.deepEqual(out.slice(0, 3), [
      { type: "reasoning", text: "Hmm" },
      { type: "reasoning_details", details: [{ type: "reasoning.encrypted", data: "x" }] },
      { type: "text", text: "Hi" },
    ]);
  });

  it("sends reasoning back, preferring the service's own details", async () => {
    const text = await drain("custom", withReasoning({ text: "Hmm", details: [] }), openAiAnswer);
    assert.equal(text.calls[0]!.body.messages[2].reasoning_content, "Hmm");
    const details = [{ type: "reasoning.encrypted", data: "x" }];
    const both = await drain("openrouter", withReasoning({ text: "Hmm", details }), openAiAnswer);
    assert.deepEqual(both.calls[0]!.body.messages[2].reasoning_details, details);
    assert.isUndefined(both.calls[0]!.body.messages[2].reasoning_content);
  });

  it("retries once without it if the service objects", async () => {
    let attempts = 0;
    const { calls, out } = await drain(
      "custom",
      withReasoning({ text: "Hmm", details: [] }),
      () => {
        attempts += 1;
        return attempts === 1
          ? Response.json(
              { error: { message: "Extra inputs are not permitted: reasoning_content" } },
              { status: 400 },
            )
          : openAiAnswer();
      },
    );
    assert.equal(calls.length, 2);
    assert.isUndefined(calls[1]!.body.messages[2].reasoning_content);
    // Only the reasoning goes: the tools are still there.
    assert.isDefined(calls[1]!.body.tools);
    assert.deepEqual(out.at(-1), { type: "finish", reason: "stop" });
  });
});

describe("after the tool budget", () => {
  const finalStep: WireRequest = { ...request, noMoreTools: true };

  it("keeps the tools defined but forbids calling them, in every format", async () => {
    const openAi = await drain("openai", finalStep, openAiAnswer);
    assert.equal(openAi.calls[0]!.body.tool_choice, "none");
    assert.equal(openAi.calls[0]!.body.tools.length, 1);
    const anthropic = await drain(
      "anthropic",
      finalStep,
      () =>
        new Response(
          sseBody([
            { type: "message_delta", delta: { stop_reason: "end_turn" } },
            { type: "message_stop" },
          ]),
        ),
    );
    assert.deepEqual(anthropic.calls[0]!.body.tool_choice, { type: "none" });
    assert.equal(anthropic.calls[0]!.body.tools.length, 1);
    const google = await drain("google", finalStep, googleAnswer);
    assert.deepEqual(google.calls[0]!.body.toolConfig, {
      functionCallingConfig: { mode: "NONE" },
    });
    assert.equal(google.calls[0]!.body.tools[0].functionDeclarations.length, 1);
  });

  it("does not forbid tools before then", async () => {
    const { calls } = await events("openai", openAiAnswer);
    assert.isUndefined(calls[0]!.body.tool_choice);
  });
});

describe("OpenAI-compatible streaming", () => {
  it("assembles text and tool arguments split across chunks", async () => {
    const { calls, out } = await events(
      "openai",
      () =>
        new Response(
          sseBody(
            [
              { choices: [{ delta: { reasoning_content: "Hmm" } }] },
              { choices: [{ delta: { content: "Sun" } }] },
              { choices: [{ delta: { content: "ny" } }] },
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "c1",
                          function: { name: "read_page", arguments: '{"url"' },
                        },
                      ],
                    },
                  },
                ],
              },
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [{ index: 0, function: { arguments: ':"https://a.b"}' } }],
                    },
                  },
                ],
              },
              { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
            ],
            "data: [DONE]\n\n",
          ),
        ),
    );
    assert.deepEqual(out, [
      { type: "reasoning", text: "Hmm" },
      { type: "text", text: "Sun" },
      { type: "text", text: "ny" },
      { type: "tool_call", call: { id: "c1", name: "read_page", input: { url: "https://a.b" } } },
      { type: "finish", reason: "tool_calls" },
    ]);
    const body = calls[0]?.body;
    assert.equal(calls[0]?.url, "https://api.openai.com/v1/chat/completions");
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.deepEqual(
      body.messages.map((message: any) => message.role),
      ["system", "user", "assistant", "tool", "tool"],
    );
    assert.equal(body.messages[2].tool_calls[0].function.arguments, '{"query":"weather"}');
    assert.equal(body.tools[0].function.name, "web_search");
  });

  it("does not send OpenAI's stream option to stricter compatible services", async () => {
    const { calls } = await events(
      "mistral",
      () => new Response(sseBody([{ choices: [{ delta: {}, finish_reason: "stop" }] }])),
    );
    assert.isUndefined(calls[0]?.body.stream_options);
    assert.equal(calls[0]?.url, "https://api.mistral.ai/v1/chat/completions");
  });

  it("handles carriage returns and a final line without a newline", async () => {
    const { out } = await events(
      "openrouter",
      () =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Hi" }, finish_reason: "stop" }] })}\r\n\r\ndata: [DONE]`,
        ),
    );
    assert.deepEqual(out, [
      { type: "text", text: "Hi" },
      { type: "finish", reason: "stop" },
    ]);
  });

  it("treats a stream that ends early as a failure, not a finished reply", async () => {
    const { transport } = collect(
      () => new Response(sseBody([{ choices: [{ delta: { content: "Hal" } }] }])),
    );
    let failure: unknown;
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor: "openai", apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        // Drain.
      }
    } catch (cause) {
      failure = cause;
    }
    assert.instanceOf(failure, ApiChatFailure);
    assert.include((failure as ApiChatFailure).message, "ended its response early");
  });

  it("surfaces an error sent inside the stream", async () => {
    const { transport } = collect(
      () => new Response(sseBody([{ error: { message: "Upstream down" } }])),
    );
    let failure: unknown;
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor: "openrouter", apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        // Drain.
      }
    } catch (cause) {
      failure = cause;
    }
    assert.include((failure as Error).message, "Upstream down");
  });
});

describe("Anthropic streaming", () => {
  const answer = sseBody([
    { type: "message_start" },
    { type: "content_block_start", index: 0, content_block: { type: "text" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Sunny" } },
    { type: "content_block_stop", index: 0 },
    {
      type: "content_block_start",
      index: 1,
      content_block: { type: "tool_use", id: "t1", name: "read_page" },
    },
    {
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json: '{"url":' },
    },
    {
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json: '"https://a.b"}' },
    },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: "tool_use" } },
    { type: "message_stop" },
  ]);

  it("maps text, tool use, the system prompt and grouped tool results", async () => {
    const { calls, out } = await events("anthropic", () => new Response(answer));
    assert.deepEqual(out, [
      { type: "text", text: "Sunny" },
      { type: "tool_call", call: { id: "t1", name: "read_page", input: { url: "https://a.b" } } },
      { type: "finish", reason: "tool_calls" },
    ]);
    const call = calls[0]!;
    assert.equal(call.url, "https://api.anthropic.com/v1/messages");
    assert.equal((call.init.headers as Record<string, string>)["x-api-key"], KEY);
    assert.equal((call.init.headers as Record<string, string>)["anthropic-version"], "2023-06-01");
    assert.equal(call.body.system, "Be brief.");
    assert.deepEqual(
      call.body.messages.map((message: any) => message.role),
      ["user", "assistant", "user"],
    );
    assert.equal(call.body.messages[2].content.length, 2);
    assert.equal(call.body.messages[2].content[0].type, "tool_result");
    assert.isTrue(call.body.messages[2].content[1].is_error);
    assert.equal(call.body.tools[0].input_schema.type, "object");
  });

  it("leaves room for thinking, and steps down to the limit an older model names", async () => {
    let attempts = 0;
    const { calls } = await events("anthropic", () => {
      attempts += 1;
      return attempts === 1
        ? Response.json(
            { error: { message: "max_tokens: 64000 > 4096, the maximum for this model" } },
            { status: 400 },
          )
        : new Response(answer);
    });
    assert.deepEqual(
      calls.map((call) => call.body.max_tokens),
      [64_000, 4096],
    );
  });

  it("steps down in stages when the error names no limit", async () => {
    let attempts = 0;
    const { calls } = await events("anthropic", () => {
      attempts += 1;
      return attempts < 3
        ? Response.json({ error: { message: "max_tokens is too large" } }, { status: 400 })
        : new Response(answer);
    });
    assert.deepEqual(
      calls.map((call) => call.body.max_tokens),
      [64_000, 8192, 4096],
    );
  });

  describe("thinking", () => {
    const thinking = (index: number, signature: string, stopReason = "tool_use") => [
      {
        type: "content_block_start",
        index,
        content_block: { type: "thinking", thinking: "", signature: "" },
      },
      { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: "" } },
      { type: "content_block_delta", index, delta: { type: "signature_delta", signature } },
      { type: "content_block_stop", index },
      ...(stopReason === "end_turn"
        ? [
            { type: "content_block_start", index: index + 1, content_block: { type: "text" } },
            {
              type: "content_block_delta",
              index: index + 1,
              delta: { type: "text_delta", text: "Done" },
            },
            { type: "content_block_stop", index: index + 1 },
          ]
        : []),
    ];
    const toolTurn = sseBody([
      ...thinking(0, "sig-1"),
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Looking." } },
      { type: "content_block_stop", index: 1 },
      {
        type: "content_block_start",
        index: 2,
        content_block: { type: "redacted_thinking", data: "opaque" },
      },
      { type: "content_block_stop", index: 2 },
      {
        type: "content_block_start",
        index: 3,
        content_block: { type: "tool_use", id: "t1", name: "read_page", input: {} },
      },
      {
        type: "content_block_delta",
        index: 3,
        delta: { type: "input_json_delta", partial_json: '{"url":"https://a.b"}' },
      },
      { type: "content_block_stop", index: 3 },
      { type: "message_delta", delta: { stop_reason: "tool_use" } },
      { type: "message_stop" },
    ]);
    const blocks = [
      { type: "thinking", thinking: "", signature: "sig-1" },
      { type: "text", text: "Looking." },
      { type: "redacted_thinking", data: "opaque" },
      { type: "tool_use", id: "t1", name: "read_page", input: { url: "https://a.b" } },
    ];

    it("hands back a tool turn's blocks exactly as they came, in order", async () => {
      const { out } = await events("anthropic", () => new Response(toolTurn));
      const replay = out.find((event) => event.type === "replay");
      assert.deepEqual(replay?.type === "replay" ? replay.blocks : [], blocks);
      // Omitted thinking arrives as empty text, which isn't worth showing.
      assert.isUndefined(out.find((event) => event.type === "reasoning"));
    });

    it("does not bother for a reply that uses no tools", async () => {
      const { out } = await events(
        "anthropic",
        () =>
          new Response(
            sseBody([
              ...thinking(0, "sig-2", "end_turn"),
              { type: "message_delta", delta: { stop_reason: "end_turn" } },
              { type: "message_stop" },
            ]),
          ),
      );
      assert.isUndefined(out.find((event) => event.type === "replay"));
    });

    it("sends the blocks back in place of a rebuilt reply", async () => {
      const { calls } = await drain(
        "anthropic",
        {
          ...request,
          messages: [
            { role: "user", parts: [{ type: "text", text: "Read it" }] },
            {
              role: "assistant",
              text: "Looking.",
              toolCalls: [{ id: "t1", name: "read_page", input: { url: "https://a.b" } }],
              replay: blocks,
            },
            {
              role: "tool",
              toolCallId: "t1",
              toolName: "read_page",
              content: "Page",
              isError: false,
            },
          ],
        },
        () => new Response(answer),
      );
      assert.deepEqual(calls[0]!.body.messages[1].content, blocks);
    });

    it("resends without thinking once if the service no longer accepts it", async () => {
      let attempts = 0;
      const { calls } = await drain(
        "anthropic",
        {
          ...request,
          messages: [
            { role: "user", parts: [{ type: "text", text: "Read it" }] },
            {
              role: "assistant",
              text: "Looking.",
              toolCalls: [{ id: "t1", name: "read_page", input: { url: "https://a.b" } }],
              replay: blocks,
            },
            {
              role: "tool",
              toolCallId: "t1",
              toolName: "read_page",
              content: "Page",
              isError: false,
            },
          ],
        },
        () => {
          attempts += 1;
          return attempts === 1
            ? Response.json(
                {
                  error: {
                    message:
                      "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
                  },
                },
                { status: 400 },
              )
            : new Response(answer);
        },
      );
      assert.equal(calls.length, 2);
      assert.deepEqual(
        calls[1]!.body.messages[1].content.map((block: any) => block.type),
        ["text", "tool_use"],
      );
    });

    it("does not mistake other refusals for a thinking problem", async () => {
      const { transport, calls } = collect(() =>
        Response.json({ error: { message: "Your credit balance is too low" } }, { status: 400 }),
      );
      let failure: unknown;
      try {
        for await (const _event of streamChat(
          resolveApiEndpoint({ vendor: "anthropic", apiKey: KEY }),
          request,
          new AbortController().signal,
          transport,
        )) {
          // Drain.
        }
      } catch (cause) {
        failure = cause;
      }
      assert.include((failure as Error).message, "credit balance");
      assert.equal(calls.length, 1);
    });
  });

  it("reports an error event from inside the stream", async () => {
    const { transport } = collect(
      () =>
        new Response(
          sseBody([{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]),
        ),
    );
    let failure: unknown;
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor: "anthropic", apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        // Drain.
      }
    } catch (cause) {
      failure = cause;
    }
    assert.equal((failure as ApiChatFailure).kind, "unavailable");
  });
});

describe("Google streaming", () => {
  it("maps parts, keeps the thought signature and never puts the key in the URL", async () => {
    const { calls, out } = await events(
      "google",
      () =>
        new Response(
          sseBody([
            { candidates: [{ content: { parts: [{ text: "Thinking", thought: true }] } }] },
            { candidates: [{ content: { parts: [{ text: "Sunny" }] } }] },
            {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: { name: "read_page", args: { url: "https://a.b" } },
                        thoughtSignature: "abc",
                      },
                    ],
                  },
                  finishReason: "STOP",
                },
              ],
            },
          ]),
        ),
    );
    assert.deepEqual(out.slice(0, 2), [
      { type: "reasoning", text: "Thinking" },
      { type: "text", text: "Sunny" },
    ]);
    const call = out[2];
    assert.equal(call?.type === "tool_call" ? call.call.signature : undefined, "abc");
    assert.deepEqual(out[3], { type: "finish", reason: "tool_calls" });
    const sent = calls[0]!;
    assert.notInclude(sent.url, KEY);
    assert.notInclude(sent.url, "key=");
    assert.equal((sent.init.headers as Record<string, string>)["x-goog-api-key"], KEY);
    assert.deepEqual(sent.body.systemInstruction.parts, [{ text: "Be brief." }]);
    assert.deepEqual(
      sent.body.contents.map((entry: any) => entry.role),
      ["user", "model", "user"],
    );
    assert.equal(sent.body.contents[1].parts[1].thoughtSignature, "sig");
    assert.equal(sent.body.contents[2].parts[0].functionResponse.response.content, "Sunny");
    assert.equal(sent.body.contents[2].parts[1].functionResponse.response.error, "Refused");
    const declaration = sent.body.tools[0].functionDeclarations[0];
    assert.isUndefined(declaration.parameters);
    assert.deepEqual(declaration.parametersJsonSchema, request.tools[0]!.inputSchema);
  });

  it("can describe an object with no listed properties, which the slide tools use", async () => {
    const schema = {
      type: "object",
      properties: { command: { type: "object", properties: { plan: { type: "object" } } } },
    };
    const { calls } = await drain(
      "google",
      {
        ...request,
        tools: [{ name: "universal_tool", description: "Tools", inputSchema: schema }],
      },
      googleAnswer,
    );
    assert.deepEqual(calls[0]!.body.tools[0].functionDeclarations[0].parametersJsonSchema, schema);
  });
});

describe("failure messages", () => {
  const failing = async (
    status: number,
    message: string,
    vendor: "openai" | "google" = "openai",
  ) => {
    const { transport } = collect(() => Response.json({ error: { message } }, { status }));
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor, apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        // Drain.
      }
    } catch (cause) {
      return cause as ApiChatFailure;
    }
    throw new Error("Expected a failure");
  };

  it("names the cause and what to do", async () => {
    assert.equal((await failing(401, "bad key")).kind, "invalid-key");
    assert.equal((await failing(402, "pay")).kind, "out-of-credit");
    assert.equal((await failing(429, "slow down")).kind, "rate-limit");
    assert.equal((await failing(429, "You exceeded your current quota")).kind, "out-of-credit");
    assert.equal((await failing(404, "no such model")).kind, "model");
    assert.equal((await failing(400, "maximum context length is 8192 tokens")).kind, "context");
    assert.equal((await failing(503, "down")).kind, "unavailable");
  });

  it("treats Gemini's answer to a bad key as a bad key", async () => {
    const failure = await failing(400, "API key not valid. Please pass a valid API key.", "google");
    assert.equal(failure.kind, "invalid-key");
    assert.include(failure.message, "rejected your API key");
  });

  it("treats a retired model as a model problem, not an outage", async () => {
    const failure = await failing(410, "The model has reached its end of life");
    assert.equal(failure.kind, "model");
    assert.include(failure.message, "Choose another one");
  });

  it("explains a connection that drops partway through a reply", async () => {
    let pulls = 0;
    const { transport } = collect(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              pulls += 1;
              if (pulls === 1) {
                controller.enqueue(
                  new TextEncoder().encode(
                    `data: ${JSON.stringify({ choices: [{ delta: { content: "Par" } }] })}\n\n`,
                  ),
                );
              } else {
                controller.error(new TypeError("terminated"));
              }
            },
          }),
        ),
    );
    let failure: unknown;
    const seen: Array<WireEvent> = [];
    try {
      for await (const event of streamChat(
        resolveApiEndpoint({ vendor: "openai", apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        seen.push(event);
      }
    } catch (cause) {
      failure = cause;
    }
    assert.equal((failure as ApiChatFailure).kind, "unavailable");
    assert.include((failure as Error).message, "partway through");
    assert.notInclude((failure as Error).message, "terminated");
    assert.deepEqual(seen, [{ type: "text", text: "Par" }]);
  });

  it("does not turn a Stop into a failure", async () => {
    const controller = new AbortController();
    const { transport } = collect(
      () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(
                new TextEncoder().encode(
                  `data: ${JSON.stringify({ choices: [{ delta: { content: "Par" } }] })}\n\n`,
                ),
              );
              controller.signal.addEventListener("abort", () =>
                stream.error(new DOMException("Aborted", "AbortError")),
              );
            },
          }),
        ),
    );
    let failure: unknown;
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor: "openai", apiKey: KEY }),
        request,
        controller.signal,
        transport,
      )) {
        controller.abort();
      }
    } catch (cause) {
      failure = cause;
    }
    assert.equal((failure as Error).name, "AbortError");
  });

  it("never repeats a key that a provider echoes back", async () => {
    const echoed = await failing(401, `Invalid key ${KEY} and also sk-another-secret-key-99999999`);
    assert.notInclude(echoed.message, KEY);
    assert.notInclude(echoed.message, "sk-another-secret-key");
  });

  it("does not show an HTML error page to the person chatting", async () => {
    const { transport } = collect(
      () => new Response("<html><body>Bad gateway</body></html>", { status: 502 }),
    );
    let failure: unknown;
    try {
      for await (const _event of streamChat(
        resolveApiEndpoint({ vendor: "openai", apiKey: KEY }),
        request,
        new AbortController().signal,
        transport,
      )) {
        // Drain.
      }
    } catch (cause) {
      failure = cause;
    }
    assert.notInclude((failure as Error).message, "<html>");
  });
});

describe("listing models", () => {
  const list = (
    vendor: Parameters<typeof resolveApiEndpoint>[0]["vendor"],
    response: Response | Error,
    apiKey: string = KEY,
  ) => {
    const { calls, transport } = collect(() => {
      if (response instanceof Error) throw response;
      return response;
    });
    return listApiModels(resolveApiEndpoint({ vendor, apiKey }), transport).then((result) => ({
      result,
      calls,
    }));
  };

  it("shows only chat models from OpenAI", async () => {
    const { result } = await list(
      "openai",
      Response.json({
        data: [
          { id: "gpt-5.5" },
          { id: "o4-mini" },
          { id: "gpt-5-audio" },
          { id: "whisper-1" },
          { id: "text-embedding-3-small" },
          { id: "dall-e-3" },
        ],
      }),
    );
    assert.deepEqual(result.status === "ready" ? result.models.map((model) => model.id) : [], [
      "gpt-5.5",
      "o4-mini",
    ]);
  });

  it("reads Anthropic display names and Google's prefixed names", async () => {
    const anthropic = await list(
      "anthropic",
      Response.json({ data: [{ id: "claude-x", display_name: "Claude X" }] }),
    );
    assert.deepEqual(anthropic.result.status === "ready" ? anthropic.result.models : [], [
      { id: "claude-x", name: "Claude X" },
    ]);
    const google = await list(
      "google",
      Response.json({
        models: [
          {
            name: "models/gemini-3",
            displayName: "Gemini 3",
            supportedGenerationMethods: ["generateContent"],
          },
          { name: "models/embedding-001", supportedGenerationMethods: ["embedContent"] },
        ],
      }),
    );
    assert.deepEqual(google.result.status === "ready" ? google.result.models : [], [
      { id: "gemini-3", name: "Gemini 3" },
    ]);
    assert.notInclude(google.calls[0]!.url, KEY);
  });

  it("lists local Ollama models without a key", async () => {
    const { calls, result } = await list(
      "ollama",
      Response.json({ models: [{ name: "llama3:latest" }] }),
      "",
    );
    assert.equal(calls[0]?.url, "http://localhost:11434/api/tags");
    assert.deepEqual(result.status === "ready" ? result.models : [], [
      { id: "llama3:latest", name: "llama3:latest" },
    ]);
  });

  const listRouted = (
    vendor: Parameters<typeof resolveApiEndpoint>[0]["vendor"],
    handler: (url: string, init: RequestInit) => Response,
  ) => {
    const { calls, transport } = collect(handler);
    return listApiModels(resolveApiEndpoint({ vendor, apiKey: KEY }), transport).then((result) => ({
      result,
      calls,
    }));
  };
  const modelList = () => Response.json({ data: [{ id: "a/model" }, { id: "b/model" }] });
  const ids = (result: Awaited<ReturnType<typeof listApiModels>>) =>
    result.status === "ready" ? result.models.map((model) => model.id) : [];

  it("recognizes Gemini's answer to a bad key", async () => {
    const rejected = await list(
      "google",
      Response.json(
        { error: { message: "API key not valid. Please pass a valid API key." } },
        { status: 400 },
      ),
    );
    assert.equal(rejected.result.status, "invalid-key");
    const other = await list(
      "google",
      Response.json({ error: { message: "Bad" } }, { status: 400 }),
    );
    assert.equal(other.result.status, "unreachable");
  });

  it("checks the key separately where the model list is public", async () => {
    const answerKey = (status: number) => (url: string) =>
      url.endsWith("/models") ? modelList() : new Response("{}", { status });
    const refused = await listRouted("openrouter", answerKey(401));
    assert.equal(refused.result.status, "invalid-key");
    assert.equal(refused.calls[1]?.url, "https://openrouter.ai/api/v1/key");
    assert.equal((await listRouted("openrouter", answerKey(200))).result.status, "ready");
    const nvidia = await listRouted("nvidia", answerKey(401));
    assert.equal(nvidia.result.status, "invalid-key");
    assert.equal(nvidia.calls[1]?.url, "https://integrate.api.nvidia.com/v1/chat/completions");
    // No messages: the service refuses it before any model runs.
    assert.deepEqual(nvidia.calls[1]?.body.messages, []);
    assert.equal(nvidia.calls[1]?.body.max_tokens, 1);
    assert.equal((await listRouted("nvidia", answerKey(422))).result.status, "ready");
  });

  it("does not blame the key when that separate check itself fails", async () => {
    const down = await listRouted("openrouter", (url) => {
      if (url.endsWith("/models")) return modelList();
      throw new Error("down");
    });
    assert.equal(down.result.status, "ready");
    const busy = await listRouted("openrouter", (url) =>
      url.endsWith("/models") ? modelList() : new Response("", { status: 500 }),
    );
    assert.equal(busy.result.status, "ready");
  });

  it("makes no extra check where listing already proves the key", async () => {
    const { calls } = await list("openai", Response.json({ data: [{ id: "gpt-5.5" }] }));
    assert.equal(calls.length, 1);
  });

  it("hides OpenAI models that cannot chat on this API", async () => {
    const { result } = await list(
      "openai",
      Response.json({
        data: [
          { id: "gpt-5.5" },
          { id: "gpt-5.5-pro" },
          { id: "gpt-5.5-pro-2026-05-01" },
          { id: "o3-pro" },
          { id: "gpt-5.1-codex" },
          { id: "o3-deep-research" },
          { id: "gpt-4o-search-preview" },
          { id: "gpt-3.5-turbo-instruct" },
        ],
      }),
    );
    assert.deepEqual(ids(result), ["gpt-5.5"]);
  });

  it("lists OpenAI's newest names first, with dated snapshots after them", async () => {
    const { result } = await list(
      "openai",
      Response.json({
        data: [
          { id: "gpt-4o", created: 100 },
          { id: "gpt-5.5-2026-05-01", created: 400 },
          { id: "gpt-5.5", created: 300 },
          { id: "gpt-5", created: 200 },
        ],
      }),
    );
    assert.deepEqual(ids(result), ["gpt-5.5", "gpt-5", "gpt-4o", "gpt-5.5-2026-05-01"]);
  });

  it("keeps NVIDIA's chat models named instruct, and hides what cannot chat", async () => {
    const { result } = await listRouted("nvidia", (url) =>
      url.endsWith("/models")
        ? Response.json({
            data: [
              { id: "meta/llama-3.2-90b-vision-instruct" },
              { id: "nvidia/embed-qa-4" },
              { id: "nvidia/ai-synthetic-video-detector" },
              { id: "nvidia/llama-3.1-nemoguard-8b-topic-control" },
            ],
          })
        : new Response("{}", { status: 422 }),
    );
    assert.deepEqual(ids(result), ["meta/llama-3.2-90b-vision-instruct"]);
  });

  it("starts a new connection on a sensible model, and otherwise keeps the order", async () => {
    const openRouter = await listRouted("openrouter", (url) =>
      url.endsWith("/models")
        ? Response.json({
            data: [{ id: "stealth/preview" }, { id: "openrouter/auto" }, { id: "x/y" }],
          })
        : new Response("{}"),
    );
    assert.deepEqual(ids(openRouter.result), ["openrouter/auto", "stealth/preview", "x/y"]);
    const anthropic = await list(
      "anthropic",
      Response.json({
        data: [{ id: "claude-fable-5-1" }, { id: "claude-opus-5-5" }, { id: "claude-haiku-5-5" }],
      }),
    );
    assert.deepEqual(ids(anthropic.result), [
      "claude-opus-5-5",
      "claude-fable-5-1",
      "claude-haiku-5-5",
    ]);
    const unknown = await list(
      "anthropic",
      Response.json({ data: [{ id: "first" }, { id: "second" }] }),
    );
    assert.deepEqual(ids(unknown.result), ["first", "second"]);
  });

  it("accepts an Ollama address with or without /v1", () => {
    for (const baseUrl of [
      "http://10.0.0.5:11434",
      "http://10.0.0.5:11434/",
      "http://10.0.0.5:11434/v1",
    ]) {
      assert.equal(
        resolveApiEndpoint({ vendor: "ollama", baseUrl }).baseUrl,
        "http://10.0.0.5:11434/v1",
      );
    }
    assert.equal(
      resolveApiEndpoint({ vendor: "custom", baseUrl: "https://x.example/api" }).baseUrl,
      "https://x.example/api",
    );
  });

  it("distinguishes a missing key, a rejected key and an unreachable service", async () => {
    assert.equal((await list("openai", Response.json({}), "")).result.status, "missing-key");
    assert.equal(
      (await list("openai", new Response("", { status: 401 }))).result.status,
      "invalid-key",
    );
    assert.equal((await list("openai", new Error("down"))).result.status, "unreachable");
    assert.equal(
      (await list("openai", new Response("", { status: 500 }))).result.status,
      "unreachable",
    );
    assert.equal(
      (await list("custom", Response.json({ data: [] }), "")).result.status,
      "unreachable",
    );
  });
});

describe("web search", () => {
  const search = (handler: (url: string) => Response | Error, env: NodeJS.ProcessEnv = {}) => {
    const urls: Array<string> = [];
    const transport = (async (url: string) => {
      urls.push(String(url));
      const answer = handler(String(url));
      if (answer instanceof Error) throw answer;
      return answer;
    }) as unknown as typeof fetch;
    return searchWeb("  the   query ", env, new AbortController().signal, transport).then(
      (outcome) => ({ outcome, urls }),
    );
  };

  it("parses RSS, including CDATA and entities", () => {
    assert.deepEqual(
      parseRss(
        "<rss><item><title><![CDATA[A &amp; B]]></title><link>https://a.example/1</link><description>Text</description></item><item><title>No link</title></item></rss>",
        5,
      ),
      [{ title: "A & B", url: "https://a.example/1", snippet: "Text" }],
    );
  });

  it("decodes every way a page can write a character", () => {
    const results = parseRss(
      "<rss><item><title>Let&#x27;s &#39;go&#39; &amp; win &#128512;</title><link>https://a.b/</link><description>x&#xZZ;y &#1114112;z</description></item></rss>",
      5,
    );
    assert.equal(results[0]?.title, "Let's 'go' & win 😀");
    assert.equal(results[0]?.snippet, "x&#xZZ;y z");
  });

  it("parses DuckDuckGo Lite and decodes its redirect links", () => {
    assert.deepEqual(
      parseDuckDuckGoLite(
        `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2Fpage" class='result-link'>Title</a><td class='result-snippet'>Snippet <b>here</b></td>`,
        5,
      ),
      [{ title: "Title", url: "https://a.example/page", snippet: "Snippet here" }],
    );
  });

  it("skips sponsored results and DuckDuckGo's own pages", () => {
    assert.deepEqual(
      parseDuckDuckGoLite(
        `<a rel="nofollow" href="https://duckduckgo.com/y.js?ad_domain=amazon.com" class='result-link'>Ad</a><td class='result-snippet'>Buy now</td>
         <a rel="nofollow" href="https://duckduckgo.com/duckduckgo-help-pages/company/ads-by-microsoft" class='result-link'>more info</a><td class='result-snippet'>About ads</td>
         <a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.bbc.com%2Fnews" class='result-link'>BBC News</a><td class='result-snippet'>Latest</td>`,
        5,
      ).map((result) => result.title),
      ["BBC News"],
    );
  });

  it("judges results by how much of the question they mention", () => {
    const score = (query: string, title: string, snippet = "", url = "https://a.example/") =>
      relevanceOf(query, { title, snippet, url });
    // These came back from real keyless searches.
    assert.equal(score("universalki", "Outlook", "Sign in", "https://www.outlook.com/owa/"), 0);
    assert.equal(score("universalki", "Universal AI Chat", "", "https://www.universalki.com/"), 1);
    assert.isAbove(score("who is winning the US election", "2026 midterm election results"), 0);
    assert.isAbove(
      score("who is winning the US election", "Election live: who is winning"),
      score("who is winning the US election", "WINNING Definition & Meaning"),
    );
    assert.equal(score("capital of Australia", "Canberra", "The capital city of Australia"), 1);
    assert.equal(score("hi", "Anything at all"), 1);
    assert.equal(score("भारत की राजधानी", "भारत की राजधानी नई दिल्ली है"), 1);
  });

  it("puts results that cover more of the question first", () => {
    const item = (url: string) => ({ title: url, url, snippet: "" });
    const fused = fuseResults(
      [[item("https://partial.example/"), item("https://full.example/")]],
      8,
      [1],
      (result) => (result.url.includes("full") ? 1 : 0.5),
    );
    assert.equal(fused[0]?.url, "https://full.example/");
  });

  it("drops results that mention nothing in the question", async () => {
    const { outcome } = await search((url) =>
      url.includes("bing.com")
        ? new Response(
            "<rss><item><title>Outlook</title><link>https://www.outlook.com/owa/</link><description>Sign in</description></item></rss>",
          )
        : new Error("blocked"),
    );
    assert.equal(outcome.status, "no-results");
  });

  it("treats a bot-check page as a failed engine, not as no results", async () => {
    const { outcome } = await search((url) =>
      url.includes("duckduckgo")
        ? new Response("<html><body>Please confirm you are human</body></html>")
        : new Error("blocked"),
    );
    assert.equal(outcome.status, "unavailable");
  });

  it("ranks results found by several engines first and limits each site to two", () => {
    const item = (url: string) => ({ title: url, url, snippet: "s" });
    const fused = fuseResults(
      [
        [item("https://one.example/a"), item("https://both.example/x?utm_source=z")],
        [item("https://www.both.example/x")],
        [item("https://one.example/b"), item("https://one.example/c")],
      ],
      8,
    );
    assert.equal(fused[0]?.url.includes("both.example"), true);
    assert.equal(fused.filter((result) => result.url.includes("one.example")).length, 2);
  });

  it("reports unavailable when every engine fails, and no-results when they answer empty", async () => {
    assert.equal((await search(() => new Error("offline"))).outcome.status, "unavailable");
    assert.equal(
      (await search(() => new Response("<html class='challenge-form'></html>", { status: 500 })))
        .outcome.status,
      "unavailable",
    );
    assert.equal((await search(() => new Response("<rss></rss>"))).outcome.status, "no-results");
  });

  it("works with one healthy engine", async () => {
    const { outcome } = await search((url) =>
      url.includes("bing.com")
        ? new Response(
            "<rss><item><title>The query found</title><link>https://a.example/</link><description>d</description></item></rss>",
          )
        : new Error("blocked"),
    );
    assert.equal(outcome.status, "ok");
    assert.equal(outcome.results[0]?.title, "The query found");
  });

  it("uses a configured search key only with its own service", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const transport = (async (url: string, init: RequestInit = {}) => {
      seen.push({ url: String(url), init });
      return String(url).includes("brave.com")
        ? Response.json({
            web: { results: [{ title: "Brave q", url: "https://b.example/", description: "d" }] },
          })
        : new Response("<rss></rss>");
    }) as unknown as typeof fetch;
    const outcome = await searchWeb(
      "q",
      { UNIVERSALKI_BRAVE_SEARCH_KEY: "brave-secret" },
      new AbortController().signal,
      transport,
    );
    assert.equal(outcome.results[0]?.title, "Brave q");
    for (const call of seen) {
      const headers = JSON.stringify(call.init.headers ?? {});
      assert.equal(headers.includes("brave-secret"), call.url.includes("brave.com"));
      assert.notInclude(call.url, "brave-secret");
    }
  });
});

describe("reasoning effort wire options", () => {
  it("sends reasoning_effort for OpenAI and retries without it when unsupported", async () => {
    let attempt = 0;
    const { calls } = await drain("openai", { ...request, reasoningEffort: "high" }, () => {
      attempt += 1;
      return attempt === 1
        ? Response.json(
            { error: { message: "Unsupported parameter: 'reasoning_effort' is not supported." } },
            { status: 400 },
          )
        : new Response(
            sseBody([
              { choices: [{ delta: { content: "ok" }, finish_reason: null }] },
              { choices: [{ delta: {}, finish_reason: "stop" }] },
            ]),
          );
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[0]!.body.reasoning_effort, "high");
    assert.isUndefined(calls[1]!.body.reasoning_effort);
  });

  it("sends Anthropic thinking budget and retries without it when unsupported", async () => {
    let attempt = 0;
    const { calls } = await drain("anthropic", { ...request, reasoningEffort: "medium" }, () => {
      attempt += 1;
      return attempt === 1
        ? Response.json(
            { error: { message: "thinking is not supported for this model" } },
            { status: 400 },
          )
        : new Response(
            sseBody([
              {
                type: "content_block_start",
                index: 0,
                content_block: { type: "text", text: "" },
              },
              {
                type: "content_block_delta",
                index: 0,
                delta: { type: "text_delta", text: "ok" },
              },
              { type: "message_delta", delta: { stop_reason: "end_turn" } },
            ]),
          );
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0]!.body.thinking, { type: "enabled", budget_tokens: 10240 });
    assert.isUndefined(calls[1]!.body.thinking);
  });

  it("sends Google thinkingConfig budget and retries without it when unsupported", async () => {
    let attempt = 0;
    const { calls } = await drain("google", { ...request, reasoningEffort: "low" }, () => {
      attempt += 1;
      return attempt === 1
        ? Response.json(
            { error: { message: 'Unknown name "thinkingConfig" in generationConfig' } },
            { status: 400 },
          )
        : new Response(
            sseBody([
              { candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] },
            ]),
          );
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0]!.body.generationConfig, {
      thinkingConfig: { thinkingBudget: 1024 },
    });
    assert.isUndefined(calls[1]!.body.generationConfig);
  });
});
