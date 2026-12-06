import {
  UniversalBotSkillRunInput,
  UniversalError,
  type ModelSelection,
  type UniversalApiVendor,
  type UniversalBotSkillDraft,
  type UniversalBotSkillOffer,
  type UniversalBotSkillText,
  type UniversalRecord,
} from "@t3tools/contracts";
import { botProjectId, isBotId, isBotWorkspace } from "@t3tools/shared/universal/chatWorkspace";
import {
  countToolSteps,
  readSkillDraft,
  type RunItem,
  SKILL_DRAFT_JSON_NOTE,
  SKILL_OFFER_MIN_STEPS,
  skillDraftPrompt,
  skillRunRecord,
  skillsReadInRun,
} from "@t3tools/shared/universal/skillDrafts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { resolveApiEndpoint, UNIVERSAL_API_KEY_ENV } from "../apiChat/vendors.ts";
import { ApiChatFailure, streamChat } from "../apiChat/wire.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UniversalBots from "./UniversalBots.ts";
import * as UniversalStore from "./UniversalStore.ts";

/** How long a bot has to write its draft. Agents' own text generation keeps a limit too. */
const DRAFT_TIMEOUT_MS = 180_000;

export class UniversalSkillDrafts extends Context.Service<
  UniversalSkillDrafts,
  {
    /** Whether a run is long enough to offer saving it as a skill, and which skill it used. */
    readonly offer: (
      input: UniversalBotSkillRunInput,
    ) => Effect.Effect<UniversalBotSkillOffer, UniversalError>;
    /** The bot's own model writes a skill from the run. Nothing is saved. */
    readonly draft: (
      input: UniversalBotSkillRunInput,
    ) => Effect.Effect<UniversalBotSkillDraft, UniversalError>;
  }
>()("t3/universal/UniversalSkillDrafts") {}

const decodeRun = Schema.decodeEffect(UniversalBotSkillRunInput);
const isUniversalError = Schema.is(UniversalError);

