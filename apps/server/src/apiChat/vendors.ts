/**
 * The services UniversalKi Chat can reach with an API key, and how to list their models.
 * Plain data and fetch: both the driver (status checks) and the agent process (chat) use this.
 */
import type { UniversalApiVendor } from "@t3tools/contracts";

export type WireFormat = "openai" | "anthropic" | "google";

export interface ApiVendorDefinition {
  readonly label: string;
  readonly wire: WireFormat;
  readonly baseUrl: string;
  readonly needsKey: boolean;
  /** `stream_options` is an OpenAI extension that strict OpenAI-compatible services reject. */
  readonly streamUsage: boolean;
  readonly headers?: Readonly<Record<string, string>>;
}

export const API_VENDORS: Readonly<Record<UniversalApiVendor, ApiVendorDefinition>> = {
  openai: {
    label: "OpenAI",
    wire: "openai",
    baseUrl: "https://api.openai.com/v1",
    needsKey: true,
    streamUsage: true,
  },
  anthropic: {
    label: "Anthropic",
    wire: "anthropic",
    baseUrl: "https://api.anthropic.com",
    needsKey: true,
    streamUsage: false,
  },
  google: {
    label: "Google Gemini",
    wire: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    needsKey: true,
    streamUsage: false,
  },
  mistral: {
    label: "Mistral",
    wire: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    needsKey: true,
    streamUsage: false,
  },
  nvidia: {
    label: "NVIDIA",
    wire: "openai",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    needsKey: true,
    streamUsage: false,
  },
  openrouter: {
    label: "OpenRouter",
    wire: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    needsKey: true,
    streamUsage: true,
    headers: { "HTTP-Referer": "https://universalki.com", "X-Title": "UniversalKi" },
  },
  ollama: {
    label: "Ollama",
    wire: "openai",
    baseUrl: "http://localhost:11434/v1",
    needsKey: false,
    streamUsage: false,
  },
  custom: {
    label: "OpenAI-compatible service",
    wire: "openai",
    baseUrl: "",
    needsKey: false,
    streamUsage: false,
  },
};

export interface ApiEndpoint {
  readonly vendor: UniversalApiVendor;
  readonly definition: ApiVendorDefinition;
  readonly baseUrl: string;
  readonly apiKey: string;
}

export const UNIVERSAL_API_KEY_ENV = "UNIVERSALKI_API_KEY";
export const UNIVERSAL_API_VENDOR_ENV = "UNIVERSALKI_API_VENDOR";
export const UNIVERSAL_API_BASE_URL_ENV = "UNIVERSALKI_API_BASE_URL";

export function resolveApiEndpoint(input: {
  readonly vendor: UniversalApiVendor;
  readonly baseUrl?: string | undefined;
  readonly apiKey?: string | undefined;
}): ApiEndpoint {
  const definition = API_VENDORS[input.vendor];
  const configured = input.baseUrl?.trim();
  const baseUrl = (configured || definition.baseUrl).replace(/\/+$/, "");
  return {
    vendor: input.vendor,
    definition,
    // Ollama's chat API lives under /v1, and people usually enter just the server's address.
    baseUrl: input.vendor === "ollama" && !baseUrl.endsWith("/v1") ? `${baseUrl}/v1` : baseUrl,
    apiKey: input.apiKey?.trim() ?? "",
  };
}

/** Request headers for an endpoint. The key only ever travels in a header, never a URL. */
export function apiHeaders(endpoint: ApiEndpoint): Record<string, string> {
  const headers: Record<string, string> = { ...endpoint.definition.headers };
  if (endpoint.definition.wire === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (endpoint.apiKey) headers["x-api-key"] = endpoint.apiKey;
  } else if (endpoint.definition.wire === "google") {
    if (endpoint.apiKey) headers["x-goog-api-key"] = endpoint.apiKey;
  } else if (endpoint.apiKey) {
    headers["authorization"] = `Bearer ${endpoint.apiKey}`;
  }
  return headers;
}

