import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  ProviderInstanceId,
  RunId,
  ThreadId,
  UniversalError,
  type UniversalChannelCreateInput,
  type UniversalCouncilCreateInput,
} from "@t3tools/contracts";
import { CHANNEL_HANDOFF_LIMIT } from "@t3tools/shared/universal/channels";
import {
  botProjectId,
  channelThreadId,
  isChannelThreadId,
} from "@t3tools/shared/universal/chatWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as UniversalBots from "./UniversalBots.ts";
import * as UniversalChannels from "./UniversalChannels.ts";
import * as UniversalStore from "./UniversalStore.ts";

const model = { instanceId: ProviderInstanceId.make("account-one"), model: "fixture" };
const nova = `bot-${"a".repeat(32)}`;
const orbit = `bot-${"b".repeat(32)}`;
const vega = `bot-${"c".repeat(32)}`;
const names: Record<string, string> = { [nova]: "Nova", [orbit]: "Orbit", [vega]: "Vega" };

interface Reply {
  /** Each is one assistant message of the run. */
  readonly texts?: ReadonlyArray<string>;
  readonly status?: "completed" | "failed" | "interrupted";
  readonly error?: string;
  /** Stays running until interrupted or released, as a slow bot would. */
  readonly hold?: boolean;
  /** The turn can't even start, as with a connection that has been turned off. */
  readonly refused?: string;
  /** The app restarted partway, and the run was continued as a new one that said these. */
  readonly continued?: ReadonlyArray<string>;
}

interface FakeRun {
  readonly id: string;
  readonly threadId: string;
  readonly botId: string;
  readonly prompt: string;
  readonly order: number;
  status: string;
  texts: ReadonlyArray<string>;
  error: string | undefined;
  release: (() => void) | undefined;
  released: Promise<void>;
  /** For a run that continued another after a restart. */
  continuationOf?: string;
}

const botOf = (threadId: string) => threadId.slice(threadId.lastIndexOf(":") + 1);

/** A stand-in for threads and runs: the service's own behaviour is what's under test here. */
function makeFake(
  script: (run: { botId: string; prompt: string; order: number }) => Reply,
  botService: Partial<UniversalBots.UniversalBots["Service"]> = {},
) {
  const runs: Array<FakeRun> = [];
  /** Runs that continued one of `runs` after a restart. Not counted as turns. */
  const continuations: Array<FakeRun> = [];
  const runWaiters: Array<{ readonly count: number; readonly resolve: () => void }> = [];
  /** Resolves once this many runs have started. */
  const whenRuns = (count: number) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          if (runs.length >= count) resolve();
          else runWaiters.push({ count, resolve });
        }),
    );
  const created: Array<Record<string, unknown>> = [];
  const interrupted: Array<string> = [];
  const removed: Array<string> = [];
  const bootstrapped: Array<string> = [];
  const threadsMade = new Set<string>();
  const failedShells = new Map<string, string>();
  const gates = new Map<string, { readonly arrived: () => void; readonly opened: Promise<void> }>();
  /** Holds the next call at this point until released, for a test to act in between. */
  const gate = (point: "bootstrap" | "shell") => {
    let arrived = () => {};
    let open = () => {};
    const reached = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    gates.set(point, { arrived, opened });
    return { reached: Effect.promise(() => reached), release: () => open() };
  };
  const passGate = (point: "bootstrap" | "shell") =>
    Effect.promise(async () => {
      const held = gates.get(point);
      if (!held) return;
      gates.delete(point);
      held.arrived();
      await held.opened;
    });
  const asRun = (run: FakeRun) => ({
    id: RunId.make(run.id),
    status: run.status,
    ...(run.continuationOf === undefined
      ? {}
      : { restartContinuationOfRunId: RunId.make(run.continuationOf) }),
  });
  const threads = Layer.mock(ThreadManagement.ThreadManagementService)({
    getThreadShell: (threadId) =>
      passGate("shell").pipe(
        Effect.andThen(
          Effect.sync(() =>
            threadsMade.has(threadId)
              ? ({ id: threadId, lastError: failedShells.get(threadId) ?? null } as never)
              : null,
          ),
        ),
      ),
    dispatch: (command) =>
      Effect.sync(() => {
        created.push(command as unknown as Record<string, unknown>);
        if (command.type === "thread.create") threadsMade.add(command.threadId);
        return {} as never;
      }),
    sendToThread: (input) =>
      Effect.suspend(() => {
        const order = runs.length;
        const botId = botOf(input.threadId);
        const reply = script({ botId, prompt: input.text, order });
        if (reply.refused) {
          runs.push({
            id: `run-${order}`,
            threadId: input.threadId,
            botId,
            prompt: input.text,
            order,
            status: "failed",
            texts: [],
            error: undefined,
            release: undefined,
            released: Promise.resolve(),
          });
          return Effect.die(new Error(reply.refused));
        }
        let release: (() => void) | undefined;
        const released = reply.hold
          ? new Promise<void>((resolve) => {
              release = resolve;
            })
          : Promise.resolve();
        const run: FakeRun = {
          id: `run-${order}`,
          threadId: input.threadId,
          botId,
          prompt: input.text,
          order,
          status: reply.hold ? "running" : (reply.status ?? "completed"),
          texts: reply.texts ?? [],
          error: reply.error,
          release,
          released,
        };
        if (reply.error) failedShells.set(input.threadId, reply.error);
        runs.push(run);
        if (reply.continued) {
          run.status = "interrupted";
          continuations.push({
            ...run,
            id: `${run.id}-continued`,
            status: "completed",
            texts: reply.continued,
            continuationOf: run.id,
          });
        }
        for (const waiter of runWaiters) {
          if (runs.length >= waiter.count) waiter.resolve();
        }
        return Effect.succeed({
          run: { id: RunId.make(run.id) },
          message: { id: input.messageId },
        } as never);
      }),
    waitForThread: (input) =>
      Effect.promise(async () => {
        const run = runs.find((candidate) => candidate.id === input.runId)!;
        await run.released;
        // As the real one does, this follows a restart to the run that continued this one.
        const last = continuations.find((candidate) => candidate.continuationOf === run.id) ?? run;
        return { threadId: input.threadId, run: asRun(last), timedOut: false } as never;
      }),
    getProjectThreadRecords: (input, _fields, filter) =>
      Effect.sync(() => {
        const own = [...runs, ...continuations].filter((run) => run.threadId === input.threadId);
        if (filter?.runIds) {
          const wanted = filter.runIds.map(String);
          return {
            runs: own.filter((run) => wanted.includes(run.id)).map(asRun),
          } as never;
        }
        const at = (order: number, part: number) =>
          DateTime.makeUnsafe(1_800_000_000_000 + order * 1000 + part);
        const asked = filter?.messageRunIds?.map(String);
        const continuedAt = (run: FakeRun) => (run.continuationOf === undefined ? 0 : 500);
        return {
          messages: own
            .filter((run) => asked === undefined || asked.includes(run.id))
            .flatMap((run) =>
              run.texts.map((text, part) => ({
                text,
                createdAt: at(run.order, continuedAt(run) + part + 1),
              })),
            ),
        } as never;
      }),
    interruptThread: (input) =>
      Effect.sync(() => {
        interrupted.push(input.threadId);
        const run = runs.findLast((candidate) => candidate.threadId === input.threadId);
        if (run && run.status === "running") {
          run.status = "interrupted";
          run.release?.();
        }
        return { type: "no_active_run" } as const;
      }),
  });
  const projects = Layer.mock(ProjectService.ProjectService)({
    bootstrap: (input) =>
      passGate("bootstrap").pipe(
        Effect.andThen(
          Effect.sync(() => {
            bootstrapped.push(input.projectId);
            return {} as never;
          }),
        ),
      ),
  });
  const bots = Layer.mock(UniversalBots.UniversalBots)({
    removeThread: (input) =>
      Effect.sync(() => {
        removed.push(input.threadId);
      }),
    ...botService,
  });
  const channelsLayer = UniversalChannels.layer.pipe(
    Layer.provide(threads),
    Layer.provide(projects),
    Layer.provide(bots),
    Layer.provide(Scheduler.layer),
  );
  return {
    channelsLayer,
    threads,
    runs,
    whenRuns,
    gate,
    created,
    interrupted,
    removed,
    bootstrapped,
  };
}

