import { UniversalError, type UniversalPurpose } from "@t3tools/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The workspace name is a pure, synchronous identifier used by validation and migration.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { expandHomePath } from "../os-jank.ts";

const isUniversalError = Schema.is(UniversalError);

export function validateArchiveFiles(files: unknown): Record<string, string> {
  const invalid = () =>
    new UniversalError({
      category: "invalid-data",
      operation: "export-archive",
      message: "The archive contains an invalid path or exceeds the export limits.",
    });
  if (typeof files !== "object" || files === null || Array.isArray(files)) throw invalid();
  const entries = Object.entries(files);
  if (entries.length === 0 || entries.length > 5000) throw invalid();
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const [path, content] of entries) {
    if (
      typeof content !== "string" ||
      path.length > 512 ||
      /[\\:\u0000-\u001f]/.test(path) ||
      path.split("/").some((part) => part === "" || part === "." || part === "..")
    )
      throw invalid();
    bytes += encoder.encode(content).byteLength;
    if (bytes > 64 * 1024 * 1024) throw invalid();
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

const shortHash = (text: string): string =>
  NodeCrypto.createHash("sha256").update(text).digest("hex").slice(0, 32);

export function purposeWorkspaceName(purpose: UniversalPurpose, id: string): string {
  return `${purpose}-${shortHash(id)}`;
}

/** A bot's id, which is also its folder's name. The same request always gets the same bot. */
export const botWorkspaceName = (requestId: string): string => `bot-${shortHash(requestId)}`;

export const botThreadName = (botId: string, requestId: string): string =>
  shortHash(`${botId}:${requestId}`);

/** The same request always gets the same channel, so a retry can't make a second one. */
export const channelRecordId = (requestId: string): string => `channel-${shortHash(requestId)}`;

/** Identifies a version of some text, so an edit can tell whether it changed underneath. */
export const textRevision = (text: string): string => shortHash(text);

export const exportArchiveFiles = Effect.fn("UniversalWorkspace.exportArchiveFiles")(
  function* (input: unknown, destination: string) {
    const files = yield* Effect.try({
      try: () => validateArchiveFiles(input),
      catch: (cause) =>
        new UniversalError({
          category: "invalid-data",
          operation: "export-archive",
          message: "The archive cannot be safely exported.",
          cause,
        }),
    });
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* expandHomePath(destination.trim());
    if (!path.isAbsolute(folder))
      return yield* new UniversalError({
        category: "invalid-data",
        operation: "export-archive",
        message: "Enter a full folder path, such as /home/you/Documents/saved-work.",
      });
    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
    const parent = yield* fs.realPath(folder);
    const root = yield* fs.makeTempDirectory({ directory: parent, prefix: "UniversalKi-project-" });
    yield* fs.chmod(root, 0o700).pipe(Effect.ignore);
    yield* Effect.gen(function* () {
      for (const [relative, content] of Object.entries(files)) {
        const output = path.join(root, relative);
        yield* fs.makeDirectory(path.dirname(output), { recursive: true, mode: 0o700 });
        yield* fs.writeFileString(output, content, { flag: "wx", mode: 0o600 });
      }
    }).pipe(
      Effect.onError(() => fs.remove(root, { recursive: true, force: true }).pipe(Effect.ignore)),
    );
    return root;
  },
  Effect.mapError((cause) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({
          category: "storage",
          operation: "export-archive",
          message:
            "The archive could not be exported. Existing destination files were not changed.",
          cause,
        }),
  ),
);
