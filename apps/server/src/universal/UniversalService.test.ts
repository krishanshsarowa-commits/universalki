import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as UniversalService from "./UniversalService.ts";
import * as UniversalStore from "./UniversalStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as CodeSandbox from "./CodeSandbox.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";

const services = UniversalService.layer.pipe(
  Layer.provide(CodeSandbox.layer),
  Layer.provideMerge(UniversalStore.layer),
  Layer.provide(Layer.merge(Sqlite.layerMemory, NodeServices.layer)),
);
const plan = {
  title: "A preserved plan",
  slides: [{ title: "A practical next step", layout: "statement" }],
};
const deck = {
  ...plan,
  slides: [
    {
      ...plan.slides[0],
      body: "Start with a small experiment and measure the result.",
      data_class: "scenario",
      scenario_label: "Illustrative recommendation",
    },
  ],
};

it.effect(
  "keeps a matching Guided approval pending until the user decides, then renders once across replay",
  () =>
    Effect.gen(function* () {
      const service = yield* UniversalService.UniversalService;
      const store = yield* UniversalStore.UniversalStore;
      const approval = yield* service.execute("slides-thread", { type: "plan-slides", plan });
      const pending = yield* service
        .execute("slides-thread", { type: "render-slides", approvalId: approval.id, deck })
        .pipe(Effect.result);
      assert.equal(pending._tag, "Failure");
      assert.equal((yield* store.list({ kind: "drive" })).length, 0);
      assert.equal((yield* store.list({ kind: "approval" }))[0]?.data["state"], "pending");
      yield* service.decide({
        threadId: "slides-thread",
        id: approval.id,
        digest: String(approval.data["digest"]),
        decision: "approved",
      });
      assert.equal(
        (yield* store.list({ kind: "approval", threadId: "slides-thread", pendingOnly: true }))
          .length,
        0,
      );
      const first = yield* service.execute("slides-thread", {
        type: "render-slides",
        approvalId: approval.id,
        deck,
      });
      const repeated = yield* service.execute("slides-thread", {
        type: "render-slides",
        approvalId: approval.id,
        deck,
      });
      assert.equal(first.id, repeated.id);
      assert.include(String(first.data["content"]), "Start with a small experiment");
      assert.equal((yield* store.list({ kind: "drive", threadId: "slides-thread" })).length, 1);
    }).pipe(Effect.provide(services)),
);

it.effect(
  "refuses another thread, a stale digest, and changing a denied decision without creating artifacts",
  () =>
    Effect.gen(function* () {
      const service = yield* UniversalService.UniversalService;
      const store = yield* UniversalStore.UniversalStore;
      const approval = yield* service.execute("owner", { type: "plan-slides", plan });
      for (const input of [
        { threadId: "other", digest: String(approval.data["digest"]) },
        { threadId: "owner", digest: "stale-digest" },
      ])
        assert.equal(
          (yield* service
            .decide({ ...input, id: approval.id, decision: "approved" })
            .pipe(Effect.result))._tag,
          "Failure",
        );
      yield* service.decide({
        threadId: "owner",
        id: approval.id,
        digest: String(approval.data["digest"]),
        decision: "denied",
      });
      assert.equal(
        (yield* service
          .decide({
            threadId: "owner",
            id: approval.id,
            digest: String(approval.data["digest"]),
            decision: "approved",
          })
          .pipe(Effect.result))._tag,
        "Failure",
      );
      assert.equal(
        (yield* service
          .execute("owner", { type: "render-slides", approvalId: approval.id, deck })
          .pipe(Effect.result))._tag,
        "Failure",
      );
      assert.equal((yield* store.list({ kind: "drive" })).length, 0);
    }).pipe(Effect.provide(services)),
);