const base = UniversalStore.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

const addBot = (id: string, overrides: Record<string, unknown> = {}) =>
  Effect.gen(function* () {
    const store = yield* UniversalStore.UniversalStore;
    yield* store.save({
      kind: "bot",
      id,
      threadId: null,
      title: names[id] ?? id,
      data: {
        modelSelection: model,
        permission: "full-access",
        workspaceRoot: `/state/universal-workspaces/${id}`,
        ...overrides,
      },
      createdAt: 1,
      updatedAt: 1,
    });
  });

const details = (
  overrides: Partial<UniversalChannelCreateInput> = {},
): UniversalChannelCreateInput => ({
  requestId: "first",
  name: "Launch team",
  memberIds: [nova, orbit],
  leadId: nova,
  replyMode: "lead",
  instructions: "Keep it short.",
  ...overrides,
});

/** Runners work in the background, so a test waits until the channel has nothing left to do. */
const settled = (channelId: string) =>
  Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
    channels.subscribe().pipe(
      Stream.map((result) => result.channels.find((candidate) => candidate.id === channelId)),
      Stream.filter(
        (channel) =>
          channel === undefined ||
          (channel.active === null && (channel.queue.length === 0 || channel.paused)),
      ),
      Stream.runHead,
      Effect.map(Option.getOrUndefined),
    ),
  );

/** Lets what's already running get as far as it can, for checking something didn't happen. */
const flush = Effect.yieldNow.pipe(Effect.repeat({ times: 200 }));

const transcript = (channelId: string) =>
  Effect.gen(function* () {
    const channels = yield* UniversalChannels.UniversalChannels;
    const { messages } = yield* channels.messages({ id: channelId });
    return messages.map((message) => ({
      who:
        message.author.type === "bot"
          ? message.author.name
          : message.author.type === "person"
            ? "person"
            : "app",
      text: message.text,
      ...(message.stopped ? { stopped: true } : {}),
      ...(message.failed ? { failed: true } : {}),
    }));
  });

const say = (channelId: string, text: string, requestId = text) =>
  Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
    channels.send({ id: channelId, requestId, text }),
  );

const withChannels = <A, E>(
  fake: ReturnType<typeof makeFake>,
  effect: Effect.Effect<
    A,
    E,
    UniversalChannels.UniversalChannels | UniversalStore.UniversalStore | SqlClient.SqlClient
  >,
) =>
  Effect.gen(function* () {
    yield* addBot(nova);
    yield* addBot(orbit);
    yield* addBot(vega);
    return yield* effect.pipe(Effect.provide(fake.channelsLayer));
  }).pipe(Effect.provide(base));

const makeChannel = (overrides: Partial<UniversalChannelCreateInput> = {}) =>
  Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
    channels.create(details(overrides)),
  );

describe("making a channel", () => {
  it.effect("gets its id from the request, so a retry finds the same channel", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        const again = yield* makeChannel({ name: "Changed" });
        assert.equal(again.id, channel.id);
        assert.equal(again.name, "Launch team");
        assert.match(channel.id, /^channel-[0-9a-f]{32}$/);
        assert.deepEqual(channel.memberIds, [nova, orbit]);
        assert.equal(channel.replyMode, "lead");
        assert.isTrue(channel.notificationsEnabled);
      }),
    );
  });

  it.effect("needs a bot that exists, and ignores ones that don't", () => {
    const fake = makeFake(() => ({}));
    const ghost = `bot-${"f".repeat(32)}`;
    return withChannels(
      fake,
      Effect.gen(function* () {
        const failure = yield* makeChannel({ requestId: "ghosts", memberIds: [ghost] }).pipe(
          Effect.flip,
        );
        assert.include(failure.message, "at least one bot");
        const channel = yield* makeChannel({ memberIds: [nova, ghost, "../etc"] });
        assert.deepEqual(channel.memberIds, [nova]);
      }),
    );
  });

  it.effect("refuses a name that's too long, or no name", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const empty = yield* makeChannel({ name: "" }).pipe(Effect.flip);
        assert.include(empty.message, "name");
        yield* makeChannel({ name: "x".repeat(61) }).pipe(Effect.flip);
      }),
    );
  });
});

