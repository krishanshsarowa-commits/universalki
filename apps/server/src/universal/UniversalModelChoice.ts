/**
 * The model a bot's next run uses: its own, or a backup while its own rests after a limit. Apart
 * from `UniversalBackupModels` so the scheduler, inside the orchestration runtime, can ask too.
 */
import { ModelSelection, type UniversalRecord } from "@t3tools/contracts";
import {
  activeRests,
  type BotModelSelection,
  chooseBotModel,
  cleanBackupModels,
  sameModel,
} from "@t3tools/shared/universal/backupModels";
import { routineSpan } from "@t3tools/shared/observability";
import { botIdOfProject } from "@t3tools/shared/universal/chatWorkspace";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as UniversalStore from "./UniversalStore.ts";

const decodeSelection = Schema.decodeUnknownOption(ModelSelection);

export const selectionOf = (value: unknown): ModelSelection | null =>
  Option.getOrNull(decodeSelection(value));

export class UniversalModelChoice extends Context.Service<
  UniversalModelChoice,
  {
    /** A bot's own model, or a backup while its own rests. Null for a bot with no model. */
    readonly forBot: (bot: UniversalRecord) => Effect.Effect<ModelSelection | null>;
    /** The same for a bot's project id; `fallback` for any other project or on any problem. */
    readonly forProject: (
      projectId: string,
      fallback: ModelSelection,
    ) => Effect.Effect<ModelSelection>;
    /** Which provider instances can run now, from the pass. Null until it first runs. */
    readonly setRunnable: (instanceIds: ReadonlySet<string> | null) => Effect.Effect<void>;
    readonly canRun: Effect.Effect<(selection: BotModelSelection) => boolean>;
  }
>()("t3/universal/UniversalModelChoice") {}

const makeChoice = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* UniversalStore.UniversalStore;
  const runnable = yield* Ref.make<ReadonlySet<string> | null>(null);

  const canRun = Ref.get(runnable).pipe(
    Effect.map(
      (ids) => (selection: BotModelSelection) => ids === null || ids.has(selection.instanceId),
    ),
  );

  const readRests = (now: number) =>
    sql<{ readonly instanceId: string; readonly model: string; readonly untilMs: number }>`
      SELECT instance_id AS "instanceId", model, until_ms AS "untilMs"
      FROM universal_model_rests WHERE until_ms > ${now}
    `.pipe(
      Effect.map((rows) => activeRests(rows, now)),
      // A table that isn't there yet (a test, or a start before the step ran) means no rests.
      Effect.orElseSucceed(() => new Map<string, number>()),
    );

  const forBot = Effect.fn("UniversalModelChoice.forBot")(function* (bot: UniversalRecord) {
    const main = selectionOf(bot.data["modelSelection"]);
    if (main === null) return null;
    const backups = cleanBackupModels(bot.data["backupModels"], main);
    if (backups.length === 0) return main;
    const now = yield* Clock.currentTimeMillis;
    const choice = chooseBotModel({
      main,
      backups,
      rests: yield* readRests(now),
      canRun: yield* canRun,
    });
    // While every model rests, the run uses the bot's own; the pass then waits for one.
    if (choice.type === "waiting") return main;
    return selectionOf(choice.selection) ?? main;
  });

  const forProject = Effect.fn("UniversalModelChoice.forProject")(function* (
    projectId: string,
    fallback: ModelSelection,
  ) {
    const botId = botIdOfProject(projectId);
    if (botId === undefined) return fallback;
    const bot = yield* store.get("bot", botId).pipe(Effect.orElseSucceed(() => undefined));
    if (bot === undefined) return fallback;
    // A bot whose saved model is the one asked for gets its backup; any other choice stands.
    const main = selectionOf(bot.data["modelSelection"]);
    if (main === null || !sameModel(main, fallback)) return fallback;
    return (yield* forBot(bot)) ?? fallback;
  });

  const setRunnable = Effect.fn("UniversalModelChoice.setRunnable", {
    attributes: routineSpan,
  })(function* (ids: ReadonlySet<string> | null) {
    yield* Ref.set(runnable, ids);
  });

  return UniversalModelChoice.of({ forBot, forProject, setRunnable, canRun });
});

export const layer = Layer.effect(UniversalModelChoice, makeChoice);
