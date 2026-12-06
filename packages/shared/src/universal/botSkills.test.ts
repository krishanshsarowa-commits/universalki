import { describe, expect, it } from "vite-plus/test";

import {
  botSkillIndex,
  botSkillNameFrom,
  formatBotSkill,
  isBotSkillName,
  parseBotSkill,
} from "./botSkills.ts";

describe("isBotSkillName", () => {
  it("accepts lowercase words with single hyphens", () => {
    expect(isBotSkillName("daily-brief")).toBe(true);
    expect(isBotSkillName("a1")).toBe(true);
  });

  it("refuses anything that could leave the folder or isn't a name", () => {
    for (const name of ["../secret", "a/b", "a\\b", "..", "", "-a", "a-", "a--b", "A", "a b", 7]) {
      expect(isBotSkillName(name)).toBe(false);
    }
    expect(isBotSkillName("a".repeat(65))).toBe(false);
  });
});

describe("botSkillNameFrom", () => {
  it("makes a usable name from what someone typed", () => {
    expect(botSkillNameFrom("Daily Brief!")).toBe("daily-brief");
    expect(botSkillNameFrom("  Écrire -- vite ")).toBe("ecrire-vite");
    expect(botSkillNameFrom("🚀")).toBe("");
    expect(isBotSkillName(botSkillNameFrom(`${"a".repeat(63)} b c`))).toBe(true);
  });
});

describe("parseBotSkill", () => {
  it("reads the header and the body", () => {
    const parsed = parseBotSkill(
      "---\nname: daily-brief\ndescription: Make the morning brief.\n---\n\n# Steps\n1. Read.\n",
    );
    expect(parsed).toEqual({
      name: "daily-brief",
      description: "Make the morning brief.",
      body: "# Steps\n1. Read.",
    });
  });

  it("reads quoted values and block values", () => {
    expect(parseBotSkill('---\nname: a\ndescription: "Says: \\"hi\\""\n---\nx').description).toBe(
      'Says: "hi"',
    );
    expect(parseBotSkill("---\nname: a\ndescription: 'it''s'\n---\nx").description).toBe("it's");
    expect(
      parseBotSkill("---\nname: a\ndescription: >-\n  One line\n  and another\nother: 1\n---\nx")
        .description,
    ).toBe("One line and another");
    expect(parseBotSkill("---\ndescription: |\n  First\n  Second\n---\nx").description).toBe(
      "First Second",
    );
  });

  it("keeps a file with no header as the body", () => {
    expect(parseBotSkill("Just some steps.\n")).toEqual({
      name: undefined,
      description: "",
      body: "Just some steps.",
    });
  });

  it("handles Windows line endings and a byte-order mark", () => {
    const parsed = parseBotSkill("﻿---\r\nname: a\r\ndescription: b\r\n---\r\nBody\r\n");
    expect(parsed).toEqual({ name: "a", description: "b", body: "Body" });
  });

  it("treats an unfinished header as text", () => {
    expect(parseBotSkill("---\nname: a\nno end").body).toBe("---\nname: a\nno end");
  });
});

describe("formatBotSkill", () => {
  it("survives being read back, whatever the description holds", () => {
    const skill = {
      name: "a-b",
      description: 'Colons: and "quotes" and # hashes',
      body: "---\nA rule in the body.\n---\nMore.",
    };
    expect(parseBotSkill(formatBotSkill(skill))).toEqual(skill);
  });

  it("keeps the description on one line", () => {
    expect(formatBotSkill({ name: "a", description: "one\ntwo", body: "x" })).toContain(
      'description: "one two"',
    );
  });
});

describe("botSkillIndex", () => {
  it("lists each skill with where to read it", () => {
    expect(botSkillIndex([{ name: "a", description: "Does a." }])).toBe(
      "- a: Does a. (skills/a/SKILL.md)",
    );
    expect(botSkillIndex([{ name: "a", description: "" }])).toContain("(no description)");
  });

  it("stays bounded and says how many it left out", () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      name: `s${index}`,
      description: "x",
    }));
    const index = botSkillIndex(many);
    expect(index.split("\n")).toHaveLength(31);
    expect(index).toContain("10 more are in skills/.");
    const long = botSkillIndex(
      Array.from({ length: 10 }, (_, i) => ({ name: `s${i}`, description: "y".repeat(1_000) })),
    );
    expect(long.length).toBeLessThan(4_100);
    expect(long).toMatch(/more (is|are) in skills\/\.$/);
  });

  it("is empty when there are none", () => {
    expect(botSkillIndex([])).toBe("");
  });
});
