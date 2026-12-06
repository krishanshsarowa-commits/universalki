// @effect-diagnostics cryptoRandomUUID:off -- Plain stream code for the standalone agent process.
/**
 * Streaming chat for the three API formats UniversalKi Chat speaks. Ported from the tested 0.1.0
 * browser adapters; each format turns a vendor-neutral request into a stream of the same events.
 */
import { apiHeaders, type ApiEndpoint } from "./vendors.ts";

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  /** Gemini requires its thought signature back with a function call it made. */
  readonly signature?: string;
}

export type ChatPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly mimeType: string; readonly data: string };

export type ChatMessage =
  | { readonly role: "user"; readonly parts: ReadonlyArray<ChatPart> }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly toolCalls: ReadonlyArray<ToolCall>;
      /**
       * The service's own blocks for this reply, sent back unchanged while its tool loop continues.
       * Anthropic binds thinking to everything before it, so these never outlive the turn.
       */
      readonly replay?: ReadonlyArray<unknown>;
      /**
       * Reasoning from an OpenAI-compatible service, kept for later requests. DeepSeek refuses a
       * request with tools that leaves it out, and OpenRouter asks for its details back unchanged.
       */
      readonly reasoning?: {
        readonly text: string;
        readonly details: ReadonlyArray<unknown>;
      };
    }
  | {
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly content: string;
      readonly isError: boolean;
    };

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export type ApiReasoningEffort = "off" | "low" | "medium" | "high";

export interface WireRequest {
  readonly model: string;
  readonly system: string;
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly tools: ReadonlyArray<ToolDefinition>;
  /** The model keeps seeing its tools, because earlier turns used them, but must answer in words. */
  readonly noMoreTools?: boolean;
  /** Optional thinking/reasoning level chosen by the user. */
  readonly reasoningEffort?: ApiReasoningEffort | undefined;
}

export type WireEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reasoning"; readonly text: string }
  | { readonly type: "reasoning_details"; readonly details: ReadonlyArray<unknown> }
  | { readonly type: "tool_call"; readonly call: ToolCall }
  | { readonly type: "usage"; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: "replay"; readonly blocks: ReadonlyArray<unknown> }
  | { readonly type: "finish"; readonly reason: "stop" | "tool_calls" | "length" | "refusal" };

export type ApiFailureKind =
  | "invalid-key"
  | "out-of-credit"
  | "rate-limit"
  | "model"
  | "context"
  | "unavailable"
  | "protocol";

/** Failure text is shown to the person chatting, so it says what happened and what to do. */
// @effect-diagnostics-next-line extendsNativeError:off - thrown and caught with instanceof in the agent's promise code
export class ApiChatFailure extends Error {
  readonly kind: ApiFailureKind;
  constructor(kind: ApiFailureKind, message: string) {
    super(message);
    this.name = "ApiChatFailure";
    this.kind = kind;
  }
}

/** A provider's error text is echoed to the user; never let it carry a credential back. */
const redact = (text: string, apiKey: string): string => {
  const withoutKey = apiKey ? text.split(apiKey).join("[key]") : text;
  return withoutKey.replace(/\b(sk|gsk|xai|nvapi|AIza)[-_A-Za-z0-9]{16,}/g, "[key]").slice(0, 300);
};

// The API rejects a request whose JSON contains half of a surrogate pair, which slicing page text
// can produce. Same reason as the 0.1.0 adapter: no lookbehind.
const stripLoneSurrogates = (text: string): string =>
  text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (match) =>
    match.length === 2 ? match : "",
  );

