import { useNavigate } from "@tanstack/react-router";
import type {
  EnvironmentId,
  UniversalChannel,
  UniversalChannelReplyMode,
} from "@t3tools/contracts";
import { TriangleAlertIcon } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { cn, randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { universalChannelCreate, universalChannelRemove, universalChannelUpdate } from "../state";
import { BotAvatar } from "./BotAvatar";
import { CHANNEL_REPLY_MODES } from "./channelModel";
import { CouncilForm } from "./CouncilForm";
import { failureMessage } from "./failureMessage";
import { useBots } from "./useBots";

/**
 * Bots can start each other's turns here, which is what makes a tricked bot's reach wider than its
 * own permission. Said whenever a member would act on that without asking.
 */
function TeammatesNotice() {
  return (
    <div
      role="note"
      className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <p>
        Bots here can ask each other to do things. If one is tricked by something it reads, it could
        pass that on, and a teammate on Full access would act on it without asking you.
      </p>
    </div>
  );
}

export function DeleteChannel({
  environmentId,
  channel,
  startConfirming = false,
  onCancel,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  channel: UniversalChannel;
  startConfirming?: boolean;
  onCancel?: () => void;
  onDeleted: () => void;
}) {
  const remove = useAtomCommand(universalChannelRemove, { reportFailure: false });
  const [confirming, setConfirming] = useState(startConfirming);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const confirm = async () => {
    setBusy(true);
    const result = await remove({ environmentId, input: { id: channel.id } });
    setBusy(false);
    if (result._tag === "Success") onDeleted();
    else setProblem(failureMessage(result.cause, "This channel couldn't be deleted. Try again."));
  };
  return (
    <section className="space-y-2" aria-label="Delete channel">
      {confirming ? (
        <>
          <p className="text-sm">
            Delete {channel.name} and its conversation? This can't be undone. The bots, their notes
            and their files stay.
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirm()}
            >
              Delete channel
            </Button>
            {/* Focus brings these into view: this sits at the end of a dialog that scrolls. */}
            <Button
              autoFocus
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                onCancel?.();
              }}
            >
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(true)}>
          Delete channel…
        </Button>
      )}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

type ChannelKind = "bots" | "council";

