import {
  UniversalImportReceipt,
  UniversalRecord,
  UniversalRecordKind,
  UniversalError,
  type UniversalListInput,
  type UniversalRecordsSnapshot,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Clock from "effect/Clock";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { prepareLegacySnapshot } from "./migration.ts";

export class UniversalStore extends Context.Service<
  UniversalStore,
  {
    readonly list: (
      input: UniversalListInput,
    ) => Effect.Effect<ReadonlyArray<UniversalRecord>, UniversalError>;
    readonly get: (
      kind: UniversalRecord["kind"],
      id: string,
    ) => Effect.Effect<UniversalRecord | undefined, UniversalError>;
    readonly save: (record: UniversalRecord) => Effect.Effect<UniversalRecord, UniversalError>;
    /** Replaces a record's title and data. For records that change over time, such as bots. */
    readonly update: (input: {
      readonly kind: UniversalRecord["kind"];
      readonly id: string;
      readonly title: string;
      readonly data: UniversalRecord["data"];
      readonly updatedAt: number;
    }) => Effect.Effect<UniversalRecord, UniversalError>;
    readonly removeOwned: (
      kind: UniversalRecord["kind"],
      id: string,
      threadId: string | null,
    ) => Effect.Effect<void, UniversalError>;
    readonly decideApproval: (
      input: import("@t3tools/contracts").UniversalApprovalDecision,
    ) => Effect.Effect<UniversalRecord, UniversalError>;
    readonly importLegacySnapshot: (
      snapshot: unknown,
    ) => Effect.Effect<UniversalImportReceipt, UniversalError>;
    /** `list(input)` now, and again soon after a record of that kind changes. */
    readonly subscribeList: (
      input: UniversalListInput,
    ) => Stream.Stream<UniversalRecordsSnapshot, UniversalError>;
  }
>()("t3/universal/UniversalStore") {}

/** Changes within this of the first one become one new list. */
export const CHANGE_WINDOW = Duration.millis(300);
const UNIVERSAL_KINDS = UniversalRecordKind.literals;

const Row = Schema.Struct({
  ...UniversalRecord.fields,
  data: Schema.fromJsonString(UniversalRecord.fields.data),
});

const isUniversalError = Schema.is(UniversalError);

const failure = (operation: string, cause: unknown) =>
  isUniversalError(cause)
    ? cause
    : new UniversalError({
        category: "storage",
        operation,
        message: "UniversalKi could not read or save this data. The previous data has been kept.",
        cause,
      });

const decodeReceipt = Schema.decodeEffect(Schema.fromJsonString(UniversalImportReceipt));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
  const encodeData = Schema.encodeEffect(Schema.fromJsonString(UniversalRecord.fields.data));
  const encodeReceipt = Schema.encodeEffect(Schema.fromJsonString(UniversalImportReceipt));
  // Which kinds of record changed. Announced by the service's own functions after a write commits,
  // never from inside one, so a list read on hearing it sees the change.
  const changes = yield* PubSub.unbounded<UniversalRecord["kind"]>();
  const announce = (...kinds: ReadonlyArray<UniversalRecord["kind"]>) =>
    Effect.forEach(kinds, (kind) => PubSub.publish(changes, kind), { discard: true });

  const get = Effect.fn("UniversalStore.get")(
    function* (kind: UniversalRecord["kind"], id: string) {
      const rows =
        yield* sql`SELECT id, kind, thread_id AS "threadId", title, data_json AS data, created_at AS "createdAt", updated_at AS "updatedAt" FROM universal_records WHERE kind = ${kind} AND id = ${id}`;
      return (yield* decodeRows(rows))[0];
    },
    Effect.mapError((cause) => failure("get", cause)),
  );

  const save = Effect.fn("UniversalStore.save")(
    function* (record: UniversalRecord) {
      const data = yield* encodeData(record.data);
      yield* sql`INSERT INTO universal_records(kind, id, thread_id, title, data_json, created_at, updated_at)
      VALUES (${record.kind}, ${record.id}, ${record.threadId}, ${record.title}, ${data}, ${record.createdAt}, ${record.updatedAt})
      ON CONFLICT(kind, id) DO NOTHING`;
      const stored = yield* get(record.kind, record.id);
      if (!stored || stored.threadId !== record.threadId)
        return yield* new UniversalError({
          category: "forbidden",
          operation: "save",
          message: "This record belongs to another conversation.",
        });
      return stored;
    },
    Effect.mapError((cause) => failure("save", cause)),
  );

  const update = Effect.fn("UniversalStore.update")(
    function* (input: {
      readonly kind: UniversalRecord["kind"];
      readonly id: string;
      readonly title: string;
      readonly data: UniversalRecord["data"];
      readonly updatedAt: number;
    }) {
      const data = yield* encodeData(input.data);
      yield* sql`UPDATE universal_records SET title = ${input.title}, data_json = ${data}, updated_at = ${input.updatedAt}
      WHERE kind = ${input.kind} AND id = ${input.id}`;
      const stored = yield* get(input.kind, input.id);
      if (!stored)
        return yield* new UniversalError({
          category: "not-found",
          operation: "update",
          message: "This record no longer exists.",
        });
      return stored;
    },
    Effect.mapError((cause) => failure("update", cause)),
  );

  const removeOwned = Effect.fn("UniversalStore.removeOwned")(
    function* (kind: UniversalRecord["kind"], id: string, threadId: string | null) {
      const rows =
        yield* sql`DELETE FROM universal_records WHERE kind = ${kind} AND id = ${id} AND thread_id IS ${threadId} RETURNING id`;
      if (rows.length !== 1)
        return yield* new UniversalError({
          category: "forbidden",
          operation: "remove",
          message: "Only this conversation's records can be removed.",
        });
    },
    Effect.mapError((cause) => failure("remove", cause)),
  );

  const decideApproval = Effect.fn("UniversalStore.decideApproval")(
    function* (input: import("@t3tools/contracts").UniversalApprovalDecision) {
      const now = yield* Clock.currentTimeMillis;
      const changed =
        yield* sql`UPDATE universal_records SET data_json = json_set(data_json, '$.state', ${input.decision}), updated_at = ${now}
      WHERE kind = 'approval' AND id = ${input.id} AND thread_id = ${input.threadId}
      AND json_extract(data_json, '$.digest') = ${input.digest} AND json_extract(data_json, '$.state') = 'pending' RETURNING id`;
      const record = yield* get("approval", input.id);
      if (
        !record ||
        record.threadId !== input.threadId ||
        record.data["digest"] !== input.digest ||
        record.data["state"] !== input.decision
      ) {
        return yield* new UniversalError({
          category: "forbidden",
          operation: "approve",
          message:
            "This approval has changed or belongs to another conversation. Refresh before answering.",
        });
      }
      // The decision and its side effect commit together; replay must not restore a forgotten memory.
      if (
        changed.length &&
        input.decision === "approved" &&
        record.data["operation"] === "memory"
      ) {
        const text = record.data["text"];
        if (typeof text !== "string" || !text.length || text.length > 8000)
          return yield* new UniversalError({
            category: "invalid-data",
            operation: "approve",
            message: "This memory proposal is invalid.",
          });
        yield* save({
          kind: "memory",
          id: `memory:${record.id}`,
          threadId: record.threadId,
          title: record.title,
          data: { text, provenance: "user_confirmed", approvalId: record.id },
          createdAt: now,
          updatedAt: now,
        });
      }
      return record;
    },
    sql.withTransaction,
    Effect.mapError((cause) => failure("approve", cause)),
  );

  const list = Effect.fn("UniversalStore.list")(
    function* (input: UniversalListInput) {
      const limit = Math.max(1, Math.min(200, input.limit ?? 100));
      const offset = Math.max(0, input.offset ?? 0);
      const rows = yield* sql`
      SELECT id, kind, thread_id AS "threadId", title,
        CASE WHEN ${input.metadataOnly === true} AND kind NOT IN ('approval', 'memory') THEN
          json_object('purpose', json_extract(data_json, '$.purpose'), 'workflow', json_extract(data_json, '$.workflow'),
            'importId', json_extract(data_json, '$.importId'), 'artifactType', json_extract(data_json, '$.artifactType'), 'mime', json_extract(data_json, '$.mime'))
        ELSE data_json END AS data, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM universal_records
      WHERE (${input.kind ?? null} IS NULL OR kind = ${input.kind ?? null})
        AND (${input.id ?? null} IS NULL OR id = ${input.id ?? null})
        AND (${input.threadId ?? null} IS NULL OR thread_id = ${input.threadId ?? null}
          OR (${input.includeChildren === true} AND thread_id IN (
            SELECT child_thread_id FROM orchestration_v2_projection_subagents
            WHERE thread_id = ${input.threadId ?? null} AND origin = 'app_owned' AND child_thread_id IS NOT NULL)))
        AND (${input.pendingOnly !== true} OR (kind = 'approval' AND json_extract(data_json, '$.state') = 'pending'))
      ORDER BY updated_at DESC, id LIMIT ${limit} OFFSET ${offset}
    `;
      return yield* decodeRows(rows);
    },
    Effect.mapError((cause) => failure("list", cause)),
  );

  const importLegacySnapshot = Effect.fn("UniversalStore.importLegacySnapshot")(
    function* (snapshot: unknown) {
      const now = yield* Clock.currentTimeMillis;
      const prepared = yield* Effect.try({
        try: () => prepareLegacySnapshot(snapshot, now),
        catch: (cause) => failure("import-legacy", cause),
      });
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const previous = yield* sql<{
            receipt_json: string;
          }>`SELECT receipt_json FROM universal_import_receipts WHERE digest = ${prepared.receipt.digest}`;
          if (previous[0]) {
            const receipt = yield* decodeReceipt(previous[0].receipt_json);
            return { ...receipt, replayed: true };
          }
          for (const record of prepared.records) {
            const dataJson = yield* encodeData(record.data);
            yield* sql`INSERT INTO universal_records(kind, id, thread_id, title, data_json, created_at, updated_at)
          VALUES (${record.kind}, ${record.id}, ${record.threadId}, ${record.title}, ${dataJson}, ${record.createdAt}, ${record.updatedAt})`;
          }
          const receiptJson = yield* encodeReceipt(prepared.receipt);
          yield* sql`INSERT INTO universal_import_receipts(digest, receipt_json, imported_at)
        VALUES (${prepared.receipt.digest}, ${receiptJson}, ${now})`;
          return prepared.receipt;
        }),
      );
    },
    Effect.mapError((cause) => failure("import-legacy", cause)),
  );

  const subscribeList = (input: UniversalListInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before reading, so a change while reading isn't missed.
        const subscription = yield* PubSub.subscribe(changes);
        const read = list(input).pipe(
          Effect.map((records): UniversalRecordsSnapshot => ({ records })),
        );
        return Stream.concat(
          Stream.fromEffect(read),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((kind) => input.kind === undefined || kind === input.kind),
            Stream.groupedWithin(1000, CHANGE_WINDOW),
            // A list that can't be read now ends nothing: the next change sends it again.
            Stream.mapEffect(() =>
              read.pipe(
                Effect.map((snapshot): ReadonlyArray<UniversalRecordsSnapshot> => [snapshot]),
                Effect.catch((error) =>
                  Effect.logWarning("A record list couldn't be refreshed.", error).pipe(
                    Effect.as([]),
                  ),
                ),
              ),
            ),
            Stream.flattenIterable,
          ),
        );
      }),
    );

  // What callers use: each write, then its announcement, once the write has committed.
  const saveAndAnnounce = Effect.fn("UniversalStore.saveAndAnnounce")(function* (
    record: UniversalRecord,
  ) {
    const stored = yield* save(record);
    yield* announce(record.kind);
    return stored;
  });
  const updateAndAnnounce = Effect.fn("UniversalStore.updateAndAnnounce")(function* (
    input: Parameters<typeof update>[0],
  ) {
    const stored = yield* update(input);
    yield* announce(input.kind);
    return stored;
  });
  const removeOwnedAndAnnounce = Effect.fn("UniversalStore.removeOwnedAndAnnounce")(function* (
    kind: UniversalRecord["kind"],
    id: string,
    threadId: string | null,
  ) {
    yield* removeOwned(kind, id, threadId);
    yield* announce(kind);
  });
  const decideApprovalAndAnnounce = Effect.fn("UniversalStore.decideApprovalAndAnnounce")(
    function* (input: Parameters<typeof decideApproval>[0]) {
      const record = yield* decideApproval(input);
      yield* announce("approval", "memory");
      return record;
    },
  );
  const importAndAnnounce = Effect.fn("UniversalStore.importAndAnnounce")(function* (
    snapshot: unknown,
  ) {
    const receipt = yield* importLegacySnapshot(snapshot);
    if (!receipt.replayed) yield* announce(...UNIVERSAL_KINDS);
    return receipt;
  });

  return UniversalStore.of({
    list,
    get,
    save: saveAndAnnounce,
    update: updateAndAnnounce,
    removeOwned: removeOwnedAndAnnounce,
    decideApproval: decideApprovalAndAnnounce,
    importLegacySnapshot: importAndAnnounce,
    subscribeList,
  });
});

export const layer = Layer.effect(UniversalStore, make);