function failureFromStatus(endpoint: ApiEndpoint, status: number, detail: string): ApiChatFailure {
  const { label } = endpoint.definition;
  const clean = redact(detail, endpoint.apiKey);
  const suffix = clean ? ` ${label} said: ${clean}` : "";
  // Gemini answers a bad key with 400, not 401.
  if (status === 401 || status === 403 || (status === 400 && /\bapi[ _-]?key\b/i.test(clean))) {
    return new ApiChatFailure(
      "invalid-key",
      `${label} rejected your API key. Check it in Settings, under UniversalKi Chat.${suffix}`,
    );
  }
  if (status === 402) {
    return new ApiChatFailure("out-of-credit", `Your ${label} account is out of credit.${suffix}`);
  }
  if (status === 429) {
    return new ApiChatFailure(
      /quota|credit|billing|balance/i.test(clean) ? "out-of-credit" : "rate-limit",
      `${label} is limiting requests on this key. Wait a moment or check your plan.${suffix}`,
    );
  }
  // 410 is a retired model.
  if (status === 404 || status === 410) {
    return new ApiChatFailure(
      "model",
      `${label} can't find this model. Choose another one.${suffix}`,
    );
  }
  if (status === 400 || status === 413 || status === 422) {
    return /context|too long|too large|maximum.*(token|length)|token.*(limit|exceed)/i.test(clean)
      ? new ApiChatFailure(
          "context",
          `This conversation is too long for the selected model. Start a new chat or choose a larger model.${suffix}`,
        )
      : new ApiChatFailure("protocol", `${label} refused this request.${suffix}`);
  }
  return new ApiChatFailure("unavailable", `${label} is unavailable right now.${suffix}`);
}

/** How services word "this model can't use tools". Costs one failed request, which isn't billed. */
const TOOLS_REFUSED =
  /\b(tools?|tool[ _]use|tool[ _]choice|function[ _]calling|function_declarations|parametersJsonSchema|parameters_json_schema)\b/i;
const refusesTools = (status: number, failure: ApiChatFailure): boolean =>
  ![401, 402, 403, 429].includes(status) && TOOLS_REFUSED.test(failure.message);
const ECHO_REFUSED = /\b(reasoning\w*|thinking|signature)\b/i;
const EFFORT_REFUSED =
  /\b(reasoning_effort|reasoning\w*|thinking\w*|budget_tokens|effort|unknown parameter|unrecognized|extra_forbidden|not supported)\b/i;
const refusesEffort = (status: number, failure: ApiChatFailure): boolean =>
  (status === 400 || status === 422) && EFFORT_REFUSED.test(failure.message);

const ANTHROPIC_THINKING_BUDGETS: Readonly<Record<Exclude<ApiReasoningEffort, "off">, number>> = {
  low: 4_096,
  medium: 10_240,
  high: 24_576,
};

const GOOGLE_THINKING_BUDGETS: Readonly<Record<ApiReasoningEffort, number>> = {
  off: 0,
  low: 1_024,
  medium: 8_192,
  high: 24_576,
};
const NO_TOOLS_NOTE =
  "Tools are not available with this model, including web search and saved work. If a request needs them, say so.";

function readableError(body: unknown): string {
  const first = Array.isArray(body) ? body[0] : body;
  const error = (first as Record<string, unknown> | null | undefined)?.["error"];
  if (typeof error === "string") return error;
  const record = error as Record<string, unknown> | null | undefined;
  const raw = (record?.["metadata"] as Record<string, unknown> | undefined)?.["raw"];
  const message = typeof record?.["message"] === "string" ? record["message"] : "";
  const detail =
    (first as Record<string, unknown> | null | undefined)?.["message"] ??
    (first as Record<string, unknown> | null | undefined)?.["detail"];
  return [message || (typeof detail === "string" ? detail : ""), typeof raw === "string" ? raw : ""]
    .filter(Boolean)
    .join(" ");
}

async function failedResponse(endpoint: ApiEndpoint, response: Response): Promise<ApiChatFailure> {
  const text = await response.text().catch(() => "");
  let detail = text;
  try {
    detail = readableError(JSON.parse(text)) || text;
  } catch {
    detail = text.startsWith("<") ? "" : text;
  }
  return failureFromStatus(endpoint, response.status, detail);
}

