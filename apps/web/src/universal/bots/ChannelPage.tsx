import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type {
  EnvironmentId,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ThreadId,
  UniversalChannel,
  UniversalChannelMessage,
} from "@t3tools/contracts";
import { CircleAlertIcon, ShieldIcon, SettingsIcon, SquareIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { resolveSidebarThreadStatus } from "../../components/Sidebar.logic";
import { ComposerPendingApprovalActions } from "../../components/chat/ComposerPendingApprovalActions";
import { workEntryDisplayLabel } from "../../components/chat/MessagesTimeline.logic";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import {
  derivePendingApprovals,
  derivePendingUserInputs,
  deriveTimelineEntriesFromVisibleTurnItems,
} from "../../session-logic";
import {
  resolveThreadDetailRef,
  useQuietThreadShell,
  useThreadProjection,
  useThreadShell,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThemeBackdrop } from "../ThemeBackdrop";
import { universalChannelContinue, universalChannelMessages, universalChannelStop } from "../state";
import { BotAvatar } from "./BotAvatar";
import { DEFAULT_BOT_AVATAR, type Bot } from "./botModel";
import { ChannelAvatars } from "./ChannelAvatars";
import { ChannelAppRequests } from "./AppRequestCards";
import { ChannelComposer } from "./ChannelComposer";
import { ChannelDialog } from "./ChannelDialog";
import {
  asChannelMembers,
  channelMembers,
  channelStatusLine,
  mergeChannelMessages,
  messageParts,
} from "./channelModel";
import { failureMessage } from "./failureMessage";
import { useBots } from "./useBots";
import { useChannels } from "./useChannels";

const PAGE = 100;
/** Near enough to the end that new messages should keep the view there. */
const PINNED_WITHIN_PX = 80;
const SHOWN_STEPS = 4;

const timeWords = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function PersonMessage({
  message,
  members,
}: {
  message: UniversalChannelMessage;
  members: ReadonlyArray<Bot>;
}) {
  const parts = messageParts(message.text, asChannelMembers(members));
  return (
    <article aria-label="Your message" className="flex justify-end">
      <div className="max-w-[80%] rounded-2xl bg-accent px-3.5 py-2 text-sm wrap-anywhere whitespace-pre-wrap text-accent-foreground">
        {parts.map((part) =>
          part.mention ? (
            <span key={part.start} className="font-semibold text-primary">
              {part.text}
            </span>
          ) : (
            <span key={part.start}>{part.text}</span>
          ),
        )}
      </div>
    </article>
  );
}

function BotMessage({
  environmentId,
  message,
  name,
  bot,
}: {
  environmentId: EnvironmentId;
  message: UniversalChannelMessage;
  name: string;
  bot: Bot | undefined;
}) {
  return (
    <article aria-label={`Message from ${name}`} className="group/message flex gap-2.5">
      <BotAvatar avatar={bot?.avatar ?? DEFAULT_BOT_AVATAR} size={32} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          <span className="text-sm font-semibold text-foreground">{name}</span>
          <span>{timeWords(message.createdAt)}</span>
          {message.stopped ? <span>Stopped</span> : null}
          {message.threadId ? (
            <Link
              to="/$environmentId/$threadId"
              params={{ environmentId, threadId: message.threadId }}
              className="underline-offset-2 opacity-0 group-hover/message:opacity-100 hover:underline focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring"
            >
              How {name} worked
            </Link>
          ) : null}
        </div>
        <ChatMarkdown text={message.text} cwd={undefined} lineBreaks />
      </div>
    </article>
  );
}

function AppNote({ message }: { message: UniversalChannelMessage }) {
  return (
    <p
      role={message.failed ? "alert" : "status"}
      className={cn(
        "mx-auto flex max-w-[90%] items-start gap-1.5 text-center text-xs text-muted-foreground",
        message.failed && "text-warning",
      )}
    >
      {message.failed ? <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden /> : null}
      <span>{message.text}</span>
    </p>
  );
}

function PendingApprovalCard({
  environmentId,
  threadId,
  name,
  approval,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  name: string;
  approval: ReturnType<typeof derivePendingApprovals>[number];
}) {
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [problem, setProblem] = useState("");
  const onRespond = async (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => {
    setResponding(true);
    setProblem("");
    const result = await respond({
      environmentId,
      input: { threadId, requestId, decision },
    });
    setResponding(false);
    if (result._tag === "Failure") setProblem("That answer couldn't be sent. Try again.");
    return result;
  };
  return (
    <section
      aria-label={`${name} needs your approval`}
      className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm"
    >
      <p className="mb-2 flex items-center gap-1.5 font-medium">
        <ShieldIcon className="size-4 shrink-0 text-warning" aria-hidden />
        {name} needs your approval
      </p>
      <pre className="mb-2 max-h-40 overflow-auto rounded-md bg-background/60 p-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
        {approval.detail || approval.requestKind}
      </pre>
      {approval.reason ? (
        <p className="mb-2 text-xs text-muted-foreground">{approval.reason}</p>
      ) : null}
      {approval.responseCapability === "live" ? (
        <div className="flex flex-wrap items-center gap-2">
          <ComposerPendingApprovalActions
            requestId={approval.requestId}
            isResponding={responding}
            canRespond
            options={approval.options}
            onRespondToApproval={onRespond}
          />
        </div>
      ) : (
        <p className="text-xs text-warning">
          {name}'s connection has gone, so this can't be answered. Press Stop and try again.
        </p>
      )}
      {problem ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

/** The turn in progress: words as they arrive, what the bot is doing, and anything it needs. */
function LiveTurn({
  environmentId,
  threadId,
  promptId,
  bot,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  promptId: string;
  bot: Bot | undefined;
}) {
  // A bot's first turn in a channel is also what makes its thread, so this waits until there is one.
  const threadRef = scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(threadRef);
  const ref = resolveThreadDetailRef(threadRef, {
    shellExists: shell !== null,
    waitForShell: true,
  });
  const thread = useThreadProjection(ref);
  const items = useThreadVisibleTurnItems(ref);
  const name = bot?.name ?? "A bot";
  // From this turn's own message, so the last turn's words can't show while this one is starting.
  const prompt = items.findLastIndex(
    (row) => row.item.type === "user_message" && row.item.messageId === promptId,
  );
  const entries = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: prompt === -1 ? [] : items.slice(prompt + 1),
    optimisticMessages: [],
  });
  const text = entries
    .flatMap((entry) =>
      entry.kind === "message" && entry.message.role === "assistant" ? [entry.message.text] : [],
    )
    .filter((part) => part.trim() !== "")
    .join("\n\n");
  // A request for approval or an answer has its own card below, rather than a line here.
  const steps = entries.flatMap((entry) =>
    entry.kind === "work" &&
    entry.entry.tone !== "thinking" &&
    entry.entry.itemType !== "approval_request" &&
    entry.entry.itemType !== "user_input_request"
      ? [{ id: entry.id, label: workEntryDisplayLabel(entry.entry, undefined) }]
      : [],
  );
  const pending = thread ? derivePendingThreadRequests(thread.projection) : null;
  const approvals = pending ? derivePendingApprovals(pending.approvals) : [];
  const questions = pending ? derivePendingUserInputs(pending.userInputs) : [];
  const liveExpression =
    approvals.length > 0 || questions.length > 0 ? "waiting" : text ? "working" : "thinking";
  return (
    <article aria-label={`${name} is working`} className="flex gap-2.5">
      <BotAvatar
        avatar={bot?.avatar ?? DEFAULT_BOT_AVATAR}
        size={32}
        expression={liveExpression}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="text-sm font-semibold text-foreground">{name}</span>
          <span
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
            role="img"
            aria-label="Working"
          />
          <Link
            to="/$environmentId/$threadId"
            params={{ environmentId, threadId }}
            className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            How {name} is working
          </Link>
        </div>
        {text ? <ChatMarkdown text={text} cwd={undefined} lineBreaks isStreaming /> : null}
        {steps.length > 0 ? (
          <ul aria-label="What it's doing" className="space-y-0.5 text-xs text-muted-foreground">
            {steps.slice(-SHOWN_STEPS).map((step) => (
              <li key={step.id} className="truncate">
                {step.label}
              </li>
            ))}
          </ul>
        ) : null}
        {approvals.map((approval) => (
          <PendingApprovalCard
            key={approval.requestId}
            environmentId={environmentId}
            threadId={threadId}
            name={name}
            approval={approval}
          />
        ))}
        {questions.length > 0 ? (
          <section
            aria-label={`${name} needs an answer`}
            className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm"
          >
            <p className="mb-2 font-medium">{name} needs an answer</p>
            <Button
              size="sm"
              variant="outline"
              render={<Link to="/$environmentId/$threadId" params={{ environmentId, threadId }} />}
            >
              Answer {name}
            </Button>
          </section>
        ) : null}
      </div>
    </article>
  );
}

function StatusLine({
  environmentId,
  channel,
  bots,
}: {
  environmentId: EnvironmentId;
  channel: UniversalChannel;
  bots: ReadonlyArray<Bot>;
}) {
  const stop = useAtomCommand(universalChannelStop, { reportFailure: false });
  const keepGoing = useAtomCommand(universalChannelContinue, { reportFailure: false });
  const [problem, setProblem] = useState("");
  const working = useThreadShell(
    channel.active ? scopeThreadRef(environmentId, channel.active.threadId) : null,
  );
  const status = working ? resolveSidebarThreadStatus(working) : null;
  const line = channelStatusLine(
    channel,
    bots,
    status === "approval" ? "approval" : status === "input" ? "answer" : null,
  );
  if (line === null && !problem) return null;
  return (
    <div className="mb-2 flex min-h-6 flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span role="status" className="min-w-0 truncate">
        {line}
      </span>
      <span className="ml-auto flex items-center gap-2">
        {channel.paused ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              void keepGoing({ environmentId, input: { id: channel.id } }).then((result) => {
                setProblem(
                  result._tag === "Failure"
                    ? failureMessage(result.cause, "This channel couldn't carry on.")
                    : "",
                );
              })
            }
          >
            Keep going
          </Button>
        ) : null}
        {line !== null ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              void stop({ environmentId, input: { id: channel.id } }).then((result) => {
                setProblem(
                  result._tag === "Failure"
                    ? failureMessage(result.cause, "This channel couldn't be stopped.")
                    : "",
                );
              })
            }
          >
            <SquareIcon aria-hidden />
            Stop
          </Button>
        ) : null}
      </span>
      {problem ? (
        <p role="alert" className="w-full text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function EmptyChannel({
  channel,
  members,
}: {
  channel: UniversalChannel;
  members: ReadonlyArray<Bot>;
}) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
      <ChannelAvatars members={members} size={88} />
      <h1 data-universal-heading className="text-3xl font-semibold tracking-tight">
        {channel.name}
      </h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {members.length === 0
          ? "Nobody is here yet. Add a bot in this channel's settings."
          : `${members.map((bot) => bot.name).join(", ")} ${members.length === 1 ? "is" : "are"} here. Bots answer one at a time, and each can see what the others said.`}
      </p>
    </div>
  );
}

