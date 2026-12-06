import { describe, expect, it } from "vite-plus/test";

import { botNotificationBody, botNotificationTitle, isQuietBotReply } from "./botNotifications";

describe("botNotificationTitle", () => {
  it("names the bot and what it needs", () => {
    expect(botNotificationTitle("Nova", "completion")).toBe("Nova finished");
    expect(botNotificationTitle("Nova", "approval")).toBe("Nova needs your approval");
    expect(botNotificationTitle("Nova", "input")).toBe("Nova needs an answer");
    expect(botNotificationTitle("Nova", "failed")).toBe("Nova couldn't finish");
    expect(botNotificationTitle("Nova", "limited")).toBe("Nova reached a usage limit");
  });

  it("still makes sense if the name couldn't be read", () => {
    expect(botNotificationTitle(undefined, "completion")).toBe("Your bot finished");
  });
});

describe("botNotificationBody", () => {
  it("is what it said, on one line", () => {
    expect(botNotificationBody("All done.\n\nThree files changed.", "Title")).toBe(
      "All done. Three files changed.",
    );
  });

  it("falls back to the thread's title", () => {
    expect(botNotificationBody(undefined, "Title")).toBe("Title");
    expect(botNotificationBody("   ", "Title")).toBe("Title");
  });

  it("stays short", () => {
    const body = botNotificationBody("word ".repeat(100), "Title");
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body.endsWith("…")).toBe(true);
  });
});

describe("isQuietBotReply", () => {
  it("is only the exact words, so a real answer that mentions them still notifies", () => {
    expect(isQuietBotReply("NOTHING NEW")).toBe(true);
    expect(isQuietBotReply("  NOTHING NEW\n")).toBe(true);
    expect(isQuietBotReply("nothing new")).toBe(false);
    expect(isQuietBotReply("NOTHING NEW, except the server is down.")).toBe(false);
    expect(isQuietBotReply(undefined)).toBe(false);
  });
});