describe("making a council", () => {
  const council = (
    overrides: Partial<UniversalCouncilCreateInput> = {},
  ): UniversalCouncilCreateInput => ({
    requestId: "council",
    name: "Council",
    instructions: "Three models answer, and the lead sums up.",
    permission: "full-access",
    members: [
      {
        name: "Sage",
        avatar: { kind: "preset", id: "nebula" },
        instructions: "Lead.",
        modelSelection: model,
      },
      {
        name: "Lyra",
        avatar: { kind: "preset", id: "mars" },
        instructions: "Answer.",
        modelSelection: { instanceId: ProviderInstanceId.make("api-other"), model: "other" },
      },
      {
        name: "Vega",
        avatar: { kind: "preset", id: "asteroid" },
        instructions: "Answer.",
        modelSelection: model,
      },
    ],
    ...overrides,
  });

  /** Bots the stand-in made and removed, with an optional failure on the nth create. */
  const councilBots = (failOn?: number) =>
    Effect.gen(function* () {
      const store = yield* UniversalStore.UniversalStore;
      const made: Array<{ id: string; name: string; permission: string }> = [];
      const gone: Array<string> = [];
      let calls = 0;
      const service: Partial<UniversalBots.UniversalBots["Service"]> = {
        create: (input) => {
          calls += 1;
          if (calls === failOn) {
            return Effect.fail(
              new UniversalError({
                category: "storage",
                operation: "create",
                message: "This bot could not be created. Try again.",
              }),
            );
          }
          return Effect.gen(function* () {
            const id = `bot-${String(calls).padStart(32, "c")}`;
            made.push({ id, name: input.name, permission: input.permission });
            return yield* store.save({
              kind: "bot",
              id,
              threadId: null,
              title: input.name,
              data: {
                modelSelection: input.modelSelection,
                permission: input.permission,
                workspaceRoot: `/state/universal-workspaces/${id}`,
              },
              createdAt: 1,
              updatedAt: 1,
            });
          }).pipe(Effect.orDie);
        },
        remove: (id) =>
          Effect.gen(function* () {
            gone.push(id);
            yield* store.removeOwned("bot", id, null);
          }).pipe(Effect.orDie),
      };
      return { made, gone, service };
    });

  it.effect("makes three bots and a channel whose lead, the first, answers", () =>
    Effect.gen(function* () {
      const bots = yield* councilBots();
      const fake = makeFake(() => ({}), bots.service);
      const channel = yield* Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
        channels.createCouncil(council()),
      ).pipe(Effect.provide(fake.channelsLayer));
      assert.deepEqual(
        bots.made.map((bot) => bot.name),
        ["Sage", "Lyra", "Vega"],
      );
      assert.isTrue(bots.made.every((bot) => bot.permission === "full-access"));
      assert.deepEqual(
        channel.memberIds,
        bots.made.map((bot) => bot.id),
      );
      assert.equal(channel.leadId, bots.made[0]!.id);
      assert.equal(channel.replyMode, "lead");
      assert.equal(channel.name, "Council");
      assert.include(channel.instructions, "the lead sums up");
      // A retry finds it, and makes nothing more.
      const again = yield* Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
        channels.createCouncil(council()),
      ).pipe(Effect.provide(fake.channelsLayer));
      assert.equal(again.id, channel.id);
      assert.lengthOf(bots.made, 3);
    }).pipe(Effect.provide(base)),
  );

  it.effect("removes the bots it made when a part fails, so no broken council is left", () =>
    Effect.gen(function* () {
      const bots = yield* councilBots(3);
      const fake = makeFake(() => ({}), bots.service);
      const failure = yield* Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
        channels.createCouncil(council()),
      ).pipe(Effect.provide(fake.channelsLayer), Effect.flip);
      assert.include(failure.message, "Try again");
      assert.lengthOf(bots.made, 2);
      assert.deepEqual(
        bots.gone,
        bots.made.map((bot) => bot.id),
      );
      const { channels } = yield* Effect.flatMap(UniversalChannels.UniversalChannels, (service) =>
        service.list(),
      ).pipe(Effect.provide(fake.channelsLayer));
      assert.lengthOf(channels, 0);
    }).pipe(Effect.provide(base)),
  );

  it.effect("refuses three bots on one connection, and makes nothing", () =>
    Effect.gen(function* () {
      const bots = yield* councilBots();
      const fake = makeFake(() => ({}), bots.service);
      const base3 = council().members;
      const failure = yield* Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
        channels.createCouncil(
          council({ members: base3.map((member) => ({ ...member, modelSelection: model })) }),
        ),
      ).pipe(Effect.provide(fake.channelsLayer), Effect.flip);
      assert.include(failure.message, "two different providers");
      assert.lengthOf(bots.made, 0);
      const short = yield* Effect.flatMap(UniversalChannels.UniversalChannels, (channels) =>
        channels.createCouncil(council({ members: base3.slice(0, 2) })),
      ).pipe(Effect.provide(fake.channelsLayer), Effect.flip);
      assert.include(short.message, "three bots");
    }).pipe(Effect.provide(base)),
  );
});

