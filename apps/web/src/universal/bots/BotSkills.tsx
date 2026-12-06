import type { EnvironmentId, UniversalBotSkill } from "@t3tools/contracts";
import {
  BOT_SKILL_BODY_MAX,
  BOT_SKILL_DESCRIPTION_MAX,
  botSkillNameFrom,
  parseBotSkill,
} from "@t3tools/shared/universal/botSkills";
import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  universalBotListSkills,
  universalBotReadSkill,
  universalBotRemoveSkill,
  universalBotSetSkillEnabled,
} from "../state";
import type { Bot } from "./botModel";
import { failureMessage } from "./failureMessage";
import { EMPTY_SKILL_FORM, SkillEditor, type SkillForm } from "./SkillEditor";

export function BotSkills({
  environmentId,
  bot,
  onCreateAutomation,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  /** When given, each skill offers a shortcut to schedule an automation using it. */
  onCreateAutomation?: (skill: UniversalBotSkill) => void;
}) {
  const list = useAtomCommand(universalBotListSkills, { reportFailure: false });
  const read = useAtomCommand(universalBotReadSkill, { reportFailure: false });
  const remove = useAtomCommand(universalBotRemoveSkill, { reportFailure: false });
  const setEnabled = useAtomCommand(universalBotSetSkillEnabled, { reportFailure: false });
  const [skills, setSkills] = useState<ReadonlyArray<UniversalBotSkill> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<SkillForm | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    setLoadFailed(false);
    const result = await list({ environmentId, input: { botId: bot.id } });
    if (result._tag === "Success") setSkills(result.value);
    else {
      setLoadFailed(true);
      setMessage(failureMessage(result.cause, "These skills couldn't be read."));
    }
  };
  const loaded = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list once when the section opens.
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void refresh();
  });

  const edit = async (name: string) => {
    setMessage("");
    const result = await read({ environmentId, input: { botId: bot.id, name } });
    if (result._tag === "Failure") {
      setMessage(failureMessage(result.cause, "This skill couldn't be read."));
      return;
    }
    const skill = result.value;
    setForm({
      original: skill,
      name: skill.name,
      description: skill.description,
      body: skill.body,
      imported: false,
    });
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > BOT_SKILL_BODY_MAX) {
      setMessage("This file is too long to be a skill.");
      return;
    }
    const parsed = parseBotSkill(await file.text());
    setMessage("");
    setForm({
      original: null,
      name: botSkillNameFrom(parsed.name ?? file.name.replace(/\.[^.]*$/, "")),
      description: parsed.description.slice(0, BOT_SKILL_DESCRIPTION_MAX),
      body: parsed.body,
      imported: true,
    });
  };

  return (
    <section className="space-y-2" aria-label="Skills">
      <h3 className="text-sm font-medium">Skills</h3>
      <p className="text-sm text-muted-foreground">
        How-to notes {bot.name} reads before a task they fit. It can also save its own when you ask
        it to remember how to do something.
      </p>
      {skills && skills.length > 0 ? (
        <ul aria-label={`${bot.name}'s skills`} className="space-y-1">
          {skills.map((skill) =>
            deleting === skill.name ? (
              <li
                key={skill.name}
                role="group"
                aria-label={`Delete ${skill.name}`}
                className="rounded-lg bg-accent/60 p-2 text-sm"
              >
                <p className="mb-2">Delete {skill.name}? This can't be undone.</p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    onClick={() => {
                      void remove({
                        environmentId,
                        input: { botId: bot.id, name: skill.name },
                      }).then((result) => {
                        setDeleting(null);
                        if (result._tag === "Failure") {
                          setMessage(
                            failureMessage(result.cause, "This skill couldn't be deleted."),
                          );
                        }
                        void refresh();
                      });
                    }}
                  >
                    Delete
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setDeleting(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </li>
            ) : (
              <li
                key={skill.name}
                className="flex items-center gap-2 rounded-lg border p-2 text-sm"
                aria-label={skill.name}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{skill.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {skill.description || "No description"}
                  </span>
                </span>
                <Switch
                  aria-label={`${skill.name} is on`}
                  checked={skill.enabled}
                  onCheckedChange={(enabled) => {
                    void setEnabled({
                      environmentId,
                      input: { botId: bot.id, name: skill.name, enabled },
                    }).then(() => refresh());
                  }}
                />
                {onCreateAutomation ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label={`New automation for ${skill.name}`}
                    onClick={() => onCreateAutomation(skill)}
                  >
                    Automate
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void edit(skill.name)}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setDeleting(skill.name)}
                >
                  Delete
                </Button>
              </li>
            ),
          )}
        </ul>
      ) : null}
      {form ? (
        <SkillEditor
          environmentId={environmentId}
          bot={bot}
          form={form}
          onChange={setForm}
          onSaved={() => {
            setForm(null);
            void refresh();
          }}
          onCancel={() => {
            setForm(null);
            setMessage("");
          }}
        />
      ) : (
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setMessage("");
              setForm(EMPTY_SKILL_FORM);
            }}
          >
            Add skill
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => fileInput.current?.click()}
          >
            Import SKILL.md
          </Button>
          <input
            ref={fileInput}
            type="file"
            hidden
            aria-label="Skill file"
            accept=".md,text/markdown,text/plain"
            onChange={(event) => void importFile(event)}
          />
        </div>
      )}
      {message ? (
        <div className="flex items-center gap-2">
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
          {loadFailed ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void refresh()}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
