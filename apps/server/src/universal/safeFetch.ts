// Validate protocol and host on every redirect before opening a public page.

export const BLOCKED_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./, // link-local / cloud metadata
  /^\[?::1\]?$/, // IPv6 loopback
  /^\[?f[cd][0-9a-f]{2}:/i, // IPv6 unique-local
  /^\[?fe80:/i, // IPv6 link-local
  /\.(local|internal|localdomain)$/i,
];

export function isBlockedHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(host)) || host.endsWith(".localhost")) return true;
  if (host.includes(":")) {
    // Permit global unicast only; mapped IPv4, NAT64, link-local, multicast,
    // transition mechanisms and special-purpose prefixes are not destinations.
    const words = host.split(":");
    const first = parseInt(words[0] ?? "", 16);
    const second = parseInt(words[1] || "0", 16);
    return (
      !Number.isFinite(first) ||
      first < 0x2000 ||
      first > 0x3fff ||
      first === 0x2002 ||
      (first === 0x2001 && (second < 0x0200 || second === 0x0db8))
    );
  }
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const [a = 0, b = 0, c = 0] = host.split(".").map(Number);
    return (
      a === 0 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  return !host.includes(".") || /\.(local|internal|localdomain)$/.test(host);
}

/** Thrown when a URL (initial or any redirect target) fails the SSRF guard. */
// @effect-diagnostics-next-line extendsNativeError:off - thrown in promise code and matched with instanceof
export class SafeFetchError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "SafeFetchError";
    this.status = status;
  }
}

export interface SafeFetchOptions {
  /** Transport that validates and pins DNS resolution (required by page reader). */
  fetcher?: typeof fetch;
  /** Allowed URL schemes (default: https only). */
  allowedProtocols?: string[];
  /** Max redirect hops before giving up (default: 5). */
  maxRedirects?: number;
}

/**
 * fetch() that re-runs the protocol + host guard on the initial URL and every
 * redirect hop. Throws SafeFetchError (with an HTTP status) on a blocked URL or
 * too many redirects.
 */
export async function safeFetch(
  target: string,
  init: RequestInit,
  opts: SafeFetchOptions = {},
): Promise<Response> {
  const protocols = opts.allowedProtocols ?? ["https:"];
  const maxRedirects = opts.maxRedirects ?? 5;

  let current = target;
  let requestInit = { ...init, headers: new Headers(init.headers) };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      throw new SafeFetchError("Invalid redirect target", 502);
    }
    if (!protocols.includes(parsed.protocol)) {
      throw new SafeFetchError(`Protocol not allowed: ${parsed.protocol}`, 400);
    }
    if (
      parsed.username ||
      parsed.password ||
      (parsed.port && parsed.port !== "80" && parsed.port !== "443")
    ) {
      throw new SafeFetchError("URL credentials or port not allowed", 400);
    }
    if (isBlockedHost(parsed.hostname)) {
      throw new SafeFetchError("Host not allowed", 403);
    }

    const resp = await (opts.fetcher ?? fetch)(parsed.toString(), {
      ...requestInit,
      redirect: "manual",
    });
    const location = resp.status >= 300 && resp.status < 400 ? resp.headers.get("location") : null;
    if (!location) {
      // Node transports construct a Response, whose native url starts empty.
      if (!resp.url) Object.defineProperty(resp, "url", { value: parsed.toString() });
      return resp;
    }

    // Redirect: drop the body, resolve the next hop, re-validate on the next loop.
    await resp.body?.cancel();
    let next: URL;
    try {
      next = new URL(location, parsed);
    } catch {
      throw new SafeFetchError("Invalid redirect target", 502);
    }
    if (next.origin !== parsed.origin) {
      requestInit.headers.delete("authorization");
      requestInit.headers.delete("cookie");
      requestInit.headers.delete("proxy-authorization");
    }
    current = next.toString();
  }
  throw new SafeFetchError("Too many redirects", 502);
}