describe("who answers", () => {
  const reply = ({ botId }: { botId: string }): Reply => ({
    texts: [`${names[botId]} here.`],
  });

  it.effect("sends a plain message to the lead, and posts the reply under its name", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        const sent = yield* say(channel.id, "Hello team");
        assert.deepEqual(sent.author, { type: "person" });
        const after = yield* settled(channel.id);
        assert.deepEqual(yield* transcript(channel.id), [
          { who: "person", text: "Hello team" },
          { who: "Nova", text: "Nova here." },
        ]);
        assert.equal(after?.lastMessage?.text, "Nova here.");
        const [run] = fake.runs;
        assert.equal(run?.threadId, channelThreadId(channel.id, nova));
        assert.isTrue(isChannelThreadId(run?.threadId));
        const message = (yield* (yield* UniversalChannels.UniversalChannels).messages({
          id: channel.id,
        })).messages[1];
        assert.equal(message?.threadId, channelThreadId(channel.id, nova));
      }),
    );
  });

  it.effect("makes the bot's working thread once, in its own project on its permission", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "one");
        yield* settled(channel.id);
        yield* say(channel.id, "two");
        yield* settled(channel.id);
        const created = fake.created.filter((command) => command["type"] === "thread.create");
        assert.equal(created.length, 1);
        assert.equal(created[0]?.["projectId"], botProjectId(nova));
        assert.equal(created[0]?.["runtimeMode"], "full-access");
        assert.equal(created[0]?.["title"], "Launch team");
        assert.deepEqual(created[0]?.["modelSelection"], model);
        assert.include(fake.bootstrapped, botProjectId(nova));
      }),
    );
  });

  it.effect("asks everyone in turn in Everyone mode, lead first, each seeing the last", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel({
          replyMode: "everyone",
          leadId: orbit,
          memberIds: [nova, orbit, vega],
        });
        yield* say(channel.id, "Thoughts?");
        yield* settled(channel.id);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [orbit, nova, vega],
        );
        assert.include(fake.runs[1]?.prompt, "Orbit here.");
        assert.include(fake.runs[2]?.prompt, "Nova here.");
        assert.include(fake.runs[2]?.prompt, "Orbit here.");
      }),
    );
  });

  it.effect(
    "leaves a plain message unanswered in Mentions only, and a mention reaches its bot",
    () => {
      const fake = makeFake(reply);
      return withChannels(
        fake,
        Effect.gen(function* () {
          const channel = yield* makeChannel({ replyMode: "mentions" });
          yield* say(channel.id, "Just a note");
          yield* settled(channel.id);
          assert.equal(fake.runs.length, 0);
          yield* say(channel.id, "@Orbit what do you think?");
          yield* settled(channel.id);
          assert.deepEqual(
            fake.runs.map((run) => run.botId),
            [orbit],
          );
          // The note it missed comes along with the question.
          assert.include(fake.runs[0]?.prompt, "Just a note");
        }),
      );
    },
  );

  it.effect("reaches only who a mention names, instead of the lead", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "@Orbit only you");
        yield* settled(channel.id);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [orbit],
        );
      }),
    );
  });

  it.effect("doesn't repeat a bot's own words back to it", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "first");
        yield* settled(channel.id);
        yield* say(channel.id, "second");
        yield* settled(channel.id);
        assert.notInclude(fake.runs[1]?.prompt, "Nova here.");
        assert.notInclude(fake.runs[1]?.prompt, "first");
        assert.include(fake.runs[1]?.prompt, "second");
      }),
    );
  });

  it.effect("gives the full brief on a first turn, and again only when it changes", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* say(channel.id, "one");
        yield* settled(channel.id);
        yield* say(channel.id, "two");
        yield* settled(channel.id);
        yield* channels.update({ id: channel.id, instructions: "Now be funny." });
        yield* say(channel.id, "three");
        yield* settled(channel.id);
        assert.include(fake.runs[0]?.prompt, "<shared_instructions>\nKeep it short.");
        assert.notInclude(fake.runs[1]?.prompt, "shared_instructions");
        assert.include(fake.runs[1]?.prompt, '[Channel "Launch team": you are Nova.');
        assert.include(fake.runs[2]?.prompt, "<shared_instructions>\nNow be funny.");
      }),
    );
  });

  it.effect("sends the brief round again, so it survives an agent trimming its history", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        for (let index = 0; index < 21; index += 1) {
          yield* say(channel.id, `message ${index}`);
          yield* settled(channel.id);
        }
        const withBrief = fake.runs.flatMap((run, index) =>
          run.prompt.includes("How it works") ? [index] : [],
        );
        assert.deepEqual(withBrief, [0, 20]);
      }),
    );
  });

  it.effect("puts what the person says ahead of turns still waiting", () => {
    const fake = makeFake(({ order, botId }) =>
      order === 0 ? { hold: true } : { texts: [`${names[botId]} here.`] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel({
          replyMode: "everyone",
          memberIds: [nova, orbit, vega],
        });
        yield* say(channel.id, "Thoughts?");
        yield* fake.whenRuns(1);
        yield* say(channel.id, "@Vega you first");
        fake.runs[0]?.release?.();
        yield* settled(channel.id);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [nova, vega, orbit],
        );
      }),
    );
  });

  it.effect(
    "finds a message sent again after a dropped connection, rather than posting twice",
    () => {
      const fake = makeFake(reply);
      return withChannels(
        fake,
        Effect.gen(function* () {
          const channel = yield* makeChannel();
          const first = yield* say(channel.id, "Hello", "same-request");
          yield* settled(channel.id);
          const again = yield* say(channel.id, "Hello", "same-request");
          assert.equal(again.id, first.id);
          yield* settled(channel.id);
          assert.equal((yield* transcript(channel.id)).length, 2);
          assert.equal(fake.runs.length, 1);
        }),
      );
    },
  );

  it.effect("refuses an empty message", () => {
    const fake = makeFake(reply);
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        const failure = yield* say(channel.id, "   ").pipe(Effect.flip);
        assert.include(failure.message, "empty");
      }),
    );
  });
});

describe("a bot asking a teammate", () => {
  it.effect("lets the teammate answer, then gives the asker a turn to use it", () => {
    const fake = makeFake(({ botId, order }) => {
      if (order === 0) return { texts: ["@Orbit can you check the numbers?"] };
      if (botId === orbit) return { texts: ["They add up."] };
      return { texts: ["Great, the numbers add up."] };
    });
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Are the numbers right?");
        yield* settled(channel.id);
        assert.deepEqual(yield* transcript(channel.id), [
          { who: "person", text: "Are the numbers right?" },
          { who: "Nova", text: "@Orbit can you check the numbers?" },
          { who: "Orbit", text: "They add up." },
          { who: "Nova", text: "Great, the numbers add up." },
        ]);
        assert.include(fake.runs[1]?.prompt, 'from="Nova" kind="teammate"');
        assert.include(fake.runs[1]?.prompt, "Nova asked for your help above.");
        assert.include(fake.runs[2]?.prompt, "the answer is above");
      }),
    );
  });

  it.effect("doesn't wake the asker when the teammate had nothing to say", () => {
    const fake = makeFake(({ order }) =>
      order === 0 ? { texts: ["@Orbit anything to add?"] } : { texts: ["PASS"] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Status?");
        yield* settled(channel.id);
        assert.deepEqual(yield* transcript(channel.id), [
          { who: "person", text: "Status?" },
          { who: "Nova", text: "@Orbit anything to add?" },
        ]);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [nova, orbit],
        );
      }),
    );
  });

  it.effect("treats talk about a teammate in code or a quote as no request at all", () => {
    const fake = makeFake(() => ({ texts: ["Mention them with `@Orbit`.\n\n> @Orbit said no"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "How do I reach Orbit?");
        yield* settled(channel.id);
        assert.equal(fake.runs.length, 1);
      }),
    );
  });

  it.effect("can't reach a bot outside the channel", () => {
    const fake = makeFake(() => ({ texts: ["@Vega please help"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Help?");
        yield* settled(channel.id);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [nova],
        );
      }),
    );
  });

  it.effect("pauses bots that keep passing it back and forth, and Keep going lets them on", () => {
    const fake = makeFake(({ botId }) => ({
      texts: [botId === nova ? "@Orbit your turn" : "@Nova your turn"],
    }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* say(channel.id, "Discuss");
        const paused = yield* settled(channel.id);
        assert.isTrue(paused?.paused);
        // The person's own request, then the turns the bots started between them.
        assert.equal(fake.runs.length, CHANNEL_HANDOFF_LIMIT + 1);
        const said = yield* transcript(channel.id);
        assert.include(said.at(-1)?.text, "they've paused here");
        assert.equal(said.at(-1)?.who, "app");
        assert.isNotEmpty(paused?.queue);

        yield* channels.keepGoing(channel.id);
        yield* fake.whenRuns(CHANNEL_HANDOFF_LIMIT + 2);
        const again = yield* settled(channel.id);
        assert.isTrue(again?.paused);
        assert.equal(fake.runs.length, 2 * CHANNEL_HANDOFF_LIMIT + 1);
        // The notice was for the person: the bots that carry on read only each other. (A bot that
        // read it after Keep going replied PASS in the owner's test, ending the channel.)
        for (const run of fake.runs.slice(CHANNEL_HANDOFF_LIMIT + 1, CHANNEL_HANDOFF_LIMIT + 3)) {
          assert.notInclude(run.prompt, "paused here");
          assert.include(run.prompt, "your turn");
        }
      }),
    );
  });

  it.effect("drops what was waiting when the person writes during a pause", () => {
    const fake = makeFake(({ botId, order }) =>
      order > CHANNEL_HANDOFF_LIMIT
        ? { texts: ["Understood."] }
        : { texts: [botId === nova ? "@Orbit your turn" : "@Nova your turn"] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Discuss");
        yield* settled(channel.id);
        const before = fake.runs.length;
        yield* say(channel.id, "@Orbit that's enough");
        const after = yield* settled(channel.id);
        assert.isFalse(after?.paused);
        assert.deepEqual(after?.queue, []);
        assert.deepEqual(
          fake.runs.slice(before).map((run) => run.botId),
          [orbit],
        );
      }),
    );
  });

  it.effect("starts counting again from each message the person writes", () => {
    const fake = makeFake(({ botId }) => ({
      texts: [botId === nova ? "@Orbit your turn" : "@Nova your turn"],
    }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "one");
        yield* settled(channel.id);
        assert.equal(fake.runs.length, CHANNEL_HANDOFF_LIMIT + 1);
        yield* say(channel.id, "two");
        yield* fake.whenRuns(CHANNEL_HANDOFF_LIMIT + 2);
        const after = yield* settled(channel.id);
        assert.isTrue(after?.paused);
        assert.equal(fake.runs.length, 2 * (CHANNEL_HANDOFF_LIMIT + 1));
      }),
    );
  });
});

