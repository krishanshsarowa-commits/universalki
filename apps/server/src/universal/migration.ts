import {
  UniversalError,
  UniversalLegacySnapshot,
  type UniversalRecord,
  type UniversalRecordKind,
  type UniversalImportReceipt,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Deterministic fingerprints remain available to pure backup validation before any service is acquired.
import * as NodeCrypto from "node:crypto";
import { validateArchiveFiles } from "./workspace.ts";

const STORE_KINDS: Readonly<Record<string, UniversalRecordKind>> = {
  conversations: "conversation",
  folders: "folder",
  driveFiles: "drive",
  memories: "memory",
  settings: "setting",
  usage: "usage",
  toolAudits: "audit",
  buildProjects: "build-archive",
  buildRevisions: "revision-archive",
  buildTemplates: "template-archive",
  mcpServers: "integration-archive",
};
const SECRET_FIELD =
  /(?:api[-_]?key|secret|password|authorization|cookie|access[-_]?token|refresh[-_]?token)$/i;

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .filter(([key]) => !SECRET_FIELD.test(key))
        .map(([key, entry]) => [key, scrub(entry)]),
    );
  }
  return value;
}

const decodeSnapshot = Schema.decodeUnknownSync(UniversalLegacySnapshot);

const decodeData = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

export function prepareLegacySnapshot(
  input: unknown,
  now: number,
): {
  readonly records: ReadonlyArray<UniversalRecord>;
  readonly receipt: UniversalImportReceipt;
} {
  const invalid = (message: string) =>
    new UniversalError({ category: "invalid-data", operation: "import-legacy", message });
  let snapshot: typeof UniversalLegacySnapshot.Type;
  try {
    snapshot = decodeSnapshot(input);
  } catch {
    throw invalid("Choose a version 1 UniversalKi backup exported by the migration tool.");
  }
  const safe = scrub(snapshot.stores);
  const encoded = JSON.stringify(safe);
  if (new TextEncoder().encode(encoded).byteLength > 128 * 1024 * 1024)
    throw invalid("The backup exceeds the 128 MiB import limit.");
  const digest = NodeCrypto.createHash("sha256").update(encoded).digest("hex");
  const records: UniversalRecord[] = [];
  const warnings: string[] = [];
  let skipped = 0;
  let rejected = 0;
  let total = 0;
  for (const [store, rows] of Object.entries(snapshot.stores)) {
    total += rows.length;
    if (total > 25000) throw invalid("The backup exceeds the 25,000 record import limit.");
    const kind = Object.hasOwn(STORE_KINDS, store) ? STORE_KINDS[store] : undefined;
    if (!kind) {
      skipped += rows.length;
      continue;
    }
    for (const [index, raw] of rows.entries()) {
      try {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("Invalid record.");
        const data = decodeData(scrub(raw));
        if (new TextEncoder().encode(JSON.stringify(data)).byteLength > 16 * 1024 * 1024)
          throw invalid("Record exceeds 16 MiB.");
        if (
          (kind === "build-archive" || kind === "revision-archive") &&
          data["files"] !== undefined
        )
          validateArchiveFiles(data["files"]);
        const title = data["title"] ?? data["name"] ?? data["key"] ?? data["text"] ?? store;
        const createdAt =
          typeof data["createdAt"] === "number" && Number.isFinite(data["createdAt"])
            ? data["createdAt"]
            : now;
        records.push({
          id: `legacy:${digest.slice(0, 24)}:${store}:${index}`,
          kind,
          threadId: null,
          title: String(title).slice(0, 512),
          data,
          createdAt,
          updatedAt:
            typeof data["updatedAt"] === "number" && Number.isFinite(data["updatedAt"])
              ? data["updatedAt"]
              : createdAt,
        });
      } catch {
        rejected++;
        if (warnings.length < 100)
          warnings.push(`${store} record ${index + 1} was not imported; it remains in the backup.`);
      }
    }
  }
  if (skipped > 0)
    warnings.push(
      "Legacy providers and unsupported stores remain in the backup and were not activated.",
    );
  return {
    records,
    receipt: { digest, imported: records.length, skipped, rejected, warnings, replayed: false },
  };
}
