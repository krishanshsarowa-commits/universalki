import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { UNIVERSAL_API_DRIVER_KIND } from "@t3tools/client-runtime/provider-clients";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { BOT_CHARACTERS } from "./botAvatars";
import {
  fillCouncilText,
  parseBotTemplate,
  parseCouncilTemplate,
  parseSchedule,
  TEMPLATE_LIMITS,
} from "./botTemplateFormat";
import { BOT_TEMPLATES, COUNCIL_TEMPLATE, TEMPLATE_FILES } from "./botTemplates";
import {
  councilMissing,
  councilModelsLine,
  councilProviderKey,
  councilProviders,
  councilSelections,
  distinctCouncilProviders,
} from "./councilModel";

const pictures = new Set<string>(BOT_CHARACTERS.map((character) => character.id));

describe("the ready-made bots", () => {
  it("reads every file in templates/, all eight in the plan's order", () => {
    expect(Object.keys(TEMPLATE_FILES)).toHaveLength(9);
    expect(BOT_TEMPLATES.map((template) => template.title)).toEqual([
      "Price watcher",
      "Inbox sorter",
      "Researcher",
      "Writer",
      "Code reviewer",
      "Daily planner",
      "News watcher",
      "File organiser",
    ]);
  });

  it("gives each a picture of its own that the app has, within the server's limits", () => {
    const used = BOT_TEMPLATES.map((template) => template.picture);
    expect(new Set(used).size).toBe(used.length);
    expect(used).not.toContain("star");
    for (const template of BOT_TEMPLATES) {
      expect(pictures.has(template.picture), template.id).toBe(true);
      expect(template.name.length).toBeLessThanOrEqual(TEMPLATE_LIMITS.name);
      expect(template.instructions.length).toBeLessThanOrEqual(TEMPLATE_LIMITS.instructions);
      expect(template.summary.length).toBeGreaterThan(10);
    }
  });

  it("brings the skills and switched-off automations the plan names", () => {
    const byId = new Map(BOT_TEMPLATES.map((template) => [template.id, template]));
    expect(byId.get("price-watcher")?.skills.map((skill) => skill.name)).toEqual(["check-a-price"]);
    expect(byId.get("price-watcher")?.automations[0]?.schedule).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
    });
    expect(byId.get("daily-planner")?.automations[0]?.schedule.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(byId.get("inbox-sorter")?.note).toContain("Connected apps");
    expect(byId.get("inbox-sorter")?.instructions).toContain("You only read");
    expect(byId.get("file-organiser")?.instructions).toContain("Never delete anything");
    expect(byId.get("code-reviewer")?.instructions).toContain("never commit, push");
    // Quiet automations say so, which the app turns into no notification.
    expect(byId.get("news-watcher")?.automations[0]?.prompt).toContain("NOTHING NEW");
  });
});

describe("the template format", () => {
  const file = (
    body: string,
    header = "name: Pip\ntitle: Helper\npicture: moon\nsummary: Helps.",
  ) => `---\n${header}\n---\n\n${body}`;

  it("reads a minimal template, and the id comes from the file name", () => {
    const template = parseBotTemplate("./templates/helper.md", file("## Instructions\n\nHelp."));
    expect(template).toMatchObject({
      id: "helper",
      name: "Pip",
      instructions: "Help.",
      note: null,
    });
  });

  it("names the file and the problem when something is wrong", () => {
    expect(() => parseBotTemplate("x.md", "no header")).toThrow(/x\.md: it must start/);
    expect(() => parseBotTemplate("x.md", file("## Instructions\n\nHelp.", "name: Pip"))).toThrow(
      /needs "title"/,
    );
    expect(() => parseBotTemplate("x.md", file("## Notes\n\nHelp."))).toThrow(/isn't a section/);
    expect(() =>
      parseBotTemplate(
        "x.md",
        file("## Instructions\n\nHelp.\n\n## Skill: Bad Name\n\nDescription: d\n\nx"),
      ),
    ).toThrow(/lowercase words/);
    expect(() =>
      parseBotTemplate(
        "x.md",
        file("## Instructions\n\nHelp.\n\n## Automation: Daily\n\nEvery day."),
      ),
    ).toThrow(/must start with a "Schedule:" line/);
    expect(() => parseBotTemplate("x.md", file("## Instructions\n\n"))).toThrow(/empty/);
  });

  it("understands three kinds of schedule, and refuses others", () => {
    expect(parseSchedule("x", "every day at 08:00")).toEqual({
      type: "fixed_time",
      timeOfDay: "08:00",
    });
    expect(parseSchedule("x", "weekdays at 07:30").weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(parseSchedule("x", "every Monday at 06:05").weekdays).toEqual([1]);
    expect(() => parseSchedule("x", "every Funday at 06:05")).toThrow(/day of the week/);
    expect(() => parseSchedule("x", "every day at 25:00")).toThrow(/must be/);
  });
});

describe("the council", () => {
  it("has a lead and two teammates with pictures the app has, and none of the bots' pictures", () => {
    expect(COUNCIL_TEMPLATE).not.toBeNull();
    const council = COUNCIL_TEMPLATE!;
    const seats = [council.lead, ...council.members];
    expect(seats.map((seat) => seat.name)).toEqual(["Sage", "Lyra", "Vega"]);
    const botPictures = new Set(BOT_TEMPLATES.map((template) => template.picture));
    for (const seat of seats) {
      expect(pictures.has(seat.picture)).toBe(true);
      expect(botPictures.has(seat.picture)).toBe(false);
    }
  });

  it("tells the lead to ask both by @name, then sum up without @, and teammates never to ask", () => {
    const council = COUNCIL_TEMPLATE!;
    const names = { lead: "Sage", member1: "Lyra", member2: "Vega" };
    const lead = fillCouncilText(council.lead.instructions, names, "");
    expect(lead).toContain("\"@Lyra @Vega what's your answer?");
    expect(lead).toContain("without @");
    expect(lead).not.toContain("{{");
    for (const member of council.members) {
      const words = fillCouncilText(member.instructions, names, "");
      expect(words).toContain("Sage leads it");
      expect(words).toContain("without @");
      expect(words).toContain("don't reply PASS");
    }
    const shared = fillCouncilText(council.instructions, names, "Sage uses A. Lyra uses B.");
    expect(shared).toContain("Sage uses A. Lyra uses B.");
    expect(shared).not.toContain("{{");
  });

  it("refuses a council file without two members", () => {
    expect(() =>
      parseCouncilTemplate(
        "c.md",
        "---\nname: C\nsummary: s\n---\n\n## Shared instructions\n\nx\n\n## Lead: A\n\nPicture: moon\n\nLead.",
      ),
    ).toThrow(/one lead and two members/);
  });
});

const entry = (
  instanceId: string,
  driverKind: string,
  models: ReadonlyArray<string>,
  ready = true,
): ProviderInstanceEntry =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driverKind: ProviderDriverKind.make(driverKind),
    displayName: instanceId,
    enabled: true,
    installed: true,
    isAvailable: true,
    status: ready ? "ready" : "error",
    isDefault: false,
    models: models.map((slug) => ({ slug, name: slug.toUpperCase(), isCustom: false })),
    // The picker now reads the last check's details when the status isn't ready.
    snapshot: { auth: { status: ready ? "authenticated" : "unknown" } },
  }) as unknown as ProviderInstanceEntry;

