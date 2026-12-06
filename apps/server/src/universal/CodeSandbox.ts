import { UniversalError } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as HostProcess from "@t3tools/shared/HostProcess";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- This adapter owns the isolated OS process and its hard timeout/output budget.
import * as NodeChildProcess from "node:child_process";
import * as Path from "effect/Path";
import * as FileSystem from "effect/FileSystem";

// Exit statuses of a process stopped by SIGKILL or SIGXCPU, which is how its resource limits end it.
const RESOURCE_LIMIT_EXIT_CODES: ReadonlySet<number> = new Set([137, 152]);
const USER_CODE_CPU_SECONDS = 5;

const pythonLimits = (cpuSeconds: number) =>
  `import resource\nfor kind,value in [(resource.RLIMIT_CPU,${cpuSeconds}),(resource.RLIMIT_AS,536870912),(resource.RLIMIT_FSIZE,8388608),(resource.RLIMIT_NOFILE,64)]:\n resource.setrlimit(kind,(value,value))\n`;

export class CodeSandbox extends Context.Service<
  CodeSandbox,
  {
    readonly run: (
      language: "javascript" | "python",
      code: string,
    ) => Effect.Effect<{ stdout: string; stderr: string; exitCode: number }, UniversalError>;
  }
>()("t3/universal/CodeSandbox") {}
const make = Effect.gen(function* () {
  const executable = yield* HostProcess.ExecutablePath;
  const platform = yield* HostProcess.Platform;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const pythonRoot = path.join(path.dirname(executable), "resources", "python");
  const bundledPython = yield* fs
    .exists(path.join(pythonRoot, "bin", "python3"))
    .pipe(Effect.orElseSucceed(() => false));
  // Matplotlib scans system fonts on every start. Hiding them keeps the startup cost small and the
  // same on every computer; charts use the fonts bundled with Matplotlib.
  const hostFontDirectories: Array<string> = [];
  for (const directory of ["/usr/share/fonts", "/usr/local/share/fonts"]) {
    const exists = yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false));
    const isLink = yield* fs.readLink(directory).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (exists && !isLink) hostFontDirectories.push(directory);
  }
  const concurrency = yield* Semaphore.make(2);
  const run = Effect.fn("CodeSandbox.run")(function* (
    language: "javascript" | "python",
    code: string,
  ) {
    if (platform !== "linux")
      return yield* new UniversalError({
        category: "unsupported",
        operation: "run-code",
        // Said in words the model can pass on: nothing is wrong, and nothing ran outside a sandbox.
        message:
          platform === "win32"
            ? "Running code isn't available in UniversalKi on Windows yet. Nothing was run. Tell the person, and answer without running code."
            : "Running code needs UniversalKi on Linux. Nothing was run. Tell the person, and answer without running code.",
      });
    if (code.length > 100_000)
      return yield* new UniversalError({
        category: "unsupported",
        operation: "run-code",
        message: "The isolated runner takes at most 100,000 code characters.",
      });
    const args = [
      "--unshare-all",
      "--die-with-parent",
      "--new-session",
      "--cap-drop",
      "ALL",
      "--ro-bind",
      "/usr",
      "/usr",
      "--symlink",
      "usr/lib",
      "/lib",
      "--symlink",
      "usr/lib64",
      "/lib64",
      "--proc",
      "/proc",
      "--dev",
      "/dev",
      "--tmpfs",
      "/tmp",
      "--dir",
      "/work",
      "--chdir",
      "/work",
      "--clearenv",
      "--setenv",
      "PATH",
      "/usr/bin",
      "--setenv",
      "OPENBLAS_NUM_THREADS",
      "1",
    ];
    if (language === "javascript") {
      args.push(
        "--ro-bind",
        path.dirname(executable),
        "/runtime",
        "--setenv",
        "ELECTRON_RUN_AS_NODE",
        "1",
        "--",
        `/runtime/${path.basename(executable)}`,
        "--permission",
        "--max-old-space-size=128",
        "-e",
        code,
      );
    } else {
      if (bundledPython) {
        args.push("--ro-bind", pythonRoot, "/python", "--setenv", "PATH", "/python/bin");
        for (const directory of hostFontDirectories) args.push("--tmpfs", directory);
      }
      args.push("--setenv", "MPLCONFIGDIR", "/tmp/matplotlib");
      // Matplotlib initializes a font-cache timer. Bootstrap it inside confinement before denying new
      // threads/processes to user code. RLIMIT_CPU counts the whole process, so the user's budget is
      // set after this startup finishes and does not shrink when the computer is busy.
      const prefix =
        (bundledPython
          ? pythonLimits(15) +
            `import matplotlib\nmatplotlib.use('Agg')\nimport matplotlib.pyplot\nusage=resource.getrusage(resource.RUSAGE_SELF)\nlimit=int(usage.ru_utime+usage.ru_stime)+1+${USER_CODE_CPU_SECONDS}\nresource.setrlimit(resource.RLIMIT_CPU,(limit,limit))\n`
          : pythonLimits(USER_CODE_CPU_SECONDS)) +
        "resource.setrlimit(resource.RLIMIT_NPROC,(1,1))\n";
      args.push(
        "--",
        bundledPython ? "/python/bin/python3" : "/usr/bin/python3",
        "-I",
        "-c",
        prefix + code,
      );
    }
    return yield* Effect.tryPromise({
      try: (signal) =>
        new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve, reject) => {
          NodeChildProcess.execFile(
            "/usr/bin/bwrap",
            args,
            {
              signal,
              timeout: language === "python" && bundledPython ? 20_000 : 12_000,
              killSignal: "SIGKILL",
              maxBuffer: 256 * 1024,
              encoding: "utf8",
              env: { PATH: "/usr/bin:/bin" },
            },
            (error, stdout, stderr) => {
              if (error && (typeof error.code !== "number" || error.killed)) {
                reject(error);
                return;
              }
              if (stderr.startsWith("bwrap:")) {
                reject(new Error("OS isolation unavailable"));
                return;
              }
              const exitCode = (error?.code as number) ?? 0;
              resolve({
                stdout,
                stderr: RESOURCE_LIMIT_EXIT_CODES.has(exitCode)
                  ? `${stderr}The isolated runner stopped this code because it exceeded its CPU or memory budget.\n`
                  : stderr,
                exitCode,
              });
            },
          );
        }),
      catch: (cause) =>
        new UniversalError({
          category: "unsupported",
          operation: "run-code",
          message:
            "The isolated runner failed or exceeded its time/output budget. Linux requires bubblewrap and Python 3; no host-shell fallback was used.",
          cause,
        }),
    });
  }, concurrency.withPermits(1));
  return CodeSandbox.of({ run });
});
export const layer = Layer.effect(CodeSandbox, make);
