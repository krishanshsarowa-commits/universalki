import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { ThreadId, type EnvironmentId, type UniversalInboxItem } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";

import { ChildApproval } from "../../components/chat/ChildThreadApprovals";
import { Button } from "../../components/ui/button";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentThreadDetails } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  universalBriefDecide,
  universalBriefOffer,
  universalInboxMarkSeen,
  universalInboxStopRun,
} from "../state";
import { AppRequestCards } from "./AppRequestCards";
import { BotAvatar } from "./BotAvatar";
import { BotFactoryRequestCards, useFactoryRequests } from "./BotFactoryRequestCard";
import { BotsPageShell } from "./BotsPage";
import { failureMessage } from "./failureMessage";
import {
  INBOX_SECTIONS,
  inboxAgo,
  inboxSection,
  inboxTarget,
  silentFor,
  unseenCount,
} from "./inboxModel";
import { StartAtLoginOffer } from "./StartAtLoginOffer";
import { useAppRequests } from "./useAppRequests";
import { useBots } from "./useBots";
import { useInbox } from "./useInbox";

const linkClass =
  "inline-flex h-8 items-center rounded-md border border-input px-3 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";

/** "Open": the thread, the channel or the Automations page, marking the item seen on the way. */
function OpenLink({
  environmentId,
  item,
  onOpen,
}: {
  environmentId: EnvironmentId;
  item: UniversalInboxItem;
  onOpen: () => void;
}) {
  const target = inboxTarget(item);
  if (target === null) return null;
  if (target.to === "automations") {
    return (
      <Link to="/bots/automations" className={linkClass} onClick={onOpen}>
        Open Automations
      </Link>
    );
  }
  if (target.to === "channel") {
    return (
      <Link
        to="/bots/channels/$channelId"
        params={{ channelId: target.channelId }}
        className={linkClass}
        onClick={onOpen}
      >
        Open channel
      </Link>
    );
  }
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId, threadId: target.threadId }}
      className={linkClass}
      onClick={onOpen}
    >
      Open
    </Link>
  );
}

/** The approval card the conversation shows, answered here. Opening the thread is the fallback. */
function InboxApproval({
  environmentId,
  item,
}: {
  environmentId: EnvironmentId;
  item: UniversalInboxItem;
}) {
  const thread = { environmentId, threadId: ThreadId.make(item.threadId ?? "") };
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(thread));
  const approvals = pending?.approvals ?? [];
  if (approvals.length === 0) return null;
  return (
    <div className="mt-2 space-y-2">
      {approvals.map((approval) => (
        <ChildApproval key={approval.requestId} entry={{ thread, title: item.title, approval }} />
      ))}
    </div>
  );
}

