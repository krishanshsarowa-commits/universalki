import type {
  EnvironmentId,
  ModelSelection,
  ProviderInstanceId,
  ProviderOptionSelection,
  ServerProvider,
  UnifiedSettings,
} from "@t3tools/contracts";
import { getProviderOptionDescriptors, withImplicitFastModeDefault } from "@t3tools/shared/model";

import {
  ComposerEffortColumn,
  UniversalModelPickerFooter,
  describeComposerEffort,
} from "../components/chat/ComposerModelEffort";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "../components/chat/TraitsPicker";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import type { ProviderInstanceEntry } from "../providerInstances";
import { getProviderModelCapabilities } from "../providerModels";

/**
 * Keeps only options that the newly chosen model actually supports, so switching models preserves
 * a compatible thinking level without leaking another provider's options.
 */
export function carryCompatibleModelOptions(
  targetEntry: ProviderInstanceEntry | undefined,
  model: string,
  previousOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (!targetEntry || !previousOptions || previousOptions.length === 0) return undefined;
  const caps = getProviderModelCapabilities(targetEntry.models, model, targetEntry.driverKind);
  const descriptors = getProviderOptionDescriptors({ caps, selections: [] });
  const descriptorById = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const kept = previousOptions.filter((option) => {
    const descriptor = descriptorById.get(option.id);
    if (!descriptor) return false;
    if (descriptor.type === "boolean") return typeof option.value === "boolean";
    return (
      typeof option.value === "string" &&
      descriptor.options.some((choice) => choice.id === option.value)
    );
  });
  return kept.length > 0 ? kept : undefined;
}

/**
 * Model + thinking/effort picker for UniversalKi Chat, Bot settings, Bot home, and Chat defaults.
 * Uses the same docked effort column and effort display as Build mode's composer.
 */
export function UniversalModelPicker(props: {
  environmentId: EnvironmentId;
  providers: ReadonlyArray<ServerProvider>;
  settings: UnifiedSettings;
  entries: ReadonlyArray<ProviderInstanceEntry>;
  selection: ModelSelection;
  onChange: (next: ModelSelection) => void;
  onOpenProviderSetup?: ((instanceId: ProviderInstanceId) => void) | undefined;
  popupAlign?: "start" | "end";
  size?: "xs" | "sm";
  disabled?: boolean;
}) {
  const {
    environmentId,
    providers,
    settings,
    entries,
    selection,
    onChange,
    onOpenProviderSetup,
    popupAlign,
    size = "sm",
    disabled,
  } = props;
  const activeEntry = entries.find((entry) => entry.instanceId === selection.instanceId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection.instanceId,
    selection.model,
  );
  const caps = activeEntry
    ? getProviderModelCapabilities(activeEntry.models, selection.model, activeEntry.driverKind)
    : null;
  const traitsInput: TraitsSelectionInput | null =
    activeEntry && caps
      ? {
          provider: activeEntry.driverKind,
          instanceId: selection.instanceId,
          model: selection.model,
          models: activeEntry.models,
          modelOptions: withImplicitFastModeDefault(caps, selection.options),
          allowPromptInjectedEffort: false,
          onModelOptionsChange: (nextOptions) => {
            onChange(
              nextOptions && nextOptions.length > 0
                ? {
                    instanceId: selection.instanceId,
                    model: selection.model,
                    options: nextOptions,
                  }
                : { instanceId: selection.instanceId, model: selection.model },
            );
          },
        }
      : null;
  const effort = describeComposerEffort(traitsInput, settings.effortDisplay, size);

  return (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={selection.instanceId}
      model={selection.model}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={modelOptionsByInstance}
      isComposerOwned={false}
      size={size}
      {...(popupAlign ? { popupAlign } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      triggerClassName="group/model-trigger max-w-64 sm:max-w-72"
      triggerSuffix={effort.suffix}
      triggerDetail={effort.detail}
      effortColumn={<ComposerEffortColumn traits={traitsInput} />}
      footer={<UniversalModelPickerFooter traits={traitsInput} />}
      onInstanceModelChange={(instanceId, model) => {
        if (instanceId === selection.instanceId && model === selection.model) return;
        const nextEntry = entries.find((entry) => entry.instanceId === instanceId);
        const options = carryCompatibleModelOptions(nextEntry, model, selection.options);
        onChange(options ? { instanceId, model, options } : { instanceId, model });
      }}
      {...(onOpenProviderSetup ? { onOpenProviderSetup } : {})}
    />
  );
}
