import {
  CommandId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  UniversalChannelCreateInput,
  UniversalChannelMessagesInput,
  UniversalChannelSendInput,
  UniversalChannelUpdateInput,
  UniversalCouncilCreateInput,
  UniversalError,
  type ModelSelection,
  type OrchestrationV2Run,
  type UniversalBotPermission,
  type UniversalChannel,
  type UniversalChannelAuthor,
  type UniversalChannelMessage,
  type UniversalChannelMessagesResult,
  type UniversalChannelReplyMode,
  type UniversalChannelsResult,
  type UniversalRecord,
} from "@t3tools/contracts";
import { routineSpan } from "@t3tools/shared/observability";
import {
  boundedChannelMessages,
  CHANNEL_BRIEF_EVERY,
  CHANNEL_HANDOFF_LIMIT,
  channelBrief,
  channelLeadOf,
  channelRecipientsOfBot,
  channelRecipientsOfPerson,
  channelTurnPrompt,
  isChannelPass,
  type ChannelMember,
  type ChannelTurnReason,
} from "@t3tools/shared/universal/channels";
import {
  botProjectId,
  channelThreadId,
  isBotId,
  isBotWorkspace,
  isChannelId,
} from "@t3tools/shared/universal/chatWorkspace";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as UniversalBots from "./UniversalBots.ts";
import { UniversalModelChoice } from "./UniversalModelChoice.ts";
import * as UniversalStore from "./UniversalStore.ts";
import { channelRecordId, textRevision } from "./workspace.ts";

/** How long one wait lasts before checking the channel still exists. A turn itself has no limit. */
const TURN_WAIT_MS = 60_000;
/** How long a channel whose runner failed waits before the sweep tries it again. */
const RUNNER_RETRY_MS = 30_000;
/** Bots are read this many at a time for the list of channels. */
const BOT_PAGE = 200;
const DEFAULT_PAGE = 100;
/** Fetched for one turn, however long the bot has been away. The newest of these are what fits. */
const UNREAD_FETCH = 200;
const ERROR_NOTE_CHARS = 300;
const PREVIEW_CHARS = 400;

type TurnReason = "person" | "asked" | "answered";

interface QueuedTurn {
  readonly botId: string;
  readonly reason: TurnReason;
  /** Who asked, for a turn that came from a teammate's mention. */
  readonly byBotId?: string;
}

interface ActiveTurn extends QueuedTurn {
  readonly threadId: string;
  readonly turn: number;
  /** Kept until the run exists, so a restart in between sends exactly the same thing. */
  readonly prompt: string | null;
  readonly runId: string | null;
  readonly startedAt: number;
  readonly stopping: boolean;
}

interface SeenByBot {
  readonly seq: number;
  readonly brief: string;
  readonly briefAge: number;
}

interface ChannelState {
  readonly memberIds: ReadonlyArray<string>;
  readonly leadId: string;
  readonly replyMode: UniversalChannelReplyMode;
  readonly instructions: string;
  readonly notificationsEnabled: boolean;
  readonly nextSeq: number;
  readonly turnCounter: number;
  readonly queue: ReadonlyArray<QueuedTurn>;
  readonly active: ActiveTurn | null;
  readonly handoffs: number;
  readonly paused: boolean;
  readonly seen: Readonly<Record<string, SeenByBot>>;
}

const isReplyMode = (value: unknown): value is UniversalChannelReplyMode =>
  value === "lead" || value === "everyone" || value === "mentions";

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const ChannelData = Schema.Record(Schema.String, Schema.Unknown);
const ChannelRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  data: Schema.fromJsonString(ChannelData),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});
type ChannelRecord = typeof ChannelRow.Type;
const decodeChannelRows = Schema.decodeUnknownEffect(Schema.Array(ChannelRow));
const decodeChannelRow = Schema.decodeUnknownEffect(ChannelRow);
const encodeChannelData = Schema.encodeEffect(Schema.fromJsonString(ChannelData));

const stateOf = (record: ChannelRecord): ChannelState => {
  const { data } = record;
  return {
    memberIds: Array.isArray(data["memberIds"])
      ? (data["memberIds"] as ReadonlyArray<unknown>).filter(
          (id): id is string => typeof id === "string",
        )
      : [],
    leadId: typeof data["leadId"] === "string" ? data["leadId"] : "",
    replyMode: isReplyMode(data["replyMode"]) ? data["replyMode"] : "lead",
    instructions: typeof data["instructions"] === "string" ? data["instructions"] : "",
    notificationsEnabled: data["notificationsEnabled"] !== false,
    nextSeq: numberOr(data["nextSeq"], 1),
    turnCounter: numberOr(data["turnCounter"], 0),
    queue: Array.isArray(data["queue"]) ? (data["queue"] as ReadonlyArray<QueuedTurn>) : [],
    active: (data["active"] as ActiveTurn | null | undefined) ?? null,
    handoffs: numberOr(data["handoffs"], 0),
    paused: data["paused"] === true,
    seen: (data["seen"] as Readonly<Record<string, SeenByBot>> | undefined) ?? {},
  };
};

const isUniversalError = Schema.is(UniversalError);
const decodeCreate = Schema.decodeEffect(UniversalChannelCreateInput);
const decodeCouncil = Schema.decodeEffect(UniversalCouncilCreateInput);
const decodeUpdate = Schema.decodeEffect(UniversalChannelUpdateInput);
const decodeSend = Schema.decodeEffect(UniversalChannelSendInput);
const decodeMessages = Schema.decodeEffect(UniversalChannelMessagesInput);
const MessageRow = Schema.Struct({
  channelId: Schema.String,
  seq: Schema.Number,
  data: Schema.fromJsonString(ChannelData),
  createdAt: Schema.Number,
});
const decodeMessageRows = Schema.decodeUnknownEffect(Schema.Array(MessageRow));

