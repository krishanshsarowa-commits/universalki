// @effect-diagnostics nodeBuiltinImport:off -- Paths compared the way the tool builds them.
import { assert, describe, it } from "@effect/vitest";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { botTools, commandShell, resolvePath, runBotTool } from "./botTools.ts";

describe("bot command tool across systems", () => {
  it("runs commands with bash on Linux and macOS", () => {
    for (const platform of ["linux", "darwin"] as const) {
      assert.deepEqual(commandShell(platform, "ls -la"), {
        name: "bash",
        file: "/bin/bash",
        args: ["-c", "ls -la"],
      });
    }
  });

  it("runs commands with PowerShell on Windows, with no profile and UTF-8 output", () => {
    const shell = commandShell("win32", "Get-ChildItem");
    assert.equal(shell.name, "PowerShell");
    assert.equal(shell.file, "powershell.exe");
    assert.deepEqual(shell.args.slice(0, 4), [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
    ]);
    assert.isTrue(shell.args[4]!.endsWith("; Get-ChildItem"));
    assert.include(shell.args[4]!, "UTF8");
    // The command is one argument, so nothing in it can add PowerShell options.
    assert.lengthOf(shell.args, 5);
  });

  it("tells the bot which shell its commands run in", () => {
    const described = (platform: NodeJS.Platform) =>
      JSON.stringify(botTools(platform).find((tool) => tool.name === "run_command"));
    assert.include(described("win32"), "run with PowerShell");
    assert.include(described("linux"), "run with bash");
    assert.deepEqual(
      botTools("win32").map((tool) => tool.name),
      botTools("linux").map((tool) => tool.name),
    );
  });

  it("reads ~ paths written with either slash", () => {
    const home = NodeOS.homedir();
    assert.equal(resolvePath("~", "/work"), home);
    assert.equal(resolvePath("~/notes.txt", "/work"), NodePath.join(home, "notes.txt"));
    assert.equal(resolvePath("~\\notes.txt", "/work"), NodePath.join(home, "notes.txt"));
    assert.equal(resolvePath("notes.txt", "/work"), NodePath.resolve("/work", "notes.txt"));
  });

  it("still runs a real command here", async () => {
    const result = await runBotTool(
      { id: "c1", name: "run_command", input: { command: "echo works" } },
      NodeOS.tmpdir(),
      { PATH: process.env["PATH"] },
      new AbortController().signal,
    );
    assert.equal(result.content.trim(), "works");
    assert.isFalse(result.isError);
  });
});
