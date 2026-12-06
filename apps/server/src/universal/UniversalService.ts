import {
  UniversalError,
  UniversalToolCommand,
  UniversalRemoveInput,
  type UniversalRecord,
  type UniversalApprovalDecision,
} from "@t3tools/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Pure content IDs also work when validating an offline import.
import * as NodeCrypto from "node:crypto";
import {
  auditDeck,
  deckToHtml,
  evaluateDeck,
  parseDeckInput,
} from "@t3tools/shared/universal/slides";
import { parseSlidePlanInput, slidePlanMismatch } from "@t3tools/shared/universal/slidePlanning";
import {
  docToHtml,
  parseDocInput,
  parseSheetInput,
  sheetToHtml,
} from "@t3tools/shared/universal/documents";
import { mindmapToHtml, parseMindmapInput } from "@t3tools/shared/universal/xmind";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as UniversalStore from "./UniversalStore.ts";
import * as CodeSandbox from "./CodeSandbox.ts";
import { readPublicPage } from "./research.ts";
import { exportArchiveFiles } from "./workspace.ts";

export class UniversalService extends Context.Service<
  UniversalService,
  {
    readonly execute: (
      threadId: string,
      command: UniversalToolCommand,
    ) => Effect.Effect<UniversalRecord, UniversalError>;
    readonly decide: (
      decision: UniversalApprovalDecision,
    ) => Effect.Effect<UniversalRecord, UniversalError>;
    readonly remove: (input: UniversalRemoveInput) => Effect.Effect<void, UniversalError>;
    readonly exportRecord: (input: {
      kind: UniversalRecord["kind"];
      id: string;
      destination: string;
    }) => Effect.Effect<string, UniversalError>;
  }
>()("t3/universal/UniversalService") {}

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, entry]) => [key, canonical(entry)]),
        )
      : value;
const digest = (value: unknown) =>
  NodeCrypto.createHash("sha256")
    .update(encode(canonical(value)))
    .digest("hex");
const invalid = (message: string) =>
  new UniversalError({ category: "invalid-data", operation: "tool", message });

const decodeToolCommand = Schema.decodeEffect(UniversalToolCommand);

const decodeRemove = Schema.decodeEffect(UniversalRemoveInput);