const messageFromRow = (row: typeof MessageRow.Type): UniversalChannelMessage => {
  const { data } = row;
  const author = data["author"] as UniversalChannelAuthor | undefined;
  return {
    id: `${row.channelId}:${row.seq}`,
    seq: row.seq,
    author: author ?? { type: "app" },
    text: typeof data["text"] === "string" ? data["text"] : "",
    createdAt: row.createdAt,
    ...(typeof data["threadId"] === "string" ? { threadId: ThreadId.make(data["threadId"]) } : {}),
    ...(data["stopped"] === true ? { stopped: true } : {}),
    ...(data["failed"] === true ? { failed: true } : {}),
    ...(data["forPerson"] === true ? { forPerson: true } : {}),
  };
};

/** The message that starts a turn in the bot's working thread. Also what makes a retry safe. */
const promptIdOf = (turn: { readonly threadId: string; readonly turn: number }): string =>
  `${turn.threadId}:turn:${turn.turn}`;

/** The newly asked come first, and someone already waiting isn't asked twice. */
const mergeQueue = (
  front: ReadonlyArray<QueuedTurn>,
  rest: ReadonlyArray<QueuedTurn>,
): ReadonlyArray<QueuedTurn> => {
  const seen = new Set<string>();
  return [...front, ...rest].filter((turn) => {
    if (seen.has(turn.botId)) return false;
    seen.add(turn.botId);
    return true;
  });
};

const errorMessageOf = (cause: Cause.Cause<unknown>): string | undefined => {
  const failure = Cause.squash(cause);
  return failure instanceof Error ? failure.message : undefined;
};

/** One line, cut to a sensible length: this is shown in the conversation. */
const errorNote = (error: string | null | undefined): string => {
  const line = (error ?? "").replaceAll(/\s+/g, " ").trim();
  if (!line) return "";
  return line.length > ERROR_NOTE_CHARS ? `${line.slice(0, ERROR_NOTE_CHARS)}…` : line;
};

interface TurnOutcome {
  readonly text: string;
  readonly quiet: boolean;
  readonly status: "completed" | "stopped" | "failed";
  readonly error?: string | undefined;
  readonly note?: string | undefined;
}

export class UniversalChannels extends Context.Service<
  UniversalChannels,
  {
    readonly create: (
      input: UniversalChannelCreateInput,
    ) => Effect.Effect<UniversalChannel, UniversalError>;
    /**
     * Makes a Council: three new bots and a channel whose lead answers. If any part fails, the bots
     * it made are removed again, so a broken Council is never left behind.
     */
    readonly createCouncil: (
      input: UniversalCouncilCreateInput,
    ) => Effect.Effect<UniversalChannel, UniversalError>;
    readonly update: (
      input: UniversalChannelUpdateInput,
    ) => Effect.Effect<UniversalChannel, UniversalError>;
    /** Removes the conversation and the bots' working threads. The bots and their files stay. */
    readonly remove: (id: string) => Effect.Effect<void, UniversalError>;
    readonly messages: (
      input: UniversalChannelMessagesInput,
    ) => Effect.Effect<UniversalChannelMessagesResult, UniversalError>;
    readonly send: (
      input: UniversalChannelSendInput,
    ) => Effect.Effect<UniversalChannelMessage, UniversalError>;
    /** Ends the current turn and clears the waiting ones. What was said so far stays. */
    readonly stop: (id: string) => Effect.Effect<void, UniversalError>;
    /** Lets bots that paused after passing work between them carry on. */
    readonly keepGoing: (id: string) => Effect.Effect<void, UniversalError>;
    readonly list: () => Effect.Effect<UniversalChannelsResult, UniversalError>;
    readonly subscribe: () => Stream.Stream<UniversalChannelsResult, UniversalError>;
  }
>()("t3/universal/UniversalChannels") {}

