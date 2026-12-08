import type { AdvertisedEndpoint } from "@t3tools/contracts";

import type { ServerClientSessionRecord } from "~/environments/primary";

/** Settings → Phones: each code lives 2 minutes and the page replaces it before then. */
export const PHONE_CODE_TTL_SECONDS = 120;
/** Replace a little early, so the phone never scans a code that dies on the way. */
export const PHONE_CODE_REFRESH_MS = (PHONE_CODE_TTL_SECONDS - 5) * 1000;

/** "K7QM2XWD9FHT" → "K7QM 2XWD 9FHT". The server ignores spaces and case. */
export function groupPairingCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, "$1 ");
}

const isAvailable = (endpoint: AdvertisedEndpoint) => endpoint.status !== "unavailable";
const isTailscale = (endpoint: AdvertisedEndpoint) =>
  endpoint.id.startsWith("tailscale-ip:") || endpoint.id.startsWith("tailscale-magicdns:");
export const isUniversalTunnelEndpoint = (endpoint: AdvertisedEndpoint | null | undefined) =>
  Boolean(endpoint?.id.startsWith("universal-tunnel:"));

export interface PhoneRoutes {
  /** The PC's address on the home network. */
  readonly home: AdvertisedEndpoint | null;
  /** The PC's remote address (Cloudflare/Custom HTTPS tunnel or Tailscale), for away from home. */
  readonly away: AdvertisedEndpoint | null;
}

export function phoneRoutes(
  endpoints: ReadonlyArray<AdvertisedEndpoint>,
  tunnelPublicUrl?: string | null,
): PhoneRoutes {
  const available = endpoints.filter(isAvailable);
  const tunnelEndpoint = tunnelPublicUrl
    ? ({
        id: `universal-tunnel:${tunnelPublicUrl}`,
        label: "HTTPS Tunnel",
        httpBaseUrl: tunnelPublicUrl,
        reachability: "public",
        status: "available",
      } as unknown as AdvertisedEndpoint)
    : null;
  return {
    home: available.find((endpoint) => endpoint.id.startsWith("desktop-lan:")) ?? null,
    away:
      tunnelEndpoint ??
      available.find((endpoint) => endpoint.id.startsWith("tailscale-ip:")) ??
      available.find(isTailscale) ??
      null,
  };
}

/** An address as people read it: "http://192.168.1.10:3773", without the trailing slash. */
export function displayAddress(url: string): string {
  return url.replace(/\/$/, "");
}

/** The address the QR code carries: prefers home Wi-Fi by default, or the requested route. */
export function pairingBaseUrl(
  routes: PhoneRoutes,
  prefer: "home" | "away" = "home",
): string | null {
  return prefer === "away"
    ? (routes.away?.httpBaseUrl ?? routes.home?.httpBaseUrl ?? null)
    : (routes.home?.httpBaseUrl ?? routes.away?.httpBaseUrl ?? null);
}

/** Signed-in phones, connected ones first, then the most recently seen. */
export function phoneSessions(
  sessions: ReadonlyArray<ServerClientSessionRecord>,
): ReadonlyArray<ServerClientSessionRecord> {
  const lastSeen = (session: ServerClientSessionRecord) =>
    Date.parse(session.lastConnectedAt ?? session.issuedAt);
  return sessions
    .filter((session) => session.client.deviceType === "mobile" && !session.current)
    .toSorted(
      (left, right) =>
        Number(right.connected) - Number(left.connected) || lastSeen(right) - lastSeen(left),
    );
}

/** A phone that signed in after pairing started: the code on screen was used. */
export function newlyPairedPhone(
  phones: ReadonlyArray<ServerClientSessionRecord>,
  pairingStartedAt: number,
): ServerClientSessionRecord | null {
  return phones.find((phone) => Date.parse(phone.issuedAt) >= pairingStartedAt) ?? null;
}

function isTailnetAddress(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

function isHomeAddress(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 || (a === 192 && b === 168) || (a === 172 && b !== undefined && b >= 16 && b <= 31)
  );
}

function howConnected(ip: string | undefined): string | null {
  if (ip === undefined) return null;
  if (isTailnetAddress(ip)) return "over Tailscale";
  if (isHomeAddress(ip)) return "on home Wi-Fi";
  return null;
}

function ago(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

const dayMonth = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/**
 * One line under a phone's name: system, whether it's connected and how, when paired. The route
 * comes only from the live connection: `client.ipAddress` is where the phone was when it paired.
 */
export function describePhone(session: ServerClientSessionRecord, now: number): string {
  const route = session.connected ? howConnected(session.connectedFrom) : null;
  const seen = session.connected
    ? "connected now"
    : session.lastConnectedAt
      ? `last seen ${ago(now - Date.parse(session.lastConnectedAt))}`
      : "not connected yet";
  return [
    session.client.os,
    route ? `${seen}, ${route}` : seen,
    `paired ${dayMonth(session.issuedAt)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The name a new phone gets on this PC until it says its own. */
export function phonePairingLabel(now: Date): string {
  return `Phone, paired ${now.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

/** "1:25": what's left of a code. */
export function formatCodeTimeLeft(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