/** Yields each `data:` payload from a server-sent event stream. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        if (line.startsWith("data:")) yield line.slice(5).trim();
      }
    }
    buffer += decoder.decode();
    if (buffer.startsWith("data:")) yield buffer.slice(5).trim();
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

const parseJson = (data: string, label: string): Record<string, unknown> => {
  try {
    return JSON.parse(data) as Record<string, unknown>;
  } catch {
    throw new ApiChatFailure("protocol", `${label} sent an unreadable response. Please retry.`);
  }
};

const parseToolInput = (raw: string, label: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw.trim() ? raw : "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    throw new ApiChatFailure("protocol", `${label} sent incomplete tool details. Please retry.`);
  }
};

async function post(
  endpoint: ApiEndpoint,
  url: string,
  body: unknown,
  signal: AbortSignal,
  transport: typeof fetch,
): Promise<Response> {
  try {
    return await transport(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...apiHeaders(endpoint) },
      body: stripLoneSurrogates(JSON.stringify(body)),
      signal,
    });
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new ApiChatFailure(
      "unavailable",
      `${endpoint.definition.label} can't be reached. Check your connection and try again.`,
    );
  }
}

function openAiMessages(request: WireRequest, withReasoning: boolean): ReadonlyArray<unknown> {
  const messages: Array<unknown> = [];
  if (request.system) messages.push({ role: "system", content: request.system });
  for (const message of request.messages) {
    if (message.role === "user") {
      const images = message.parts.some((part) => part.type === "image");
      messages.push({
        role: "user",
        content: images
          ? message.parts.map((part) =>
              part.type === "text"
                ? { type: "text", text: part.text }
                : {
                    type: "image_url",
                    image_url: { url: `data:${part.mimeType};base64,${part.data}` },
                  },
            )
          : message.parts.map((part) => (part.type === "text" ? part.text : "")).join("\n"),
      });
    } else if (message.role === "assistant") {
      if (!message.text && message.toolCalls.length === 0) continue;
      messages.push({
        role: "assistant",
        // Null, not "": some upstreams reject an empty text block on a tool-call turn.
        content: message.text || null,
        ...(withReasoning && message.reasoning?.details.length
          ? { reasoning_details: message.reasoning.details }
          : withReasoning && message.reasoning?.text
            ? { reasoning_content: message.reasoning.text }
            : {}),
        ...(message.toolCalls.length
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: JSON.stringify(call.input) },
              })),
            }
          : {}),
      });
    } else {
      messages.push({ role: "tool", tool_call_id: message.toolCallId, content: message.content });
    }
  }
  return messages;
}

async function* streamOpenAi(
  endpoint: ApiEndpoint,
  request: WireRequest,
  signal: AbortSignal,
  transport: typeof fetch,
): AsyncGenerator<WireEvent> {
  const { label } = endpoint.definition;
  const openAiReasoningEffort = (effort: ApiReasoningEffort | undefined): string | undefined => {
    if (!effort) return undefined;
    if (effort === "off") return endpoint.vendor === "openai" ? "none" : undefined;
    return effort;
  };
  const send = (withTools: boolean, withReasoning: boolean, withEffort: boolean) => {
    const reasoningEffort = withEffort ? openAiReasoningEffort(request.reasoningEffort) : undefined;
    return post(
      endpoint,
      `${endpoint.baseUrl}/chat/completions`,
      {
        model: request.model,
        messages: openAiMessages(
          withTools ? request : { ...request, system: `${request.system}\n\n${NO_TOOLS_NOTE}` },
          withReasoning,
        ),
        stream: true,
        ...(endpoint.definition.streamUsage ? { stream_options: { include_usage: true } } : {}),
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        ...(withTools && request.tools.length
          ? {
              tools: request.tools.map((tool) => ({
                type: "function",
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.inputSchema,
                },
              })),
              ...(request.noMoreTools ? { tool_choice: "none" } : {}),
            }
          : {}),
      },
      signal,
      transport,
    );
  };
  let withTools = true;
  let withReasoning = true;
  let withEffort = openAiReasoningEffort(request.reasoningEffort) !== undefined;
  let response = await send(withTools, withReasoning, withEffort);
  for (let retries = 0; !response.ok && retries < 3; retries += 1) {
    const { status } = response;
    const failure = await failedResponse(endpoint, response);
    const echoed =
      withReasoning &&
      request.messages.some(
        (message) => message.role === "assistant" && message.reasoning !== undefined,
      );
    if (withEffort && refusesEffort(status, failure)) {
      withEffort = false;
    } else if (echoed && status === 400 && ECHO_REFUSED.test(failure.message)) {
      withReasoning = false;
    } else if (withTools && request.tools.length && refusesTools(status, failure)) {
      withTools = false;
    } else {
      throw failure;
    }
    response = await send(withTools, withReasoning, withEffort);
  }
  if (!response.ok) throw await failedResponse(endpoint, response);
  if (!response.body) throw new ApiChatFailure("protocol", `${label} returned an empty response.`);
  const calls = new Map<number, { id: string; name: string; args: string }>();
  let finish: "stop" | "tool_calls" | "length" | "refusal" | undefined;
  for await (const data of sseData(response.body)) {
    if (!data) continue;
    if (data === "[DONE]") break;
    const event = parseJson(data, label);
    if (event["error"]) {
      throw new ApiChatFailure(
        "unavailable",
        `${label} reported an error: ${redact(readableError(event), endpoint.apiKey)}`,
      );
    }
    const usage = event["usage"] as Record<string, unknown> | null | undefined;
    if (typeof usage?.["prompt_tokens"] === "number") {
      yield {
        type: "usage",
        inputTokens: usage["prompt_tokens"],
        outputTokens: Number(usage["completion_tokens"] ?? 0),
      };
    }
    const choice = (event["choices"] as ReadonlyArray<Record<string, unknown>> | undefined)?.[0];
    if (!choice) continue;
    const delta = choice["delta"] as Record<string, unknown> | undefined;
    const reasoning = delta?.["reasoning_content"] ?? delta?.["reasoning"];
    if (typeof reasoning === "string" && reasoning) yield { type: "reasoning", text: reasoning };
    const details = delta?.["reasoning_details"];
    if (Array.isArray(details) && details.length) yield { type: "reasoning_details", details };
    if (typeof delta?.["content"] === "string" && delta["content"]) {
      yield { type: "text", text: delta["content"] };
    }
    const toolDeltas = delta?.["tool_calls"] as ReadonlyArray<Record<string, unknown>> | undefined;
    for (const [position, toolDelta] of (toolDeltas ?? []).entries()) {
      const index = typeof toolDelta["index"] === "number" ? toolDelta["index"] : position;
      const current = calls.get(index) ?? { id: "", name: "", args: "" };
      const fn = toolDelta["function"] as Record<string, unknown> | undefined;
      if (typeof toolDelta["id"] === "string" && toolDelta["id"]) current.id = toolDelta["id"];
      if (typeof fn?.["name"] === "string" && fn["name"]) current.name = fn["name"];
      if (typeof fn?.["arguments"] === "string") current.args += fn["arguments"];
      calls.set(index, current);
    }
    const reason = choice["finish_reason"];
    if (typeof reason === "string") {
      finish =
        reason === "length"
          ? "length"
          : reason === "content_filter"
            ? "refusal"
            : reason === "tool_calls"
              ? "tool_calls"
              : "stop";
    }
  }
  if (finish === undefined && calls.size === 0) {
    throw new ApiChatFailure("unavailable", `${label} ended its response early. Please retry.`);
  }
  for (const [index, call] of [...calls.entries()].sort(([a], [b]) => a - b)) {
    yield {
      type: "tool_call",
      call: {
        id: call.id || `call-${index}-${crypto.randomUUID()}`,
        name: call.name,
        input: parseToolInput(call.args, label),
      },
    };
  }
  yield { type: "finish", reason: calls.size ? "tool_calls" : (finish ?? "stop") };
}

function anthropicMessages(request: WireRequest, withThinking: boolean): ReadonlyArray<unknown> {
  const messages: Array<{ role: string; content: Array<unknown> }> = [];
  const push = (role: string, content: ReadonlyArray<unknown>) => {
    // Anthropic refuses a message or text block with nothing in it.
    if (content.length === 0) return;
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(...content);
    else messages.push({ role, content: [...content] });
  };
  for (const message of request.messages) {
    if (message.role === "user") {
      push(
        "user",
        message.parts.flatMap((part): ReadonlyArray<unknown> =>
          part.type === "text"
            ? part.text
              ? [{ type: "text", text: part.text }]
              : []
            : [
                {
                  type: "image",
                  source: { type: "base64", media_type: part.mimeType, data: part.data },
                },
              ],
        ),
      );
    } else if (message.role === "assistant") {
      const replay = withThinking ? message.replay : undefined;
      const content = replay ?? [
        ...(message.text.trim() ? [{ type: "text", text: message.text }] : []),
        ...message.toolCalls.map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.input,
        })),
      ];
      push("assistant", content);
    } else {
      push("user", [
        {
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: message.content,
          ...(message.isError ? { is_error: true } : {}),
        },
      ]);
    }
  }
  return messages;
}

/**
 * This limit covers thinking and text together, and current models think by default. Streaming means
 * a high limit can't time out, and a model only spends what it needs.
 */
