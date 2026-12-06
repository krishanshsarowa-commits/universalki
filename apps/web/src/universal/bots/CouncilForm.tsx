import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ModelSelection, UniversalBotPermission } from "@t3tools/contracts";
import { TriangleAlertIcon } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { DialogFooter, DialogPanel } from "../../components/ui/dialog";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import {
  chatProviderInstanceEntries,
  isProviderInstancePickerReady,
  resolveChatModelSelection,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { primaryServerProvidersAtom, primaryServerSettingsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { fieldClass } from "../fieldClass";
import { universalCouncilCreate } from "../state";
import { BotAvatar } from "./BotAvatar";
import { fillCouncilText } from "./botTemplateFormat";
import { COUNCIL_TEMPLATE } from "./botTemplates";
import {
  councilMissing,
  councilModelsLine,
  councilProviders,
  councilSelections,
  distinctCouncilProviders,
} from "./councilModel";
import { failureMessage } from "./failureMessage";

/** Said before making three bots that can act without asking and can ask each other to act. */
function CouncilNotice({ onSwitchToAsk }: { onSwitchToAsk: () => void }) {
  return (
    <div
      role="note"
      className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <div className="space-y-1">
        <p>
          These three bots can use your whole computer without asking, as you, including your files
          and saved keys. They can also ask each other to do things, so one tricked by something it
          reads could pass that on.
        </p>
        <button
          type="button"
          className="cursor-pointer underline focus-visible:outline-2 focus-visible:outline-ring"
          onClick={onSwitchToAsk}
        >
          Switch all three to Ask for approval
        </button>
      </div>
    </div>
  );
}

const SEPARATOR = "\u0000";

/** A plain list of every ready model, by provider: one control, named by the bot it's for. */
function ModelSelect({
  label,
  entries,
  value,
  onChange,
}: {
  label: string;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  value: ModelSelection;
  onChange: (selection: ModelSelection) => void;
}) {
  return (
    <label className="min-w-40 flex-1 text-sm">
      <span className="sr-only">{label}</span>
      <select
        className={fieldClass}
        value={`${value.instanceId}${SEPARATOR}${value.model}`}
        onChange={(event) => {
          const [instanceId, model] = event.target.value.split(SEPARATOR);
          const entry = entries.find((candidate) => candidate.instanceId === instanceId);
          if (entry && model) onChange({ instanceId: entry.instanceId, model });
        }}
      >
        {entries.map((entry) => (
          <optgroup key={entry.instanceId} label={entry.displayName}>
            {entry.models.map((model) => (
              <option key={model.slug} value={`${entry.instanceId}${SEPARATOR}${model.slug}`}>
                {/* The closed list shows only the choice, so it names the provider too. */}
                {`${model.name} · ${entry.displayName}`}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/**
 * New channel's Council: three new bots on different providers, the lead answering. The form is
 * the dialog's body, footer included, so it can be swapped in for the usual one.
 */
export function CouncilForm({
  environmentId,
  kindPicker,
  onClose,
}: {
  environmentId: EnvironmentId;
  kindPicker: ReactNode;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const serverSettings = useAtomValue(primaryServerSettingsAtom);
  const clientSettings = useClientSettings();
  const settings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const entries = chatProviderInstanceEntries(providers, settings);
  const readyEntries = entries.filter(
    (entry) => isProviderInstancePickerReady(entry) && entry.models.length > 0,
  );
  const available = councilProviders(entries, settings.providerInstances);
  const preferred =
    resolveChatModelSelection(providers, entries, settings.universalChatModelSelection)
      ?.instanceId ?? null;
  const suggested = councilSelections(available, preferred);
  const template = COUNCIL_TEMPLATE;
  const seatsOf = template ? [template.lead, ...template.members] : [];
  const [name, setName] = useState(template?.name ?? "Council");
  const [names, setNames] = useState<ReadonlyArray<string>>(seatsOf.map((seat) => seat.name));
  const [chosen, setChosen] = useState<ReadonlyArray<ModelSelection | null>>([null, null, null]);
  const [permission, setPermission] = useState<UniversalBotPermission>("full-access");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const requestId = useRef<string | null>(null);
  const create = useAtomCommand(universalCouncilCreate, { reportFailure: false });

  const selections = suggested
    ? suggested.map((selection, index) => chosen[index] ?? selection)
    : null;
  const trimmed = names.map((candidate) => candidate.trim());
  const namesClash =
    new Set(trimmed.map((candidate) => candidate.toLowerCase())).size < trimmed.length ||
    trimmed.some((candidate) => candidate === "" || candidate.toLowerCase() === "everyone");
  const tooFew =
    selections !== null &&
    distinctCouncilProviders(selections, entries, settings.providerInstances) < 2;
  const blocked = !template || !selections || !name.trim() || namesClash || tooFew;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (blocked || busy || !template || !selections) return;
    setBusy(true);
    setProblem("");
    const filled = { lead: trimmed[0]!, member1: trimmed[1]!, member2: trimmed[2]! };
    const models = councilModelsLine(
      trimmed.map((seatName, index) => ({ name: seatName, selection: selections[index]! })),
      entries,
    );
    // A retry after a dropped connection reuses the id, so it can't make a second council.
    requestId.current ??= randomUUID();
    const result = await create({
      environmentId,
      input: {
        requestId: requestId.current,
        name: name.trim(),
        instructions: fillCouncilText(template.instructions, filled, models),
        permission,
        members: seatsOf.map((seat, index) => ({
          name: trimmed[index]!,
          avatar: { kind: "preset", id: seat.picture },
          instructions: fillCouncilText(seat.instructions, filled, ""),
          modelSelection: selections[index]!,
        })),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "This council couldn't be created. Try again."));
      return;
    }
    requestId.current = null;
    onClose();
    await navigate({ to: "/bots/channels/$channelId", params: { channelId: result.value.id } });
  };

  return (
    <form className="contents" onSubmit={(event) => void submit(event)}>
      <DialogPanel>
        <div className="space-y-4">
          {kindPicker}
          <p className="text-sm text-muted-foreground">
            {template?.summary ??
              "Three bots on different AI providers answer the same question, and the lead sums up."}{" "}
            It makes three new bots, and the lead answers your questions.
          </p>
          {!selections ? (
            <div role="status" className="space-y-3 rounded-lg border p-3 text-sm">
              <p>{councilMissing(available)}</p>
              <div className="flex flex-wrap gap-2">
                <Button render={<Link to="/settings/chat-providers" />} size="sm">
                  Add an API key
                </Button>
                <Button render={<Link to="/settings/providers" />} size="sm" variant="outline">
                  Connect an account
                </Button>
              </div>
            </div>
          ) : (
            <>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Name</span>
                <input
                  required
                  className={fieldClass}
                  value={name}
                  maxLength={60}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">The three bots</legend>
                {seatsOf.map((seat, index) => {
                  const selection = selections[index]!;
                  return (
                    <div
                      key={seat.name}
                      className="flex flex-wrap items-center gap-2 rounded-lg border p-2"
                    >
                      <BotAvatar avatar={{ kind: "preset", id: seat.picture }} size={28} />
                      <label className="min-w-32 flex-1 text-sm">
                        <span className="sr-only">
                          {index === 0 ? "Lead's name" : `Teammate ${index}'s name`}
                        </span>
                        <input
                          className={fieldClass}
                          value={names[index] ?? ""}
                          maxLength={60}
                          onChange={(event) =>
                            setNames((current) =>
                              current.map((candidate, at) =>
                                at === index ? event.target.value : candidate,
                              ),
                            )
                          }
                        />
                      </label>
                      <span className="text-xs text-muted-foreground">
                        {index === 0 ? "Lead" : "Teammate"}
                      </span>
                      <ModelSelect
                        label={`${trimmed[index] || seat.name}'s model`}
                        entries={readyEntries}
                        value={selection}
                        onChange={(next) =>
                          setChosen((current) =>
                            current.map((candidate, at) => (at === index ? next : candidate)),
                          )
                        }
                      />
                    </div>
                  );
                })}
              </fieldset>
              {tooFew ? (
                <p role="alert" className="text-sm text-destructive">
                  Choose models from at least two different providers, so the bots can disagree.
                </p>
              ) : null}
              {namesClash ? (
                <p role="alert" className="text-sm text-destructive">
                  Give the three bots different names, so each can be asked by name.
                </p>
              ) : null}
            </>
          )}
          {problem ? (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      {selections && permission === "full-access" ? (
        <div className="border-t px-6 py-3">
          <CouncilNotice onSwitchToAsk={() => setPermission("approval-required")} />
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {selections ? (
          <Button type="submit" disabled={busy || blocked}>
            Create council
          </Button>
        ) : null}
      </DialogFooter>
    </form>
  );
}