describe("when something goes wrong", () => {
  it.effect("posts a note when a run fails, and whoever is waiting still answers", () => {
    const fake = makeFake(({ botId }) =>
      botId === nova
        ? { status: "failed", error: "The API key was refused." }
        : { texts: ["Orbit here."] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel({ replyMode: "everyone" });
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.deepEqual(yield* transcript(channel.id), [
          { who: "person", text: "Hi" },
          { who: "app", text: "Nova couldn't answer: The API key was refused.", failed: true },
          { who: "Orbit", text: "Orbit here." },
        ]);
        // The failure is in what Orbit is shown, so it can respond to it.
        assert.include(fake.runs[1]?.prompt, "couldn't answer");
      }),
    );
  });

  it.effect("says why when a turn can't start, and whoever is waiting still answers", () => {
    const fake = makeFake(({ botId }) =>
      botId === nova ? { refused: "Its connection is turned off." } : { texts: ["Orbit here."] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel({ replyMode: "everyone" });
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.deepEqual(yield* transcript(channel.id), [
          { who: "person", text: "Hi" },
          { who: "app", text: "Nova couldn't answer: Its connection is turned off.", failed: true },
          { who: "Orbit", text: "Orbit here." },
        ]);
      }),
    );
  });

  it.effect("says when a bot is deleted partway through its turn", () => {
    const fake = makeFake(({ order }) =>
      order === 0 ? { hold: true } : { texts: ["Orbit here."] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const store = yield* UniversalStore.UniversalStore;
        const channel = yield* makeChannel({ replyMode: "everyone" });
        yield* say(channel.id, "Hi");
        yield* fake.whenRuns(1);
        yield* store.removeOwned("bot", nova, null);
        fake.runs[0]!.status = "failed";
        fake.runs[0]?.release?.();
        yield* fake.whenRuns(2);
        yield* settled(channel.id);
        assert.deepEqual((yield* transcript(channel.id)).slice(1), [
          { who: "app", text: "A bot that was working here has been deleted.", failed: true },
          { who: "Orbit", text: "Orbit here." },
        ]);
      }),
    );
  });

  it.effect("sends only the start of a long reply with the list of channels", () => {
    const long = "x".repeat(5_000);
    const fake = makeFake(() => ({ texts: [long] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        const after = yield* settled(channel.id);
        assert.equal(after?.lastMessage?.text.length, 400);
        const { messages } = yield* channels.messages({ id: channel.id });
        assert.equal(messages.at(-1)?.text.length, 5_000);
      }),
    );
  });

  it.effect("keeps what a failed run said before it failed", () => {
    const fake = makeFake(() => ({ status: "failed", texts: ["I started…"], error: "Boom" }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.deepEqual((yield* transcript(channel.id)).slice(1), [
          { who: "Nova", text: "I started…", stopped: true },
          { who: "app", text: "Nova couldn't answer: Boom", failed: true },
        ]);
      }),
    );
  });

  it.effect("says so when a bot has no model, without starting anything", () => {
    const fake = makeFake(() => ({ texts: ["never"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        yield* addBot(`bot-${"d".repeat(32)}`, { modelSelection: null });
        const store = yield* UniversalStore.UniversalStore;
        const quiet = `bot-${"d".repeat(32)}`;
        const record = yield* store.get("bot", quiet);
        assert.isDefined(record);
        const channel = yield* makeChannel({ memberIds: [quiet], leadId: quiet });
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        const said = yield* transcript(channel.id);
        assert.include(said[1]?.text, "has no model yet");
        assert.equal(fake.runs.length, 0);
      }),
    );
  });

  it.effect("says when a bot was cut off with nobody pressing Stop, as when the app closes", () => {
    const fake = makeFake(() => ({ status: "interrupted", texts: ["Half a tho"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.deepEqual((yield* transcript(channel.id)).slice(1), [
          { who: "Nova", text: "Half a tho", stopped: true },
          { who: "app", text: "Nova was interrupted before it finished.", failed: true },
        ]);
      }),
    );
  });

  it.effect("says when a bot finishes without a word, which only a real provider can do", () => {
    const fake = makeFake(() => ({ texts: [] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.include((yield* transcript(channel.id))[1]?.text, "without saying anything");
      }),
    );
  });

  it.effect("keeps a message quiet when it ends in PASS, however it began", () => {
    const fake = makeFake(() => ({ texts: ["Let me look.", "PASS"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.equal((yield* transcript(channel.id)).length, 1);
      }),
    );
  });

  it.effect("joins everything a bot said in a turn, in order", () => {
    const fake = makeFake(() => ({ texts: ["First I looked.", " ", "Then I found it."] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        assert.equal(
          (yield* transcript(channel.id))[1]?.text,
          "First I looked.\n\nThen I found it.",
        );
      }),
    );
  });

  it.effect("only reads what a bot said this turn, not last time", () => {
    const fake = makeFake(({ order }) => ({ texts: [`Reply ${order}`] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "one");
        yield* settled(channel.id);
        yield* say(channel.id, "two");
        yield* settled(channel.id);
        const said = yield* transcript(channel.id);
        assert.equal(said.at(-1)?.text, "Reply 1");
      }),
    );
  });

  it.effect("reads all of a turn the app continued after a restart", () => {
    const fake = makeFake(({ order }) =>
      order === 0 ? { texts: ["Before."] } : { texts: ["Part one."], continued: ["Part two."] },
    );
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channel = yield* makeChannel();
        yield* say(channel.id, "one");
        yield* settled(channel.id);
        yield* say(channel.id, "two");
        yield* settled(channel.id);
        const said = yield* transcript(channel.id);
        assert.deepEqual(said.at(-1), { who: "Nova", text: "Part one.\n\nPart two." });
      }),
    );
  });
});

