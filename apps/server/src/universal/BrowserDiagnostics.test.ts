import { describe, expect, it } from "@effect/vitest";

import {
  boundedHeaders,
  consoleLogEntries,
  downloadEntries,
  networkLogEntries,
  redactBodyPreview,
  sanitizeNetworkUrl,
} from "./BrowserDiagnostics.ts";

describe("BrowserDiagnostics", () => {
  it("redacts sensitive headers while keeping ordinary headers", () => {
    expect(
      boundedHeaders({
        authorization: "Bearer super-secret-token",
        cookie: "session=abc123",
        "set-cookie": "sid=xyz; HttpOnly",
        "x-api-key": "sk-live-secret",
        "content-type": "application/json",
        "x-author": "Ada",
      }),
    ).toEqual({
      authorization: "<REDACTED>",
      cookie: "<REDACTED>",
      "set-cookie": "<REDACTED>",
      "x-api-key": "<REDACTED>",
      "content-type": "application/json",
      "x-author": "Ada",
    });
  });

  it("strips embedded credentials and sensitive query params from URLs", () => {
    const clean = sanitizeNetworkUrl(
      "https://alice:hunter2@api.example.com/v1/export?api_key=sk-123&token=abc&page=2&sort=asc",
    );
    expect(clean).not.toContain("alice");
    expect(clean).not.toContain("hunter2");
    expect(clean).not.toContain("sk-123");
    expect(clean).not.toContain("abc");
    expect(clean).toContain("page=2");
    expect(clean).toContain("sort=asc");
    expect(clean).toContain("api_key=%3CREDACTED%3E");
  });

  it("masks credential-named JSON fields in response body previews", () => {
    const body = redactBodyPreview(
      '{"ok":true,"accessToken":"secret-val","sessionId":999,"tokens":12,"author":"Ada"}',
    );
    expect(body).toContain('"accessToken":"<REDACTED>"');
    expect(body).toContain('"sessionId":"<REDACTED>"');
    expect(body).toContain('"tokens":12');
    expect(body).toContain('"author":"Ada"');
  });

  it("filters console, network, and download entries cleanly", () => {
    const consoleRes = consoleLogEntries(
      [
        { level: "info", text: "boot", timestamp: "2026-11-30T10:00:00.000Z" },
        { level: "error", text: "boom", timestamp: "2026-11-30T10:05:00.000Z" },
      ],
      { level: "error", since: "2026-11-30T10:01:00.000Z", limit: 5 },
    );
    expect(consoleRes.consoleEntries).toHaveLength(1);
    expect(consoleRes.consoleEntries[0]?.text).toBe("boom");

    const networkRes = networkLogEntries(
      [
        {
          url: "https://shop.test/api/items",
          method: "GET",
          status: 200,
          failed: false,
          timestamp: "2026-11-30T10:00:00.000Z",
        },
        {
          url: "https://shop.test/api/checkout",
          method: "POST",
          status: 500,
          failed: false,
          timestamp: "2026-11-30T10:00:01.000Z",
        },
      ],
      { method: "post", statusMin: 500 },
    );
    expect(networkRes.networkEntries).toHaveLength(1);
    expect(networkRes.networkEntries[0]?.url).toBe("https://shop.test/api/checkout");

    const downloads = downloadEntries(
      [
        {
          fileName: "report.csv",
          path: "/tmp/report.csv",
          sizeBytes: 42,
          url: "https://shop.test/report.csv?token=secret123",
          completedAt: "2026-11-30T10:00:02.000Z",
        },
      ],
      { limit: 10 },
    );
    expect(downloads.downloads[0]?.url).not.toContain("secret123");
  });
});
