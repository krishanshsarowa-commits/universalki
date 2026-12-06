import { ProviderInstanceId, type UniversalApp } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { SHARED_BOT_TEMPLATES } from "@t3tools/shared/universal/botTemplates";
import { describe, expect, it } from "vite-plus/test";

import {
  applyTemplateToDraft,
  botConnectedAppRows,
  botCreateInputFromDraft,
  botDraftFromBot,
  botDraftProblem,
  botUpdateInputFromDraft,
  carryCompatibleMobileOptions,
  draftForOtherPc,
  emptyBotDraft,
  formatBotTokens,
  templateExtrasSummary,
} from "./botEditorModel";
import type { PhoneBot } from "./botsModel";

const MODEL = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-6-astra",
  options: [{ id: "reasoningEffort", value: "high" }],
};

describe("botEditorModel", () => {
  it("moves a new-bot draft to another PC with that PC's default model and no apps", () => {
    const writer = SHARED_BOT_TEMPLATES.find((t) => t.id === "writer")!;
    const draft = {
      ...applyTemplateToDraft(emptyBotDraft(MODEL), writer),
      instructions: "Short and friendly.",
      apps: ["gmail"],
    };
    const otherModel = { instanceId: ProviderInstanceId.make("opencode"), model: "hy4-flash-free" };

    const moved = draftForOtherPc(draft, otherModel);
    expect(moved.modelSelection).toEqual(otherModel);
    expect(moved.apps).toEqual([]);
    // What the person typed or picked stays.
    expect(moved.name).toBe(draft.name);
    expect(moved.instructions).toBe("Short and friendly.");
    expect(moved.template?.id).toBe("writer");
    expect(moved.avatar).toEqual(draft.avatar);

    expect(draftForOtherPc(draft, null).modelSelection).toBeNull();
  });

  it("applies a template and builds a create payload with skills, automations, and thinking level", () => {
    const priceWatcher = SHARED_BOT_TEMPLATES.find((t) => t.id === "price-watcher")!;
    const draft = applyTemplateToDraft(emptyBotDraft(MODEL), priceWatcher);
    expect(draft.name).toBe("Penny");
    expect(draft.avatar).toEqual({ kind: "preset", id: "saturn" });
    expect(draft.modelSelection).toEqual(MODEL);

    const payload = botCreateInputFromDraft(draft, "req-1");
    expect(payload.name).toBe("Penny");
    expect(payload.modelSelection).toEqual(MODEL);
    expect(payload.skills?.map((s) => s.name)).toEqual(["check-a-price"]);
    expect(payload.automations?.map((a) => a.title)).toEqual(["Daily price check"]);
    expect(templateExtrasSummary(priceWatcher, true)[0]).toContain("check-a-price");
  });

  it("validates name length and builds full update payloads", () => {
    const blank = emptyBotDraft(null);
    expect(botDraftProblem(blank)).toBe("Give this bot a name.");
    expect(botDraftProblem({ ...blank, name: "a".repeat(61) })).toContain("60");

    const bot: PhoneBot = {
      id: "bot-0123456789abcdef0123456789abcdef",
      name: "Scout",
      avatar: { kind: "preset", id: "galaxy" },
      instructions: "Research carefully.",
      projectId: "universal-project:bot-0123456789abcdef0123456789abcdef",
      modelSelection: MODEL,
      model: "gpt-6-astra",
      thinkingLabel: "High",
      permissionId: "auto-accept-edits",
      permission: "Auto-accept edits",
      memoryEnabled: true,
      notificationsEnabled: false,
      apps: ["gmail"],
      inboxAccess: true,
      createdAt: 1,
    };
    const draft = botDraftFromBot(bot);
    const update = botUpdateInputFromDraft(bot.id, {
      ...draft,
      name: "  Scout 2  ",
      apps: ["gmail", "googlecalendar"],
    });
    expect(update).toEqual({
      id: bot.id,
      name: "Scout 2",
      avatar: { kind: "preset", id: "galaxy" },
      instructions: "Research carefully.",
      modelSelection: MODEL,
      permission: "auto-accept-edits",
      memoryEnabled: true,
      notificationsEnabled: false,
      apps: ["gmail", "googlecalendar"],
      inboxAccess: true,
    });
  });

  it("carries only compatible thinking options across models", () => {
    const caps = createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning effort",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
          ],
        },
      ],
    });
    expect(
      carryCompatibleMobileOptions(caps, [{ id: "reasoningEffort", value: "medium" }]),
    ).toEqual([{ id: "reasoningEffort", value: "medium" }]);
    expect(
      carryCompatibleMobileOptions(caps, [{ id: "reasoningEffort", value: "high" }]),
    ).toBeUndefined();
  });

  it("lists connected apps plus disconnected apps that remain enabled for the bot", () => {
    const apps: ReadonlyArray<UniversalApp> = [
      {
        slug: "gmail",
        name: "Gmail",
        accounts: [{ id: "acc-1", label: "me@example.com", status: "ACTIVE" }],
      },
      {
        slug: "slack",
        name: "Slack",
        accounts: [{ id: "acc-2", label: "team", status: "EXPIRED" }],
      },
    ];
    expect(botConnectedAppRows(apps, ["slack", "notion"])).toEqual([
      { slug: "gmail", name: "Gmail", connected: true },
      { slug: "slack", name: "Slack", connected: false },
      { slug: "notion", name: "Notion", connected: false },
    ]);
  });

  it("formats token counts cleanly", () => {
    expect(formatBotTokens(420)).toBe("420");
    expect(formatBotTokens(12_500)).toBe("12.5K");
    expect(formatBotTokens(2_400_000)).toBe("2.4M");
  });
});
