/**
 * The finish check: once a bot's run ends, the wording check and then a small checker model decide
 * whether the request was done, and a carry-on message sends the bot back to work if not. The rules
 * are in `@t3tools/shared/universal/finishCheck`.
 */
import { CommandId, type ModelSelection, MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import { botIdOfProject, isBotWorkspace } from "@t3tools/shared/universal/chatWorkspace";
import {
  asksThePerson,
  CHECKER_TRANSCRIPTION_NOTE,
  finishCarryOnText,
  finishCheckPrompt,
  MAX_CARRY_ONS,
  MAX_WORDING_CARRY_ONS,
  readFinishVerdict,
  stopsBeforeNextStep,
} from "@t3tools/shared/universal/finishCheck";
import { routineSpan } from "@t3tools/shared/observability";
import { countToolSteps, type RunItem } from "@t3tools/shared/universal/skillDrafts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { makeCheckerModel } from "./UniversalCheckerModel.ts";
import * as UniversalStore from "./UniversalStore.ts";

/** Runs that finished longer ago than this are left alone: the person has moved on. */
const LOOKBACK_MS = 10 * 60 * 1000;
/** Each pass looks at this many finished runs at most. */
const PASS_LIMIT = 10;
/** The checker has this long to answer; after that the check is skipped. */
const CHECKER_TIMEOUT = Duration.seconds(45);
const CARRY_ON_PREFIX = "universal-finish:";
/** A bot says this when a scheduled check found nothing worth telling anyone. */
const QUIET_REPLY = "NOTHING NEW";

export class UniversalFinishCheck extends Context.Service<
  UniversalFinishCheck,
  {
    /** One pass over the bots' newly finished runs. Tests call it. */
    readonly pass: () => Effect.Effect<void>;
  }
>()("t3/universal/UniversalFinishCheck") {}

interface FinishedRunRow {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly payload: string;
}

const parseJson = (text: string | null | undefined): unknown => {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const textOf = (item: RunItem | undefined): string =>
  typeof item?.["text"] === "string" ? (item["text"] as string) : "";

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const scheduler = yield* Scheduler.Scheduler;
  const checkerModel = yield* makeCheckerModel;

  const itemsOf = Effect.fn("UniversalFinishCheck.itemsOf")(function* (runId: string) {
    const rows = yield* sql<{
      readonly type: string;
      readonly status: string;
      readonly payload: string;
    }>`
      SELECT type, status, payload_json AS payload FROM orchestration_v2_projection_turn_items
      WHERE run_id = ${runId} ORDER BY ordinal
    `;
    return rows.map((row): RunItem => {
      const payload = parseJson(row.payload);
      return {
        ...(payload !== null && typeof payload === "object" ? (payload as object) : {}),
        type: row.type,
        status: row.status,
      };
    });
  });

  const record = (input: {
    readonly runId: string;
    readonly threadId: string;
    readonly rootRunId: string;
    readonly verdict: string;
    readonly via: "wording" | "model" | "none";
    readonly missing?: string | null;
    readonly carried?: boolean;
    readonly now: number;
  }) =>
    sql`
      INSERT INTO universal_finish_checks (run_id, thread_id, root_run_id, verdict, via, missing, carried, created_at)
      VALUES (${input.runId}, ${input.threadId}, ${input.rootRunId}, ${input.verdict}, ${input.via},
        ${input.missing ?? null}, ${input.carried ? 1 : 0}, ${input.now})
      ON CONFLICT (run_id) DO NOTHING
    `;

  const carryOn = (input: {
    readonly projectId: string;
    readonly threadId: string;
    readonly runId: string;
    readonly missing: string | null;
    readonly attempt: number;
  }) =>
    threads
      .sendToThread({
        projectId: ProjectId.make(input.projectId),
        commandId: CommandId.make(`${CARRY_ON_PREFIX}${input.runId}`),
        threadId: ThreadId.make(input.threadId),
        messageId: MessageId.make(`${CARRY_ON_PREFIX}${input.runId}`),
        text: finishCarryOnText({ missing: input.missing, attempt: input.attempt }),
        attachments: [],
        mode: "queue",
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("A bot couldn't be sent back to finish its task.").pipe(
            Effect.annotateLogs({ threadId: input.threadId, cause }),
            Effect.as(false),
          ),
        ),
      );

  const check = Effect.fn("UniversalFinishCheck.check")(function* (
    row: FinishedRunRow,
    checker: ModelSelection | null,
    now: number,
  ) {
    const botId = botIdOfProject(row.projectId);
    const bot =
      botId === undefined
        ? undefined
        : yield* store.get("bot", botId).pipe(Effect.orElseSucceed(() => undefined));
    const userMessageId = (
      parseJson(row.payload) as { readonly userMessageId?: unknown } | undefined
    )?.userMessageId;
    // A carry-on's run belongs to the request the first carry-on was sent for.
    const previousRunId =
      typeof userMessageId === "string" && userMessageId.startsWith(CARRY_ON_PREFIX)
        ? userMessageId.slice(CARRY_ON_PREFIX.length)
        : null;
    const [previous] =
      previousRunId === null
        ? []
        : yield* sql<{ readonly rootRunId: string }>`
            SELECT root_run_id AS "rootRunId" FROM universal_finish_checks WHERE run_id = ${previousRunId}
          `;
    const rootRunId = previous?.rootRunId ?? previousRunId ?? row.runId;
    const base = { runId: row.runId, threadId: row.threadId, rootRunId, now };
    const folder = bot?.data["workspaceRoot"];
    if (bot === undefined || typeof folder !== "string" || !isBotWorkspace(folder)) {
      return yield* record({ ...base, verdict: "off", via: "none" });
    }
    if (bot.data["finishCheck"] === false)
      return yield* record({ ...base, verdict: "off", via: "none" });

    const items = yield* itemsOf(row.runId);
    const reply = textOf(items.filter((item) => item.type === "assistant_message").at(-1));
    if (reply.trim() === QUIET_REPLY)
      return yield* record({ ...base, verdict: "quiet", via: "none" });
    if (asksThePerson(reply)) return yield* record({ ...base, verdict: "person", via: "wording" });

    const [counts] = yield* sql<{ readonly carried: number; readonly wording: number }>`
      SELECT count(*) AS carried, coalesce(sum(CASE WHEN via = 'wording' THEN 1 ELSE 0 END), 0) AS wording
      FROM universal_finish_checks WHERE root_run_id = ${rootRunId} AND carried = 1
    `;
    const carried = Number(counts?.carried ?? 0);
    if (carried >= MAX_CARRY_ONS) return yield* record({ ...base, verdict: "limit", via: "none" });
    // A carry-on that did nothing new won't do better next time.
    if (previousRunId !== null && countToolSteps(items) === 0) {
      const before = textOf(
        (yield* itemsOf(previousRunId)).filter((item) => item.type === "assistant_message").at(-1),
      );
      if (before.trim() === reply.trim()) {
        return yield* record({ ...base, verdict: "blocked", via: "none" });
      }
    }
    const sendBack = (missing: string | null, via: "wording" | "model") =>
      carryOn({
        projectId: row.projectId,
        threadId: row.threadId,
        runId: row.runId,
        missing,
        attempt: carried + 1,
      }).pipe(
        Effect.flatMap((sent) =>
          record({ ...base, verdict: sent ? "continue" : "skipped", via, missing, carried: sent }),
        ),
      );

    if (stopsBeforeNextStep(reply) && Number(counts?.wording ?? 0) < MAX_WORDING_CARRY_ONS) {
      return yield* sendBack(null, "wording");
    }
    if (checker === null) return yield* record({ ...base, verdict: "skipped", via: "none" });

    const requestItems = rootRunId === row.runId ? items : yield* itemsOf(rootRunId);
    const request = textOf(requestItems.find((item) => item.type === "user_message"));
    // After a carry-on, the checker reads what the bot said before, or it can't tell what's done.
    const earlierRuns =
      rootRunId === row.runId
        ? []
        : yield* sql<{ readonly runId: string }>`
            SELECT run_id AS "runId" FROM universal_finish_checks
            WHERE root_run_id = ${rootRunId} ORDER BY created_at
          `;
    const earlier: Array<string> = [];
    for (const earlierRun of earlierRuns) {
      const said = textOf(
        (yield* itemsOf(earlierRun.runId))
          .filter((item) => item.type === "assistant_message")
          .at(-1),
      );
      if (said.trim()) earlier.push(said);
    }
    const run = { request, items, reply, earlier };
    // Provider text generation wraps its answer in JSON of its own, so the verdict comes as a line.
    const answer = yield* checkerModel
      .ask(checker, folder, {
        system: "You check whether an AI bot finished a task. You answer with JSON only.",
        api: finishCheckPrompt(run),
        provider: `${finishCheckPrompt({ ...run, answer: "line" })}\n\n${CHECKER_TRANSCRIPTION_NOTE}`,
      })
      .pipe(
        Effect.timeout(CHECKER_TIMEOUT),
        Effect.asSome,
        Effect.catchCause((cause) =>
          Effect.logInfo("The finish check's model didn't answer; skipped.").pipe(
            Effect.annotateLogs({ threadId: row.threadId, cause }),
            Effect.as(Option.none<string>()),
          ),
        ),
      );
    const verdict = Option.isSome(answer) ? readFinishVerdict(answer.value) : null;
    if (verdict === null) return yield* record({ ...base, verdict: "skipped", via: "model" });
    if (verdict.verdict === "continue") return yield* sendBack(verdict.missing || null, "model");
    return yield* record({
      ...base,
      verdict: verdict.verdict,
      via: "model",
      missing: verdict.missing || null,
    });
  });

  const IDLE_PASS_INTERVAL_MS = 30_000;
  const lastPassAt = yield* Ref.make(0);
  const hadPendingRuns = yield* Ref.make(true);

  const pass = Effect.fn("UniversalFinishCheck.pass", { attributes: routineSpan })(function* () {
    const now = yield* Clock.currentTimeMillis;
    const since = DateTime.formatIso(DateTime.makeUnsafe(now - LOOKBACK_MS));
    const rows = yield* sql<FinishedRunRow>`
      SELECT r.run_id AS "runId", r.thread_id AS "threadId", th.project_id AS "projectId",
        r.payload_json AS "payload"
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_threads th ON th.thread_id = r.thread_id
      WHERE r.status = 'completed' AND r.thread_id LIKE 'universal-bot:%'
        -- A channel runs its members' turns itself; a carry-on in its thread wouldn't reach it.
        AND r.thread_id NOT LIKE 'universal-bot:channel-%'
        AND th.deleted_at IS NULL AND th.archived_at IS NULL
        AND r.completed_at >= ${since}
        AND r.ordinal = (SELECT max(r2.ordinal) FROM orchestration_v2_projection_runs r2
          WHERE r2.thread_id = r.thread_id)
        AND NOT EXISTS (SELECT 1 FROM universal_finish_checks f WHERE f.run_id = r.run_id)
      LIMIT ${PASS_LIMIT}
    `;
    yield* Ref.set(hadPendingRuns, rows.length > 0);
    if (rows.length === 0) return;
    const checker = yield* checkerModel.choose(now);
    for (const row of rows) {
      yield* check(row, checker, now).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A bot's finish check failed.").pipe(
            Effect.annotateLogs({ threadId: row.threadId, cause }),
          ),
        ),
      );
    }
  });

  const safePass = () =>
    pass().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The finish check pass failed.").pipe(Effect.annotateLogs({ cause })),
      ),
    );

  yield* scheduler.register(
    "bot-finish-check",
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const busy = yield* Ref.get(hadPendingRuns);
      if (!busy && now - (yield* Ref.get(lastPassAt)) < IDLE_PASS_INTERVAL_MS) return;
      yield* Ref.set(lastPassAt, now);
      yield* safePass();
    }),
  );

  return UniversalFinishCheck.of({ pass: safePass });
});

export const layer = Layer.effect(UniversalFinishCheck, make);
