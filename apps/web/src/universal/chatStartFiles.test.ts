import { EnvironmentId } from "@t3tools/contracts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "@effect/vitest";

import { admitChatStartFiles, chatStartFileStatus, chatStartText } from "./chatStartFiles";

const environmentId = EnvironmentId.make("pc");
let next = 0;
const newId = () => `id-${(next += 1)}`;

describe("admitChatStartFiles", () => {
  it("sends pictures as images and everything else as files", () => {
    const admission = admitChatStartFiles({
      picked: [
        new File(["png"], "screen.png", { type: "image/png" }),
        new File(["%PDF"], "report.pdf", { type: "application/pdf" }),
        new File(["a,b"], "data.csv", { type: "" }),
      ],
      alreadyAttached: 0,
      maxFileBytes: 1024,
      newId,
    });
    expect(admission.problem).toBeNull();
    expect(admission.images.map((file) => file.name)).toEqual(["screen.png"]);
    expect(admission.files.map((file) => [file.name, file.type, file.sizeBytes])).toEqual([
      ["report.pdf", "file", 4],
      ["data.csv", "file", 3],
    ]);
    expect(admission.files[0]!.mimeType).toBe("application/pdf");
    // A file with no type still gets one, so the upload can name it.
    expect(admission.files[1]!.mimeType).toBe("application/octet-stream");
  });

  it("explains what it left out", () => {
    const tooBig = admitChatStartFiles({
      picked: [new File(["12345"], "big.zip", { type: "application/zip" })],
      alreadyAttached: 0,
      maxFileBytes: 4,
      newId,
    });
    expect(tooBig.files).toHaveLength(0);
    expect(tooBig.problem).toContain("big.zip");
    const empty = admitChatStartFiles({
      picked: [new File([], "empty.txt", { type: "text/plain" })],
      alreadyAttached: 0,
      maxFileBytes: 1024,
      newId,
    });
    expect(empty.problem).toContain("empty.txt");
    const noFiles = admitChatStartFiles({
      picked: [new File(["x"], "notes.txt", { type: "text/plain" })],
      alreadyAttached: 0,
      maxFileBytes: null,
      newId,
    });
    expect(noFiles.files).toHaveLength(0);
    expect(noFiles.problem).toContain("isn't taking files");
  });

  it("stops at 20 files, counting the ones already there", () => {
    const admission = admitChatStartFiles({
      picked: [
        new File(["1"], "one.txt", { type: "text/plain" }),
        new File(["2"], "two.txt", { type: "text/plain" }),
      ],
      alreadyAttached: 19,
      maxFileBytes: 1024,
      newId,
    });
    expect(admission.files.map((file) => file.name)).toEqual(["one.txt"]);
    expect(admission.problem).toBe("You can attach up to 20 files to a new chat.");
  });
});

describe("chatStartText", () => {
  it("uses the message, or names the chat after the files when there is none", () => {
    expect(chatStartText("  What does this say?  ", ["notes.txt"])).toEqual({
      text: "What does this say?",
      title: "What does this say?",
    });
    expect(chatStartText("", ["notes.txt"])).toEqual({
      text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      title: "notes.txt",
    });
    expect(chatStartText(" ", ["a.pdf", "b.pdf", "c.pdf"]).title).toBe("a.pdf and 2 more");
  });
});

describe("chatStartFileStatus", () => {
  it("shows progress, the size when ready, and the reason when it failed", () => {
    expect(chatStartFileStatus(undefined, 2048)).toEqual({
      state: "uploading",
      label: "2 KB · Uploading 0%",
    });
    expect(
      chatStartFileStatus({ status: "uploading", environmentId, progress: 0.5 }, 2048).label,
    ).toBe("2 KB · Uploading 50%");
    expect(
      chatStartFileStatus({ status: "ready", environmentId, attachmentId: "pending-x" }, 2048),
    ).toEqual({ state: "ready", label: "2 KB" });
    expect(
      chatStartFileStatus({ status: "failed", environmentId, reason: "Not connected" }, 2048),
    ).toEqual({ state: "failed", label: "Not connected" });
  });
});
