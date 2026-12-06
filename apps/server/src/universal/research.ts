import { safeFetch, SafeFetchError } from "./safeFetch.ts";
import { publicFetch } from "./publicFetch.ts";
import { htmlToText } from "./pageText.ts";

export async function readPublicPage(
  url: string,
  signal: AbortSignal,
  transport: typeof fetch = publicFetch,
): Promise<{ url: string; title: string; content: string; truncated: boolean }> {
  const upstream = await safeFetch(
    url,
    {
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: {
        "user-agent": "UniversalKi-Reader/0.2",
        accept: "text/html,text/plain,application/json",
      },
    },
    { allowedProtocols: ["http:", "https:"], fetcher: transport },
  );
  const type = upstream.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    !upstream.ok ||
    (!type.includes("html") && !type.includes("json") && !type.startsWith("text/")) ||
    Number(upstream.headers.get("content-length")) > 2 * 1024 * 1024
  ) {
    await upstream.body?.cancel();
    throw new SafeFetchError("The page is unavailable, is not text, or exceeds 2 MiB.", 400);
  }
  const reader = upstream.body?.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let raw = "";
  try {
    if (reader)
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 2 * 1024 * 1024) throw new SafeFetchError("The page exceeds 2 MiB.", 413);
        raw += decoder.decode(chunk.value, { stream: true });
      }
    raw += decoder.decode();
  } finally {
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
  const page = type.includes("html") ? htmlToText(raw) : { title: "", text: raw };
  return {
    url: upstream.url || url,
    title: page.title.slice(0, 512),
    content: page.text.slice(0, 50_000),
    truncated: page.text.length > 50_000,
  };
}