describe("Stop", () => {
  it.effect("ends the turn and clears who was waiting, keeping what was said", () => {
    const fake = makeFake(({ order }) => (order === 0 ? { hold: true } : { texts: ["Too late"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel({ replyMode: "everyone" });
        yield* say(channel.id, "Go");
        yield* fake.whenRuns(1);
        const running = yield* channels.list();
        assert.equal(running.channels[0]?.active?.botId, nova);
        assert.deepEqual(running.channels[0]?.queue, [orbit]);
        fake.runs[0]!.texts = ["So far I"];
        yield* channels.stop(channel.id);
        const after = yield* settled(channel.id);
        assert.deepEqual(fake.interrupted, [channelThreadId(channel.id, nova)]);
        assert.equal(fake.runs.length, 1);
        assert.deepEqual(after?.queue, []);
        // Stopped by the person, so no note saying it was interrupted.
        assert.deepEqual(yield* transcript(channel.id), [
          { who: "person", text: "Go" },
          { who: "Nova", text: "So far I", stopped: true },
        ]);
      }),
    );
  });

  it.effect("doesn't act on a mention in a reply that was stopped", () => {
    const fake = makeFake(({ order }) => (order === 0 ? { hold: true } : { texts: ["No"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* say(channel.id, "Go");
        yield* fake.whenRuns(1);
        fake.runs[0]!.texts = ["@Orbit take over"];
        yield* channels.stop(channel.id);
        yield* settled(channel.id);
        assert.equal(fake.runs.length, 1);
      }),
    );
  });

  it.effect("sends nothing for a turn stopped while it was getting ready", () => {
    const fake = makeFake(() => ({ texts: ["Too late"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        const held = fake.gate("bootstrap");
        yield* say(channel.id, "Go");
        yield* held.reached;
        yield* channels.stop(channel.id);
        held.release();
        const after = yield* settled(channel.id);
        assert.equal(fake.runs.length, 0);
        assert.isNull(after?.active);
        assert.deepEqual(yield* transcript(channel.id), [{ who: "person", text: "Go" }]);
      }),
    );
  });

  it.effect("does nothing harmful with nothing running", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* channels.stop(channel.id);
        assert.deepEqual(fake.interrupted, []);
      }),
    );
  });
});

