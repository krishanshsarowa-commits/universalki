import { describe, expect, it } from "vite-plus/test";

import {
  activeRests,
  backupCarryOnText,
  chooseBotModel,
  cleanBackupModels,
  isFreeModel,
  limitFromFailure,
  MAX_BACKUP_MODELS,
  nextBackupCandidate,
  MIN_REST_MS,
  RESET_GRACE_MS,
  suggestBackupModels,
} from "./backupModels.ts";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const fail = (cls: string, message: string, extra: Record<string, unknown> = {}) => ({
  class: cls,
  message,
  code: null,
  ...extra,
});

describe("limitFromFailure", () => {
  it("counts a usage limit a provider reports, and rests until its reset", () => {
    const resetAt = "2026-11-28T15:00:00Z";
    expect(limitFromFailure(fail("usage_limit", "Usage limit reached", { resetAt }), NOW)).toEqual({
      reason: "usage-limit",
      untilMs: Date.parse(resetAt) + RESET_GRACE_MS,
    });
  });

  it("rests at least ten minutes, even with an earlier reset", () => {
    const resetAt = "2026-11-28T12:01:00Z";
    expect(
      limitFromFailure(fail("usage_limit", "Usage limit reached", { resetAt }), NOW)?.untilMs,
    ).toBe(NOW + MIN_REST_MS);
  });

  it("recognises OpenCode's own limit texts, which arrive as provider errors", () => {
    const texts = [
      "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.",
      'QuotaExceeded {"type":"FreeUsageLimitError"}',
      "OpenCode Go weekly usage limit reached. Switch to a free model, or turn on Extra Usage.",
      "Workspace usage limit reached. Model use is paused until the limit resets.",
      "Quota exhausted. Check your account billing and usage limits.",
    ];
    for (const text of texts) {
      expect(limitFromFailure(fail("provider_error", text), NOW)?.reason).toBe("usage-limit");
    }
    expect(limitFromFailure(fail("provider_error", "Rate limit exceeded"), NOW)?.reason).toBe(
      "rate-limit",
    );
  });

  it("reads a reset or retry time written in the text", () => {
    expect(
      limitFromFailure(
        fail("provider_error", "Quota exhausted. Resets at 2026-11-28T18:00:00Z. Check billing."),
        NOW,
      )?.untilMs,
    ).toBe(Date.parse("2026-11-28T18:00:00Z") + RESET_GRACE_MS);
    expect(
      limitFromFailure(fail("provider_error", "Rate limit exceeded. Retry after 2h 30m"), NOW)
        ?.untilMs,
    ).toBe(NOW + 2.5 * 3_600_000 + RESET_GRACE_MS);
  });

  it("recognises UniversalKi's API-key texts", () => {
    expect(
      limitFromFailure(
        fail("provider_error", "OpenAI is limiting requests on this key. Wait a moment."),
        NOW,
      )?.reason,
    ).toBe("rate-limit");
    expect(
      limitFromFailure(fail("provider_error", "Your Groq account is out of credit."), NOW)?.reason,
    ).toBe("usage-limit");
    expect(
      limitFromFailure(fail("transport_error", "Anthropic is overloaded. Try again soon."), NOW)
        ?.reason,
    ).toBe("unavailable");
  });

  it("ignores failures another model can't fix", () => {
    for (const failure of [
      fail("provider_error", "OpenAI rejected your API key. Check it in Settings."),
      fail("validation_error", "Rate limit exceeded"),
      fail("permission_error", "Usage limit reached"),
      fail("provider_error", "This conversation is too long for the selected model."),
      fail("provider_error", "The model refused to answer."),
      fail("unknown", "Turn interrupted"),
    ]) {
      expect(limitFromFailure(failure, NOW)).toBeNull();
    }
  });

  it("doesn't trust a reset more than a week away", () => {
    expect(
      limitFromFailure(fail("usage_limit", "limit", { resetAt: "2027-01-01T00:00:00Z" }), NOW)
        ?.untilMs,
    ).toBe(NOW + MIN_REST_MS);
  });
});

const main = { instanceId: "opencode", model: "hy4-flash-free" };
const beam = { instanceId: "opencode", model: "beam-free" };
const key = { instanceId: "api-openai", model: "gpt-5-mini" };

describe("chooseBotModel", () => {
  const rests = (...entries: Array<[typeof main, number]>) =>
    activeRests(
      entries.map(([selection, untilMs]) => ({ ...selection, untilMs })),
      NOW,
    );

  it("uses the bot's own model while it isn't resting", () => {
    expect(chooseBotModel({ main, backups: [beam], rests: rests(), canRun: () => true })).toEqual({
      type: "main",
      selection: main,
    });
  });

  it("moves to the first backup that isn't resting and can run", () => {
    const until = NOW + 60_000;
    expect(
      chooseBotModel({
        main,
        backups: [beam, key],
        rests: rests([main, until], [beam, until]),
        canRun: () => true,
      }),
    ).toEqual({ type: "backup", selection: key, mainRestsUntil: until });
    expect(
      chooseBotModel({
        main,
        backups: [beam, key],
        rests: rests([main, until]),
        canRun: (selection) => selection.instanceId !== "opencode" || selection === main,
      }),
    ).toEqual({ type: "backup", selection: key, mainRestsUntil: until });
  });

  it("waits for the earliest model when every one is resting", () => {
    expect(
      chooseBotModel({
        main,
        backups: [beam, key],
        rests: rests([main, NOW + 90_000], [beam, NOW + 30_000], [key, NOW + 60_000]),
        canRun: () => true,
      }),
    ).toEqual({ type: "waiting", selection: beam, untilMs: NOW + 30_000 });
  });

  it("forgets a rest that has ended", () => {
    expect(
      chooseBotModel({ main, backups: [beam], rests: rests([main, NOW - 1]), canRun: () => true }),
    ).toEqual({ type: "main", selection: main });
  });
});