const make = Effect.gen(function* () {
  const store = yield* UniversalStore.UniversalStore;
  const sandbox = yield* CodeSandbox.CodeSandbox;
  const files = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const save = Effect.fn("UniversalService.save")(function* (
    threadId: string,
    kind: UniversalRecord["kind"],
    title: string,
    data: Record<string, unknown>,
    identity: unknown = data,
  ) {
    const now = yield* Clock.currentTimeMillis;
    return yield* store.save({
      id: `uni:${digest([threadId, kind, identity])}`,
      kind,
      threadId,
      title: title.slice(0, 512),
      data,
      createdAt: now,
      updatedAt: now,
    });
  });
  const execute = Effect.fn("UniversalService.execute")(function* (
    threadId: string,
    raw: UniversalToolCommand,
  ) {
    yield* Effect.try({
      try: () => {
        if (
          !threadId ||
          threadId.length > 256 ||
          new TextEncoder().encode(encode(raw)).byteLength > 2 * 1024 * 1024
        )
          throw invalid("The operation exceeds the 2 MiB input limit.");
      },
      catch: () => invalid("The operation has invalid fields or exceeds the 2 MiB input limit."),
    });
    const command = yield* decodeToolCommand(raw).pipe(
      Effect.mapError(() => invalid("Invalid operation fields.")),
    );
    switch (command.type) {
      case "plan-slides": {
        const plan = parseSlidePlanInput(command.plan);
        if (!plan || plan.slides.length > 30)
          return yield* invalid("Provide a title and 1–30 slides with titles and layouts.");
        const planDigest = digest(plan);
        const conversation = yield* store.get("conversation", threadId);
        const state = conversation?.data["workflow"] === "fast" ? "not-required" : "pending";
        return yield* save(
          threadId,
          "approval",
          plan.title,
          { state, digest: planDigest, plan },
          planDigest,
        );
      }
      case "render-slides": {
        const approval = yield* store.get("approval", command.approvalId);
        if (!approval || approval.threadId !== threadId)
          return yield* new UniversalError({
            category: "forbidden",
            operation: "render-slides",
            message: "The slide plan belongs to another conversation or does not exist.",
          });
        if (approval.data["state"] !== "approved" && approval.data["state"] !== "not-required")
          return yield* new UniversalError({
            category: approval.data["state"] === "denied" ? "declined" : "pending",
            operation: "render-slides",
            message:
              "The user must approve this slide plan in UniversalKi before rendering. Ask them to review the pending plan.",
          });
        const rawPlan = approval.data["plan"];
        const plan =
          rawPlan && typeof rawPlan === "object" && !Array.isArray(rawPlan)
            ? parseSlidePlanInput(rawPlan as Record<string, unknown>)
            : null;
        if (!plan || slidePlanMismatch(plan, command.deck))
          return yield* invalid(
            "The deck must retain the approved slide count, titles, layouts and recipe. Request a new plan approval for changes.",
          );
        const deck = parseDeckInput(command.deck);
        if (!deck) return yield* invalid("Provide a valid deck with substantive slide content.");
        const sources = yield* store.list({ kind: "audit", threadId, limit: 200 });
        const trusted = new Set(
          sources.flatMap((record) =>
            typeof record.data["url"] === "string" ? [record.data["url"]] : [],
          ),
        );
        const audit = auditDeck(deck, trusted);
        if (audit.errors.length)
          return yield* invalid(audit.errors.slice(0, 10).join("\n").slice(0, 3000));
        return yield* save(
          threadId,
          "drive",
          deck.title,
          {
            content: deckToHtml(deck),
            mime: "text/html",
            artifactType: "slides",
            deck,
            audit,
            evaluation: evaluateDeck(deck),
            approvalId: approval.id,
          },
          command,
        );
      }
      case "artifact": {
        const input = command.input;
        let title: string;
        let content: string;
        if (command.format === "document") {
          const doc = parseDocInput(input);
          if (!doc) return yield* invalid("Provide title and body_html.");
          title = doc.title;
          content = docToHtml(doc);
        } else if (command.format === "sheet") {
          const sheet = parseSheetInput(input);
          if (!sheet) return yield* invalid("Provide title, columns and rows.");
          title = sheet.title;
          content = sheetToHtml(sheet);
        } else if (command.format === "mindmap") {
          const mindmap = parseMindmapInput(input);
          if (!mindmap) return yield* invalid("Provide a title and a valid mindmap root.");
          title = mindmap.title;
          content = mindmapToHtml(mindmap);
        } else {
          if (typeof input["title"] !== "string" || typeof input["html"] !== "string")
            return yield* invalid("Provide title and html.");
          title = input["title"];
          content = input["html"];
        }
        return yield* save(
          threadId,
          "drive",
          title,
          { content, mime: "text/html", artifactType: command.format },
          command,
        );
      }
      case "remember": {
        const proposalDigest = digest({ operation: "memory", text: command.text });
        return yield* save(
          threadId,
          "approval",
          command.text.slice(0, 120),
          { operation: "memory", text: command.text, digest: proposalDigest, state: "pending" },
          proposalDigest,
        );
      }
      case "forget": {
        const record = yield* store.get("memory", command.id);
        yield* store.removeOwned("memory", command.id, threadId);
        return record!;
      }
      case "fetch-page": {
        const page = yield* Effect.tryPromise({
          try: (signal) => readPublicPage(command.url, signal),
          catch: (cause) =>
            new UniversalError({
              category: "invalid-data",
              operation: "fetch-page",
              message:
                "The page is unavailable, is not a public text resource, or exceeds the reader limits.",
              cause,
            }),
        });
        return yield* save(threadId, "audit", page.title || page.url, page);
      }
      case "run-code": {
        const result = yield* sandbox.run(command.language, command.code);
        return yield* save(threadId, "audit", `${command.language} result`, result);
      }
    }
  });
  const decide = Effect.fn("UniversalService.decide")(function* (input: UniversalApprovalDecision) {
    return yield* store.decideApproval(input);
  });
  const remove = Effect.fn("UniversalService.remove")(function* (raw: UniversalRemoveInput) {
    const input = yield* decodeRemove(raw).pipe(
      Effect.mapError(() => invalid("Only saved memory and Drive entries can be removed here.")),
    );
    if (input.kind === "conversation")
      return yield* invalid("Only saved memory and Drive entries can be removed here.");
    const record = yield* store.get(input.kind, input.id);
    if (record) yield* store.removeOwned(input.kind, input.id, record.threadId);
  });
  const exportRecord = Effect.fn("UniversalService.exportRecord")(function* (input: {
    kind: UniversalRecord["kind"];
    id: string;
    destination: string;
  }) {
    const record = yield* store.get(input.kind, input.id);
    if (!record)
      return yield* new UniversalError({
        category: "not-found",
        operation: "export",
        message: "The saved record was not found.",
      });
    const content =
      record.data["files"] ??
      (record.kind === "drive" && typeof record.data["content"] === "string"
        ? { "artifact.html": record.data["content"] }
        : { "record.json": encode(record.data) });
    return yield* exportArchiveFiles(content, input.destination).pipe(
      Effect.provideService(FileSystem.FileSystem, files),
      Effect.provideService(Path.Path, paths),
    );
  });
  return UniversalService.of({ execute, decide, remove, exportRecord });
});
export const layer = Layer.effect(UniversalService, make);