it.effect("rejects a different deck after approval and prevents cross-thread memory deletion", () =>
  Effect.gen(function* () {
    const service = yield* UniversalService.UniversalService;
    const store = yield* UniversalStore.UniversalStore;
    const approval = yield* service.execute("owner", { type: "plan-slides", plan });
    yield* service.decide({
      threadId: "owner",
      id: approval.id,
      digest: String(approval.data["digest"]),
      decision: "approved",
    });
    const changed = { ...deck, slides: [{ ...deck.slides[0], title: "Unapproved change" }] };
    assert.equal(
      (yield* service
        .execute("owner", { type: "render-slides", approvalId: approval.id, deck: changed })
        .pipe(Effect.result))._tag,
      "Failure",
    );
    const proposal = yield* service.execute("owner", {
      type: "remember",
      text: "A private project preference",
    });
    assert.equal(proposal.kind, "approval");
    assert.equal((yield* store.list({ kind: "memory" })).length, 0);
    yield* service.decide({
      threadId: "owner",
      id: proposal.id,
      digest: String(proposal.data["digest"]),
      decision: "approved",
    });
    const memory = (yield* store.list({ kind: "memory", threadId: "owner" }))[0]!;
    assert.equal(memory.data["provenance"], "user_confirmed");
    yield* service.decide({
      threadId: "owner",
      id: proposal.id,
      digest: String(proposal.data["digest"]),
      decision: "approved",
    });
    assert.equal((yield* store.list({ kind: "memory" })).length, 1);
    assert.equal(
      (yield* service.execute("other", { type: "forget", id: memory.id }).pipe(Effect.result))._tag,
      "Failure",
    );
    assert.equal((yield* store.list({ kind: "memory", threadId: "owner" })).length, 1);
    yield* service.execute("owner", { type: "forget", id: memory.id });
    yield* service.decide({
      threadId: "owner",
      id: proposal.id,
      digest: String(proposal.data["digest"]),
      decision: "approved",
    });
    assert.equal((yield* store.list({ kind: "memory", threadId: "owner" })).length, 0);
    const denied = yield* service.execute("owner", {
      type: "remember",
      text: "Do not save this preference",
    });
    yield* service.decide({
      threadId: "owner",
      id: denied.id,
      digest: String(denied.data["digest"]),
      decision: "denied",
    });
    assert.equal(
      (yield* service.execute("owner", { type: "remember", text: "Do not save this preference" }))
        .data["state"],
      "denied",
    );
    assert.equal(
      (yield* service
        .decide({
          threadId: "owner",
          id: denied.id,
          digest: String(denied.data["digest"]),
          decision: "approved",
        })
        .pipe(Effect.result))._tag,
      "Failure",
    );
    assert.equal((yield* store.list({ kind: "memory" })).length, 0);
  }).pipe(Effect.provide(services)),
);

it.effect("bounds artifact input before storing it and escapes sheet cells", () =>
  Effect.gen(function* () {
    const service = yield* UniversalService.UniversalService;
    const result = yield* service.execute("owner", {
      type: "artifact",
      format: "sheet",
      input: { title: "Sheet", columns: ["Name"], rows: [["<img src=x onerror=alert(1)>"]] },
    });
    assert.include(String(result.data["content"]), "&lt;img");
    const oversized = yield* service
      .execute("owner", {
        type: "artifact",
        format: "html",
        input: { title: "Large", html: "x".repeat(2 * 1024 * 1024 + 1) },
      })
      .pipe(Effect.result);
    assert.equal(oversized._tag, "Failure");
  }).pipe(Effect.provide(services)),
);

it.effect(
  "lets the client remove imported memory and Drive records without deleting archives",
  () =>
    Effect.gen(function* () {
      const service = yield* UniversalService.UniversalService;
      const store = yield* UniversalStore.UniversalStore;
      yield* store.importLegacySnapshot({
        format: "universalki-legacy",
        version: 1,
        stores: {
          memories: [{ id: "old-memory", text: "An obsolete preference" }],
          driveFiles: [{ id: "old-drive", title: "Old file", content: "preserved content" }],
          buildProjects: [{ id: "archive", title: "Saved project" }],
        },
      });
      const records = yield* store.list({});
      for (const record of records.filter(
        (record) => record.kind === "memory" || record.kind === "drive",
      )) {
        yield* service.remove({ kind: record.kind as "memory" | "drive", id: record.id });
        assert.isUndefined(yield* store.get(record.kind, record.id));
      }
      const archive = records.find((record) => record.kind === "build-archive")!;
      assert.equal(
        (yield* service
          .remove({ kind: archive.kind as "memory", id: archive.id })
          .pipe(Effect.result))._tag,
        "Failure",
      );
      assert.isDefined(yield* store.get(archive.kind, archive.id));
    }).pipe(Effect.provide(services)),
);

it.effect(
  "renders Fast plans without a Guided decision, while unconfigured conversations remain Guided",
  () =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      const service = yield* UniversalService.UniversalService;
      yield* store.save({
        kind: "conversation",
        id: "fast-thread",
        threadId: "fast-thread",
        title: "Fast",
        data: { workflow: "fast" },
        createdAt: 0,
        updatedAt: 0,
      });
      const fast = yield* service.execute("fast-thread", { type: "plan-slides", plan });
      assert.equal(fast.data["state"], "not-required");
      const rendered = yield* service.execute("fast-thread", {
        type: "render-slides",
        approvalId: fast.id,
        deck,
      });
      assert.equal(rendered.kind, "drive");
      const guided = yield* service.execute("no-settings", { type: "plan-slides", plan });
      assert.equal(guided.data["state"], "pending");
    }).pipe(Effect.provide(services)),
);