describe("cleanBackupModels", () => {
  it("keeps well-formed backups once each, never the main model, at most three", () => {
    expect(
      cleanBackupModels(
        [
          beam,
          beam,
          main,
          { instanceId: "", model: "x" },
          "junk",
          key,
          { instanceId: "a", model: "b" },
          { instanceId: "c", model: "d" },
        ],
        main,
      ),
    ).toEqual([beam, key, { instanceId: "a", model: "b" }]);
    expect(cleanBackupModels(undefined, main)).toEqual([]);
    expect(cleanBackupModels([beam], null)).toEqual([beam]);
  });
});

describe("suggestBackupModels", () => {
  const provider = (
    instanceId: string,
    driver: string,
    models: Array<{ slug: string; name: string; isDefault?: boolean }>,
    extra: { enabled?: boolean; status?: string } = {},
  ) => ({ instanceId, driver, enabled: true, status: "ready", models, ...extra });

  it("suggests other free models first, then API keys, then signed-in accounts", () => {
    const providers = [
      provider("claude", "claudeAgent", [{ slug: "sonnet", name: "Sonnet", isDefault: true }]),
      provider("api-openai", "universalApi", [{ slug: "gpt-5-mini", name: "GPT-5 mini" }]),
      provider("opencode", "opencode", [
        { slug: "hy4-flash-free", name: "HY4 Flash Free" },
        { slug: "beam-free", name: "Beam Free" },
        { slug: "big-paid", name: "Big" },
      ]),
    ];
    expect(suggestBackupModels(main, providers)).toEqual([
      beam,
      key,
      { instanceId: "claude", model: "sonnet" },
    ]);
  });

  it("leaves out providers that are off or failing, and stops at three", () => {
    const providers = [
      provider("opencode", "opencode", [
        { slug: "a-free", name: "A Free" },
        { slug: "b-free", name: "B Free" },
        { slug: "c-free", name: "C Free" },
        { slug: "d-free", name: "D Free" },
      ]),
      provider("off", "universalApi", [{ slug: "x", name: "X" }], { enabled: false }),
      provider("broken", "codex", [{ slug: "y", name: "Y" }], { status: "error" }),
    ];
    const suggested = suggestBackupModels(null, providers);
    expect(suggested).toHaveLength(MAX_BACKUP_MODELS);
    expect(suggested.every((selection) => selection.instanceId === "opencode")).toBe(true);
  });
});

describe("isFreeModel", () => {
  it("counts a model whose name or id ends in free, and nothing else", () => {
    expect(isFreeModel({ slug: "beam-free", name: "Beam Free" })).toBe(true);
    expect(isFreeModel({ slug: "hy4-flash", name: "HY4 Flash Free" })).toBe(true);
    expect(isFreeModel({ slug: "vendor/model:free", name: "Model" })).toBe(true);
    expect(isFreeModel({ slug: "tool-free-model", name: "tool-free-model" })).toBe(false);
    expect(isFreeModel({ slug: "freeform-7b", name: "Freeform" })).toBe(false);
  });
});

describe("nextBackupCandidate", () => {
  const api = {
    instanceId: "api-openai",
    driver: "universalApi",
    enabled: true,
    status: "ready",
    models: [
      { slug: "gpt-5-mini", name: "GPT-5 mini" },
      { slug: "gpt-5", name: "GPT-5" },
    ],
  };

  it("adds the suggestion first, then any other model a working provider has", () => {
    expect(nextBackupCandidate(main, [], [api])).toEqual(key);
    expect(nextBackupCandidate(main, [key], [api])).toEqual({
      instanceId: "api-openai",
      model: "gpt-5",
    });
    expect(
      nextBackupCandidate(main, [key, { instanceId: "api-openai", model: "gpt-5" }], [api]),
    ).toBeNull();
    expect(nextBackupCandidate(main, [], [{ ...api, status: "error" }])).toBeNull();
  });
});

describe("backupCarryOnText", () => {
  it("says which model stopped, which carries on, until when, and to carry on rather than restart", () => {
    const text = backupCarryOnText({
      from: "HY4 Flash Free",
      to: "Beam Free",
      reason: "usage-limit",
      // No zone given, so this is 14:20 on this computer's clock.
      mainRestsUntil: Date.parse("2026-11-28T14:20:00"),
    });
    expect(text).toContain("HY4 Flash Free hit its usage limit");
    expect(text).toContain("carries on with Beam Free until about 14:20");
    expect(text).toContain("Don't start it again");
    expect(
      backupCarryOnText({
        from: "Beam Free",
        to: "HY4 Flash Free",
        reason: "rate-limit",
        mainRestsUntil: null,
      }),
    ).toContain("carries on with HY4 Flash Free, this bot's own model.");
  });
});
