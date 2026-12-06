import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { WaitingItem } from "../waiting/waitingModel";
import { alertChanges, alertFor, alertTitle, statusLine, targetLink } from "./alertsModel";

const ENV = "env-1" as EnvironmentId;

const item = (overrides: Partial<WaitingItem>): WaitingItem => ({
  key: "env-1:thread-1:request-1",
  environmentId: ENV,
  picture: { kind: "project" },
  who: "phone-test-project",
  where: "Fix the login test",
  what: "Wants to run a command",
  detail: { kind: "code", text: "npm test -- --watch=false" },
  at: 1_000,
  action: { kind: "approval", threadId: "thread-1", requestId: "request-1" },
  open: { kind: "thread", threadId: "thread-1" },
  ...overrides,
});

const gmail = item({
  key: "env-1:app-request:a1",
  picture: { kind: "bot", avatar: { kind: "preset", id: "nebula" } },
  who: "Scout",
  where: null,
  what: "Wants to send with Gmail",
  detail: {
    kind: "rows",
    rows: [["Gmail: Send email", "to office@school.example, subject Absent on Friday"]],
  },
  action: { kind: "app-send", requestId: "a1", botName: "Scout", sends: true },
  open: { kind: "thread", threadId: "universal-bot:0123" },
});

describe("alerts with the app closed", () => {
  it("names who's asking and what, with the Waiting card's buttons", () => {
    const alert = alertFor(item({}), "universalki");
    expect(alert).toMatchObject({
      title: "phone-test-project wants to run a command",
      text: "npm test -- --watch=false",
      sub: "Fix the login test",
      link: "universalki://threads/env-1/thread-1",
    });
    expect(alert.buttons).toEqual([
      { id: "approve", label: "Approve", needsUnlock: true },
      { id: "refuse", label: "Refuse", needsUnlock: false },
      { id: "open", label: "Open", needsUnlock: false },
    ]);
  });

  it("asks for the unlock before a send, not before a decline", () => {
    const alert = alertFor(gmail, "universalki");
    expect(alert.title).toBe("Scout wants to send with Gmail");
    expect(alert.text).toBe(
      "Gmail: Send email: to office@school.example, subject Absent on Friday",
    );
    expect(alert.sub).toBeNull();
    expect(alert.link).toBe("universalki://threads/env-1/universal-bot%3A0123");
    expect(alert.buttons.map((button) => [button.label, button.needsUnlock])).toEqual([
      ["Send", true],
      ["Decline", false],
      ["Open", false],
    ]);
  });

  it("opens the conversation for a question, and words the other kinds", () => {
    const question = alertFor(
      item({
        who: "Scout",
        what: "Asked you a question",
        detail: { kind: "quote", text: "Thursday or Friday?" },
        action: { kind: "open", label: "Answer" },
      }),
      "universalki",
    );
    expect(question.title).toBe("Scout asked you a question");
    expect(question.buttons).toEqual([{ id: "open", label: "Answer", needsUnlock: false }]);
    expect(alertTitle(item({ what: "A helper wants to change a file" }))).toBe(
      "phone-test-project: a helper wants to change a file",
    );
    expect(
      alertTitle(
        item({
          who: "Nova",
          what: "Switch on a morning brief?",
          action: { kind: "brief", botName: "Nova" },
        }),
      ),
    ).toBe("Switch on a morning brief?");
    expect(targetLink("universalki", "env-1", { kind: "channel", channelId: "channel-1" })).toBe(
      "universalki://bots/env-1/channels/channel-1",
    );
    expect(targetLink("universalki", "env-1", null)).toBeNull();
  });

  it("alerts once per decision, never while the app is on screen, and clears decided ones", () => {
    const first = alertChanges({ seen: new Set(), items: [item({})], appOnScreen: false });
    expect(first.show.map((entry) => entry.key)).toEqual(["env-1:thread-1:request-1"]);
    const again = alertChanges({ seen: first.seen, items: [item({}), gmail], appOnScreen: false });
    expect(again.show.map((entry) => entry.key)).toEqual(["env-1:app-request:a1"]);
    const onScreen = alertChanges({ seen: new Set(), items: [gmail], appOnScreen: true });
    expect(onScreen.show).toEqual([]);
    expect([...onScreen.seen]).toEqual(["env-1:app-request:a1"]);
    const decided = alertChanges({ seen: again.seen, items: [gmail], appOnScreen: false });
    expect(decided.cancel).toEqual(["env-1:thread-1:request-1"]);
    expect(decided.show).toEqual([]);
  });

  it("says in the quiet notification whether the PC is there and what's waiting", () => {
    const pc = { label: "dev-workstation", connected: true };
    expect(statusLine([pc], 0)).toEqual({
      title: "Connected to dev-workstation",
      text: "Nothing waiting",
    });
    expect(statusLine([pc], 3).text).toBe("3 decisions waiting");
    expect(statusLine([{ ...pc, connected: false }], 1)).toEqual({
      title: "Can't reach dev-workstation",
      text: "Trying again. Alerts resume when the PC answers, at home or over Tailscale.",
    });
    expect(statusLine([pc, { label: "Office PC", connected: false }], 1).text).toBe(
      "1 decision waiting · can't reach Office PC",
    );
    expect(statusLine([], 0).text).toBe("No PC paired yet");
  });
});
