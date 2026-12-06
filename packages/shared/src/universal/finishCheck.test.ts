import { describe, expect, it } from "vite-plus/test";

import { activeRests } from "./backupModels.ts";
import {
  asksThePerson,
  CHECK_STEPS,
  chooseCheckerModel,
  finishCarryOnText,
  finishCheckPrompt,
  readFinishVerdict,
  stopsBeforeNextStep,
} from "./finishCheck.ts";

describe("stopsBeforeNextStep", () => {
  it("catches a reply that asks to carry on, or announces its next step and stops", () => {
    for (const reply of [
      "I've collected the first 20 prices. Shall I continue?",
      "Done with part one. Do you want me to keep going with the rest?",
      "Found the bug in parser.ts. Next, I'll run the tests.",
      "The file is open. Let me now check the totals.",
      "I'm going to fix the import next",
    ]) {
      expect(stopsBeforeNextStep(reply), reply).toBe(true);
    }
  });

  it("leaves a finished reply, a question for the person, and anything that waits", () => {
    for (const reply of [
      "All 50 prices are saved in prices.xlsx.",
      "Which of the two accounts should I use?",
      "Once you approve the draft, I'll send it.",
      "I'll check again tomorrow at 9.",
      "Let me know if you want the other region too.",
      "",
    ]) {
      expect(stopsBeforeNextStep(reply), reply).toBe(false);
    }
  });
});

describe("asksThePerson", () => {
  it("is true for a question to the person, not for asking to carry on", () => {
    expect(asksThePerson("Which of the two accounts should I use?")).toBe(true);
    expect(asksThePerson("Shall I continue?")).toBe(false);
    expect(asksThePerson("All done.")).toBe(false);
  });
});

describe("finishCheckPrompt", () => {
  it("gives the request, the last steps and the reply, and asks for JSON", () => {
    const items = [
      { type: "user_message", text: "Find the cheapest flight" },
      ...Array.from({ length: CHECK_STEPS + 5 }, (_, index) => ({
        type: "command_execution",
        status: "completed",
        input: `step-${index}`,
      })),
      { type: "assistant_message", text: "Searched three sites." },
    ];
    const prompt = finishCheckPrompt({
      request: "Find the cheapest flight",
      items,
      reply: "Searched three sites.",
    });
    expect(prompt).toContain("<request>\nFind the cheapest flight\n</request>");
    expect(prompt).toContain(`<steps total="${CHECK_STEPS + 5}" shown="last ${CHECK_STEPS}">`);
    expect(prompt).not.toContain("step-4\n");
    expect(prompt).toContain("step-44");
    expect(prompt).toContain('"verdict": "done" | "continue" | "person" | "blocked"');
    const sentBack = finishCheckPrompt({
      request: "Count to 3",
      items: [],
      reply: "3. Done.",
      earlier: ["1", "2"],
    });
    expect(sentBack).toContain("<earlier_replies>");
    expect(sentBack).toContain("- 1\n- 2\n</earlier_replies>");
    expect(prompt).not.toContain("<earlier_replies>");
    const lined = finishCheckPrompt({ request: "x", items: [], reply: "y", answer: "line" });
    expect(lined).toContain('then " | ", then what is still to do');
    expect(lined).not.toContain('"verdict"');
  });
});

describe("readFinishVerdict", () => {
  it("reads the JSON even with words around it", () => {
    expect(
      readFinishVerdict('Sure. {"verdict":"continue","missing":"Save the results file."}'),
    ).toEqual({
      verdict: "continue",
      missing: "Save the results file.",
    });
    expect(readFinishVerdict('{"verdict":"done"}')).toEqual({ verdict: "done", missing: "" });
  });

  it("reads the one-line form too", () => {
    expect(readFinishVerdict("continue | Save the results file.")).toEqual({
      verdict: "continue",
      missing: "Save the results file.",
    });
    expect(readFinishVerdict("Done")).toEqual({ verdict: "done", missing: "" });
    expect(readFinishVerdict("done |")).toEqual({ verdict: "done", missing: "" });
    // A real checker wrote "done | nothing" on 2026-11-28.
    expect(readFinishVerdict("done | nothing")).toEqual({ verdict: "done", missing: "" });
    expect(readFinishVerdict('{"verdict":"continue","missing":"None."}')).toEqual({
      verdict: "continue",
      missing: "",
    });
  });

  it("refuses anything it can't trust", () => {
    expect(readFinishVerdict("It might be done")).toBeNull();
    expect(readFinishVerdict('{"verdict":"maybe"}')).toBeNull();
    expect(readFinishVerdict("{not json}")).toBeNull();
  });
});

describe("finishCarryOnText", () => {
  it("says what's missing and which check this is", () => {
    expect(finishCarryOnText({ missing: "Save the results file.", attempt: 2 })).toBe(
      "[UniversalKi] The task isn't finished yet: Save the results file. Carry on from where you stopped and finish it in this reply, without starting again. (Check 2 of 3.)",
    );
    expect(finishCarryOnText({ missing: null, attempt: 1 })).toContain(
      "You stopped before your next step.",
    );
  });
});

describe("chooseCheckerModel", () => {
  const NOW = Date.UTC(2026, 10, 28, 9);
  const opencode = {
    instanceId: "opencode",
    driver: "opencode",
    enabled: true,
    status: "ready",
    models: [
      { slug: "opencode/hy4-flash-free", name: "HY4 Flash Free" },
      { slug: "opencode/deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free" },
      { slug: "opencode/paid-model", name: "Paid" },
    ],
  };
  const hy4 = { instanceId: "opencode", model: "opencode/hy4-flash-free" };
  const deepseek = { instanceId: "opencode", model: "opencode/deepseek-v4.1-flash-free" };
  const none = activeRests([], NOW);

  it("by default, picks a free model other than the one the bots use most", () => {
    expect(
      chooseCheckerModel({
        chosen: null,
        providers: [opencode],
        botModels: [hy4, hy4, deepseek],
        rests: none,
      }),
    ).toEqual(deepseek);
    expect(
      chooseCheckerModel({ chosen: null, providers: [opencode], botModels: [], rests: none }),
    ).toEqual(hy4);
  });

  it("skips a resting free model, and finds none without OpenCode", () => {
    const rests = activeRests([{ ...deepseek, untilMs: NOW + 60_000 }], NOW);
    expect(
      chooseCheckerModel({ chosen: null, providers: [opencode], botModels: [hy4], rests }),
    ).toBeNull();
    expect(
      chooseCheckerModel({ chosen: null, providers: [], botModels: [], rests: none }),
    ).toBeNull();
  });

  it("uses the chosen model while it can run, and nothing while it can't", () => {
    const key = { instanceId: "api-openai", model: "gpt-5-mini" };
    const api = {
      instanceId: "api-openai",
      driver: "universalApi",
      enabled: true,
      status: "ready",
      models: [],
    };
    expect(
      chooseCheckerModel({ chosen: key, providers: [api, opencode], botModels: [], rests: none }),
    ).toEqual(key);
    expect(
      chooseCheckerModel({
        chosen: key,
        providers: [{ ...api, enabled: false }],
        botModels: [],
        rests: none,
      }),
    ).toBeNull();
  });
});