const make = Effect.gen(function* () {
  const store = yield* UniversalStore.UniversalStore;
  // Optional, so channels work in tests without the backup models.
  const modelChoice = yield* Effect.serviceOption(UniversalModelChoice);
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const bots = yield* UniversalBots.UniversalBots;
  const scheduler = yield* Scheduler.Scheduler;
  const sql = yield* SqlClient.SqlClient;
  const scope = yield* Effect.scope;
  const changes = yield* PubSub.sliding<void>(1);
  // Short reads and writes of a channel's record, never held across a bot's turn.
  const lock = yield* Semaphore.make(1);
  const locked = lock.withPermits(1);
  /** Channels with a runner going. Only touched under the lock, so a kick can't be missed. */
  const running = new Set<string>();
  /** Channels whose runner failed, and when the sweep may try them again. Under the lock too. */
  const retryAt = new Map<string, number>();

  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  const invalid = (operation: string, message: string) =>
    new UniversalError({ category: "invalid-data", operation, message });

  const asUniversalError = (operation: string, message: string) => (cause: unknown) =>
    isUniversalError(cause)
      ? cause
      : new UniversalError({ category: "storage", operation, message, cause });

  const getChannel = Effect.fn("UniversalChannels.getChannel")(function* (id: string) {
    const rows = yield* sql`
      SELECT id, name, data_json AS data, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM universal_channels WHERE id = ${id}
    `;
    return (yield* decodeChannelRows(rows))[0];
  });

  /** One that can't be read is left out with a warning, rather than hiding all the others. */
  const readableChannels = Effect.fn("UniversalChannels.readableChannels")(function* (
    rows: ReadonlyArray<unknown>,
  ) {
    const decoded = yield* Effect.forEach(rows, (row) =>
      decodeChannelRow(row).pipe(
        Effect.map((record): ReadonlyArray<ChannelRecord> => [record]),
        Effect.catch((error) =>
          Effect.logWarning("A channel couldn't be read, so it's left out.", error).pipe(
            Effect.as([]),
          ),
        ),
      ),
    );
    return decoded.flat();
  });

  const allChannels = Effect.fn("UniversalChannels.allChannels")(function* () {
    const rows = yield* sql`
      SELECT id, name, data_json AS data, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM universal_channels ORDER BY created_at, id
    `;
    return yield* readableChannels(rows);
  });

  const requireChannel = Effect.fn("UniversalChannels.requireChannel")(function* (
    operation: string,
    id: string,
  ) {
    const channel = isChannelId(id) ? yield* getChannel(id) : undefined;
    if (!channel) {
      return yield* new UniversalError({
        category: "not-found",
        operation,
        message: "This channel no longer exists.",
      });
    }
    return channel;
  });

  /** Those that still exist: a deleted bot simply stops being a member. */
  const memberRecords = Effect.fn("UniversalChannels.memberRecords")(function* (
    memberIds: ReadonlyArray<string>,
  ) {
    const records = yield* Effect.forEach(memberIds.filter(isBotId), (id) => store.get("bot", id));
    return records.flatMap((record) => (record ? [record] : []));
  });

  const membersOf = (records: ReadonlyArray<UniversalRecord>): ReadonlyArray<ChannelMember> =>
    records.map((record) => ({ id: record.id, name: record.title }));

  /** Newest first. */
  const messageRows = Effect.fn("UniversalChannels.messageRows")(function* (input: {
    readonly channelId: string;
    readonly afterSeq?: number;
    readonly beforeSeq?: number;
    readonly limit: number;
  }) {
    const rows = yield* sql`
      SELECT channel_id AS "channelId", seq, data_json AS data, created_at AS "createdAt"
      FROM universal_channel_messages
      WHERE channel_id = ${input.channelId}
        AND seq > ${input.afterSeq ?? 0}
        AND seq < ${input.beforeSeq ?? Number.MAX_SAFE_INTEGER}
      ORDER BY seq DESC LIMIT ${input.limit}
    `;
    return (yield* decodeMessageRows(rows)).map(messageFromRow);
  });

  const wireOf = (
    record: ChannelRecord,
    members: ReadonlyArray<UniversalRecord>,
    lastMessage: UniversalChannelMessage | undefined,
  ): UniversalChannel => {
    const state = stateOf(record);
    const lead = channelLeadOf(membersOf(members), state.leadId);
    return {
      id: record.id,
      name: record.name,
      memberIds: members.map((member) => member.id),
      leadId: lead?.id ?? "",
      replyMode: state.replyMode,
      instructions: state.instructions,
      notificationsEnabled: state.notificationsEnabled,
      createdAt: record.createdAt,
      lastSeq: state.nextSeq - 1,
      // Enough for a preview, and this goes out with every change to any channel.
      lastMessage: lastMessage
        ? { ...lastMessage, text: lastMessage.text.slice(0, PREVIEW_CHARS) }
        : null,
      active: state.active
        ? {
            botId: state.active.botId,
            threadId: ThreadId.make(state.active.threadId),
            promptId: promptIdOf(state.active),
          }
        : null,
      queue: state.queue.map((turn) => turn.botId),
      paused: state.paused,
    };
  };

  const toWire = Effect.fn("UniversalChannels.toWire")(function* (record: ChannelRecord) {
    const members = yield* memberRecords(stateOf(record).memberIds);
    const [lastMessage] = yield* messageRows({ channelId: record.id, limit: 1 });
    return wireOf(record, members, lastMessage);
  });

  /** Every bot, read together, since a list of channels needs every member's name. */
  const botsById = Effect.fn("UniversalChannels.botsById")(function* () {
    const found = new Map<string, UniversalRecord>();
    for (let offset = 0; ; offset += BOT_PAGE) {
      const page = yield* store.list({ kind: "bot", metadataOnly: true, limit: BOT_PAGE, offset });
      for (const record of page) found.set(record.id, record);
      if (page.length < BOT_PAGE) return found;
    }
  });

  /** Each channel's newest message, read together. */
  const lastMessages = Effect.fn("UniversalChannels.lastMessages")(function* () {
    const rows = yield* sql`
      SELECT message.channel_id AS "channelId", message.seq, message.data_json AS data,
        message.created_at AS "createdAt"
      FROM universal_channel_messages AS message
      JOIN (
        SELECT channel_id, MAX(seq) AS seq FROM universal_channel_messages GROUP BY channel_id
      ) AS newest ON newest.channel_id = message.channel_id AND newest.seq = message.seq
    `;
    const decoded = yield* decodeMessageRows(rows);
    return new Map(decoded.map((row) => [row.channelId, messageFromRow(row)]));
  });

  const list = Effect.fn("UniversalChannels.list")(
    function* () {
      const records = yield* allChannels();
      if (records.length === 0) return { channels: [] };
      const [bots, newest] = yield* Effect.all([botsById(), lastMessages()]);
      return {
        channels: records.map((record) =>
          wireOf(
            record,
            stateOf(record).memberIds.flatMap((id) => bots.get(id) ?? []),
            newest.get(record.id),
          ),
        ),
      };
    },
    Effect.mapError(asUniversalError("list-channels", "Your channels could not be read.")),
  );

  const subscribe = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before reading, so a change while reading isn't missed.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list()),
          Stream.fromSubscription(subscription).pipe(
            // A list that can't be read now ends nothing: the next change sends it again.
            Stream.mapEffect(() =>
              list().pipe(
                Effect.map((result): ReadonlyArray<UniversalChannelsResult> => [result]),
                Effect.catch((error) =>
                  Effect.logWarning("The list of channels couldn't be refreshed.", error).pipe(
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

  const saveState = Effect.fn("UniversalChannels.saveState")(function* (
    record: ChannelRecord,
    patch: Partial<ChannelState>,
    name?: string,
  ) {
    const data = { ...record.data, ...patch };
    const encoded = yield* encodeChannelData(data);
    const updatedAt = yield* Clock.currentTimeMillis;
    const nextName = name ?? record.name;
    yield* sql`
      UPDATE universal_channels SET name = ${nextName}, data_json = ${encoded}, updated_at = ${updatedAt}
      WHERE id = ${record.id}
    `;
    return { ...record, name: nextName, data, updatedAt };
  });

  /** Under the lock. Adds a message at the number it's given. */
  const addMessage = Effect.fn("UniversalChannels.addMessage")(function* (input: {
    readonly channelId: string;
    readonly seq: number;
    readonly author: UniversalChannelAuthor;
    readonly text: string;
    readonly threadId?: string;
    readonly stopped?: boolean;
    readonly failed?: boolean;
    /** For the person only: left out of what the bots read. */
    readonly forPerson?: boolean;
    readonly requestId?: string;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const data = {
      author: input.author,
      text: input.text,
      ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      ...(input.stopped ? { stopped: true } : {}),
      ...(input.failed ? { failed: true } : {}),
      ...(input.forPerson ? { forPerson: true } : {}),
    };
    const encoded = yield* encodeChannelData(data);
    yield* sql`
      INSERT INTO universal_channel_messages(channel_id, seq, request_id, data_json, created_at)
      VALUES (${input.channelId}, ${input.seq}, ${input.requestId ?? null}, ${encoded}, ${now})
    `;
    return messageFromRow({ channelId: input.channelId, seq: input.seq, data, createdAt: now });
  });

  /**
   * Under the lock. What this bot hasn't read yet, without what it wrote itself. Bounded by count and
   * size, so a bot added to a long conversation gets the end of it rather than all of it.
   */
  const unreadFor = Effect.fn("UniversalChannels.unreadFor")(function* (
    channelId: string,
    botId: string,
    seenSeq: number,
  ) {
    const newest = yield* messageRows({ channelId, afterSeq: seenSeq, limit: UNREAD_FETCH });
    // Its own replies, and notes meant for the person (the pause notice), aren't news to a bot.
    const others = newest
      .filter(
        (message) =>
          !(message.author.type === "bot" && message.author.botId === botId) &&
          message.forPerson !== true,
      )
      .toReversed();
    const { kept, leftOut } = boundedChannelMessages(others);
    const counted = yield* sql<{ readonly total: number }>`
      SELECT COUNT(*) AS total FROM universal_channel_messages
      WHERE channel_id = ${channelId} AND seq > ${seenSeq}
        AND NOT (json_extract(data_json, '$.author.type') = 'bot'
          AND json_extract(data_json, '$.author.botId') = ${botId})
        AND COALESCE(json_extract(data_json, '$.forPerson'), 0) = 0
    `;
    const total = counted[0]?.total ?? others.length;
    return { kept, leftOut: Math.max(leftOut, total - kept.length), total };
  });

  type Step =
    | { readonly type: "done" }
    | { readonly type: "again" }
    | {
        readonly type: "start";
        readonly channel: ChannelRecord;
        readonly bot: UniversalRecord;
        readonly active: ActiveTurn;
      }
    | { readonly type: "wait"; readonly channel: ChannelRecord; readonly active: ActiveTurn };

  /** Decides what happens next. When there's nothing to do this also ends the runner. */
  const nextStep = Effect.fn("UniversalChannels.nextStep")(function* (channelId: string) {
    const done = (): Step => {
      running.delete(channelId);
      retryAt.delete(channelId);
      return { type: "done" };
    };
    const channel = yield* getChannel(channelId);
    if (!channel) return done();
    const state = stateOf(channel);
    const records = yield* memberRecords(state.memberIds);
    const members = membersOf(records);
    if (state.active) {
      if (state.active.runId !== null) {
        return { type: "wait", channel, active: state.active } satisfies Step;
      }
      // The app stopped between deciding on this turn and starting it, so it starts now.
      const bot = yield* store.get("bot", state.active.botId);
      if (bot) return { type: "start", channel, bot, active: state.active } satisfies Step;
      // Its bot was deleted in that time, so whoever was waiting goes next.
      yield* saveState(channel, { active: null });
      yield* notifyChanged;
      return { type: "again" } satisfies Step;
    }
    if (state.paused) return done();
    const queue = [...state.queue];
    while (queue.length > 0) {
      const next = queue.shift()!;
      const bot = records.find((record) => record.id === next.botId);
      if (!bot) continue;
      const seen = state.seen[next.botId];
      const unread = yield* unreadFor(channelId, next.botId, seen?.seq ?? 0);
      // Nothing to read means nothing to answer, such as a teammate who passed.
      if (unread.total === 0) continue;
      const startedByBot = next.reason !== "person";
      if (startedByBot && state.handoffs >= CHANNEL_HANDOFF_LIMIT) {
        yield* addMessage({
          channelId,
          seq: state.nextSeq,
          author: { type: "app" },
          text: `The bots have passed this between them ${CHANNEL_HANDOFF_LIMIT} times since you last wrote, so they've paused here. Choose Keep going, or send a message.`,
          // Said to the person. A bot reading it after Keep going may take it as a reason to stop.
          forPerson: true,
        });
        yield* saveState(channel, {
          nextSeq: state.nextSeq + 1,
          queue: [next, ...queue],
          paused: true,
        });
        yield* notifyChanged;
        return done();
      }
      const brief = channelBrief({
        channelName: channel.name,
        members,
        leadId: state.leadId,
        botId: bot.id,
        instructions: state.instructions,
      });
      const briefHash = textRevision(brief);
      const sendBrief =
        seen === undefined || seen.brief !== briefHash || seen.briefAge >= CHANNEL_BRIEF_EVERY - 1;
      const asker = members.find((member) => member.id === next.byBotId);
      const reason: ChannelTurnReason =
        next.reason === "asked"
          ? { type: "asked", byName: asker?.name }
          : next.reason === "answered"
            ? { type: "answered" }
            : { type: "person" };
      const turn = state.turnCounter + 1;
      const active: ActiveTurn = {
        ...next,
        threadId: channelThreadId(channelId, bot.id),
        turn,
        prompt: channelTurnPrompt({
          channelName: channel.name,
          botName: bot.title,
          botId: bot.id,
          members,
          leadId: state.leadId,
          brief: sendBrief ? brief : null,
          messages: unread.kept,
          leftOut: unread.leftOut,
          reason,
        }),
        runId: null,
        startedAt: yield* Clock.currentTimeMillis,
        stopping: false,
      };
      const saved = yield* saveState(channel, {
        queue,
        active,
        turnCounter: turn,
        handoffs: state.handoffs + (startedByBot ? 1 : 0),
        seen: {
          ...state.seen,
          [bot.id]: {
            seq: state.nextSeq - 1,
            brief: briefHash,
            briefAge: sendBrief ? 0 : (seen?.briefAge ?? 0) + 1,
          },
        },
      });
      yield* notifyChanged;
      return { type: "start", channel: saved, bot, active } satisfies Step;
    }
    if (state.queue.length > 0) {
      yield* saveState(channel, { queue: [] });
      yield* notifyChanged;
    }
    return done();
  }, locked);

  /** Starts the bot's run in its working thread, creating that thread the first time. */
  const startRun = Effect.fn("UniversalChannels.startRun")(function* (
    channel: ChannelRecord,
    bot: UniversalRecord,
    active: ActiveTurn,
  ) {
    const saved = bot.data["modelSelection"] as ModelSelection | null | undefined;
    if (!saved) return { type: "no-model" } as const;
    // The bot's own model gives way to a backup while it rests after a limit.
    const selection = Option.isNone(modelChoice)
      ? saved
      : yield* modelChoice.value.forProject(botProjectId(bot.id), saved);
    const folder = bot.data["workspaceRoot"];
    if (typeof folder !== "string" || !isBotWorkspace(folder)) {
      return yield* invalid("channel-turn", "This bot's folder is missing.");
    }
    const projectId = ProjectId.make(botProjectId(bot.id));
    const threadId = ThreadId.make(active.threadId);
    yield* projects.bootstrap({
      commandId: CommandId.make(`${bot.id}:project`),
      projectId,
      title: bot.title,
      workspaceRoot: folder,
      defaultModelSelection: selection,
      scripts: [],
    });
    // Stop pressed, or the channel deleted, while this turn was getting ready, even before a
    // restart: nothing is sent.
    const current = yield* getChannel(channel.id);
    const now = current ? stateOf(current).active : null;
    if (now?.turn !== active.turn || now.stopping) return { type: "cancelled" } as const;
    const existing = yield* threads.getThreadShell(threadId);
    if (existing === null) {
      yield* threads.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId,
        title: channel.name,
        modelSelection: selection,
        runtimeMode: bot.data["permission"] as UniversalBotPermission,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
    }
    const sent = yield* threads.sendToThread({
      projectId,
      commandId: CommandId.make(promptIdOf(active)),
      threadId,
      messageId: MessageId.make(promptIdOf(active)),
      text: active.prompt ?? "",
      attachments: [],
      // Each turn uses the model the bot has now, as a new thread of its own would.
      modelSelection: selection,
      mode: "queue",
      createdBy: "user",
      creationSource: "web",
    });
    return { type: "sent", runId: sent.run.id } as const;
  });

  const interrupt = (projectId: ProjectId, threadId: string, turn: number) =>
    threads
      .interruptThread({
        projectId,
        commandId: CommandId.make(`${threadId}:stop:${turn}`),
        threadId: ThreadId.make(threadId),
      })
      .pipe(Effect.ignore);

  /** The working thread of a channel that has gone: it may have been made after the channel looked. */
  const forgetWorkingThread = (active: ActiveTurn) =>
    interrupt(ProjectId.make(botProjectId(active.botId)), active.threadId, active.turn).pipe(
      Effect.andThen(
        bots
          .removeThread({ botId: active.botId, threadId: ThreadId.make(active.threadId) })
          .pipe(Effect.ignore),
      ),
    );

  /** The turn's run, and any run that continued it after a restart: what the bot said is there. */
  const turnRunIds = Effect.fn("UniversalChannels.turnRunIds")(function* (
    target: { readonly projectId: ProjectId; readonly threadId: ThreadId },
    first: RunId,
    last: OrchestrationV2Run | null,
  ) {
    const ids: Array<RunId> = [first];
    let link = last;
    while (link && !ids.includes(link.id)) {
      ids.push(link.id);
      const previous = link.restartContinuationOfRunId;
      if (previous === undefined) break;
      const found = yield* threads.getProjectThreadRecords(target, ["runs"], {
        runIds: [previous],
      });
      link = found.runs[0] ?? null;
    }
    return ids;
  });

  /** Follows the run to its end and reads what the bot said. */
  const followRun = Effect.fn("UniversalChannels.followRun")(function* (
    channelId: string,
    active: ActiveTurn,
    runId: string,
  ) {
    const projectId = ProjectId.make(botProjectId(active.botId));
    const threadId = ThreadId.make(active.threadId);
    let finished: ThreadManagement.ThreadManagementWaitResult | undefined;
    while (finished === undefined) {
      const waited = yield* threads.waitForThread({
        projectId,
        threadId,
        runId: RunId.make(runId),
        timeoutMs: TURN_WAIT_MS,
      });
      if (!waited.timedOut) {
        finished = waited;
        break;
      }
      // Nothing else would notice a channel deleted while its bot worked on.
      if (!(yield* getChannel(channelId))) {
        yield* interrupt(projectId, active.threadId, active.turn);
        return null;
      }
    }
    const run = finished.run;
    // Only this turn's runs, so the cost doesn't grow with everything the bot said here before.
    const runIds = yield* turnRunIds({ projectId, threadId }, RunId.make(runId), run);
    const { messages } = yield* threads.getProjectThreadRecords(
      { projectId, threadId },
      ["messages"],
      { messageRoles: ["assistant"], messageRunIds: runIds },
    );
    const said = messages
      .toSorted((a, b) => DateTime.Order(a.createdAt, b.createdAt))
      .map((message) => message.text.trim())
      .filter((text) => text !== "");
    const text = said.join("\n\n");
    const quiet = said.length > 0 && isChannelPass(said.at(-1)!);
    if (run?.status === "completed") {
      return { text, quiet, status: "completed" } satisfies TurnOutcome;
    }
    if (run?.status === "failed" || run === null || run === undefined) {
      const shell = yield* threads.getThreadShell(threadId);
      return {
        text,
        quiet: false,
        status: "failed",
        error: shell?.lastError ?? undefined,
      } satisfies TurnOutcome;
    }
    return { text, quiet: false, status: "stopped" } satisfies TurnOutcome;
  });

  /** Posts the outcome of a turn and works out who goes next. */
  const finishTurn = Effect.fn("UniversalChannels.finishTurn")(function* (
    channelId: string,
    active: ActiveTurn,
    outcome: TurnOutcome,
  ) {
    const channel = yield* getChannel(channelId);
    if (!channel) return;
    const state = stateOf(channel);
    if (state.active?.turn !== active.turn) return;
    const records = yield* memberRecords(state.memberIds);
    const bot = yield* store.get("bot", active.botId);
    const name = bot?.title ?? "A bot";
    let nextSeq = state.nextSeq;
    const post = (input: {
      readonly author: UniversalChannelAuthor;
      readonly text: string;
      readonly threadId?: string;
      readonly stopped?: boolean;
      readonly failed?: boolean;
    }) =>
      addMessage({ channelId, seq: nextSeq, ...input }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            nextSeq += 1;
          }),
        ),
      );
    const author = { type: "bot" as const, botId: active.botId, name };
    const stopped = outcome.status !== "completed";
    if (outcome.text && !outcome.quiet) {
      yield* post({
        author,
        text: outcome.text,
        threadId: active.threadId,
        ...(stopped ? { stopped: true } : {}),
      });
    }
    if (outcome.status === "failed") {
      const detail = errorNote(outcome.error);
      yield* post({
        author: { type: "app" },
        text: bot
          ? `${name} couldn't answer${detail ? `: ${detail}` : "."}`
          : "A bot that was working here has been deleted.",
        failed: true,
        threadId: active.threadId,
      });
    } else if (outcome.note) {
      yield* post({ author: { type: "app" }, text: outcome.note, failed: true });
    } else if (outcome.status === "stopped" && !state.active.stopping) {
      // Nobody here pressed Stop, so it needs saying: the app closed, or a run was cancelled.
      yield* post({
        author: { type: "app" },
        text: `${name} was interrupted before it finished.`,
        failed: true,
      });
    } else if (outcome.status === "completed" && !outcome.text) {
      yield* post({
        author: { type: "app" },
        text: `${name} finished without saying anything.`,
        threadId: active.threadId,
      });
    }
    const asked =
      outcome.status === "completed" && !outcome.quiet && !state.active.stopping
        ? channelRecipientsOfBot({
            text: outcome.text,
            members: membersOf(records),
            leadId: state.leadId,
            botId: active.botId,
          })
        : [];
    const front: ReadonlyArray<QueuedTurn> =
      asked.length === 0
        ? []
        : [
            ...asked.map((botId): QueuedTurn => ({
              botId,
              reason: "asked",
              byBotId: active.botId,
            })),
            { botId: active.botId, reason: "answered" },
          ];
    yield* saveState(channel, {
      nextSeq,
      active: null,
      queue: mergeQueue(front, state.queue),
    });
    yield* notifyChanged;
  }, locked);

  const runTurnSteps = Effect.fn("UniversalChannels.runTurnSteps")(function* (
    channelId: string,
    step: Extract<Step, { active: ActiveTurn }>,
  ) {
    const { active } = step;
    let runId = active.runId;
    if (step.type === "start") {
      const started = yield* startRun(step.channel, step.bot, active);
      if (started.type === "no-model") {
        return yield* finishTurn(channelId, active, {
          text: "",
          quiet: false,
          status: "stopped",
          note: `${step.bot.title} has no model yet, so it can't answer. Choose one in its Bot settings.`,
        });
      }
      if (started.type === "cancelled") {
        // A turn sent just before the app closed may be running, with nothing saved to say so.
        yield* interrupt(ProjectId.make(botProjectId(active.botId)), active.threadId, active.turn);
        return yield* finishTurn(channelId, active, { text: "", quiet: false, status: "stopped" });
      }
      runId = started.runId;
      const after = yield* locked(
        Effect.gen(function* () {
          const channel = yield* getChannel(channelId);
          if (!channel) return "gone" as const;
          const state = stateOf(channel);
          if (state.active?.turn !== active.turn) return "stopping" as const;
          yield* saveState(channel, { active: { ...state.active, runId, prompt: null } });
          return state.active.stopping ? ("stopping" as const) : ("going" as const);
        }),
      );
      // Deleted while the turn was starting: runTurn takes away what was made for it.
      if (after === "gone") return;
      // Stop was pressed while the turn was starting, when there was no run yet to stop.
      if (after === "stopping") {
        yield* interrupt(ProjectId.make(botProjectId(active.botId)), active.threadId, active.turn);
      }
    }
    const outcome = yield* followRun(channelId, active, runId!);
    if (outcome !== null) yield* finishTurn(channelId, active, outcome);
  });

  /** A channel deleted during a turn may have missed this bot's working thread, so it goes now. */
  const forgetIfGone = (channelId: string, active: ActiveTurn) =>
    getChannel(channelId).pipe(
      Effect.flatMap((channel) => (channel ? Effect.void : forgetWorkingThread(active))),
      Effect.ignore,
    );

  /** One bot's whole turn. Whatever goes wrong ends up as a note, so a channel can't get stuck. */
  const runTurn = (channelId: string, step: Extract<Step, { active: ActiveTurn }>) =>
    runTurnSteps(channelId, step).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.logWarning("A channel turn failed.", cause).pipe(
            Effect.andThen(
              finishTurn(channelId, step.active, {
                text: "",
                quiet: false,
                status: "failed",
                error: errorMessageOf(cause),
              }),
            ),
          ),
      ),
      Effect.andThen(forgetIfGone(channelId, step.active)),
    );

  const runSteps = Effect.fn("UniversalChannels.runSteps")(function* (channelId: string) {
    for (;;) {
      const step = yield* nextStep(channelId);
      if (step.type === "done") return;
      if (step.type !== "again") yield* runTurn(channelId, step);
    }
  });

  /** A runner that fails stops, and the sweep starts another after a pause. */
  const runnerFailed = Effect.fn("UniversalChannels.runnerFailed")(function* (channelId: string) {
    running.delete(channelId);
    retryAt.set(channelId, (yield* Clock.currentTimeMillis) + RUNNER_RETRY_MS);
  }, locked);

  const runChannel = (channelId: string) =>
    runSteps(channelId).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? // The app is closing, and the sweep starts this channel again next time.
            Effect.sync(() => running.delete(channelId))
          : Effect.logWarning("A channel stopped running.", cause).pipe(
              Effect.andThen(runnerFailed(channelId)),
            ),
      ),
    );

  /** Under the lock. Starts the channel's runner unless it has one, which will find this work. */
  const kick = (channelId: string) =>
    running.has(channelId)
      ? Effect.void
      : Effect.sync(() => running.add(channelId)).pipe(
          Effect.andThen(runChannel(channelId).pipe(Effect.forkIn(scope))),
          Effect.asVoid,
        );

  const create = Effect.fn("UniversalChannels.create")(
    function* (raw: UniversalChannelCreateInput) {
      const input = yield* decodeCreate(raw).pipe(
        Effect.mapError(() => invalid("create-channel", "Give the channel a name and a bot.")),
      );
      const id = channelRecordId(input.requestId);
      // A retry after a dropped connection finds the channel it already made.
      const previous = yield* getChannel(id);
      if (previous) return yield* toWire(previous);
      const members = yield* memberRecords(input.memberIds);
      if (members.length === 0) {
        return yield* invalid("create-channel", "Choose at least one bot for this channel.");
      }
      const now = yield* Clock.currentTimeMillis;
      const data = {
        memberIds: members.map((member) => member.id),
        leadId: input.leadId,
        replyMode: input.replyMode,
        instructions: input.instructions,
        notificationsEnabled: true,
        nextSeq: 1,
        turnCounter: 0,
        queue: [],
        active: null,
        handoffs: 0,
        paused: false,
        seen: {},
      };
      const encoded = yield* encodeChannelData(data);
      yield* sql`
        INSERT INTO universal_channels(id, name, data_json, created_at, updated_at)
        VALUES (${id}, ${input.name}, ${encoded}, ${now}, ${now})
        ON CONFLICT(id) DO NOTHING
      `;
      yield* notifyChanged;
      return yield* toWire({ id, name: input.name, data, createdAt: now, updatedAt: now });
    },
    Effect.mapError(
      asUniversalError("create-channel", "This channel could not be created. Try again."),
    ),
  );

  const createCouncil = Effect.fn("UniversalChannels.createCouncil")(
    function* (raw: UniversalCouncilCreateInput) {
      const input = yield* decodeCouncil(raw).pipe(
        Effect.mapError(() =>
          invalid("create-council", "Give the council a name, and three bots with models."),
        ),
      );
      // A retry after a dropped connection finds the council it already made.
      const previous = yield* getChannel(channelRecordId(input.requestId));
      if (previous) return yield* toWire(previous);
      // The app checks providers more finely; this only refuses three bots on one connection.
      const connections = new Set(input.members.map((member) => member.modelSelection.instanceId));
      if (connections.size < 2) {
        return yield* invalid(
          "create-council",
          "A council needs AI models from at least two different providers.",
        );
      }
      const made: Array<string> = [];
      return yield* Effect.gen(function* () {
        for (const [index, member] of input.members.entries()) {
          const bot = yield* bots.create({
            requestId: `${input.requestId}:council-bot:${index}`,
            name: member.name,
            avatar: member.avatar,
            instructions: member.instructions,
            modelSelection: member.modelSelection,
            permission: input.permission,
          });
          made.push(bot.id);
        }
        return yield* create({
          requestId: input.requestId,
          name: input.name,
          memberIds: made,
          leadId: made[0]!,
          replyMode: "lead",
          instructions: input.instructions,
        });
      }).pipe(
        Effect.tapError(() =>
          Effect.forEach(made, (id) => bots.remove(id).pipe(Effect.ignore), { discard: true }),
        ),
      );
    },
    Effect.mapError(
      asUniversalError("create-council", "This council could not be created. Try again."),
    ),
  );

  const renameWorkingThread = (threadId: ThreadId, commandId: CommandId, title: string) =>
    threads
      .dispatch({ type: "thread.metadata.update", commandId, threadId, title })
      // A bot that has since been deleted took its thread with it.
      .pipe(Effect.ignore);

  const renameWorkingThreads = Effect.fn("UniversalChannels.renameWorkingThreads")(function* (
    channel: ChannelRecord,
  ) {
    const now = yield* Clock.currentTimeMillis;
    for (const botId of Object.keys(stateOf(channel).seen)) {
      const threadId = ThreadId.make(channelThreadId(channel.id, botId));
      yield* renameWorkingThread(threadId, CommandId.make(`${threadId}:name:${now}`), channel.name);
    }
  });

  const update = Effect.fn("UniversalChannels.update")(
    function* (raw: UniversalChannelUpdateInput) {
      const input = yield* decodeUpdate(raw).pipe(
        Effect.mapError(() => invalid("update-channel", "These channel details aren't valid.")),
      );
      const { previousName, updated } = yield* locked(
        Effect.gen(function* () {
          const channel = yield* requireChannel("update-channel", input.id);
          const members =
            input.memberIds === undefined ? undefined : yield* memberRecords(input.memberIds);
          if (members !== undefined && members.length === 0) {
            return yield* invalid("update-channel", "Keep at least one bot in this channel.");
          }
          const memberIds = members?.map((member) => member.id);
          const state = stateOf(channel);
          const saved = yield* saveState(
            channel,
            {
              ...(memberIds === undefined ? {} : { memberIds }),
              ...(input.leadId === undefined ? {} : { leadId: input.leadId }),
              ...(input.replyMode === undefined ? {} : { replyMode: input.replyMode }),
              ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
              ...(input.notificationsEnabled === undefined
                ? {}
                : { notificationsEnabled: input.notificationsEnabled }),
              // Someone removed from the channel doesn't take a turn they were waiting for.
              ...(memberIds === undefined
                ? {}
                : { queue: state.queue.filter((turn) => memberIds.includes(turn.botId)) }),
            },
            input.name,
          );
          return { previousName: channel.name, updated: saved };
        }),
      );
      yield* notifyChanged;
      // Its working threads carry its name, which is what their page says at the top.
      if (updated.name !== previousName) yield* renameWorkingThreads(updated);
      return yield* toWire(updated);
    },
    Effect.mapError(asUniversalError("update-channel", "This channel could not be saved.")),
  );

  const remove = Effect.fn("UniversalChannels.remove")(
    function* (id: string) {
      const { state } = yield* locked(
        Effect.gen(function* () {
          const channel = yield* requireChannel("remove-channel", id);
          yield* sql`DELETE FROM universal_channel_messages WHERE channel_id = ${id}`;
          yield* sql`DELETE FROM universal_channels WHERE id = ${id}`;
          retryAt.delete(id);
          return { state: stateOf(channel) };
        }),
      );
      yield* notifyChanged;
      // First, so the bot isn't still working when its thread goes.
      if (state.active !== null) {
        yield* interrupt(
          ProjectId.make(botProjectId(state.active.botId)),
          state.active.threadId,
          state.active.turn,
        );
      }
      const everyone = new Set([...state.memberIds, ...Object.keys(state.seen)]);
      yield* Effect.forEach(
        everyone,
        (botId) =>
          bots
            .removeThread({ botId, threadId: ThreadId.make(channelThreadId(id, botId)) })
            // A bot that never took a turn here has no thread, and one that was deleted took its with it.
            .pipe(Effect.ignore),
        { discard: true },
      );
    },
    Effect.mapError(asUniversalError("remove-channel", "This channel could not be deleted.")),
  );

  const messages = Effect.fn("UniversalChannels.messages")(
    function* (raw: UniversalChannelMessagesInput) {
      const input = yield* decodeMessages(raw).pipe(
        Effect.mapError(() => invalid("channel-messages", "This isn't a valid request.")),
      );
      yield* requireChannel("channel-messages", input.id);
      const limit = input.limit ?? DEFAULT_PAGE;
      const rows = yield* messageRows({
        channelId: input.id,
        ...(input.beforeSeq === undefined ? {} : { beforeSeq: input.beforeSeq }),
        limit: limit + 1,
      });
      return { messages: rows.slice(0, limit).toReversed(), hasMore: rows.length > limit };
    },
    Effect.mapError(asUniversalError("channel-messages", "This conversation could not be read.")),
  );

  const send = Effect.fn("UniversalChannels.send")(
    function* (raw: UniversalChannelSendInput) {
      const input = yield* decodeSend(raw).pipe(
        Effect.mapError(() => invalid("channel-send", "This message couldn't be sent.")),
      );
      const text = input.text.trim();
      if (!text) return yield* invalid("channel-send", "This message is empty.");
      return yield* locked(
        Effect.gen(function* () {
          const channel = yield* requireChannel("channel-send", input.id);
          const retried = yield* sql`
            SELECT channel_id AS "channelId", seq, data_json AS data, created_at AS "createdAt"
            FROM universal_channel_messages
            WHERE channel_id = ${input.id} AND request_id = ${input.requestId}
          `;
          const [previous] = yield* decodeMessageRows(retried);
          if (previous) return messageFromRow(previous);
          const state = stateOf(channel);
          const members = membersOf(yield* memberRecords(state.memberIds));
          const message = yield* addMessage({
            channelId: input.id,
            seq: state.nextSeq,
            author: { type: "person" },
            text,
            requestId: input.requestId,
          });
          const recipients = channelRecipientsOfPerson({
            text,
            members,
            leadId: state.leadId,
            replyMode: state.replyMode,
          }).map((botId): QueuedTurn => ({ botId, reason: "person" }));
          yield* saveState(channel, {
            nextSeq: state.nextSeq + 1,
            // Writing after a pause redirects the bots, rather than letting them carry on regardless.
            queue: mergeQueue(recipients, state.paused ? [] : state.queue),
            handoffs: 0,
            paused: false,
          });
          yield* notifyChanged;
          yield* kick(input.id);
          return message;
        }),
      );
    },
    Effect.mapError(asUniversalError("channel-send", "This message couldn't be sent. Try again.")),
  );

  const stop = Effect.fn("UniversalChannels.stop")(
    function* (id: string) {
      const active = yield* locked(
        Effect.gen(function* () {
          const channel = yield* requireChannel("channel-stop", id);
          const state = stateOf(channel);
          yield* saveState(channel, {
            queue: [],
            handoffs: 0,
            paused: false,
            ...(state.active === null ? {} : { active: { ...state.active, stopping: true } }),
          });
          // Whatever runner there is clears the stopped turn. If none is going, this starts one.
          if (state.active !== null) yield* kick(id);
          return state.active;
        }),
      );
      yield* notifyChanged;
      if (active?.runId) {
        yield* interrupt(ProjectId.make(botProjectId(active.botId)), active.threadId, active.turn);
      }
    },
    Effect.mapError(asUniversalError("channel-stop", "This channel couldn't be stopped.")),
  );

  const keepGoing = Effect.fn("UniversalChannels.keepGoing")(
    function* (id: string) {
      yield* locked(
        Effect.gen(function* () {
          const channel = yield* requireChannel("channel-continue", id);
          yield* saveState(channel, { handoffs: 0, paused: false });
          yield* notifyChanged;
          yield* kick(id);
        }),
      );
    },
    Effect.mapError(asUniversalError("channel-continue", "This channel couldn't carry on.")),
  );

  /**
   * Gives a runner to any channel with a turn underway or bots waiting and none going: after a
   * restart, and after a runner failed. Runs on the scheduler's tick, the first time once the
   * server is ready.
   */
  const sweep = Effect.fn("UniversalChannels.sweep", { attributes: routineSpan })(function* () {
    const rows = yield* sql`
        SELECT id, name, data_json AS data, created_at AS "createdAt", updated_at AS "updatedAt"
        FROM universal_channels
        WHERE json_valid(data_json)
          AND (json_extract(data_json, '$.active') IS NOT NULL
            OR json_array_length(data_json, '$.queue') > 0)
      `;
    if (rows.length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    for (const record of yield* readableChannels(rows)) {
      const state = stateOf(record);
      if (running.has(record.id) || (retryAt.get(record.id) ?? 0) > now) continue;
      if (state.active !== null || (state.queue.length > 0 && !state.paused)) {
        yield* kick(record.id);
      }
    }
  }, locked);

  yield* scheduler.register("channels", sweep());

  return UniversalChannels.of({
    create,
    createCouncil,
    update,
    remove,
    messages,
    send,
    stop,
    keepGoing,
    list,
    subscribe,
  });
});

export const layer = Layer.effect(UniversalChannels, make);
