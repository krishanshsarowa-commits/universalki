// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Standalone stdio process, started before any application runtime exists.
/**
 * What API-key bots can do on this computer. Claude and Codex accounts bring their own tools, so
 * these give API-key bots the same hands. They are offered only in a bot's own folder, never in
 * Chat, and every call goes through the normal permission request, answered from the bot's setting.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { ToolCall, ToolDefinition } from "./wire.ts";

const MAX_RESULT_CHARS = 60_000;
const MAX_LISTED_FILES = 500;
const DEFAULT_COMMAND_SECONDS = 600;
const MAX_COMMAND_SECONDS = 86_400;
const STOP_GRACE_MS = 2_000;

/** The shell a command runs in, and how it's started, on this kind of computer. */
export function commandShell(
  platform: NodeJS.Platform,
  command: string,
): { readonly name: string; readonly file: string; readonly args: ReadonlyArray<string> } {
  if (platform === "win32") {
    return {
      name: "PowerShell",
      file: "powershell.exe",
      // UTF-8 out, so names and text in other scripts survive the trip back.
      args: [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`,
      ],
    };
  }
  return { name: "bash", file: "/bin/bash", args: ["-c", command] };
}

export const botTools = (platform: NodeJS.Platform): ReadonlyArray<ToolDefinition> => [
  {
    name: "run_command",
    description: `Run a shell command on this computer and get its output. Runs in your own folder unless you give another. Stops after ${DEFAULT_COMMAND_SECONDS} seconds unless you set a longer timeout.`,
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: `The command, run with ${commandShell(platform, "").name}.`,
        },
        cwd: { type: "string", description: "The folder to run it in." },
        timeout_seconds: { type: "number", description: "How long it may run." },
      },
      required: ["command"],
    },
  },
  {
    name: "read_file",
    description: "Read a text file on this computer.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute, or relative to your own folder." },
        start_line: { type: "number", description: "The first line to read, counting from 1." },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Create a text file, or replace one, making any folders it needs.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute, or relative to your own folder." },
        content: { type: "string", description: "The whole new content." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description:
      "Change part of a text file by replacing old_text, which must appear exactly once, with new_text.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute, or relative to your own folder." },
        old_text: { type: "string", description: "The exact text to replace." },
        new_text: { type: "string", description: "What to put in its place." },
      },
      required: ["path", "old_text", "new_text"],
    },
  },
  {
    name: "list_files",
    description: "List what is in a folder on this computer.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute, or relative to your own folder." },
      },
    },
  },
];

// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone stdio process, started before any application runtime exists.
const HOST_PLATFORM = NodeOS.platform();

export const BOT_TOOLS: ReadonlyArray<ToolDefinition> = botTools(HOST_PLATFORM);

const BOT_TOOL_NAMES: ReadonlySet<string> = new Set(BOT_TOOLS.map((tool) => tool.name));
export const isBotTool = (name: string): boolean => BOT_TOOL_NAMES.has(name);

/** Keys and app internals stay out of what a bot's commands can see. */
const NOT_FOR_COMMANDS = /^(UNIVERSALKI_|ELECTRON_|T3_|T3CODE_)|(_API_KEY|_TOKEN|_SECRET)$/;

export function commandEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !NOT_FOR_COMMANDS.test(name)));
}

export function resolvePath(raw: unknown, cwd: string): string {
  const text = String(raw ?? "").trim();
  if (text === "~") return NodeOS.homedir();
  // Windows writes it with a backslash.
  if (text.startsWith("~/") || text.startsWith("~\\")) {
    return NodePath.join(NodeOS.homedir(), text.slice(2));
  }
  return NodePath.resolve(cwd, text);
}

/** Long output keeps both ends, where the command and its result are. */
function keepEnds(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  const half = MAX_RESULT_CHARS / 2;
  return `${text.slice(0, half)}\n[${text.length - MAX_RESULT_CHARS} characters left out]\n${text.slice(-half)}`;
}

export function describeBotCall(
  call: ToolCall,
  cwd: string,
): {
  readonly title: string;
  readonly kind: "execute" | "read" | "edit";
  readonly shown: Record<string, unknown>;
  readonly locations?: ReadonlyArray<{ readonly path: string }>;
} {
  const path = (): string => resolvePath(call.input["path"] ?? ".", cwd);
  switch (call.name) {
    case "run_command":
      return {
        title: "Run a command",
        kind: "execute",
        shown: { command: String(call.input["command"] ?? "").slice(0, 4_000) },
      };
    case "write_file":
      return {
        title: `Write ${path()}`,
        kind: "edit",
        shown: { command: `Write ${path()}` },
        locations: [{ path: path() }],
      };
    case "edit_file":
      return {
        title: `Edit ${path()}`,
        kind: "edit",
        shown: { command: `Edit ${path()}` },
        locations: [{ path: path() }],
      };
    case "read_file":
      return {
        title: `Read ${path()}`,
        kind: "read",
        shown: { command: `Read ${path()}` },
        locations: [{ path: path() }],
      };
    default:
      return {
        title: `List ${path()}`,
        kind: "read",
        shown: { command: `List ${path()}` },
        locations: [{ path: path() }],
      };
  }
}

function runCommand(
  call: ToolCall,
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  platform: NodeJS.Platform = HOST_PLATFORM,
): Promise<{ readonly content: string; readonly isError: boolean }> {
  const seconds = Math.min(
    Math.max(1, Number(call.input["timeout_seconds"]) || DEFAULT_COMMAND_SECONDS),
    MAX_COMMAND_SECONDS,
  );
  const workingFolder = call.input["cwd"] ? resolvePath(call.input["cwd"], cwd) : cwd;
  return new Promise((resolve, reject) => {
    const shell = commandShell(platform, String(call.input["command"] ?? ""));
    const windows = platform === "win32";
    const child = NodeChildProcess.spawn(shell.file, [...shell.args], {
      cwd: workingFolder,
      env: commandEnvironment(env),
      // Its own process group, so Stop also ends whatever the command started. Windows has no
      // such groups, and a detached program there would open a console window of its own.
      detached: !windows,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const collect = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      // Keeping far more than can be returned would let a noisy command use up memory.
      if (output.length > MAX_RESULT_CHARS * 8) {
        output = `${output.slice(0, MAX_RESULT_CHARS)}${output.slice(-MAX_RESULT_CHARS)}`;
      }
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    let timedOut = false;
    const stop = () => {
      if (child.pid === undefined) return;
      if (windows) {
        // Ends the command and everything it started, which a plain kill would leave running.
        NodeChildProcess.spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        }).on("error", () => child.kill());
        return;
      }
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        return;
      }
      const force = setTimeout(() => {
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          // It already ended.
        }
      }, STOP_GRACE_MS);
      force.unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, seconds * 1000);
    signal.addEventListener("abort", stop, { once: true });
    child.once("error", (cause) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve({ content: `The command could not start: ${cause.message}`, isError: true });
    });
    child.once("close", (code, killedBy) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (signal.aborted) {
        reject(new DOMException("Stopped", "AbortError"));
        return;
      }
      const ending = timedOut
        ? `\n[Stopped after ${seconds} seconds.]`
        : killedBy
          ? `\n[Ended by ${killedBy}.]`
          : code === 0
            ? ""
            : `\n[Exit code ${code}.]`;
      resolve({
        content: keepEnds(`${output}${ending}`) || "[No output.]",
        isError: timedOut || code !== 0,
      });
    });
  });
}

async function readFile(call: ToolCall, cwd: string) {
  const file = resolvePath(call.input["path"], cwd);
  const text = await NodeFSP.readFile(file, "utf8");
  if (text.includes("\u0000")) {
    return { content: `${file} isn't a text file.`, isError: true };
  }
  const start = Math.max(1, Math.floor(Number(call.input["start_line"]) || 1));
  const lines = text.split("\n");
  const body = start === 1 ? text : lines.slice(start - 1).join("\n");
  if (body.length <= MAX_RESULT_CHARS) return { content: body, isError: false };
  const kept = body.slice(0, MAX_RESULT_CHARS);
  const nextLine = start + kept.split("\n").length;
  return {
    content: `${kept}\n[The file continues. Read on with start_line ${nextLine}. It has ${lines.length} lines.]`,
    isError: false,
  };
}

async function writeFile(call: ToolCall, cwd: string) {
  const file = resolvePath(call.input["path"], cwd);
  const content = String(call.input["content"] ?? "");
  await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
  await NodeFSP.writeFile(file, content);
  return { content: `Wrote ${content.length} characters to ${file}.`, isError: false };
}

async function editFile(call: ToolCall, cwd: string) {
  const file = resolvePath(call.input["path"], cwd);
  const oldText = String(call.input["old_text"] ?? "");
  if (!oldText) return { content: "old_text can't be empty.", isError: true };
  const text = await NodeFSP.readFile(file, "utf8");
  const found = text.split(oldText).length - 1;
  if (found !== 1) {
    return {
      content:
        found === 0
          ? `old_text wasn't found in ${file}. Read the file and copy the text exactly.`
          : `old_text appears ${found} times in ${file}. Include more around it so it appears once.`,
      isError: true,
    };
  }
  await NodeFSP.writeFile(
    file,
    text.replace(oldText, () => String(call.input["new_text"] ?? "")),
  );
  return { content: `Edited ${file}.`, isError: false };
}

async function listFiles(call: ToolCall, cwd: string) {
  const folder = resolvePath(call.input["path"] ?? ".", cwd);
  const entries = await NodeFSP.readdir(folder, { withFileTypes: true });
  const names = entries
    .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
    .toSorted();
  const shown = names.slice(0, MAX_LISTED_FILES).join("\n");
  return {
    content:
      names.length > MAX_LISTED_FILES
        ? `${shown}\n[${names.length - MAX_LISTED_FILES} more not shown.]`
        : shown || "[This folder is empty.]",
    isError: false,
  };
}

export async function runBotTool(
  call: ToolCall,
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<{ readonly content: string; readonly isError: boolean }> {
  try {
    switch (call.name) {
      case "run_command":
        return await runCommand(call, cwd, env, signal);
      case "read_file":
        return await readFile(call, cwd);
      case "write_file":
        return await writeFile(call, cwd);
      case "edit_file":
        return await editFile(call, cwd);
      default:
        return await listFiles(call, cwd);
    }
  } catch (cause) {
    if (signal.aborted) throw cause;
    return {
      content: `That didn't work: ${cause instanceof Error ? cause.message : "unknown error"}`,
      isError: true,
    };
  }
}
