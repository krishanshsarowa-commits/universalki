import { PreviewTabId, type PreviewAutomationWorkflowStep } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { chromium } from "playwright-core";

import {
  WORKFLOW_STEP_LIMIT,
  appendWorkflowStep,
  coalesceWorkflowInputSteps,
  createWorkflowRecorder,
  sanitizeWorkflowStep,
} from "./BrowserWorkflowRecorder.ts";

describe("BrowserWorkflowRecorder sanitization and limits", () => {
  it("redacts passwords, OTP codes, credit cards, and API keys server-side", () => {
    const pw = sanitizeWorkflowStep({
      action: "input",
      url: "https://shop.test/login",
      timestamp: "2026-11-30T10:00:00.000Z",
      ariaLabel: "Password",
      value: "hunter2!",
    });
    expect(pw?.value).toBe("<password>");

    const otp = sanitizeWorkflowStep({
      action: "input",
      url: "https://shop.test/2fa",
      timestamp: "2026-11-30T10:00:01.000Z",
      ariaLabel: "One-time code",
      value: "948201",
    });
    expect(otp?.value).toBe("<code/otp>");

    const key = sanitizeWorkflowStep({
      action: "input",
      url: "https://shop.test/settings",
      timestamp: "2026-11-30T10:00:02.000Z",
      ariaLabel: "Notes",
      value: "sk-proj-abcdef1234567890abcdef12",
    });
    expect(key?.value).toBe("<secret>");

    const card = sanitizeWorkflowStep({
      action: "input",
      url: "https://shop.test/pay",
      timestamp: "2026-11-30T10:00:03.000Z",
      ariaLabel: "Reference",
      value: "4111 1111 1111 1111",
    });
    expect(card?.value).toBe("<secret>");
  });

  it("caps recorded steps at 500 and coalesces consecutive edits to the same input", () => {
    const steps: Array<PreviewAutomationWorkflowStep> = [];
    for (let i = 0; i < WORKFLOW_STEP_LIMIT + 25; i += 1) {
      appendWorkflowStep(steps, {
        action: "click",
        url: "https://shop.test/",
        timestamp: "2026-11-30T10:00:00.000Z",
        selector: `#btn-${i}`,
      });
    }
    expect(steps).toHaveLength(WORKFLOW_STEP_LIMIT);
    expect(steps[0]?.selector).toBe("#btn-25");

    const coalesced = coalesceWorkflowInputSteps([
      {
        action: "input",
        url: "https://shop.test/",
        timestamp: "2026-11-30T10:00:00.000Z",
        selector: 'input[name="q"]',
        value: "la",
      },
      {
        action: "input",
        url: "https://shop.test/",
        timestamp: "2026-11-30T10:00:01.000Z",
        selector: 'input[name="q"]',
        value: "laptop",
      },
    ]);
    expect(coalesced).toHaveLength(1);
    expect(coalesced[0]?.value).toBe("laptop");
  });

  it.live(
    "captures clicks, SPA navigation, and redacts password/OTP/card/API-key in real Chromium",
    () =>
      Effect.gen(function* () {
        const browser = yield* Effect.acquireRelease(
          Effect.promise(() => chromium.launch({ headless: true })),
          (launched) => Effect.promise(() => launched.close()),
        );
        const context = yield* Effect.promise(() => browser.newContext());
        const page = yield* Effect.promise(() => context.newPage());
        yield* Effect.promise(() =>
          page.route("http://shop.local/**", (route) =>
            route.fulfill({
              status: 200,
              contentType: "text/html",
              body: `<!doctype html><html><body>
                <label>Query <input id="q" type="text"></label>
                <label>Password <input id="pw" type="password"></label>
                <label>Verification <input id="otp" autocomplete="one-time-code"></label>
                <label>Note A <input id="card" type="text"></label>
                <label>Note B <input id="apikey" type="text"></label>
                <button id="go" type="button" onclick="history.pushState({}, '', '/done')">Continue</button>
              </body></html>`,
            }),
          ),
        );
        yield* Effect.promise(() => page.goto("http://shop.local/start"));
        const cdp = yield* Effect.promise(() => context.newCDPSession(page));
        const recorder = createWorkflowRecorder(page, cdp);

        const started = yield* Effect.promise(() => recorder.start(PreviewTabId.make("tab-1")));
        expect(started.recording).toBe(true);
        expect(started.startUrl).toBe("http://shop.local/start");

        yield* Effect.promise(async () => {
          await page.fill("#q", "espresso");
          await page.fill("#pw", "MyRealSecretPass99!");
          await page.fill("#otp", "739104");
          await page.fill("#card", "4111 1111 1111 1111");
          await page.fill("#apikey", "sk-proj-RealSecretKey1234567890");
          await page.click("#go");
        });

        expect(recorder.status().recording).toBe(true);
        expect(recorder.status().stepCount).toBeGreaterThanOrEqual(5);

        const result = yield* Effect.promise(() => recorder.stop());
        expect(recorder.status().recording).toBe(false);

        const serialized = JSON.stringify(result);
        expect(serialized).toContain("espresso");
        expect(serialized).toContain("<password>");
        expect(serialized).toContain("<code/otp>");
        expect(serialized).toContain("<secret>");
        expect(serialized).toContain("http://shop.local/done");
        expect(serialized).not.toContain("MyRealSecretPass99!");
        expect(serialized).not.toContain("739104");
        expect(serialized).not.toContain("4111 1111 1111 1111");
        expect(serialized).not.toContain("sk-proj-RealSecretKey1234567890");
      }).pipe(Effect.scoped),
  );
});