const ANTHROPIC_MAX_TOKENS = 64_000;

async function* streamAnthropic(
  endpoint: ApiEndpoint,
  request: WireRequest,
  signal: AbortSignal,
  transport: typeof fetch,
): AsyncGenerator<WireEvent> {
  const { label } = endpoint.definition;
  const anthropicThinking = (maxTokens: number): Record<string, unknown> | undefined => {
    const effort = request.reasoningEffort;
    if (!effort) return undefined;
    if (effort === "off") return { type: "disabled" };
    const budget = Math.min(ANTHROPIC_THINKING_BUDGETS[effort], Math.max(1024, maxTokens - 1024));
    return maxTokens > budget ? { type: "enabled", budget_tokens: budget } : undefined;
  };
  const send = (maxTokens: number, withThinking: boolean, withEffort: boolean) => {
    const thinking = withEffort ? anthropicThinking(maxTokens) : undefined;
    return post(
      endpoint,
      `${endpoint.baseUrl}/v1/messages`,
      {
        model: request.model,
        max_tokens: maxTokens,
        messages: anthropicMessages(request, withThinking),
        stream: true,
        ...(thinking ? { thinking } : {}),
        ...(request.system ? { system: request.system } : {}),
        ...(request.tools.length
          ? {
              tools: request.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: tool.inputSchema,
              })),
              ...(request.noMoreTools ? { tool_choice: { type: "none" } } : {}),
            }
          : {}),
      },
      signal,
      transport,
    );
  };
  const lowerLimits = [8192, 4096];
  let maxTokens = ANTHROPIC_MAX_TOKENS;
  let withThinking = request.messages.some(
    (message) => message.role === "assistant" && message.replay !== undefined,
  );
  let withEffort = request.reasoningEffort !== undefined;
  let response = await send(maxTokens, withThinking, withEffort);
  while (response.status === 400) {
    const failure = await failedResponse(endpoint, response);
    const lower = lowerLimits[0];
    if (lower !== undefined && /max_tokens/i.test(failure.message)) {
      // Older models cap output lower, and their error names the limit.
      lowerLimits.shift();
      const named = Number(failure.message.match(/max_tokens:?\s*\d+\s*>\s*(\d+)/i)?.[1]);
      maxTokens = named > 0 ? named : lower;
    } else if (withEffort && refusesEffort(response.status, failure)) {
      withEffort = false;
    } else if (withThinking && ECHO_REFUSED.test(failure.message)) {
      // Keeping thinking within its turn should prevent this. The documented way out is to resend
      // without any thinking, which costs the reasoning but keeps the chat working.
      withThinking = false;
    } else {
      throw failure;
    }
    response = await send(maxTokens, withThinking, withEffort);
  }
  if (!response.ok) throw await failedResponse(endpoint, response);
  if (!response.body) throw new ApiChatFailure("protocol", `${label} returned an empty response.`);
  const blocks: Array<Record<string, unknown>> = [];
  let block: Record<string, unknown> | undefined;
  let tool: { id: string; name: string; args: string } | undefined;
  let finish: "stop" | "tool_calls" | "length" | "refusal" | undefined;
  let stopped = false;
  let inputTokens = 0;
  let outputTokens = 0;
  for await (const data of sseData(response.body)) {
    if (!data) continue;
    const event = parseJson(data, label);
    switch (event["type"]) {
      case "error":
        throw failureFromStatus(
          endpoint,
          (event["error"] as Record<string, unknown> | undefined)?.["type"] === "overloaded_error"
            ? 503
            : 500,
          readableError(event),
        );
      case "content_block_start": {
        const started = event["content_block"] as Record<string, unknown> | undefined;
        block = started ? { ...started } : undefined;
        if (block) blocks.push(block);
        if (block?.["type"] === "tool_use") {
          tool = { id: String(block["id"] ?? ""), name: String(block["name"] ?? ""), args: "" };
        }
        break;
      }
      case "content_block_delta": {
        const delta = event["delta"] as Record<string, unknown> | undefined;
        if (delta?.["type"] === "text_delta" && typeof delta["text"] === "string") {
          if (block) block["text"] = `${String(block["text"] ?? "")}${delta["text"]}`;
          yield { type: "text", text: delta["text"] };
        } else if (delta?.["type"] === "thinking_delta" && typeof delta["thinking"] === "string") {
          if (block) block["thinking"] = `${String(block["thinking"] ?? "")}${delta["thinking"]}`;
          if (delta["thinking"]) yield { type: "reasoning", text: delta["thinking"] };
        } else if (
          delta?.["type"] === "signature_delta" &&
          typeof delta["signature"] === "string"
        ) {
          if (block) block["signature"] = delta["signature"];
        } else if (
          delta?.["type"] === "input_json_delta" &&
          typeof delta["partial_json"] === "string" &&
          tool
        ) {
          tool.args += delta["partial_json"];
        }
        break;
      }
      case "content_block_stop":
        if (tool) {
          const input = parseToolInput(tool.args, label);
          if (block) block["input"] = input;
          yield { type: "tool_call", call: { id: tool.id, name: tool.name, input } };
          tool = undefined;
        }
        block = undefined;
        break;
      case "message_start": {
        const usage = (event["message"] as Record<string, unknown> | undefined)?.["usage"] as
          | Record<string, unknown>
          | undefined;
        // Cached and newly cached input are counted apart from input_tokens here.
        inputTokens =
          Number(usage?.["input_tokens"] ?? 0) +
          Number(usage?.["cache_read_input_tokens"] ?? 0) +
          Number(usage?.["cache_creation_input_tokens"] ?? 0);
        outputTokens = Number(usage?.["output_tokens"] ?? 0);
        break;
      }
      case "message_delta": {
        const usage = event["usage"] as Record<string, unknown> | undefined;
        if (typeof usage?.["output_tokens"] === "number") outputTokens = usage["output_tokens"];
        const reason = (event["delta"] as Record<string, unknown> | undefined)?.["stop_reason"];
        if (reason === "tool_use") finish = "tool_calls";
        else if (reason === "max_tokens") finish = "length";
        else if (reason === "refusal") finish = "refusal";
        else if (typeof reason === "string") finish = "stop";
        break;
      }
      case "message_stop":
        stopped = true;
        break;
    }
  }
  if (!stopped && finish === undefined) {
    throw new ApiChatFailure("unavailable", `${label} ended its response early. Please retry.`);
  }
  const thought = blocks.some(
    (entry) => entry["type"] === "thinking" || entry["type"] === "redacted_thinking",
  );
  if (thought && blocks.some((entry) => entry["type"] === "tool_use")) {
    yield {
      type: "replay",
      blocks: blocks.filter((entry) => entry["type"] !== "text" || entry["text"]),
    };
  }
  if (inputTokens || outputTokens) yield { type: "usage", inputTokens, outputTokens };
  yield { type: "finish", reason: finish ?? "stop" };
}

