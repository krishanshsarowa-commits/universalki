import {
  type EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  type ServerProvider,
  type UnifiedSettings,
} from "@t3tools/contracts";
import {
  type BotModelSelection,
  MAX_BACKUP_MODELS,
  nextBackupCandidate,
  sameModel,
} from "@t3tools/shared/universal/backupModels";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { UniversalModelPicker } from "../UniversalModelPicker";

/** A shared rule's plain model as the app's typed one. */
export const asModelSelection = (selection: BotModelSelection): ModelSelection =>
  ({
    ...selection,
    instanceId: ProviderInstanceId.make(selection.instanceId),
  }) as ModelSelection;

const modelName = (providers: ReadonlyArray<ServerProvider>, selection: ModelSelection): string =>
  providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((model) => model.slug === selection.model)?.name ?? selection.model;

/**
 * A bot's backup models, in order. While nobody has changed them they show the suggestion, which
 * is saved with the bot.
 */
export function BackupModels({
  environmentId,
  providers,
  settings,
  entries,
  main,
  value,
  suggested,
  onChange,
}: {
  environmentId: EnvironmentId;
  providers: ReadonlyArray<ServerProvider>;
  settings: UnifiedSettings;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  main: ModelSelection | null;
  value: ReadonlyArray<ModelSelection>;
  /** True while the list is the suggestion nobody has changed yet. */
  suggested: boolean;
  onChange: (next: ReadonlyArray<ModelSelection>) => void;
}) {
  const candidate = nextBackupCandidate(main, value, providers);
  const next = candidate === null ? undefined : asModelSelection(candidate);
  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    if (target < 0 || target >= value.length) return;
    const copy = [...value];
    [copy[index], copy[target]] = [copy[target]!, copy[index]!];
    onChange(copy);
  };
  const replace = (index: number, selection: ModelSelection) => {
    // Choosing the main model or one already listed would only repeat it, so it isn't kept.
    if (main !== null && sameModel(selection, main)) return;
    if (value.some((kept, at) => at !== index && sameModel(kept, selection))) return;
    onChange(value.map((kept, at) => (at === index ? selection : kept)));
  };
  return (
    <section className="space-y-2" aria-labelledby="backup-models-heading">
      <div className="space-y-0.5">
        <h3 id="backup-models-heading" className="text-sm font-medium">
          Backup models
        </h3>
        <p className="text-xs text-muted-foreground">
          {main
            ? `When ${modelName(providers, main)} reaches a limit or isn't available, this bot carries on with these, in order, and goes back to it once the limit resets.`
            : "Choose a model first. Backups take over when it reaches a limit."}
        </p>
      </div>
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No backups. When the model reaches a limit, the bot stops until it resets.
        </p>
      ) : (
        <ol className="space-y-1.5">
          {value.map((selection, index) => {
            const label = modelName(providers, selection);
            return (
              <li
                key={`${selection.instanceId}:${selection.model}`}
                className="flex items-center gap-1.5"
              >
                <span className="w-4 text-xs text-muted-foreground tabular-nums">{index + 1}.</span>
                <div className="min-w-0 flex-1">
                  <UniversalModelPicker
                    environmentId={environmentId}
                    providers={providers}
                    settings={settings}
                    entries={entries}
                    selection={selection}
                    onChange={(chosen) => replace(index, chosen)}
                    size="sm"
                  />
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Move ${label} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUpIcon aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Move ${label} down`}
                  disabled={index === value.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDownIcon aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${label}`}
                  onClick={() => onChange(value.filter((_, at) => at !== index))}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {value.length < MAX_BACKUP_MODELS ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={next === undefined}
            onClick={() => next && onChange([...value, next])}
          >
            <PlusIcon aria-hidden="true" />
            Add a backup
          </Button>
        ) : null}
        {suggested && value.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            Suggested. Kept when you save, and you can change it any time.
          </span>
        ) : null}
        {next === undefined && value.length < MAX_BACKUP_MODELS ? (
          <span className="text-xs text-muted-foreground">
            Connect another provider or API key to add more.
          </span>
        ) : null}
      </div>
    </section>
  );
}
