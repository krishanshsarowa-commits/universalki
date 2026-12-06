/**
 * Web search for API-key chats, ported from the 0.1.0 search function. Keyless engines work out of
 * the box; a Brave or Tavily key, if configured, is preferred. A failure is reported as a failure,
 * never as "no results", so the model and the person can tell the difference.
 */
export interface SearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
}

export type SearchOutcome =
  | { readonly status: "ok"; readonly results: ReadonlyArray<SearchResult> }
  | { readonly status: "no-results" | "unavailable"; readonly results: readonly [] };

export const BRAVE_SEARCH_KEY_ENV = "UNIVERSALKI_BRAVE_SEARCH_KEY";
export const TAVILY_SEARCH_KEY_ENV = "UNIVERSALKI_TAVILY_SEARCH_KEY";

const REQUEST_TIMEOUT_MS = 6_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_QUERY_CHARS = 500;
const RANK_CONSTANT = 60;
const BROWSER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36";

type EngineResult = ReadonlyArray<SearchResult> | "failed";

const STOPWORDS = new Set(
  "the and for are was were who whom whose what when where why how which with from that this these those does did can could will would should about into your you our their there has have had not but".split(
    " ",
  ),
);

/**
 * Keyless engines sometimes answer a rare query with results about nothing in it. This is the share
 * of the question's significant words a result mentions: results mentioning none are dropped, and
 * the rest rank by how much they cover. Real answers often use other forms of a word ("Democrats
 * win Congress" for "who is winning"), so one word is enough to stay in the list.
 */
export function relevanceOf(query: string, result: SearchResult): number {
  const terms = [
    ...new Set(
      (query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(
        (term) => !STOPWORDS.has(term),
      ),
    ),
  ];
  if (terms.length === 0) return 1;
  const haystack = `${result.title} ${result.snippet} ${result.url}`.toLowerCase();
  return terms.filter((term) => haystack.includes(term)).length / terms.length;
}

async function boundedText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error("Search response is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchText(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  transport: typeof fetch,
): Promise<string | undefined> {
  try {
    const response = await transport(url, {
      ...init,
      redirect: "follow",
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    return await boundedText(response);
  } catch {
    return undefined;
  }
}

const fromCodePoint = (code: number): string =>
  code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";

const decodeEntities = (value: string): string =>
  value
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&#(\d+);/g, (_match, code: string) => fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();

export function parseRss(xml: string, count: number): ReadonlyArray<SearchResult> {
  const results: Array<SearchResult> = [];
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const field = (name: string) => {
      const match = item?.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
      return match?.[1] ? decodeEntities(match[1]) : "";
    };
    const title = field("title");
    const url = field("link");
    if (title && url) results.push({ title, url, snippet: field("description") || title });
    if (results.length >= count) break;
  }
  return results;
}

function decodeDuckDuckGoUrl(href: string): string {
  if (!href.includes("uddg=")) return href;
  try {
    const url = new URL(href.startsWith("//") ? `https:${href}` : href, "https://duckduckgo.com");
    return decodeURIComponent(url.searchParams.get("uddg") ?? href);
  } catch {
    return href;
  }
}

function isDuckDuckGoLink(value: string): boolean {
  try {
    return new URL(value, "https://duckduckgo.com").hostname.endsWith("duckduckgo.com");
  } catch {
    return true;
  }
}

export function parseDuckDuckGoLite(html: string, count: number): ReadonlyArray<SearchResult> {
  const links = [
    ...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g),
  ];
  const snippets = [...html.matchAll(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)];
  return links
    .flatMap((link, index) => {
      const url = decodeDuckDuckGoUrl(link[1] ?? "");
      const title = decodeEntities(link[2] ?? "");
      // Sponsored results and DuckDuckGo's own pages link back to duckduckgo.com.
      return url && title && !isDuckDuckGoLink(url)
        ? [{ title, url, snippet: decodeEntities(snippets[index]?.[1] ?? "") || title }]
        : [];
    })
    .slice(0, count);
}

const engines = (query: string, env: NodeJS.ProcessEnv, transport: typeof fetch) => {
  const encoded = encodeURIComponent(query);
  const rss = { "user-agent": BROWSER_AGENT, accept: "application/rss+xml,application/xml" };
  const list: Array<{
    readonly weight: number;
    readonly run: (signal: AbortSignal) => Promise<EngineResult>;
  }> = [];
  const brave = env[BRAVE_SEARCH_KEY_ENV]?.trim();
  if (brave) {
    list.push({
      weight: 1.5,
      run: async (signal) => {
        const text = await fetchText(
          `https://api.search.brave.com/res/v1/web/search?q=${encoded}&count=10`,
          { headers: { accept: "application/json", "x-subscription-token": brave } },
          signal,
          transport,
        );
        if (text === undefined) return "failed";
        const body = JSON.parse(text) as {
          web?: { results?: ReadonlyArray<{ title?: string; url?: string; description?: string }> };
        };
        return (body.web?.results ?? []).flatMap((item) =>
          item.title && item.url
            ? [
                {
                  title: decodeEntities(item.title),
                  url: item.url,
                  snippet: decodeEntities(item.description ?? item.title),
                },
              ]
            : [],
        );
      },
    });
  }
  const tavily = env[TAVILY_SEARCH_KEY_ENV]?.trim();
  if (tavily) {
    list.push({
      weight: 1.5,
      run: async (signal) => {
        const text = await fetchText(
          "https://api.tavily.com/search",
          {
            method: "POST",
            headers: { authorization: `Bearer ${tavily}`, "content-type": "application/json" },
            body: JSON.stringify({ query, max_results: 10, search_depth: "basic" }),
          },
          signal,
          transport,
        );
        if (text === undefined) return "failed";
        const body = JSON.parse(text) as {
          results?: ReadonlyArray<{ title?: string; url?: string; content?: string }>;
        };
        return (body.results ?? []).flatMap((item) =>
          item.title && item.url
            ? [{ title: item.title, url: item.url, snippet: item.content ?? item.title }]
            : [],
        );
      },
    });
  }
  // Weights reflect a test on real queries: DuckDuckGo gave direct links to the right pages, Google
  // News is good for current events but its links are redirects, and Bing's feed is the noisiest.
  list.push(
    {
      weight: 1,
      run: async (signal) => {
        const text = await fetchText(
          `https://lite.duckduckgo.com/lite/?q=${encoded}&kl=&kp=-1`,
          { headers: { "user-agent": BROWSER_AGENT, accept: "text/html" } },
          signal,
          transport,
        );
        // A bot check comes back as a normal page with no results in it.
        if (text === undefined || (!text.includes("result-link") && !/no results/i.test(text))) {
          return "failed";
        }
        return parseDuckDuckGoLite(text, 10);
      },
    },
    {
      weight: 0.8,
      run: async (signal) => {
        const text = await fetchText(
          `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`,
          { headers: rss },
          signal,
          transport,
        );
        return text === undefined ? "failed" : parseRss(text, 8);
      },
    },
    {
      weight: 0.6,
      run: async (signal) => {
        const text = await fetchText(
          `https://www.bing.com/search?q=${encoded}&format=rss&count=20`,
          { headers: rss },
          signal,
          transport,
        );
        return text === undefined ? "failed" : parseRss(text, 10);
      },
    },
  );
  return list;
};

function canonicalUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of Array.from(url.searchParams.keys())) {
      if (/^(utm_|fbclid$|gclid$|ref$|source$)/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.replace(/^www\./, "");
    return url.toString();
  } catch {
    return value;
  }
}

