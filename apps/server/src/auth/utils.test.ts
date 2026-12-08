import { describe, expect, it } from "vite-plus/test";

import {
  deriveAuthClientMetadata,
  resolveSecretAnswerRoute,
  resolveSessionCookieName,
} from "./utils.ts";

describe("secret answer transport", () => {
  const serve = {
    "x-forwarded-for": "100.64.0.2",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "workstation.tailnet.ts.net",
    "tailscale-user-login": "test@example.invalid",
  };

  it.each([
    ["::ffff:127.0.0.1", {}, true, "local"],
    ["127.0.0.1", {}, false, "unavailable"],
    ["127.0.0.1", serve, false, "tailscale"],
    ["127.0.0.1", { ...serve, "tailscale-user-login": "" }, true, "unavailable"],
    ["192.168.1.20", serve, false, "unavailable"],
    ["100.64.0.2", serve, false, "unavailable"],
  ] as const)("checks the current socket from %s", (remoteAddress, headers, desktop, expected) => {
    expect(resolveSecretAnswerRoute({ headers, source: { remoteAddress } } as never, desktop)).toBe(
      expected,
    );
  });

  it("authorizes secret answers arriving over loopback through the active HTTPS tunnel host", () => {
    const tunnelHeaders = {
      host: "bright-star-42.trycloudflare.com",
      "x-forwarded-proto": "https",
      "cf-visitor": '{"scheme":"https"}',
    };
    expect(
      resolveSecretAnswerRoute(
        { headers: tunnelHeaders, source: { remoteAddress: "127.0.0.1" } } as never,
        false,
        "bright-star-42.trycloudflare.com",
      ),
    ).toBe("tunnel");
    // Wrong host, missing TLS proof, or non-loopback peer are rejected.
    expect(
      resolveSecretAnswerRoute(
        { headers: tunnelHeaders, source: { remoteAddress: "127.0.0.1" } } as never,
        false,
        "other-host.trycloudflare.com",
      ),
    ).toBe("unavailable");
    expect(
      resolveSecretAnswerRoute(
        {
          headers: { host: "bright-star-42.trycloudflare.com" },
          source: { remoteAddress: "127.0.0.1" },
        } as never,
        false,
        "bright-star-42.trycloudflare.com",
      ),
    ).toBe("unavailable");
    expect(
      resolveSecretAnswerRoute(
        { headers: tunnelHeaders, source: { remoteAddress: "192.168.1.20" } } as never,
        false,
        "bright-star-42.trycloudflare.com",
      ),
    ).toBe("unavailable");
  });
});

describe("deriveAuthClientMetadata", () => {
  it("records the forwarded client address of a request proxied by Tailscale Serve", () => {
    const metadata = deriveAuthClientMetadata({
      request: {
        headers: {
          "x-forwarded-for": "100.64.0.2",
          "x-forwarded-host": "host-a.tailnet-name.ts.net",
          "x-forwarded-proto": "https",
        },
        source: { remoteAddress: "127.0.0.1" },
      } as never,
    });

    expect(metadata.ipAddress).toBe("100.64.0.2");

    const direct = deriveAuthClientMetadata({
      request: {
        headers: { "x-forwarded-for": "100.64.0.2" },
        source: { remoteAddress: "192.168.1.20" },
      } as never,
    });
    expect(direct.ipAddress).toBe("192.168.1.20");
  });
});

describe("session cookie isolation", () => {
  it("isolates loopback web servers by port and server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/t3-agent-one",
      environmentId: "environment-one",
      development: true,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/t3-agent-two",
      environmentId: "environment-two",
      development: true,
    });

    expect(first).toMatch(/^t3_session_5775_[a-f0-9]{12}$/);
    expect(second).toMatch(/^t3_session_5775_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });

  // regression: #8085 isolate remote web session cookies
  it("isolates remote web servers by server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 3773,
      host: "192.168.1.50",
      instanceKey: "/srv/t3-one",
      environmentId: "environment-one",
      development: false,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "192.168.1.50",
      instanceKey: "/srv/t3-two",
      environmentId: "environment-two",
      development: false,
    });

    expect(first).toMatch(/^t3_session_[a-f0-9]{12}$/);
    expect(second).toMatch(/^t3_session_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });
});