describe("after a restart", () => {
  const insertChannel = (id: string, data: Record<string, unknown>) =>
    Effect.flatMap(SqlClient.SqlClient, (sql) => {
      const json = JSON.stringify({
        memberIds: [nova, orbit],
        leadId: nova,
        replyMode: "lead",
        instructions: "",
        notificationsEnabled: true,
        nextSeq: 2,
        turnCounter: 1,
        queue: [],
        active: null,
        handoffs: 0,
        paused: false,
        seen: {},
        ...data,
      });
      return sql`
        INSERT INTO universal_channels(id, name, data_json, created_at, updated_at)
        VALUES (${id}, 'Launch team', ${json}, 1, 1)
      `;
    });
  const insertMessage = (id: string, text: string) =>
    Effect.flatMap(SqlClient.SqlClient, (sql) => {
      const json = JSON.stringify({ author: { type: "person" }, text });
      return sql`
        INSERT INTO universal_channel_messages(channel_id, seq, data_json, created_at)
        VALUES (${id}, 1, ${json}, 1)
      `;
    });
  const saved = (overrides: Record<string, unknown>) =>
    Effect.gen(function* () {
      const id = `channel-${"e".repeat(32)}`;
      yield* insertChannel(id, overrides);
      yield* insertMessage(id, "Before the restart");
      return id;
    });

  const beforeStart = <A, E, E2>(
    fake: ReturnType<typeof makeFake>,
    prepare: Effect.Effect<string, E, UniversalStore.UniversalStore | SqlClient.SqlClient>,
    effect: (
      id: string,
    ) => Effect.Effect<A, E2, UniversalChannels.UniversalChannels | SqlClient.SqlClient>,
  ) =>
    Effect.gen(function* () {
      yield* addBot(nova);
      yield* addBot(orbit);
      const id = yield* prepare;
      return yield* effect(id).pipe(Effect.provide(fake.channelsLayer));
    }).pipe(Effect.provide(base));

  it.effect("takes the turns that were waiting", () => {
    const fake = makeFake(({ botId }) => ({ texts: [`${names[botId]} back.`] }));
    return beforeStart(fake, saved({ queue: [{ botId: orbit, reason: "person" }] }), (id) =>
      Effect.gen(function* () {
        yield* fake.whenRuns(1);
        yield* settled(id);
        assert.equal(fake.runs[0]?.botId, orbit);
        assert.include(fake.runs[0]?.prompt, "Before the restart");
      }),
    );
  });

  it.effect("sends exactly what it was about to send, if the turn hadn't started", () => {
    const fake = makeFake(() => ({ texts: ["Sent."] }));
    const active = {
      botId: nova,
      reason: "person",
      threadId: channelThreadId(`channel-${"e".repeat(32)}`, nova),
      turn: 1,
      prompt: "The saved prompt",
      runId: null,
      startedAt: 1,
      stopping: false,
    };
    return beforeStart(fake, saved({ active }), (id) =>
      Effect.gen(function* () {
        yield* fake.whenRuns(1);
        yield* settled(id);
        assert.equal(fake.runs[0]?.prompt, "The saved prompt");
      }),
    );
  });

  it.effect("sends nothing for a turn that was stopped before the app closed", () => {
    const fake = makeFake(() => ({ texts: ["Sent."] }));
    const active = {
      botId: nova,
      reason: "person",
      threadId: channelThreadId(`channel-${"e".repeat(32)}`, nova),
      turn: 1,
      prompt: "The saved prompt",
      runId: null,
      startedAt: 1,
      stopping: true,
    };
    return beforeStart(fake, saved({ active }), (id) =>
      Effect.gen(function* () {
        const after = yield* settled(id);
        assert.isNull(after?.active);
        assert.equal(fake.runs.length, 0);
        // In case it had gone out just before the app closed.
        assert.deepEqual(fake.interrupted, [active.threadId]);
      }),
    );
  });

  it.effect("leaves out a channel that can't be read, and lists the rest", () => {
    const fake = makeFake(() => ({ texts: ["Fine"] }));
    const broken = `channel-${"d".repeat(32)}`;
    return beforeStart(
      fake,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO universal_channels(id, name, data_json, created_at, updated_at)
          VALUES (${broken}, 'Broken', 'not json', 1, 1)
        `;
        return yield* saved({ queue: [{ botId: nova, reason: "person" }] });
      }),
      (id) =>
        Effect.gen(function* () {
          const channels = yield* UniversalChannels.UniversalChannels;
          yield* settled(id);
          const { channels: all } = yield* channels.list();
          assert.deepEqual(
            all.map((channel) => channel.id),
            [id],
          );
          assert.equal(fake.runs.length, 1);
        }),
    );
  });

  it.effect("picks up a channel with bots waiting and nothing running, on the next tick", () => {
    const fake = makeFake(() => ({ texts: ["Picked up."] }));
    const late = `channel-${"d".repeat(32)}`;
    return beforeStart(fake, saved({}), () =>
      Effect.gen(function* () {
        // Saved behind the service's back, as if a kick had been missed.
        yield* insertChannel(late, { queue: [{ botId: nova, reason: "person" }] }).pipe(
          Effect.andThen(insertMessage(late, "Anyone?")),
        );
        yield* TestClock.adjust("5 seconds");
        yield* fake.whenRuns(1);
        yield* settled(late);
        assert.equal(fake.runs[0]?.threadId, channelThreadId(late, nova));
      }),
    );
  });

  it.effect("leaves a paused channel paused", () => {
    const fake = makeFake(() => ({ texts: ["Fine"] }));
    const other = `channel-${"d".repeat(32)}`;
    return beforeStart(
      fake,
      Effect.gen(function* () {
        const id = yield* saved({
          paused: true,
          queue: [{ botId: orbit, reason: "asked", byBotId: nova }],
        });
        // Picked up at the same moment, which is how this test knows the paused one was passed over.
        yield* insertChannel(other, { queue: [{ botId: nova, reason: "person" }] });
        yield* insertMessage(other, "Hello");
        return id;
      }),
      () =>
        Effect.gen(function* () {
          yield* fake.whenRuns(1);
          yield* settled(other);
          assert.deepEqual(
            fake.runs.map((run) => run.threadId),
            [channelThreadId(other, nova)],
          );
        }),
    );
  });
});

describe("when a runner fails", () => {
  /** Takes the number the bot's reply needs, so posting it fails until that's undone. */
  const blockReply = (channelId: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const json = JSON.stringify({ author: { type: "app" }, text: "In the way" });
      yield* sql`
        INSERT INTO universal_channel_messages(channel_id, seq, data_json, created_at)
        VALUES (${channelId}, 2, ${json}, 1)
      `;
      return sql`DELETE FROM universal_channel_messages WHERE channel_id = ${channelId} AND seq = 2`;
    });

  const failedRunner = (fake: ReturnType<typeof makeFake>) =>
    Effect.gen(function* () {
      const channels = yield* UniversalChannels.UniversalChannels;
      const channel = yield* makeChannel();
      yield* say(channel.id, "Go");
      yield* fake.whenRuns(1);
      const unblock = yield* blockReply(channel.id);
      fake.runs[0]!.texts = ["Done."];
      fake.runs[0]!.status = "completed";
      fake.runs[0]!.release?.();
      yield* flush;
      const stuck = yield* channels.list();
      assert.equal(stuck.channels[0]?.active?.botId, nova);
      yield* unblock;
      return channel.id;
    });

  it.effect("is tried again after a pause, and the reply still arrives", () => {
    const fake = makeFake(() => ({ hold: true }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const id = yield* failedRunner(fake);
        yield* TestClock.adjust("10 seconds");
        yield* flush;
        assert.equal((yield* channels.list()).channels[0]?.active?.botId, nova);
        yield* TestClock.adjust("30 seconds");
        const after = yield* settled(id);
        assert.isNull(after?.active);
        assert.deepEqual(yield* transcript(id), [
          { who: "person", text: "Go" },
          { who: "Nova", text: "Done." },
        ]);
        assert.equal(fake.runs.length, 1);
      }),
    );
  });

  it.effect("still lets Stop clear the turn", () => {
    const fake = makeFake(() => ({ hold: true }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const id = yield* failedRunner(fake);
        yield* channels.stop(id);
        const after = yield* settled(id);
        assert.isNull(after?.active);
      }),
    );
  });
});

describe("changing a channel", () => {
  it.effect("takes someone removed out of the line, so they don't answer", () => {
    const fake = makeFake(({ order }) => (order === 0 ? { hold: true } : { texts: ["Hi"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel({
          replyMode: "everyone",
          memberIds: [nova, orbit, vega],
        });
        yield* say(channel.id, "Go");
        yield* fake.whenRuns(1);
        const updated = yield* channels.update({ id: channel.id, memberIds: [nova, vega] });
        assert.deepEqual(updated.queue, [vega]);
        fake.runs[0]?.release?.();
        yield* settled(channel.id);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [nova, vega],
        );
      }),
    );
  });

  it.effect("treats a deleted bot as gone, with the lead falling to whoever is next", () => {
    const fake = makeFake(() => ({ texts: ["Orbit here."] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const store = yield* UniversalStore.UniversalStore;
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* store.removeOwned("bot", nova, null);
        const { channels: all } = yield* channels.list();
        assert.deepEqual(all[0]?.memberIds, [orbit]);
        assert.equal(all[0]?.leadId, orbit);
        yield* say(channel.id, "Anyone?");
        yield* settled(channel.id);
        assert.deepEqual(
          fake.runs.map((run) => run.botId),
          [orbit],
        );
      }),
    );
  });

  it.effect("renames the working threads along with the channel", () => {
    const fake = makeFake(() => ({ texts: ["Hi"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hello");
        yield* settled(channel.id);
        yield* channels.update({ id: channel.id, name: "Same name kept", instructions: "New" });
        const renames = fake.created.filter(
          (command) => command["type"] === "thread.metadata.update",
        );
        assert.deepEqual(
          renames.map((command) => [command["threadId"], command["title"]]),
          [[channelThreadId(channel.id, nova), "Same name kept"]],
        );
        yield* channels.update({ id: channel.id, name: "Same name kept" });
        assert.equal(
          fake.created.filter((command) => command["type"] === "thread.metadata.update").length,
          1,
        );
      }),
    );
  });

  it.effect("won't leave a channel with nobody in it", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        const failure = yield* channels
          .update({ id: channel.id, memberIds: [`bot-${"f".repeat(32)}`] })
          .pipe(Effect.flip);
        assert.include(failure.message, "at least one bot");
        const saved = yield* channels.update({
          id: channel.id,
          name: "Renamed",
          replyMode: "mentions",
          notificationsEnabled: false,
        });
        assert.equal(saved.name, "Renamed");
        assert.equal(saved.replyMode, "mentions");
        assert.isFalse(saved.notificationsEnabled);
      }),
    );
  });

  it.effect("removes the conversation and working threads, and leaves the bots", () => {
    const fake = makeFake(({ botId }) => ({ texts: [`${names[botId]} here.`] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const store = yield* UniversalStore.UniversalStore;
        const sql = yield* SqlClient.SqlClient;
        const other = yield* makeChannel({ requestId: "other", name: "Other" });
        yield* say(other.id, "Keep this");
        yield* settled(other.id);
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* settled(channel.id);
        yield* channels.remove(channel.id);
        assert.equal(
          (yield* channels.messages({ id: channel.id }).pipe(Effect.flip)).category,
          "not-found",
        );
        const left = yield* sql<{ readonly channelId: string }>`
          SELECT DISTINCT channel_id AS "channelId" FROM universal_channel_messages
        `;
        assert.deepEqual(
          left.map((row) => row.channelId),
          [other.id],
        );
        assert.sameMembers(fake.removed, [
          channelThreadId(channel.id, nova),
          channelThreadId(channel.id, orbit),
        ]);
        assert.isDefined(yield* store.get("bot", nova));
        assert.equal((yield* transcript(other.id)).length, 2);
      }),
    );
  });

  it.effect("stops a bot that's working when its channel is deleted, and posts nothing", () => {
    const fake = makeFake(() => ({ hold: true }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const sql = yield* SqlClient.SqlClient;
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hi");
        yield* fake.whenRuns(1);
        yield* channels.remove(channel.id);
        assert.include(fake.interrupted, channelThreadId(channel.id, nova));
        yield* flush;
        assert.deepEqual(yield* sql`SELECT seq FROM universal_channel_messages`, []);
      }),
    );
  });

  it.effect("sends nothing when the channel is deleted while a turn gets ready", () => {
    const fake = makeFake(() => ({ texts: ["Too late"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        const held = fake.gate("bootstrap");
        yield* say(channel.id, "Hi");
        yield* held.reached;
        yield* channels.remove(channel.id);
        held.release();
        yield* flush;
        assert.equal(fake.runs.length, 0);
        assert.isFalse(fake.created.some((command) => command["type"] === "thread.create"));
      }),
    );
  });

  it.effect("takes away a working thread made after its channel was deleted", () => {
    const fake = makeFake(() => ({ hold: true }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        const thread = channelThreadId(channel.id, nova);
        // Past the last look before sending, but the thread isn't made yet.
        const held = fake.gate("shell");
        yield* say(channel.id, "Hi");
        yield* held.reached;
        yield* channels.remove(channel.id);
        const removedBefore = fake.removed.filter((id) => id === thread).length;
        held.release();
        yield* fake.whenRuns(1);
        yield* flush;
        assert.isTrue(fake.created.some((command) => command["type"] === "thread.create"));
        assert.include(fake.interrupted, thread);
        assert.isAbove(fake.removed.filter((id) => id === thread).length, removedBefore);
      }),
    );
  });
});

describe("keeping out of saved records", () => {
  it.effect("leaves Settings' list of saved records alone, whatever a build can read", () => {
    const fake = makeFake(() => ({ texts: ["Hi"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const store = yield* UniversalStore.UniversalStore;
        const channel = yield* makeChannel();
        yield* say(channel.id, "Hello");
        yield* settled(channel.id);
        const kinds = new Set((yield* store.list({ limit: 200 })).map((record) => record.kind));
        assert.deepEqual([...kinds], ["bot"]);
      }),
    );
  });
});

describe("reading a channel", () => {
  it.effect("reads a long conversation a page at a time, oldest first", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel({ replyMode: "mentions" });
        for (let index = 1; index <= 5; index += 1) {
          yield* say(channel.id, `message ${index}`);
        }
        const newest = yield* channels.messages({ id: channel.id, limit: 2 });
        assert.isTrue(newest.hasMore);
        assert.deepEqual(
          newest.messages.map((message) => message.text),
          ["message 4", "message 5"],
        );
        const older = yield* channels.messages({
          id: channel.id,
          limit: 10,
          beforeSeq: newest.messages[0]!.seq,
        });
        assert.isFalse(older.hasMore);
        assert.deepEqual(
          older.messages.map((message) => message.text),
          ["message 1", "message 2", "message 3"],
        );
      }),
    );
  });

  it.effect("keeps channels' conversations apart", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const first = yield* makeChannel({ replyMode: "mentions" });
        const second = yield* makeChannel({ requestId: "second", replyMode: "mentions" });
        yield* say(first.id, "For the first");
        yield* say(second.id, "For the second");
        assert.deepEqual(
          (yield* transcript(first.id)).map((message) => message.text),
          ["For the first"],
        );
      }),
    );
  });

  it.effect("won't read a channel id the server couldn't have made", () => {
    const fake = makeFake(() => ({}));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const failure = yield* channels.messages({ id: "../secret" }).pipe(Effect.flip);
        assert.equal(failure.category, "not-found");
      }),
    );
  });

  it.effect("tells anyone listening when a channel changes", () => {
    const fake = makeFake(() => ({ texts: ["Hi"] }));
    return withChannels(
      fake,
      Effect.gen(function* () {
        const channels = yield* UniversalChannels.UniversalChannels;
        const channel = yield* makeChannel();
        const heard = yield* channels.subscribe().pipe(
          Stream.filter((result) => result.channels[0]?.lastMessage?.text === "Hi"),
          Stream.runHead,
          Effect.forkScoped,
        );
        yield* say(channel.id, "Hello");
        const result = yield* Fiber.join(heard);
        assert.isTrue(Option.isSome(result));
      }).pipe(Effect.scoped),
    );
  });
});

it("gives a working thread an id that says which channel and bot it serves", () => {
  const id = channelThreadId(`channel-${"e".repeat(32)}`, nova);
  assert.isTrue(isChannelThreadId(ThreadId.make(id)));
});