function InboxRow({
  environmentId,
  item,
  nowMs,
}: {
  environmentId: EnvironmentId;
  item: UniversalInboxItem;
  nowMs: number;
}) {
  const { bots } = useBots(environmentId);
  const requests = useAppRequests(environmentId);
  const factoryRequests = useFactoryRequests(environmentId);
  const markSeen = useAtomCommand(universalInboxMarkSeen, { reportFailure: false });
  const stopRun = useAtomCommand(universalInboxStopRun, { reportFailure: false });
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState("");
  const bot = item.botId ? bots.find((candidate) => candidate.id === item.botId) : undefined;
  const seen = () => {
    if (!item.seen) void markSeen({ environmentId, input: { keys: [item.key] } });
  };
  const stop = async () => {
    if (!item.threadId) return;
    setStopping(true);
    setProblem("");
    const result = await stopRun({ environmentId, input: { threadId: item.threadId } });
    setStopping(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "The bot couldn't be stopped. Try again."));
    } else {
      seen();
    }
  };
  const request =
    item.kind === "app-request" ? requests.find((entry) => entry.id === item.requestId) : undefined;
  const factoryRequest = item.key.startsWith("factory-request:")
    ? factoryRequests.find((entry) => entry.status === "pending" && entry.id === item.requestId)
    : undefined;
  const headingId = `inbox-${item.key.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}`;
  return (
    <li
      aria-labelledby={headingId}
      className={`rounded-lg border bg-card p-3 text-sm shadow-xs ${item.seen ? "border-border opacity-75" : "border-primary/40"}`}
    >
      <div className="flex items-start gap-3">
        {bot ? (
          <BotAvatar
            avatar={bot.avatar}
            size={32}
            expression={item.seen ? "idle" : item.kind === "stalled" ? "error" : "waiting"}
            className="mt-0.5 shrink-0"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 id={headingId} className="font-medium">
              {item.title}
            </h3>
            <span className="text-xs text-muted-foreground">{inboxAgo(item.at, nowMs)}</span>
            {item.seen ? null : <span className="sr-only">New</span>}
          </div>
          <p className="mt-0.5 break-words text-foreground/80">
            {item.kind === "stalled" && item.silentSince !== null && !item.retried
              ? `${silentFor(item.silentSince, nowMs)}. ${item.text}`
              : item.text}
          </p>
          {item.kind === "approval" ? (
            <InboxApproval environmentId={environmentId} item={item} />
          ) : null}
          {request ? (
            <div className="mt-2 [&>div]:max-w-none [&>div]:px-0">
              <AppRequestCards environmentId={environmentId} requests={[request]} />
            </div>
          ) : null}
          {factoryRequest ? (
            <div className="mt-2 [&>div]:max-w-none [&>div]:px-0">
              <BotFactoryRequestCards
                environmentId={environmentId}
                requests={[factoryRequest]}
                headingAs="h4"
              />
            </div>
          ) : null}
          {problem ? (
            <p role="alert" className="mt-2 text-destructive">
              {problem}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {item.kind === "stalled" && !item.retried ? (
              <Button size="sm" variant="outline" disabled={stopping} onClick={() => void stop()}>
                Stop
              </Button>
            ) : null}
            <OpenLink environmentId={environmentId} item={item} onOpen={seen} />
            {item.seen || item.section === "needs-you" ? null : (
              <Button size="sm" variant="ghost" onClick={seen}>
                Mark as seen
              </Button>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * Asked once: switch on the starter bot's morning brief. Nothing is added to the bot without this
 * click. Switching it on then asks, in the same card, whether to start at login.
 */
function MorningBriefCard({ environmentId }: { environmentId: EnvironmentId }) {
  const offerAtom = universalBriefOffer({ environmentId, input: {} });
  const offer = AsyncResult.getOrElse(useAtomValue(offerAtom), () => null);
  const refreshOffer = useAtomRefresh(offerAtom);
  const decide = useAtomCommand(universalBriefDecide, { reportFailure: false });
  const [step, setStep] = useState<"ask" | "on" | "done">("ask");
  const [botName, setBotName] = useState("");
  const [asking, setAsking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const finish = () => setStep("done");
  const nothingToAsk = () => setAsking(false);
  if (step === "done" || (step === "ask" && !offer?.offered)) return null;

  const answer = async (accept: boolean) => {
    setBusy(true);
    setProblem("");
    setBotName(offer?.botName ?? "Your bot");
    const result = await decide({ environmentId, input: { accept } });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(
        failureMessage(
          result.cause,
          accept
            ? "The morning brief couldn't be switched on. Try again."
            : "Your answer couldn't be saved. Try again.",
        ),
      );
      return;
    }
    refreshOffer();
    setStep(accept ? "on" : "done");
  };

  return (
    <section
      aria-labelledby="morning-brief-offer"
      className="mb-8 rounded-lg border border-primary/40 bg-card p-4 text-sm shadow-xs"
    >
      {step === "ask" ? (
        <>
          <h2 id="morning-brief-offer" className="text-base font-semibold">
            Switch on a morning brief?
          </h2>
          <p className="mt-1 text-foreground/80">
            {offer?.botName} reads this Inbox at 08:00 each day and tells you in a few lines what
            your bots finished and what needs you. On days with nothing new, it stays quiet.
          </p>
          {problem ? (
            <p role="alert" className="mt-2 text-destructive">
              {problem}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void answer(true)}>
              Switch on
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer(false)}>
              No thanks
            </Button>
          </div>
        </>
      ) : (
        <>
          <h2 id="morning-brief-offer" className="text-base font-semibold">
            The morning brief is on
          </h2>
          <div className="mt-1">
            {asking ? (
              <StartAtLoginOffer
                intro={`${botName} writes it at 08:00 each day while UniversalKi is running. You can change the time on the Automations page.`}
                onDone={finish}
                onNothingToAsk={nothingToAsk}
              />
            ) : (
              <>
                <p className="text-foreground/80">
                  {botName} writes it at 08:00 each day while UniversalKi is running. You can change
                  the time on the Automations page.
                </p>
                <Button size="sm" variant="outline" className="mt-3" onClick={finish}>
                  Done
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function InboxList({ environmentId }: { environmentId: EnvironmentId }) {
  const { items, loaded, failed } = useInbox(environmentId);
  const markSeen = useAtomCommand(universalInboxMarkSeen, { reportFailure: false });
  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps "ago" and silent minutes right while the page stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const unseen = unseenCount(items);
  return (
    <>
      <header className="mb-6 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 data-universal-heading className="text-2xl font-semibold tracking-tight">
            Inbox
          </h1>
          <p className="text-sm text-muted-foreground">
            What your bots did, and what they need from you.
          </p>
        </div>
        {unseen > 0 ? (
          <Button
            variant="outline"
            onClick={() => void markSeen({ environmentId, input: { keys: [], all: true } })}
          >
            Mark all as seen
          </Button>
        ) : null}
      </header>
      {failed ? (
        <p role="alert" className="text-destructive">
          Your Inbox couldn't be read. It tries again on the next change.
        </p>
      ) : !loaded ? (
        <p role="status" className="text-muted-foreground">
          Loading your Inbox…
        </p>
      ) : (
        <>
          <MorningBriefCard environmentId={environmentId} />
          {INBOX_SECTIONS.map(({ section, title, empty }) => {
            const entries = inboxSection(items, section);
            const headingId = `inbox-section-${section}`;
            return (
              <section key={section} aria-labelledby={headingId} className="mb-8">
                <h2 id={headingId} className="mb-2 text-lg font-semibold">
                  {title}
                  {entries.length > 0 ? (
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      {entries.length}
                    </span>
                  ) : null}
                </h2>
                {entries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{empty}</p>
                ) : (
                  <ul className="space-y-2">
                    {entries.map((item) => (
                      <InboxRow
                        key={item.key}
                        environmentId={environmentId}
                        item={item}
                        nowMs={nowMs}
                      />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

export function InboxPage() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <BotsPageShell label="Inbox" reading>
      {environmentId ? (
        <InboxList environmentId={environmentId} />
      ) : (
        <p role="status">Connect to your UniversalKi environment to continue.</p>
      )}
    </BotsPageShell>
  );
}