function ChannelConversation({
  environmentId,
  channel,
  bots,
}: {
  environmentId: EnvironmentId;
  channel: UniversalChannel;
  bots: ReadonlyArray<Bot>;
}) {
  const members = channelMembers(channel, bots);
  const read = useAtomCommand(universalChannelMessages, { reportFailure: false });
  const [messages, setMessages] = useState<ReadonlyArray<UniversalChannelMessage>>([]);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const scroller = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const lastScrollTop = useRef(0);
  const keepPositionFrom = useRef<number | null>(null);
  const firstRead = useRef(true);

  // Up to the message the live list says is newest, which is what tells this to read again.
  const readNewest = useEffectEvent((lastSeq: number) =>
    read({
      environmentId,
      input: { id: channel.id, limit: PAGE, beforeSeq: lastSeq + 1 },
    }).then((result) => {
      setLoading(false);
      if (result._tag === "Failure") {
        setProblem(failureMessage(result.cause, "This conversation couldn't be read."));
        return;
      }
      setProblem("");
      setMessages((known) => mergeChannelMessages(known, result.value.messages));
      if (firstRead.current) {
        firstRead.current = false;
        setHasEarlier(result.value.hasMore);
      }
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the live list says a new message exists, and its text is read from the server.
  useEffect(() => {
    void readNewest(channel.lastSeq);
  }, [channel.lastSeq]);

  const readEarlier = async () => {
    const first = messages[0];
    if (!first || !scroller.current) return;
    keepPositionFrom.current = scroller.current.scrollHeight;
    const result = await read({
      environmentId,
      input: { id: channel.id, limit: PAGE, beforeSeq: first.seq },
    });
    if (result._tag === "Failure") {
      keepPositionFrom.current = null;
      setProblem(failureMessage(result.cause, "Earlier messages couldn't be read."));
      return;
    }
    setMessages((known) => mergeChannelMessages(known, result.value.messages));
    setHasEarlier(result.value.hasMore);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the view where it was once earlier messages have rendered above it.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (keepPositionFrom.current === null || !element) return;
    element.scrollTop += element.scrollHeight - keepPositionFrom.current;
    keepPositionFrom.current = null;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the end of the conversation as it grows, including a reply still streaming, unless the person scrolled up.
  useEffect(() => {
    const element = scroller.current;
    const inner = content.current;
    if (!element || !inner) return;
    const follow = () => {
      if (pinned.current && keepPositionFrom.current === null) {
        element.scrollTop = element.scrollHeight;
      }
    };
    follow();
    return observeResize(inner, follow);
  }, []);

  const nameOf = (message: UniversalChannelMessage): string =>
    message.author.type === "bot"
      ? (bots.find((bot) => message.author.type === "bot" && bot.id === message.author.botId)
          ?.name ?? message.author.name)
      : "";

  const activeBot = channel.active
    ? bots.find((bot) => bot.id === channel.active?.botId)
    : undefined;

  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="relative z-10 border-b border-border">
        <ChannelAvatars members={members} size={26} />
        <h1 className="min-w-0 truncate text-sm font-medium">{channel.name}</h1>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          {members.length} {members.length === 1 ? "bot" : "bots"}
        </span>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="ml-auto"
          aria-label="Channel settings"
          onClick={() => setSettingsOpen(true)}
        >
          <SettingsIcon aria-hidden />
        </Button>
      </WorkspacePageHeader>
      <div
        ref={scroller}
        className="relative z-[1] min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both"
        onScroll={(event) => {
          const element = event.currentTarget;
          // Only moving up lets go of the end. More text can land before this event arrives, which
          // would make following the end look like someone having scrolled away from it.
          if (element.scrollHeight - element.scrollTop - element.clientHeight < PINNED_WITHIN_PX) {
            pinned.current = true;
          } else if (element.scrollTop < lastScrollTop.current) {
            pinned.current = false;
          }
          lastScrollTop.current = element.scrollTop;
        }}
      >
        <div ref={content}>
          <main
            aria-label={channel.name}
            className="mx-auto w-full max-w-3xl space-y-4 px-5 pt-6 pb-3 sm:px-10"
          >
            {hasEarlier ? (
              <div className="text-center">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void readEarlier()}
                >
                  Earlier messages
                </Button>
              </div>
            ) : null}
            {!loading && messages.length === 0 && channel.active === null ? (
              <EmptyChannel channel={channel} members={members} />
            ) : null}
            {messages.map((message) =>
              message.author.type === "person" ? (
                <PersonMessage key={message.id} message={message} members={members} />
              ) : message.author.type === "bot" ? (
                <BotMessage
                  key={message.id}
                  environmentId={environmentId}
                  message={message}
                  name={nameOf(message)}
                  bot={bots.find(
                    (bot) => message.author.type === "bot" && bot.id === message.author.botId,
                  )}
                />
              ) : (
                <AppNote key={message.id} message={message} />
              ),
            )}
            {channel.active ? (
              <LiveTurn
                key={channel.active.promptId}
                environmentId={environmentId}
                threadId={channel.active.threadId}
                promptId={channel.active.promptId}
                bot={activeBot}
              />
            ) : null}
            {problem ? (
              <p role="alert" className="text-center text-sm text-destructive">
                {problem}
              </p>
            ) : null}
          </main>
        </div>
      </div>
      <footer className="relative z-[1] mx-auto w-full max-w-3xl shrink-0 px-5 pb-4 sm:px-10">
        <ChannelAppRequests environmentId={environmentId} channelId={channel.id} />
        <StatusLine environmentId={environmentId} channel={channel} bots={bots} />
        <ChannelComposer
          environmentId={environmentId}
          channel={channel}
          members={members}
          allBots={bots}
          onSent={(message) => {
            pinned.current = true;
            setMessages((known) => mergeChannelMessages(known, [message]));
          }}
        />
      </footer>
      {settingsOpen ? (
        <ChannelDialog
          environmentId={environmentId}
          channel={channel}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </>
  );
}

function ChannelPageBody({
  environmentId,
  channelId,
}: {
  environmentId: EnvironmentId;
  channelId: string;
}) {
  const { channels, loaded, failed } = useChannels(environmentId);
  const { bots } = useBots(environmentId);
  const navigate = useNavigate();
  const check = useAtomCommand(universalChannelMessages, { reportFailure: false });
  const channel = channels.find((candidate) => candidate.id === channelId);
  const missing = loaded && !channel;
  const askServer = useEffectEvent(() =>
    check({ environmentId, input: { id: channelId, limit: 1 } }),
  );
  // A channel just made can be missing until the list catches up, so the server says whether this
  // one is really gone before the page leaves.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a deleted channel's address leads back to the list.
  useEffect(() => {
    if (!missing) return;
    let stillMissing = true;
    void askServer().then((result) => {
      if (stillMissing && result._tag === "Failure") void navigate({ to: "/bots", replace: true });
    });
    return () => {
      stillMissing = false;
    };
  }, [missing, navigate]);
  if (!channel) {
    return (
      <p role="status">
        {failed ? "Your channels couldn't be loaded. Try again in a moment." : "Loading…"}
      </p>
    );
  }
  return (
    <ChannelConversation
      key={channel.id}
      environmentId={environmentId}
      channel={channel}
      bots={bots}
    />
  );
}

export function ChannelPage() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const channelId = useParams({ strict: false, select: (params) => params.channelId });
  return (
    <SidebarInset
      data-uki-reading
      className="relative isolate flex h-dvh min-h-0 flex-col overflow-hidden"
    >
      <ThemeBackdrop />
      {environmentId && channelId ? (
        <ChannelPageBody key={channelId} environmentId={environmentId} channelId={channelId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </SidebarInset>
  );
}
