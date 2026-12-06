import { assert, describe, it } from "vite-plus/test";

import {
  buildMentionExcerpt,
  deriveBotHandle,
  extractBotMentions,
  formatHandoffPrompt,
  formatHandoffReturnMessage,
  formatMentionPrompt,
  MAX_HANDOFF_DEPTH,
  normalizeBotHandle,
  resolveBotHandles,
  slugifyBotHandle,
  validateHandoffChain,
} from "./botHandles.ts";

describe("bot @handles and handoff guards", () => {
  it("normalizes and validates bot handles", () => {
    assert.equal(normalizeBotHandle("@Nova"), "nova");
    assert.equal(normalizeBotHandle("  @@research_bot-2 "), "research_bot-2");
    assert.equal(normalizeBotHandle(""), null);
    assert.equal(normalizeBotHandle("-bad-start"), null);
    assert.equal(normalizeBotHandle("has space"), null);
    assert.equal(normalizeBotHandle("a".repeat(33)), null);
  });

  it("derives unique lowercase handles deterministically across bots", () => {
    assert.equal(slugifyBotHandle("Morning Brief!"), "morning-brief");
    assert.equal(slugifyBotHandle("   ???  "), "bot");
    assert.equal(deriveBotHandle("Nova", new Set(["nova", "nova-2"])), "nova-3");

    const resolved = resolveBotHandles([
      { id: "bot-2", name: "Nova", createdAt: 200 },
      { id: "bot-1", name: "Nova", createdAt: 100 },
      { id: "bot-3", name: "Writer", handle: "custom_writer", createdAt: 150 },
    ]);
    assert.equal(resolved.get("bot-1"), "nova");
    assert.equal(resolved.get("bot-2"), "nova-2");
    assert.equal(resolved.get("bot-3"), "custom_writer");
  });

  it("extracts @mentions while ignoring emails, double @@, and fenced code blocks", () => {
    const text = [
      "Hey @Writer, please ask @nova-2 and @writer to check alice@example.com.",
      "Ignore @@ghost and code:",
      "```ts",
      "const mention = '@inside_code';",
      "```",
      "Also ping @research_1!",
    ].join("\n");
    assert.deepEqual(extractBotMentions(text), ["writer", "nova-2", "research_1"]);
  });

  it("bounds mention context to the last 4 messages at 240 chars and strips internal markers", () => {
    const messages = [
      { role: "user", text: "Message 1" },
      { role: "assistant", text: "Message 2" },
      { role: "user", text: "Message 3 <t3_context>secret internal block</t3_context> visible" },
      { role: "assistant", text: "A".repeat(300) },
      { role: "system", text: "Should be skipped" },
      { role: "user", text: "   " },
      { role: "user", text: "Latest question @writer" },
    ];
    const excerpt = buildMentionExcerpt(messages);
    assert.equal(excerpt.length, 4);
    assert.equal(excerpt[0]?.text, "Message 2");
    assert.equal(excerpt[1]?.text, "Message 3 visible");
    assert.equal(excerpt[2]?.text.length, 240);
    assert.isTrue(excerpt[2]?.text.endsWith("..."));
    assert.equal(excerpt[3]?.text, "Latest question @writer");

    const prompt = formatMentionPrompt({
      sourceMode: "chat",
      sourceTitle: "Q4 Notes",
      sourceThreadId: "universal-chat:1",
      userMessage: "@writer draft a short summary",
      excerpt,
    });
    assert.include(prompt, 'Chat conversation ("Q4 Notes"');
    assert.include(prompt, "Recent context (bounded excerpt):");
    assert.include(prompt, "@writer draft a short summary");
  });

  it("enforces self-handoff block, active cycle detection, and strict 4-hop cap", () => {
    const selfRes = validateHandoffChain({
      fromBotId: "bot-a",
      toBotId: "bot-a",
      parentDepth: 0,
      activeEdges: [],
    });
    assert.equal(selfRes.ok, false);
    if (!selfRes.ok) assert.equal(selfRes.code, "self");

    const cycleRes = validateHandoffChain({
      fromBotId: "bot-b",
      toBotId: "bot-a",
      parentDepth: 1,
      activeEdges: [{ fromBotId: "bot-a", toBotId: "bot-b" }],
    });
    assert.equal(cycleRes.ok, false);
    if (!cycleRes.ok) assert.equal(cycleRes.code, "cycle");

    // 3-node active cycle A -> B -> C -> A
    const deepCycle = validateHandoffChain({
      fromBotId: "bot-c",
      toBotId: "bot-a",
      parentDepth: 2,
      activeEdges: [
        { fromBotId: "bot-a", toBotId: "bot-b" },
        { fromBotId: "bot-b", toBotId: "bot-c" },
      ],
    });
    assert.equal(deepCycle.ok, false);
    if (!deepCycle.ok) assert.equal(deepCycle.code, "cycle");

    // Hops 1..4 allowed, 5th hop refused
    for (let parentDepth = 0; parentDepth < MAX_HANDOFF_DEPTH; parentDepth += 1) {
      const okRes = validateHandoffChain({
        fromBotId: `bot-${parentDepth}`,
        toBotId: `bot-${parentDepth + 1}`,
        parentDepth,
        activeEdges: [],
      });
      assert.equal(okRes.ok, true);
      if (okRes.ok) assert.equal(okRes.depth, parentDepth + 1);
    }

    const fifthHop = validateHandoffChain({
      fromBotId: "bot-4",
      toBotId: "bot-5",
      parentDepth: MAX_HANDOFF_DEPTH,
      activeEdges: [],
    });
    assert.equal(fifthHop.ok, false);
    if (!fifthHop.ok) assert.equal(fifthHop.code, "depth");
  });

  it("formats handoff prompts and return messages cleanly", () => {
    const brief = formatHandoffPrompt({
      fromBotName: "Nova",
      fromBotHandle: "nova",
      fromThreadId: "universal-bot:1",
      depth: 1,
      prompt: "Summarize the release notes.",
    });
    assert.include(brief, "Nova (@nova");
    assert.include(brief, "hop 1 of 4");

    const reply = formatHandoffReturnMessage({
      toBotName: "Writer",
      toBotHandle: "writer",
      toThreadId: "universal-bot:2",
      status: "completed",
      summary: "Draft ready in notes.md.",
    });
    assert.include(reply, "Writer (@writer) finished your handoff");
    assert.include(reply, "Draft ready in notes.md.");
  });
});