function googleContents(request: WireRequest): ReadonlyArray<{ role: string; parts: unknown[] }> {
  const contents: Array<{ role: string; parts: unknown[] }> = [];
  const push = (role: string, parts: ReadonlyArray<unknown>) => {
    if (parts.length === 0) return;
    const last = contents.at(-1);
    // Gemini strictly requires alternating user/model turns.
    if (last?.role === role) last.parts.push(...parts);
    else contents.push({ role, parts: [...parts] });
  };
  for (const message of request.messages) {
    if (message.role === "user") {
      push(
        "user",
        message.parts.flatMap((part): ReadonlyArray<unknown> =>
          part.type === "text"
            ? part.text
              ? [{ text: part.text }]
              : []
            : [{ inlineData: { mimeType: part.mimeType, data: part.data } }],
        ),
      );
    } else if (message.role === "assistant") {
      push("model", [
        ...(message.text ? [{ text: message.text }] : []),
        ...message.toolCalls.map((call) => ({
          functionCall: { name: call.name, args: call.input },
          ...(call.signature ? { thoughtSignature: call.signature } : {}),
        })),
      ]);
    } else {
      push("user", [
        {
          functionResponse: {
            name: message.toolName,
            response: message.isError ? { error: message.content } : { content: message.content },
          },
        },
      ]);
    }
  }
  if (contents[0]?.role === "model") contents.unshift({ role: "user", parts: [{ text: " " }] });
  return contents;
}

