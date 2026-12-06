import type { EnvironmentId, UniversalBotAvatar } from "@t3tools/contracts";
import { BOT_EXPRESSIONS, type BotExpression } from "@t3tools/shared/universal/botMascot";
import { useId, useState, type ChangeEvent } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { universalBotGenerateAvatar } from "../state";
import { BotAvatar } from "./BotAvatar";
import { BOT_CHARACTERS } from "./botAvatars";
import { DEFAULT_BOT_AVATAR } from "./botModel";
import { failureMessage } from "./failureMessage";
import { dataUrlToBlob, shrinkImageForAvatar } from "./shrinkImage";

type Tab = "bot" | "generate" | "upload";
const TABS: ReadonlyArray<{ readonly id: Tab; readonly label: string }> = [
  { id: "bot", label: "Bot" },
  { id: "generate", label: "Generate" },
  { id: "upload", label: "Upload" },
];

export function AvatarPicker({
  environmentId,
  value,
  onChange,
}: {
  environmentId: EnvironmentId;
  value: UniversalBotAvatar;
  onChange: (avatar: UniversalBotAvatar) => void;
}) {
  const [tab, setTab] = useState<Tab>("bot");
  const [previewExpression, setPreviewExpression] = useState<BotExpression>("idle");
  const ids = useId();
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const generate = useAtomCommand(universalBotGenerateAvatar, { reportFailure: false });

  const applyImage = async (source: Blob) => {
    try {
      onChange({ kind: "image", dataUrl: await shrinkImageForAvatar(source) });
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "This picture couldn't be used.");
    }
  };
  const onUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setProblem("");
    if (file) void applyImage(file);
  };
  const onGenerate = async () => {
    if (busy || !description.trim()) return;
    setBusy(true);
    setProblem("");
    try {
      const result = await generate({ environmentId, input: { description: description.trim() } });
      if (result._tag === "Success") {
        await applyImage(await dataUrlToBlob(result.value.dataUrl));
      } else {
        setProblem(failureMessage(result.cause, "This picture couldn't be made. Try again."));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-1 border-b border-border p-1.5">
        {/* Only tabs may sit in a tab list, so Reset stays outside it. */}
        <div className="flex items-center gap-1" role="tablist" aria-label="Picture source">
          {TABS.map((item, index) => (
            <button
              key={item.id}
              id={`${ids}-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-controls={`${ids}-panel`}
              tabIndex={tab === item.id ? 0 : -1}
              className={cn(
                "cursor-pointer rounded-lg px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ring",
                tab === item.id ? "bg-accent text-accent-foreground" : "text-muted-foreground",
              )}
              onClick={() => setTab(item.id)}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : undefined;
                if (step === undefined) return;
                event.preventDefault();
                const next = TABS[(index + step + TABS.length) % TABS.length]!;
                setTab(next.id);
                document.getElementById(`${ids}-tab-${next.id}`)?.focus();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ml-auto cursor-pointer rounded-lg px-3 py-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => {
            setProblem("");
            onChange(DEFAULT_BOT_AVATAR);
          }}
        >
          Reset
        </button>
      </div>
      <div
        className="p-3"
        id={`${ids}-panel`}
        role="tabpanel"
        aria-labelledby={`${ids}-tab-${tab}`}
      >
        {tab === "bot" ? (
          <div className="space-y-3">
            <div
              className="grid grid-cols-6 gap-1 max-sm:grid-cols-4"
              role="radiogroup"
              aria-label="Bot picture"
            >
              {BOT_CHARACTERS.map((character) => {
                const selected = value.kind === "preset" && value.id === character.id;
                return (
                  <button
                    key={character.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={character.label}
                    className={cn(
                      "flex cursor-pointer items-center justify-center rounded-xl border p-1.5 transition-colors hover:border-ring focus-visible:outline-2 focus-visible:outline-ring",
                      selected ? "border-ring bg-accent/60" : "border-transparent",
                    )}
                    onClick={() => onChange({ kind: "preset", id: character.id })}
                  >
                    <BotAvatar
                      avatar={{ kind: "preset", id: character.id }}
                      size={52}
                      expression={previewExpression}
                    />
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1 border-t border-border/60 pt-2">
              <span className="mr-1 text-xs text-muted-foreground">Expression preview:</span>
              {BOT_EXPRESSIONS.map((item) => {
                const active = previewExpression === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    className={cn(
                      "cursor-pointer rounded-full px-2 py-0.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                      active
                        ? "bg-accent font-medium text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                    )}
                    onClick={() => setPreviewExpression(item.id)}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        {tab === "generate" ? (
          <div className="space-y-2">
            <label className="block space-y-1 text-sm">
              <span>Describe the picture</span>
              <input
                className={fieldClass}
                value={description}
                maxLength={1000}
                placeholder="A cheerful comet with a blue tail"
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                size="sm"
                disabled={busy || !description.trim()}
                onClick={() => void onGenerate()}
              >
                {busy ? "Generating…" : "Generate"}
              </Button>
              <span className="text-xs text-muted-foreground">
                Uses your OpenAI API key, which OpenAI bills.
              </span>
            </div>
          </div>
        ) : null}
        {tab === "upload" ? (
          <label className="block space-y-1 text-sm">
            <span>Choose an image</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className={fieldClass}
              onChange={onUpload}
            />
          </label>
        ) : null}
        {value.kind === "image" ? (
          <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <BotAvatar avatar={value} size={40} className="rounded-full" />
            Using your picture
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {problem}
          </p>
        ) : null}
      </div>
    </div>
  );
}