/** New channel's first choice: a channel of bots you have, or a ready-made Council. */
function ChannelKindPicker({
  kind,
  onChange,
}: {
  kind: ChannelKind;
  onChange: (kind: ChannelKind) => void;
}) {
  const options: ReadonlyArray<{ id: ChannelKind; label: string; description: string }> = [
    { id: "bots", label: "Your bots", description: "Choose bots you already have." },
    {
      id: "council",
      label: "Council",
      description: "Three new bots on different AI providers answer, and the lead sums up.",
    },
  ];
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">Start from</legend>
      <div className="grid grid-cols-2 gap-1.5">
        {options.map((option) => (
          <label
            key={option.id}
            className={cn(
              "cursor-pointer rounded-lg border p-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
              kind === option.id ? "border-ring bg-accent/40" : "border-border hover:bg-accent/30",
            )}
          >
            <input
              type="radio"
              name="channel-kind"
              className="sr-only"
              checked={kind === option.id}
              onChange={() => onChange(option.id)}
            />
            <span className="block font-medium">{option.label}</span>
            <span className="block text-xs text-muted-foreground">{option.description}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Makes a new channel, or edits one when `channel` is given. */
export function ChannelDialog({
  environmentId,
  channel,
  onClose,
}: {
  environmentId: EnvironmentId;
  channel?: UniversalChannel | undefined;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { bots } = useBots(environmentId);
  const leadField = useId();
  const [name, setName] = useState(channel?.name ?? "");
  const [memberIds, setMemberIds] = useState<ReadonlyArray<string>>(channel?.memberIds ?? []);
  const [chosenLead, setChosenLead] = useState(channel?.leadId ?? "");
  const [replyMode, setReplyMode] = useState<UniversalChannelReplyMode>(
    channel?.replyMode ?? "lead",
  );
  const [instructions, setInstructions] = useState(channel?.instructions ?? "");
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    channel?.notificationsEnabled ?? true,
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [kind, setKind] = useState<ChannelKind>("bots");
  const requestId = useRef<string | null>(null);
  const create = useAtomCommand(universalChannelCreate, { reportFailure: false });
  const kindPicker = channel ? null : <ChannelKindPicker kind={kind} onChange={setKind} />;
  const update = useAtomCommand(universalChannelUpdate, { reportFailure: false });

  // Someone unticked can't stay the lead, so the first one still ticked takes over.
  const leadId = memberIds.includes(chosenLead) ? chosenLead : (memberIds[0] ?? "");
  const chosenBots = memberIds.flatMap((id) => bots.find((bot) => bot.id === id) ?? []);
  // By name, because saving a bot moves it to the top of the order they arrive in.
  const botsByName = bots.toSorted((a, b) => a.name.localeCompare(b.name));
  const anyFullAccess = chosenBots.some((bot) => bot.permission === "full-access");
  const blocked = !name.trim() || memberIds.length === 0;

  const toggleMember = (id: string, on: boolean) =>
    setMemberIds((current) =>
      on ? [...current, id] : current.filter((candidate) => candidate !== id),
    );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    setProblem("");
    const details = { name: name.trim(), memberIds, leadId, replyMode, instructions };
    if (channel) {
      const result = await update({
        environmentId,
        input: { id: channel.id, ...details, notificationsEnabled },
      });
      setBusy(false);
      if (result._tag === "Failure") {
        setProblem(failureMessage(result.cause, "This channel couldn't be saved. Try again."));
        return;
      }
      onClose();
      return;
    }
    // A retry after a dropped connection reuses the id, so it can't make a second channel.
    requestId.current ??= randomUUID();
    const result = await create({
      environmentId,
      input: { requestId: requestId.current, ...details },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "This channel couldn't be created. Try again."));
      return;
    }
    requestId.current = null;
    onClose();
    await navigate({ to: "/bots/channels/$channelId", params: { channelId: result.value.id } });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{channel ? "Channel settings" : "New channel"}</DialogTitle>
          <DialogDescription>
            A shared conversation with several of your bots. Each keeps its own model, permission
            and notes.
          </DialogDescription>
        </DialogHeader>
        {kind === "council" ? (
          <CouncilForm environmentId={environmentId} kindPicker={kindPicker} onClose={onClose} />
        ) : (
          <form className="contents" onSubmit={(event) => void submit(event)}>
            <DialogPanel>
              <div className="space-y-4">
                {kindPicker}
                <label className="block space-y-1 text-sm">
                  <span className="font-medium">Name</span>
                  <input
                    autoFocus={!channel}
                    required
                    className={fieldClass}
                    value={name}
                    maxLength={60}
                    placeholder="Launch team"
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <fieldset className="space-y-1">
                  <legend className="text-sm font-medium">Bots in this channel</legend>
                  {bots.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Make a bot first.</p>
                  ) : (
                    <div className="max-h-52 space-y-1 overflow-y-auto rounded-lg border border-border p-1">
                      {botsByName.map((bot) => (
                        <label
                          key={bot.id}
                          className="flex cursor-pointer items-center gap-2 rounded-md p-1.5 text-sm hover:bg-accent/60"
                        >
                          <input
                            type="checkbox"
                            checked={memberIds.includes(bot.id)}
                            onChange={(event) => toggleMember(bot.id, event.target.checked)}
                          />
                          <BotAvatar avatar={bot.avatar} size={28} />
                          <span className="min-w-0 truncate">{bot.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                {chosenBots.length > 1 ? (
                  <div className="space-y-1 text-sm">
                    {/* Beside the field rather than around it, or its label takes in every option. */}
                    <label htmlFor={leadField} className="block font-medium">
                      Lead
                    </label>
                    <select
                      id={leadField}
                      className={fieldClass}
                      value={leadId}
                      onChange={(event) => setChosenLead(event.target.value)}
                    >
                      {chosenBots.map((bot) => (
                        <option key={bot.id} value={bot.id}>
                          {bot.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Who answers</legend>
                  {CHANNEL_REPLY_MODES.map((option) => (
                    <label
                      key={option.id}
                      className={cn(
                        "flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm",
                        replyMode === option.id ? "border-ring bg-accent/40" : "border-border",
                      )}
                    >
                      <input
                        type="radio"
                        name="channel-reply-mode"
                        className="mt-1"
                        checked={replyMode === option.id}
                        onChange={() => setReplyMode(option.id)}
                      />
                      <span>
                        <span className="font-medium">{option.label}</span>
                        <span className="block text-muted-foreground">{option.description}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <label className="block space-y-1 text-sm">
                  <span className="font-medium">Shared instructions</span>
                  <textarea
                    className={cn(fieldClass, "min-h-20")}
                    value={instructions}
                    maxLength={16_000}
                    placeholder="What is this channel for? Every bot here reads this."
                    onChange={(event) => setInstructions(event.target.value)}
                  />
                </label>
                {channel ? (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={notificationsEnabled}
                        onChange={(event) => setNotificationsEnabled(event.target.checked)}
                      />
                      Notify me when this channel has news or a bot here needs me
                    </label>
                    <p className="text-sm text-muted-foreground">
                      What a bot uses here counts towards its usage in Bot settings.
                    </p>
                    <DeleteChannel
                      environmentId={environmentId}
                      channel={channel}
                      onDeleted={() => {
                        onClose();
                        void navigate({ to: "/bots" });
                      }}
                    />
                  </>
                ) : null}
                {problem ? (
                  <p role="alert" className="text-sm text-destructive">
                    {problem}
                  </p>
                ) : null}
              </div>
            </DialogPanel>
            {/* Outside the scrolling part, so it can't be scrolled out of view above the button. */}
            {anyFullAccess && memberIds.length > 1 ? (
              <div className="border-t px-6 py-3">
                <TeammatesNotice />
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || blocked}>
                {channel ? "Save" : "Create channel"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogPopup>
    </Dialog>
  );
}