async function* streamGoogle(
  endpoint: ApiEndpoint,
  request: WireRequest,
  signal: AbortSignal,
  transport: typeof fetch,
): AsyncGenerator<WireEvent> {
  const { label } = endpoint.definition;
  // Gemma has no system instruction or tools through this API.
  const gemma = request.model.toLowerCase().includes("gemma");
  const contents = googleContents(request).map((entry) => ({ ...entry, parts: [...entry.parts] }));
  if (gemma && request.system) {
    const first = contents[0];
    if (first?.role === "user") {
      first.parts.unshift({
        text: `System instructions:\n${request.system}\n\n${NO_TOOLS_NOTE}\n\n`,
      });
    }
  }
  const send = (withTools: boolean, withEffort: boolean) =>
    post(
      endpoint,
      `${endpoint.baseUrl}/models/${encodeURIComponent(request.model)}:streamGenerateContent?alt=sse`,
      {
        contents,
        ...(withEffort && request.reasoningEffort && !gemma
          ? {
              generationConfig: {
                thinkingConfig: {
                  thinkingBudget: GOOGLE_THINKING_BUDGETS[request.reasoningEffort],
                },
              },
            }
          : {}),
        ...(request.system && !gemma
          ? {
              systemInstruction: {
                parts: [
                  { text: withTools ? request.system : `${request.system}\n\n${NO_TOOLS_NOTE}` },
                ],
              },
            }
          : {}),
        ...(withTools && request.tools.length && !gemma
          ? {
              tools: [
                {
                  // The `parameters` field takes a subset of JSON Schema and refuses objects with no
                  // listed properties, which the slide tools use. This one takes the schema as it is.
                  functionDeclarations: request.tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    parametersJsonSchema: tool.inputSchema,
                  })),
                },
              ],
              ...(request.noMoreTools
                ? { toolConfig: { functionCallingConfig: { mode: "NONE" } } }
                : {}),
            }
          : {}),
      },
      signal,
      transport,
    );
  let withTools = true;
  let withEffort = request.reasoningEffort !== undefined && !gemma;
  let response = await send(withTools, withEffort);
  for (let retries = 0; !response.ok && retries < 2; retries += 1) {
    const failure = await failedResponse(endpoint, response);
    if (withEffort && refusesEffort(response.status, failure)) {
      withEffort = false;
    } else if (
      withTools &&
      request.tools.length &&
      !gemma &&
      refusesTools(response.status, failure)
    ) {
      withTools = false;
    } else {
      throw failure;
    }
    response = await send(withTools, withEffort);
  }
  if (!response.ok) throw await failedResponse(endpoint, response);
  if (!response.body) throw new ApiChatFailure("protocol", `${label} returned an empty response.`);
  let finish: "stop" | "tool_calls" | "length" | "refusal" | undefined;
  let sawCall = false;
  let sawAnything = false;
  let inputTokens = 0;
  let outputTokens = 0;
  for await (const data of sseData(response.body)) {
    if (!data) continue;
    const event = parseJson(data, label);
    if (event["error"]) {
      throw new ApiChatFailure(
        "unavailable",
        `${label} reported an error: ${redact(readableError(event), endpoint.apiKey)}`,
      );
    }
    const metadata = event["usageMetadata"] as Record<string, unknown> | undefined;
    if (metadata) {
      // Each chunk repeats the running total, and thinking is counted apart from the reply.
      inputTokens = Number(metadata["promptTokenCount"] ?? inputTokens);
      outputTokens =
        Number(metadata["candidatesTokenCount"] ?? 0) + Number(metadata["thoughtsTokenCount"] ?? 0);
    }
    const candidate = (
      event["candidates"] as ReadonlyArray<Record<string, unknown>> | undefined
    )?.[0];
    if (!candidate) continue;
    sawAnything = true;
    const content = candidate["content"] as Record<string, unknown> | undefined;
    const parts = (content?.["parts"] as ReadonlyArray<Record<string, unknown>> | undefined) ?? [];
    for (const part of parts) {
      if (typeof part["text"] === "string" && part["text"]) {
        yield part["thought"] === true
          ? { type: "reasoning", text: part["text"] }
          : { type: "text", text: part["text"] };
      }
      const functionCall = part["functionCall"] as Record<string, unknown> | undefined;
      if (functionCall && typeof functionCall["name"] === "string") {
        sawCall = true;
        const signature = part["thoughtSignature"];
        yield {
          type: "tool_call",
          call: {
            id: `gemini-${crypto.randomUUID()}`,
            name: functionCall["name"],
            input: (functionCall["args"] as Record<string, unknown> | undefined) ?? {},
            ...(typeof signature === "string" ? { signature } : {}),
          },
        };
      }
    }
    const reason = candidate["finishReason"];
    if (typeof reason === "string" && reason !== "FINISH_REASON_UNSPECIFIED") {
      finish =
        reason === "MAX_TOKENS"
          ? "length"
          : reason === "SAFETY" || reason === "RECITATION" || reason === "PROHIBITED_CONTENT"
            ? "refusal"
            : "stop";
    }
  }
  if (!sawAnything) {
    throw new ApiChatFailure("unavailable", `${label} ended its response early. Please retry.`);
  }
  if (inputTokens || outputTokens) yield { type: "usage", inputTokens, outputTokens };
  yield { type: "finish", reason: sawCall ? "tool_calls" : (finish ?? "stop") };
}

function streamFor(
  endpoint: ApiEndpoint,
  request: WireRequest,
  signal: AbortSignal,
  transport: typeof fetch,
): AsyncGenerator<WireEvent> {
  switch (endpoint.definition.wire) {
    case "anthropic":
      return streamAnthropic(endpoint, request, signal, transport);
    case "google":
      return streamGoogle(endpoint, request, signal, transport);
    case "openai":
      return streamOpenAi(endpoint, request, signal, transport);
  }
}

export async function* streamChat(
  endpoint: ApiEndpoint,
  request: WireRequest,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): AsyncGenerator<WireEvent> {
  try {
    yield* streamFor(endpoint, request, signal, transport);
  } catch (cause) {
    if (signal.aborted || cause instanceof ApiChatFailure) throw cause;
    // A dropped connection surfaces as a bare word such as "terminated".
    throw new ApiChatFailure(
      "unavailable",
      `${endpoint.definition.label} stopped responding partway through. Please retry.`,
    );
  }
}