export interface ListedModel {
  readonly id: string;
  readonly name: string;
}

export type ModelListResult =
  | { readonly status: "ready"; readonly models: ReadonlyArray<ListedModel> }
  | { readonly status: "missing-key" | "invalid-key" | "unreachable"; readonly message: string };

const OPENAI_CHAT_MODEL = /^(gpt-|o\d|chatgpt-)/;
/** OpenAI models that answer only on its Responses API, or that can't use tools. */
const OPENAI_NOT_FOR_CHAT =
  /(-pro($|-)|codex|deep-research|computer-use|search-preview|search-api|instruct$)/i;
const NOT_A_CHAT_MODEL =
  /(audio|realtime|transcribe|tts|whisper|dall-e|image|embedding|embed|moderation|rerank|guard|safety|ocr|parse|retriever|detector|calibration|deplot|kosmos|diffusion)/i;
const DATED_SNAPSHOT = /-\d{4}-\d{2}-\d{2}$/;

/**
 * What a new connection starts on, best first. People can pick any model, and when nothing here
 * matches, the service's own order stands.
 */
const PREFERRED_MODELS: Partial<Record<UniversalApiVendor, ReadonlyArray<RegExp>>> = {
  anthropic: [/^claude-opus-5-5/, /^claude-sonnet-5-5/, /^claude-opus/, /^claude-sonnet/],
  google: [/^gemini-flash-latest$/, /^gemini-[\d.]+-flash$/],
  mistral: [/^mistral-large-latest$/, /^mistral-medium-latest$/],
  nvidia: [/nemotron-ultra/, /deepseek-v\d/, /kimi-k\d/, /mistral-large-\d/],
  openrouter: [/^openrouter\/auto$/],
};

function withPreferredFirst(
  vendor: UniversalApiVendor,
  models: ReadonlyArray<ListedModel>,
): ReadonlyArray<ListedModel> {
  for (const pattern of PREFERRED_MODELS[vendor] ?? []) {
    const preferred = models.find((model) => pattern.test(model.id));
    if (preferred) return [preferred, ...models.filter((model) => model !== preferred)];
  }
  return models;
}

const stringField = (value: unknown, key: string): string | undefined => {
  const field = (value as Record<string, unknown> | null | undefined)?.[key];
  return typeof field === "string" && field.length > 0 ? field : undefined;
};

const arrayField = (value: unknown, key: string): ReadonlyArray<unknown> => {
  const field = (value as Record<string, unknown> | null | undefined)?.[key];
  return Array.isArray(field) ? field : [];
};