const OPENCODE_MODELS = [
  "opencode/big-pickle",
  "opencode/deepseek-v4.1-flash-free",
  "opencode/glm-5.3-flash-free",
];

describe("choosing the council's providers", () => {
  it("counts an agent by its kind and an API key by its service, or its address", () => {
    const api = { driverKind: UNIVERSAL_API_DRIVER_KIND, instanceId: ProviderInstanceId.make("a") };
    expect(councilProviderKey(api, { vendor: "openai" })).toBe("api:openai");
    expect(councilProviderKey(api, { vendor: "custom", baseUrl: "http://Host/v1/" })).toBe(
      "api:custom:http://host/v1",
    );
    expect(
      councilProviderKey(
        { driverKind: ProviderDriverKind.make("claudeAgent"), instanceId: api.instanceId },
        {},
      ),
    ).toBe("agent:claudeAgent");
  });

  it("puts three providers on three bots, the preferred one leading", () => {
    const entries = [
      entry("api-openai", UNIVERSAL_API_DRIVER_KIND, ["gpt-5"]),
      entry("claude", "claudeAgent", ["claude-sonnet"]),
      entry("opencode", "opencode", OPENCODE_MODELS),
    ];
    const providers = councilProviders(entries, { "api-openai": { config: { vendor: "openai" } } });
    const picks = councilSelections(providers, ProviderInstanceId.make("opencode"));
    expect(picks?.map((pick) => `${pick.instanceId}:${pick.model}`)).toEqual([
      "opencode:opencode/deepseek-v4.1-flash-free",
      "api-openai:gpt-5",
      "claude:claude-sonnet",
    ]);
    expect(
      distinctCouncilProviders(picks!, entries, { "api-openai": { config: { vendor: "openai" } } }),
    ).toBe(3);
  });

  it("with two providers, gives the third bot a second free model on OpenCode", () => {
    const entries = [
      entry("api-custom", UNIVERSAL_API_DRIVER_KIND, ["stand-in"]),
      entry("opencode", "opencode", OPENCODE_MODELS),
    ];
    const settings = {
      "api-custom": { config: { vendor: "custom", baseUrl: "http://127.0.0.1/v1" } },
    };
    const picks = councilSelections(
      councilProviders(entries, settings),
      ProviderInstanceId.make("opencode"),
    );
    expect(picks?.map((pick) => pick.model)).toEqual([
      "opencode/deepseek-v4.1-flash-free",
      "stand-in",
      "opencode/glm-5.3-flash-free",
    ]);
  });

  it("finds only one provider in two keys for the same service, or one not ready, and says what to add", () => {
    const entries = [
      entry("api-one", UNIVERSAL_API_DRIVER_KIND, ["gpt-5"]),
      entry("api-two", UNIVERSAL_API_DRIVER_KIND, ["gpt-5-mini"]),
      entry("claude", "claudeAgent", ["claude-sonnet"], false),
    ];
    const settings = {
      "api-one": { config: { vendor: "openai" } },
      "api-two": { config: { vendor: "openai" } },
    };
    const providers = councilProviders(entries, settings);
    expect(providers).toHaveLength(1);
    expect(councilSelections(providers, null)).toBeNull();
    expect(councilMissing(providers)).toContain("You have api-one.");
    expect(councilMissing([])).toContain("Nothing is connected yet.");
  });

  it("names each bot's model and provider for the shared instructions", () => {
    const entries = [entry("opencode", "opencode", OPENCODE_MODELS)];
    expect(
      councilModelsLine(
        [
          {
            name: "Sage",
            selection: {
              instanceId: ProviderInstanceId.make("opencode"),
              model: OPENCODE_MODELS[1]!,
            },
          },
        ],
        entries,
      ),
    ).toBe("Sage uses OPENCODE/DEEPSEEK-V4.1-FLASH-FREE, through opencode.");
  });
});
