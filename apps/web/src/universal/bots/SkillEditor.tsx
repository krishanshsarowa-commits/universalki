import type { EnvironmentId, UniversalBotSkillText } from "@t3tools/contracts";
import {
  BOT_SKILL_BODY_MAX,
  BOT_SKILL_DESCRIPTION_MAX,
  botSkillNameFrom,
  isBotSkillName,
} from "@t3tools/shared/universal/botSkills";
import { findSecretLikeText } from "@t3tools/shared/universal/skillDrafts";
import { TriangleAlertIcon } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { universalBotSaveSkill } from "../state";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";

export interface SkillForm {
  /** The skill this edits, or null for a new one. */
  readonly original: UniversalBotSkillText | null;
  readonly name: string;
  readonly description: string;
  readonly body: string;
  /** Said once, when the text came from a file or the bot wrote it. */
  readonly imported: boolean;
}

export const EMPTY_SKILL_FORM: SkillForm = {
  original: null,
  name: "",
  description: "",
  body: "",
  imported: false,
};

/** These fields can sit inside the bot's own form, where Enter would save the whole bot. */
const keepEnterHere = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === "Enter") event.preventDefault();
};

/** Lines that look like a key or password, in words. */
function secretsIn(form: SkillForm): ReadonlyArray<string> {
  return [
    ...findSecretLikeText(form.description).map((found) => `When to use it: ${found.kind}`),
    ...findSecretLikeText(form.body).map(
      (found) => `What to do, line ${found.line}: ${found.kind}`,
    ),
  ];
}

/**
 * The skill form, in Bot settings and wherever a bot's draft opens. Nothing is saved until Save
 * skill; text shaped like a key is flagged first, and saving it then needs a second press.
 */
export function SkillEditor({
  environmentId,
  bot,
  form,
  onChange,
  onSaved,
  onCancel,
  importedNote,
  children,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  form: SkillForm;
  onChange: (form: SkillForm) => void;
  onSaved: (saved: UniversalBotSkillText) => void;
  onCancel: () => void;
  /** What to say when the text didn't come from the person. */
  importedNote?: string | undefined;
  /** Shown above the buttons, such as what an update would change. */
  children?: ReactNode;
}) {
  const save = useAtomCommand(universalBotSaveSkill, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmedSecrets, setConfirmedSecrets] = useState(false);
  const secrets = secretsIn(form);
  const warnSecrets = secrets.length > 0;
  const change = (next: SkillForm) => {
    setConfirmedSecrets(false);
    onChange(next);
  };

  const submit = async () => {
    if (busy) return;
    const name = botSkillNameFrom(form.name);
    if (!isBotSkillName(name)) {
      setMessage("Give this skill a name with letters or numbers in it.");
      return;
    }
    if (!form.body.trim()) {
      setMessage("Say what the bot should do when it uses this skill.");
      return;
    }
    if (warnSecrets && !confirmedSecrets) {
      setConfirmedSecrets(true);
      setMessage("");
      return;
    }
    setBusy(true);
    setMessage("");
    const result = await save({
      environmentId,
      input: {
        botId: bot.id,
        originalName: form.original?.name ?? null,
        name,
        description: form.description,
        body: form.body,
        enabled: form.original?.enabled ?? true,
        revision: form.original?.revision ?? null,
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setMessage(failureMessage(result.cause, "This skill couldn't be saved. Try again."));
      return;
    }
    onSaved(result.value);
  };

  return (
    <div className="space-y-2 rounded-lg border p-3">
      {form.imported ? (
        <p role="note" className="text-sm text-warning">
          {importedNote ??
            `Read this through before saving. A skill is instructions ${bot.name} will follow.`}
        </p>
      ) : null}
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Skill name</span>
        <input
          className={fieldClass}
          value={form.name}
          maxLength={80}
          placeholder="Daily brief"
          onKeyDown={keepEnterHere}
          onChange={(event) => change({ ...form, name: event.target.value })}
        />
        {form.name.trim() && botSkillNameFrom(form.name) !== form.name ? (
          <span className="block text-xs text-muted-foreground">
            Saved as {botSkillNameFrom(form.name) || "…"}
          </span>
        ) : null}
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">When to use it</span>
        <input
          className={fieldClass}
          value={form.description}
          maxLength={BOT_SKILL_DESCRIPTION_MAX}
          placeholder="When I ask for the morning brief"
          onKeyDown={keepEnterHere}
          onChange={(event) => change({ ...form, description: event.target.value })}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">What to do</span>
        <textarea
          className={cn(fieldClass, "min-h-32 font-mono text-xs")}
          value={form.body}
          maxLength={BOT_SKILL_BODY_MAX}
          placeholder={"1. Read the top news.\n2. Pick five stories.\n3. Summarize each in a line."}
          onChange={(event) => change({ ...form, body: event.target.value })}
        />
      </label>
      {warnSecrets ? (
        <div
          role="alert"
          aria-label="This may contain a key or password"
          className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="space-y-1">
            <p>
              This looks like it contains a key or password. A skill is a plain file in {bot.name}
              &apos;s folder, so take it out, or write something like &lt;your key&gt; instead.
            </p>
            <ul className="list-disc pl-4">
              {secrets.map((secret) => (
                <li key={secret}>{secret}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {children}
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => void submit()}>
          {warnSecrets && confirmedSecrets ? "Save anyway" : "Save skill"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setMessage("");
            onCancel();
          }}
        >
          Cancel
        </Button>
      </div>
      {message ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}
    </div>
  );
}
