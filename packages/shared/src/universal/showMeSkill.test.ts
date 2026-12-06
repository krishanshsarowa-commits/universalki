import { describe, expect, it } from "@effect/vitest";

import {
  SHOW_ME_PLACEHOLDERS,
  classifySensitiveField,
  containsCreditCardNumber,
  redactSensitiveValue,
  redactWorkflowInputValue,
  showMeDraftFromRecording,
} from "./showMeSkill.ts";

describe("showMeSkill redaction and formatting", () => {
  it("classifies password, OTP, and card/key fields cleanly", () => {
    expect(classifySensitiveField({ type: "password" })).toBe("password");
    expect(classifySensitiveField({ autocomplete: "current-password" })).toBe("password");
    expect(classifySensitiveField({ autocomplete: "one-time-code" })).toBe("otp");
    expect(classifySensitiveField({ values: ["2FA verification code"] })).toBe("otp");
    expect(classifySensitiveField({ autocomplete: "cc-number" })).toBe("secret");
    expect(classifySensitiveField({ values: ["API key"] })).toBe("secret");
    expect(classifySensitiveField({ type: "text", values: ["Search products"] })).toBeNull();
  });

  it("redacts API keys, tokens, and Luhn-valid credit cards even in plain text fields", () => {
    expect(redactSensitiveValue("sk-proj-1234567890abcdef1234567890")).toBe(
      SHOW_ME_PLACEHOLDERS.secret,
    );
    expect(redactSensitiveValue("ghp_1234567890abcdefghij1234567890abcd")).toBe(
      SHOW_ME_PLACEHOLDERS.secret,
    );
    expect(redactSensitiveValue("AKIAIOSFODNN7EXAMPLE")).toBe(SHOW_ME_PLACEHOLDERS.secret);
    expect(containsCreditCardNumber("4111 1111 1111 1111")).toBe(true);
    expect(redactSensitiveValue("4111-1111-1111-1111")).toBe(SHOW_ME_PLACEHOLDERS.secret);
    expect(redactSensitiveValue("Order #12345")).toBe("Order #12345");
  });

  it("maps field type and value redaction to distinct placeholders", () => {
    expect(redactWorkflowInputValue("hunter2", { type: "password" })).toBe("<password>");
    expect(redactWorkflowInputValue("482910", { autocomplete: "one-time-code" })).toBe(
      "<code/otp>",
    );
    expect(redactWorkflowInputValue("sk-live-abcdef12345678901234", { type: "text" })).toBe(
      "<secret>",
    );
  });

  it("formats a recorded Show Me workflow into a UniversalKi skill draft without leaking secrets", () => {
    const draft = showMeDraftFromRecording({
      startUrl: "https://shop.example.com/login",
      steps: [
        {
          action: "input",
          url: "https://shop.example.com/login",
          timestamp: "2026-11-30T10:00:00.000Z",
          role: "textbox",
          ariaLabel: "Email",
          selector: 'input[name="email"]',
          value: "alex@example.com",
        },
        {
          action: "input",
          url: "https://shop.example.com/login",
          timestamp: "2026-11-30T10:00:01.000Z",
          role: "textbox",
          ariaLabel: "Password",
          selector: 'input[name="password"]',
          value: "SuperSecretPass!",
        },
        {
          action: "click",
          url: "https://shop.example.com/login",
          timestamp: "2026-11-30T10:00:02.000Z",
          role: "button",
          ariaLabel: "Sign in",
          selector: 'role=button[name="Sign in"]',
        },
        {
          action: "navigate",
          url: "https://shop.example.com/orders",
          timestamp: "2026-11-30T10:00:03.000Z",
        },
      ],
    });

    expect(draft.name).toBe("shop-example-com-workflow");
    expect(draft.description).toContain("shop.example.com");
    expect(draft.body).toContain("1. Open `https://shop.example.com/login`");
    expect(draft.body).toContain("2. Type `alex@example.com` in `Email`");
    expect(draft.body).toContain("3. Type `<password>` in `Password`");
    expect(draft.body).toContain('role=button, name="Sign in"');
    expect(draft.body).toContain("5. Open `https://shop.example.com/orders`");
    expect(draft.body).not.toContain("SuperSecretPass!");
  });
});