/** Combine independent engine rankings by reciprocal rank, at most two results per site. */
export function fuseResults(
  resultSets: ReadonlyArray<ReadonlyArray<SearchResult>>,
  maxResults: number,
  weights: ReadonlyArray<number> = [],
  relevance: (result: SearchResult) => number = () => 1,
): ReadonlyArray<SearchResult> {
  const fused = new Map<string, { result: SearchResult; score: number }>();
  for (const [set, results] of resultSets.entries()) {
    results.forEach((result, index) => {
      const key = canonicalUrl(result.url);
      const score =
        ((weights[set] ?? 1) * (0.4 + 0.6 * relevance(result))) / (RANK_CONSTANT + index + 1);
      const existing = fused.get(key);
      if (existing) {
        existing.score += score;
        if (result.snippet.length > existing.result.snippet.length) {
          existing.result = { ...existing.result, snippet: result.snippet };
        }
      } else {
        fused.set(key, { result, score });
      }
    });
  }
  const perSite = new Map<string, number>();
  return [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .flatMap(({ result }) => {
      let site = result.url;
      try {
        site = new URL(result.url).hostname;
      } catch {
        // Keep the URL as the grouping key.
      }
      const seen = perSite.get(site) ?? 0;
      if (seen >= 2) return [];
      perSite.set(site, seen + 1);
      return [result];
    })
    .slice(0, maxResults);
}

export async function searchWeb(
  rawQuery: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<SearchOutcome> {
  const query = rawQuery.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_CHARS);
  const list = engines(query, env, transport);
  const settled = await Promise.all(
    list.map((engine) => engine.run(signal).catch((): EngineResult => "failed")),
  );
  if (settled.every((result) => result === "failed")) {
    return { status: "unavailable", results: [] };
  }
  const results = fuseResults(
    settled.map((result) =>
      result === "failed" ? [] : result.filter((entry) => relevanceOf(query, entry) > 0),
    ),
    8,
    list.map((engine) => engine.weight),
    (entry) => relevanceOf(query, entry),
  );
  return results.length ? { status: "ok", results } : { status: "no-results", results: [] };
}
