// @effect-diagnostics nodeBuiltinImport:off -- The pinned HTTP adapter binds each request to its validated DNS address.
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeStream from "node:stream";
import { isBlockedHost, SafeFetchError } from "./safeFetch.ts";

type Address = { address: string; family: number };
type Resolver = (host: string) => Promise<Address[]>;

export async function resolvePublicAddress(
  host: string,
  resolve: Resolver = (name) => NodeDnsPromises.lookup(name, { all: true, verbatim: true }),
): Promise<Address> {
  const hostname = host.replace(/^\[|\]$/g, "");
  if (isBlockedHost(hostname)) throw new SafeFetchError("Host not allowed", 403);
  const family = NodeNet.isIP(hostname);
  const addresses = family ? [{ address: hostname, family }] : await resolve(hostname);
  if (!addresses.length) throw new SafeFetchError("No public address found", 502);
  if (addresses.some((row) => !NodeNet.isIP(row.address) || isBlockedHost(row.address))) {
    throw new SafeFetchError("Host not allowed", 403);
  }
  return addresses[0]!;
}

/** One GET/HEAD hop, pinned to the address validated above, with normal TLS verification. */
export const publicFetch: typeof fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.port && !["80", "443"].includes(url.port))
  )
    throw new SafeFetchError("URL not allowed", 400);
  const method = init.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") throw new SafeFetchError("Method not allowed", 405);
  const address = await resolvePublicAddress(url.hostname);
  init.signal?.throwIfAborted();
  // Node may request either a single record or an all-addresses result. Neither
  // form performs another DNS lookup, so rebinding cannot change the connection.
  const pinnedLookup: NodeNet.LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [address]);
    else callback(null, address.address, address.family);
  };
  const headers = new Headers(init.headers);
  headers.set("accept-encoding", "identity");
  return new Promise<Response>((resolve, reject) => {
    const request = (url.protocol === "https:" ? NodeHttps.request : NodeHttp.request)(
      url,
      {
        method,
        headers: Object.fromEntries(headers),
        lookup: pinnedLookup,
        signal: init.signal ?? undefined,
        agent: false,
      },
      (upstream) => {
        if (
          upstream.headers["content-encoding"] &&
          upstream.headers["content-encoding"] !== "identity"
        ) {
          upstream.destroy();
          reject(new SafeFetchError("Compressed upstream response is not supported", 502));
          return;
        }
        const responseHeaders = new Headers();
        for (const key of ["content-type", "content-length", "location"]) {
          const value = upstream.headers[key];
          if (typeof value === "string") responseHeaders.set(key, value);
        }
        const status = upstream.statusCode ?? 502;
        const empty = method === "HEAD" || [204, 205, 304].includes(status);
        if (empty) upstream.resume();
        resolve(
          new Response(
            empty ? null : (NodeStream.Readable.toWeb(upstream) as ReadableStream<Uint8Array>),
            {
              status,
              headers: responseHeaders,
            },
          ),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
};