function parseModels(vendor: UniversalApiVendor, body: unknown): ReadonlyArray<ListedModel> {
  if (vendor === "google") {
    return arrayField(body, "models").flatMap((entry) => {
      const name = stringField(entry, "name")?.replace(/^models\//, "");
      const methods = arrayField(entry, "supportedGenerationMethods");
      if (!name || !methods.includes("generateContent") || NOT_A_CHAT_MODEL.test(name)) return [];
      return [{ id: name, name: stringField(entry, "displayName") ?? name }];
    });
  }
  if (vendor === "ollama") {
    return arrayField(body, "models").flatMap((entry) => {
      const name = stringField(entry, "name");
      return name ? [{ id: name, name }] : [];
    });
  }
  const entries = arrayField(body, "data");
  const created = (entry: unknown): number => {
    const value = (entry as Record<string, unknown> | null | undefined)?.["created"];
    return typeof value === "number" ? value : 0;
  };
  // OpenAI's order is arbitrary: newest first, with dated snapshots after the names people use.
  const ordered =
    vendor === "openai"
      ? entries.toSorted(
          (a, b) =>
            Number(DATED_SNAPSHOT.test(stringField(a, "id") ?? "")) -
              Number(DATED_SNAPSHOT.test(stringField(b, "id") ?? "")) || created(b) - created(a),
        )
      : entries;
  return ordered.flatMap((entry) => {
    const id = stringField(entry, "id");
    if (!id) return [];
    if (vendor === "openai" && (!OPENAI_CHAT_MODEL.test(id) || OPENAI_NOT_FOR_CHAT.test(id))) {
      return [];
    }
    if (vendor !== "anthropic" && vendor !== "openrouter" && NOT_A_CHAT_MODEL.test(id)) return [];
    const capabilities = (entry as Record<string, unknown>)["capabilities"];
    if (
      vendor === "mistral" &&
      (capabilities as Record<string, unknown> | undefined)?.["completion_chat"] === false
    ) {
      return [];
    }
    return [{ id, name: stringField(entry, "display_name") ?? stringField(entry, "name") ?? id }];
  });
}

function modelsUrl(endpoint: ApiEndpoint): string {
  if (endpoint.vendor === "anthropic") return `${endpoint.baseUrl}/v1/models?limit=200`;
  if (endpoint.vendor === "google") return `${endpoint.baseUrl}/models?pageSize=200`;
  if (endpoint.vendor === "ollama") {
    return `${endpoint.baseUrl.replace(/\/v1$/, "")}/api/tags`;
  }
  return `${endpoint.baseUrl}/models`;
}

/**
 * OpenRouter and NVIDIA publish their model lists, so listing says nothing about the key. Only a
 * clear "no" counts: anything else leaves a working key alone.
 */
async function publicListKeyRejected(
  endpoint: ApiEndpoint,
  models: ReadonlyArray<ListedModel>,
  transport: typeof fetch,
  signal: AbortSignal,
): Promise<boolean> {
  if (endpoint.vendor !== "openrouter" && endpoint.vendor !== "nvidia") return false;
  try {
    const response =
      endpoint.vendor === "openrouter"
        ? await transport(`${endpoint.baseUrl}/key`, { headers: apiHeaders(endpoint), signal })
        : // A chat with no messages is refused before any model runs.
          await transport(`${endpoint.baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "content-type": "application/json", ...apiHeaders(endpoint) },
            body: JSON.stringify({ model: models[0]?.id ?? "", messages: [], max_tokens: 1 }),
            signal,
          });
    await response.body?.cancel().catch(() => undefined);
    return response.status === 401 || response.status === 403;
  } catch {
    return false;
  }
}

/** Validates the key by listing models, and names the problem in words a person can act on. */
export async function listApiModels(
  endpoint: ApiEndpoint,
  transport: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(10_000),
): Promise<ModelListResult> {
  const { label, needsKey } = endpoint.definition;
  if (needsKey && !endpoint.apiKey) {
    return { status: "missing-key", message: `Add your ${label} API key to use this provider.` };
  }
  if (!endpoint.baseUrl) {
    return { status: "unreachable", message: "Enter the service's API URL to use this provider." };
  }
  let response: Response;
  try {
    response = await transport(modelsUrl(endpoint), { headers: apiHeaders(endpoint), signal });
  } catch {
    return {
      status: "unreachable",
      message:
        endpoint.vendor === "ollama"
          ? "Ollama isn't responding. Start it, then check again."
          : `${label} can't be reached. Check your connection and the API URL.`,
    };
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    return { status: "invalid-key", message: `${label} rejected this API key.` };
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // Gemini answers a bad key with 400, not 401.
    if (response.status === 400 && /\bapi[ _-]?key\b/i.test(detail)) {
      return { status: "invalid-key", message: `${label} rejected this API key.` };
    }
    return { status: "unreachable", message: `${label} answered with HTTP ${response.status}.` };
  }
  let models: ReadonlyArray<ListedModel>;
  try {
    models = parseModels(endpoint.vendor, await response.json());
  } catch {
    return { status: "unreachable", message: `${label} returned an unreadable model list.` };
  }
  if (await publicListKeyRejected(endpoint, models, transport, signal)) {
    return { status: "invalid-key", message: `${label} rejected this API key.` };
  }
  return { status: "ready", models: withPreferredFirst(endpoint.vendor, models) };
}
