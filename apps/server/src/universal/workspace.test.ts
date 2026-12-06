import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { validateArchiveFiles, purposeWorkspaceName, exportArchiveFiles } from "./workspace.ts";

describe("inert archived project export", () => {
  it.each([
    "../outside",
    "/absolute",
    "a/../../outside",
    "a\\outside",
    "a/./b",
    "C:/windows",
    "a\u0000b",
  ])("rejects unsafe path %s before exporting", (path) => {
    expect(() => validateArchiveFiles({ [path]: "data" })).toThrow();
  });
  it("preserves valid source files without adding executable metadata", () => {
    expect(validateArchiveFiles({ "src/main.js": "saved", "package.json": "{}" })).toEqual({
      "src/main.js": "saved",
      "package.json": "{}",
    });
  });
  it("gives noncoding conversations stable distinct workspace names regardless of hostile IDs", () => {
    expect(purposeWorkspaceName("chat", "../project")).toMatch(/^chat-[a-f0-9]{32}$/);
    expect(purposeWorkspaceName("chat", "one")).not.toBe(purposeWorkspaceName("slides", "one"));
    expect(purposeWorkspaceName("chat", "one")).not.toBe(purposeWorkspaceName("chat", "two"));
  });
});

it.effect("exports into a new private directory without following existing project symlinks", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "universal-export-" });
    const outside = path.join(root, "outside");
    const destination = path.join(root, "exports");
    yield* fs.makeDirectory(outside);
    yield* fs.makeDirectory(destination);
    yield* fs.writeFileString(path.join(outside, "keep.txt"), "original");
    yield* fs.symlink(outside, path.join(destination, "link"));
    const exported = yield* exportArchiveFiles(
      { "link/keep.txt": "archived", "package.json": "{}" },
      destination,
    );
    expect(exported.startsWith(destination + path.sep)).toBe(true);
    expect(yield* fs.readFileString(path.join(outside, "keep.txt"))).toBe("original");
    expect(yield* fs.readFileString(path.join(exported, "link/keep.txt"))).toBe("archived");
    expect((yield* fs.stat(path.join(exported, "link/keep.txt"))).mode & 0o111).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("creates a missing export folder and refuses a relative path", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "universal-export-" });
    const destination = path.join(root, "not", "created", "yet");
    const exported = yield* exportArchiveFiles({ "index.html": "<h1>Saved</h1>" }, destination);
    expect(exported.startsWith(destination + path.sep)).toBe(true);
    expect(yield* fs.readFileString(path.join(exported, "index.html"))).toBe("<h1>Saved</h1>");
    const refused = yield* Effect.flip(
      exportArchiveFiles({ "index.html": "<h1>Saved</h1>" }, "relative/folder"),
    );
    expect(refused.category).toBe("invalid-data");
    expect(yield* fs.exists("relative/folder")).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
