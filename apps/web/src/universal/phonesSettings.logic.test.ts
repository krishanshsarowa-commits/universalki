import type { AdvertisedEndpoint } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ServerClientSessionRecord } from "~/environments/primary";
import {
  describePhone,
  displayAddress,
  formatCodeTimeLeft,
  groupPairingCode,
  newlyPairedPhone,
  pairingBaseUrl,
  phoneRoutes,
  phoneSessions,
  PHONE_CODE_REFRESH_MS,
  PHONE_CODE_TTL_SECONDS,
} from "./phonesSettings.logic";

const endpoint = (id: string, httpBaseUrl: string, status = "available") =>
  ({ id, httpBaseUrl, status }) as unknown as AdvertisedEndpoint;

const session = (overrides: Partial<ServerClientSessionRecord> & { id: string }) =>
  ({
    sessionId: overrides.id,
    subject: "one-time-token",
    scopes: [],
    method: "bearer-access-token",
    client: { deviceType: "mobile", os: "Android", ipAddress: "192.168.1.20" },
    issuedAt: "2026-11-19T10:00:00.000Z",
    expiresAt: "2026-12-19T10:00:00.000Z",
    lastConnectedAt: null,
    connected: false,
    current: false,
    ...overrides,
  }) as unknown as ServerClientSessionRecord;

describe("Settings → Phones", () => {
  it("keeps codes at 2 minutes and replaces them before they run out", () => {
    expect(PHONE_CODE_TTL_SECONDS).toBe(120);
    expect(PHONE_CODE_REFRESH_MS).toBeLessThan(PHONE_CODE_TTL_SECONDS * 1000);
  });

  it("shows the 12-character code in groups of four", () => {
    expect(groupPairingCode("K7QM2XWD9FHT")).toBe("K7QM 2XWD 9FHT");
  });

  it("finds the home and Tailscale addresses, and pairs over the home one", () => {
    const routes = phoneRoutes([
      endpoint("desktop-loopback:3773", "http://127.0.0.1:3773"),
      endpoint("desktop-lan:192.168.1.10", "http://192.168.1.10:3773"),
      endpoint("tailscale-ip:100.101.102.103", "http://100.101.102.103:3773"),
    ]);
    expect(routes.home?.httpBaseUrl).toBe("http://192.168.1.10:3773");
    expect(routes.away?.httpBaseUrl).toBe("http://100.101.102.103:3773");
    expect(pairingBaseUrl(routes)).toBe("http://192.168.1.10:3773");
  });

  it("never offers this PC's own loopback address or an unavailable one", () => {
    const routes = phoneRoutes([
      endpoint("desktop-loopback:3773", "http://127.0.0.1:3773"),
      endpoint("desktop-lan:192.168.1.10", "http://192.168.1.10:3773", "unavailable"),
    ]);
    expect(routes).toEqual({ home: null, away: null });
    expect(pairingBaseUrl(routes)).toBeNull();
  });

  it("prefers an active Cloudflare/HTTPS tunnel for away access and supports pairing over it without LAN", () => {
    const withTunnel = phoneRoutes(
      [endpoint("desktop-lan:192.168.1.10", "http://192.168.1.10:3773")],
      "https://bright-star-42.trycloudflare.com",
    );
    expect(withTunnel.away?.httpBaseUrl).toBe("https://bright-star-42.trycloudflare.com");
    expect(pairingBaseUrl(withTunnel, "home")).toBe("http://192.168.1.10:3773");
    expect(pairingBaseUrl(withTunnel, "away")).toBe("https://bright-star-42.trycloudflare.com");

    const tunnelOnly = phoneRoutes([], "https://bright-star-42.trycloudflare.com");
    expect(tunnelOnly.home).toBeNull();
    expect(pairingBaseUrl(tunnelOnly)).toBe("https://bright-star-42.trycloudflare.com");
  });

  it("lists only phones, connected first, and not this PC's own window", () => {
    const phones = phoneSessions([
      session({ id: "old", lastConnectedAt: "2026-11-16T10:00:00.000Z" }),
      session({ id: "desktop", client: { deviceType: "desktop" } as never, current: true }),
      session({ id: "live", connected: true, lastConnectedAt: "2026-11-15T10:00:00.000Z" }),
      session({ id: "newer", lastConnectedAt: "2026-11-18T10:00:00.000Z" }),
    ]);
    expect(phones.map((phone) => phone.sessionId)).toEqual(["live", "newer", "old"]);
  });

  it("notices the phone that used the code on screen", () => {
    const started = Date.parse("2026-11-19T10:05:00.000Z");
    const phones = [
      session({ id: "before" }),
      session({ id: "new", issuedAt: "2026-11-19T10:06:00.000Z" }),
    ];
    expect(newlyPairedPhone(phones, started)?.sessionId).toBe("new");
    expect(newlyPairedPhone([session({ id: "before" })], started)).toBeNull();
  });

  it("says how a phone is connected now, from its live connection", () => {
    const now = Date.parse("2026-11-19T12:00:00.000Z");
    expect(
      describePhone(session({ id: "a", connected: true, connectedFrom: "192.168.1.20" }), now),
    ).toMatch(/^Android · connected now, on home Wi-Fi · paired /);
    // Paired at home (client.ipAddress), connected now from a friend's Wi-Fi over Tailscale.
    expect(
      describePhone(session({ id: "b", connected: true, connectedFrom: "100.64.0.55" }), now),
    ).toMatch(/^Android · connected now, over Tailscale · paired /);
  });

  it("doesn't guess a route for a phone that isn't connected", () => {
    const now = Date.parse("2026-11-19T12:00:00.000Z");
    expect(
      describePhone(session({ id: "c", lastConnectedAt: "2026-11-16T12:00:00.000Z" }), now),
    ).toMatch(/^Android · last seen 3 days ago · paired /);
    expect(describePhone(session({ id: "d", connected: true }), now)).toMatch(
      /^Android · connected now · paired /,
    );
  });

  it("shows addresses without a trailing slash", () => {
    expect(displayAddress("http://192.168.1.10:3773/")).toBe("http://192.168.1.10:3773");
  });

  it("counts a code down in minutes and seconds", () => {
    expect(formatCodeTimeLeft(85_000)).toBe("1:25");
    expect(formatCodeTimeLeft(-5)).toBe("0:00");
  });
});