const make = Effect.gen(function* () {
  const store = yield* UniversalStore.UniversalStore;
  const bots = yield* UniversalBots.UniversalBots;
  const sql = yield* SqlClient.SqlClient;
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;

  const fail = (category: UniversalError["category"], operation: string, message: string) =>
    new UniversalError({ category, operation, message });

  /** The bot, its folder and the run's items, only for a run in one of that bot's own threads. */
  const loadRun = Effect.fn("UniversalSkillDrafts.loadRun")(function* (
    operation: string,
    raw: UniversalBotSkillRunInput,
  ) {
    const input = yield* decodeRun(raw).pipe(
      Effect.mapError(() => fail("invalid-data", operation, "This run isn't one the app knows.")),
    );
    const bot = isBotId(input.botId) ? yield* store.get("bot", input.botId) : undefined;
    if (!bot) return yield* fail("not-found", operation, "This bot no longer exists.");
    const folder = bot.data["workspaceRoot"];
    if (typeof folder !== "string" || !isBotWorkspace(folder)) {
      return yield* fail("invalid-data", operation, "This bot's folder is missing.");
    }
    const runs = yield* sql<{ readonly status: string; readonly projectId: string }>`
      SELECT r.status AS status, t.project_id AS "projectId"
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
      WHERE r.run_id = ${input.runId} AND r.thread_id = ${input.threadId}
    `;
    const run = runs[0];
    if (!run || run.projectId !== botProjectId(bot.id)) {
      return yield* fail("not-found", operation, "This run isn't one of this bot's.");
    }
    const rows = yield* sql<{
      readonly type: string;
      readonly status: string;
      readonly payload: string;
    }>`
      SELECT type, status, payload_json AS payload
      FROM orchestration_v2_projection_turn_items
      WHERE run_id = ${input.runId}
      ORDER BY ordinal
    `;
    const items: ReadonlyArray<RunItem> = rows.map((row) => {
      let payload: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(row.payload);
        if (parsed !== null && typeof parsed === "object")
          payload = parsed as Record<string, unknown>;
      } catch {
        // A row that can't be read still counts by its type.
      }
      return { ...payload, type: row.type, status: row.status };
    });
    return { input, bot, folder, status: run.status, items };
  });

  /** The first of the bot's skills the run read: the one a draft would update. */
  const skillUsed = Effect.fn("UniversalSkillDrafts.skillUsed")(function* (
    bot: UniversalRecord,
    items: ReadonlyArray<RunItem>,
  ) {
    const skills = yield* bots.listSkills(bot.id);
    const name = skillsReadInRun(
      items,
      skills.map((skill) => skill.name),
    )[0];
    return skills.find((skill) => skill.name === name) ?? null;
  });

  const offer = Effect.fn("UniversalSkillDrafts.offer")(
    function* (raw: UniversalBotSkillRunInput) {
      const { input, bot, status, items } = yield* loadRun("skill-offer", raw);
      const toolSteps = countToolSteps(items);
      const offered = status === "completed" && toolSteps >= SKILL_OFFER_MIN_STEPS;
      const used = offered ? yield* skillUsed(bot, items) : null;
      return {
        runId: input.runId,
        toolSteps,
        offered,
        updates: used ? { name: used.name, description: used.description } : null,
      };
    },
    Effect.mapError((cause) =>
      isUniversalError(cause)
        ? cause
        : new UniversalError({
            category: "storage",
            operation: "skill-offer",
            message: "This run couldn't be read.",
            cause,
          }),
    ),
  );

  /** Through an API key: the same service the bot uses, asked once, with no tools. */
  const writeWithApiKey = Effect.fn("UniversalSkillDrafts.writeWithApiKey")(function* (
    instance: { readonly config?: unknown; readonly environment?: ReadonlyArray<unknown> },
    selection: ModelSelection,
    prompt: string,
  ) {
    const config = (instance.config ?? {}) as { vendor?: unknown; baseUrl?: unknown };
    const apiKey = (instance.environment ?? []).find(
      (variable): variable is { name: string; value: string } =>
        typeof variable === "object" &&
        variable !== null &&
        (variable as { name?: unknown }).name === UNIVERSAL_API_KEY_ENV &&
        typeof (variable as { value?: unknown }).value === "string",
    )?.value;
    const endpoint = resolveApiEndpoint({
      vendor: (typeof config.vendor === "string" ? config.vendor : "openai") as UniversalApiVendor,
      baseUrl: typeof config.baseUrl === "string" ? config.baseUrl : undefined,
      apiKey,
    });
    return yield* Effect.tryPromise({
      try: async (signal) => {
        let text = "";
        const stream = streamChat(
          endpoint,
          {
            model: selection.model,
            system: "You write skill files: short how-to notes a bot reads before a task.",
            messages: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
            tools: [],
          },
          AbortSignal.any([signal, AbortSignal.timeout(DRAFT_TIMEOUT_MS)]),
        );
        for await (const event of stream) if (event.type === "text") text += event.text;
        return text;
      },
      catch: (cause) =>
        fail(
          "unsupported",
          "skill-draft",
          cause instanceof ApiChatFailure
            ? `The draft couldn't be written: ${cause.message}`
            : "The draft couldn't be written in time. Try again.",
        ),
    });
  });

  /** Through an agent's own text generation, which runs with no tools and saves nothing. */
  const writeWithAgent = Effect.fn("UniversalSkillDrafts.writeWithAgent")(function* (
    folder: string,
    selection: ModelSelection,
    prompt: string,
  ) {
    const instance = yield* registry.getInstance(selection.instanceId);
    if (!instance) {
      return yield* fail(
        "unsupported",
        "skill-draft",
        "This bot's model isn't connected now. Check it in Bot settings, then try again.",
      );
    }
    const result = yield* instance.textGeneration
      .generateTranscriptionPostProcessing({
        cwd: folder,
        prompt: `${prompt}\n\n${SKILL_DRAFT_JSON_NOTE}`,
        modelSelection: selection,
      })
      .pipe(
        Effect.mapError((cause) =>
          fail("unsupported", "skill-draft", `The draft couldn't be written: ${cause.detail}`),
        ),
      );
    return result.transcription;
  });

  const draft = Effect.fn("UniversalSkillDrafts.draft")(
    function* (raw: UniversalBotSkillRunInput) {
      const { bot, folder, status, items } = yield* loadRun("skill-draft", raw);
      if (status !== "completed") {
        return yield* fail("invalid-data", "skill-draft", "Only a run that finished can be saved.");
      }
      const selection = bot.data["modelSelection"] as ModelSelection | null | undefined;
      if (!selection) {
        return yield* fail(
          "invalid-data",
          "skill-draft",
          `Choose a model for ${bot.title} first, in Bot settings.`,
        );
      }
      const used = yield* skillUsed(bot, items);
      const current: UniversalBotSkillText | null = used
        ? yield* bots.readSkill({ botId: bot.id, name: used.name })
        : null;
      const prompt = skillDraftPrompt({
        botName: bot.title,
        record: skillRunRecord(items),
        existing: current,
      });
      const known = (yield* settings.getSettings.pipe(
        Effect.mapError(() => fail("storage", "skill-draft", "Your settings could not be read.")),
      )).providerInstances[selection.instanceId];
      const text =
        known?.driver === "universalApi"
          ? yield* writeWithApiKey(known, selection, prompt)
          : yield* writeWithAgent(folder, selection, prompt);
      const written = readSkillDraft(text, {
        keepName: current?.name ?? null,
        fallbackName: "how-i-did-it",
      });
      if (!written.body.trim()) {
        return yield* fail("unsupported", "skill-draft", "The draft came back empty. Try again.");
      }
      return { ...written, updates: current };
    },
    Effect.mapError((cause) =>
      isUniversalError(cause)
        ? cause
        : new UniversalError({
            category: "storage",
            operation: "skill-draft",
            message: "The draft couldn't be written. Try again.",
            cause,
          }),
    ),
  );

  return UniversalSkillDrafts.of({ offer, draft });
});

export const layer = Layer.effect(UniversalSkillDrafts, make);
