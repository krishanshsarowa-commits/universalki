import { PreviewTabId, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { showMeDraftFromRecording } from "@t3tools/shared/universal/showMeSkill";
import { CircleDotIcon, SquareIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { toastManager } from "../../components/ui/toast";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  universalBotWorkflowStart,
  universalBotWorkflowStatus,
  universalBotWorkflowStop,
} from "../state";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";
import { SkillEditor, type SkillForm } from "./SkillEditor";

const STATUS_POLL_MS = 1_200;

/**
 * Show Me bar for a bot's browser tab: records clicks, typing, submits, and navigations (redacting
 * passwords, OTPs, cards, and keys in real time) and opens the recorded steps in SkillEditor.
 */
export function ShowMeBar({
  environmentId,
  threadId,
  tabId,
  bot,
  onTakeControl,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tabId: string;
  readonly bot: Bot;
  /** On streamed tabs, hands control to the user when Show Me starts. */
  readonly onTakeControl?: (() => void) | undefined;
}) {
  const targetTabId = PreviewTabId.make(tabId);
  const startRecording = useAtomCommand(universalBotWorkflowStart, { reportFailure: false });
  const stopRecording = useAtomCommand(universalBotWorkflowStop, { reportFailure: false });
  const readStatus = useAtomCommand(universalBotWorkflowStatus, { reportFailure: false });

  const [recording, setRecording] = useState(false);
  const [stepCount, setStepCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [form, setForm] = useState<SkillForm | null>(null);

  // Sync recording state once per tab so returning to a recording tab reflects reality without idle polling.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads active server recording status on mount/tab switch.
  useEffect(() => {
    let active = true;
    void readStatus({ environmentId, input: { threadId, tabId: targetTabId } }).then((result) => {
      if (!active || result._tag !== "Success") return;
      setRecording(result.value.recording);
      setStepCount(result.value.stepCount);
    });
    return () => {
      active = false;
    };
  }, [environmentId, readStatus, targetTabId, threadId]);

  // Poll the live step counter ONLY while a Show Me recording is running.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates live step counter only while actively recording.
  useEffect(() => {
    if (!recording) return;
    let active = true;
    const timer = window.setInterval(() => {
      void readStatus({ environmentId, input: { threadId, tabId: targetTabId } }).then((result) => {
        if (!active || result._tag !== "Success") return;
        setRecording(result.value.recording);
        setStepCount(result.value.stepCount);
      });
    }, STATUS_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [environmentId, readStatus, recording, targetTabId, threadId]);

  const handleStart = async () => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    onTakeControl?.();
    const result = await startRecording({ environmentId, input: { threadId, tabId: targetTabId } });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Show Me couldn't start on this tab. Try again."));
      return;
    }
    setRecording(true);
    setStepCount(0);
  };

  const handleStop = async () => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const result = await stopRecording({ environmentId, input: { threadId, tabId: targetTabId } });
    setBusy(false);
    setRecording(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Show Me couldn't stop cleanly. Try again."));
      return;
    }
    const draft = showMeDraftFromRecording(result.value);
    setStepCount(result.value.steps.length);
    setForm({
      original: null,
      name: draft.name,
      description: draft.description,
      body: draft.body,
      imported: true,
    });
  };

  return (
    <>
      <div
        role="region"
        aria-label="Show Me recorder"
        className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-2.5 py-1 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2">
          {recording ? (
            <>
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse"
              />
              <span role="status" className="truncate font-medium text-foreground">
                Recording · {stepCount} {stepCount === 1 ? "step" : "steps"}
              </span>
              <span className="hidden truncate text-muted-foreground sm:inline">
                Passwords, codes &amp; keys are redacted
              </span>
            </>
          ) : (
            <span className="truncate text-muted-foreground">
              Show {bot.name} how to do a task once and save it as a skill.
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {problem ? (
            <span role="alert" className="text-destructive">
              {problem}
            </span>
          ) : null}
          {recording ? (
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => void handleStop()}
            >
              <SquareIcon className="size-3" aria-hidden />
              Stop &amp; review as skill
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void handleStart()}
            >
              <CircleDotIcon className="size-3 text-destructive" aria-hidden />
              Show Me
            </Button>
          )}
        </div>
      </div>

      {form ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setForm(null);
          }}
        >
          <DialogPopup className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Save Show Me recording as a skill</DialogTitle>
              <DialogDescription>
                Review or edit the recorded steps for {bot.name}. Nothing is saved until you click
                Save skill.
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <SkillEditor
                environmentId={environmentId}
                bot={bot}
                form={form}
                onChange={setForm}
                importedNote={`Passwords, one-time codes, cards, and API keys were replaced with placeholders. Read these steps through before saving for ${bot.name}.`}
                onSaved={(skill) => {
                  setForm(null);
                  toastManager.add({
                    type: "success",
                    title: `Saved skill "${skill.name}" for ${bot.name}`,
                  });
                }}
                onCancel={() => setForm(null)}
              />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
