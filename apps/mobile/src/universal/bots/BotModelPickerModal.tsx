import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ModelSelection, ProviderOptionDescriptor } from "@t3tools/contracts";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import { useMemo, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { groupByProvider, type ModelOption } from "../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { environmentServerConfigsAtom } from "../../state/server";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { buildBotModelOptions, carryCompatibleMobileOptions } from "./botEditorModel";

/**
 * Full-screen modal to pick a bot's model and its thinking/reasoning level (plus other supported
 * options like Fast mode or context window), using the PC's live provider catalog.
 */
export function BotModelPickerModal(props: {
  readonly visible: boolean;
  readonly environmentId: EnvironmentId;
  readonly value: ModelSelection | null;
  readonly title?: string;
  readonly onChange: (next: ModelSelection) => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const serverConfig = configs.get(props.environmentId) ?? null;
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<ModelSelection | null>(props.value);

  // Sync draft when modal opens for a different selection.
  const current = draft ?? props.value;

  const allOptions = useMemo(
    () => buildBotModelOptions(serverConfig, current),
    [serverConfig, current],
  );
  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return allOptions;
    return allOptions.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) ||
        option.selection.model.toLowerCase().includes(needle) ||
        option.providerLabel.toLowerCase().includes(needle),
    );
  }, [allOptions, query]);
  const groups = useMemo(() => groupByProvider(filteredOptions), [filteredOptions]);

  const activeOption: ModelOption | null = useMemo(() => {
    if (!current) return null;
    return (
      allOptions.find(
        (option) =>
          option.selection.instanceId === current.instanceId &&
          option.selection.model === current.model,
      ) ?? null
    );
  }, [allOptions, current]);

  const descriptors = useMemo(
    () =>
      resolveProviderOptionDescriptors({
        capabilities: activeOption?.capabilities,
        selections: current?.options,
      }),
    [activeOption, current],
  );

  const pickModel = (option: ModelOption) => {
    if (
      current &&
      current.instanceId === option.selection.instanceId &&
      current.model === option.selection.model
    ) {
      return;
    }
    const carried = carryCompatibleMobileOptions(option.capabilities, current?.options);
    const next: ModelSelection = carried
      ? {
          instanceId: option.selection.instanceId,
          model: option.selection.model,
          options: carried,
        }
      : {
          instanceId: option.selection.instanceId,
          model: option.selection.model,
        };
    setDraft(next);
    props.onChange(next);
  };

  const updateOption = (descriptor: ProviderOptionDescriptor, nextValue: string | boolean) => {
    if (!current) return;
    const nextOptions = applyProviderOptionSelection(descriptors, {
      id: descriptor.id,
      value: nextValue,
    });
    if (!nextOptions) return;
    const next: ModelSelection =
      nextOptions.length > 0
        ? { instanceId: current.instanceId, model: current.model, options: nextOptions }
        : { instanceId: current.instanceId, model: current.model };
    setDraft(next);
    props.onChange(next);
  };

  const close = () => {
    setQuery("");
    setDraft(null);
    props.onClose();
  };

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <View className="flex-1 bg-screen">
        <GalaxyBackdrop kind="reading" />
        <AppBar
          title={props.title ?? "Model & thinking"}
          onClose={close}
          confirm={{ label: "Done", onPress: close }}
        />
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Current model's thinking & option controls right at the top for 1-tap access */}
          {current ? (
            <View className="gap-3 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5">
              <View className="flex-row items-center gap-2">
                <SymbolView name="brain" size={18} tintColorClassName="accent-primary" />
                <Text className="flex-1 text-sm font-t3-bold text-foreground">
                  Thinking & options ·{" "}
                  {activeOption?.shortName ?? activeOption?.label ?? current.model}
                </Text>
              </View>
              {descriptors.length === 0 ? (
                <Text className="text-sm text-foreground-muted">
                  No extra thinking options for this model.
                </Text>
              ) : (
                descriptors.map((descriptor) =>
                  descriptor.type === "boolean" ? (
                    <View
                      key={descriptor.id}
                      className="flex-row items-center justify-between gap-3 py-1"
                    >
                      <View className="min-w-0 flex-1">
                        <Text className="text-sm font-t3-medium text-foreground">
                          {descriptor.label}
                        </Text>
                      </View>
                      <ThemedSwitch
                        accessibilityLabel={descriptor.label}
                        value={descriptor.currentValue === true}
                        onValueChange={(value) => updateOption(descriptor, value)}
                      />
                    </View>
                  ) : (
                    <View key={descriptor.id} className="gap-2">
                      <View className="flex-row items-baseline justify-between">
                        <Text className="text-xs font-t3-bold tracking-[0.8px] text-foreground-muted uppercase">
                          {descriptor.label}
                        </Text>
                        <Text className="text-xs text-foreground-muted">
                          {getProviderOptionCurrentLabel(descriptor, current) ?? ""}
                        </Text>
                      </View>
                      <View className="flex-row flex-wrap gap-2">
                        {selectableProviderOptionChoices(descriptor).map((choice) => {
                          const selected =
                            descriptor.currentValue === choice.id ||
                            (!descriptor.currentValue && choice.isDefault);
                          return (
                            <Pressable
                              key={choice.id}
                              accessibilityRole="radio"
                              accessibilityState={{ selected }}
                              className={`rounded-full border px-3.5 py-2 active:opacity-70 ${
                                selected
                                  ? "border-primary bg-primary"
                                  : "border-border-subtle bg-secondary"
                              }`}
                              onPress={() => updateOption(descriptor, choice.id)}
                            >
                              <Text
                                className={`text-sm font-t3-medium ${
                                  selected ? "text-primary-foreground" : "text-foreground"
                                }`}
                              >
                                {choice.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ),
                )
              )}
            </View>
          ) : null}

          {/* Search box */}
          <View className="flex-row items-center gap-2 rounded-[16px] border border-border-subtle bg-grouped-card px-3 py-1.5">
            <SymbolView
              name="magnifyingglass"
              size={16}
              tintColorClassName="accent-foreground-muted"
            />
            <AppTextInput
              accessibilityLabel="Search models"
              className="min-h-9 flex-1 border-0 bg-transparent px-0 py-1 text-base text-foreground"
              placeholder="Search models…"
              value={query}
              onChangeText={setQuery}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setQuery("")}
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={16}
                  tintColorClassName="accent-foreground-muted"
                />
              </Pressable>
            ) : null}
          </View>

          {/* Model catalog grouped by provider */}
          {groups.length === 0 ? (
            <Text className="px-2 py-4 text-sm text-foreground-muted">
              {allOptions.length === 0
                ? "Connect an AI provider in Settings on your PC first."
                : "No models match your search."}
            </Text>
          ) : (
            groups.map((group) => (
              <View key={group.providerKey} className="gap-1.5">
                <Text className="px-2 text-xs font-t3-bold tracking-[1.1px] text-foreground-muted uppercase">
                  {group.providerLabel}
                </Text>
                <View className="overflow-hidden rounded-[20px] border border-border-subtle bg-grouped-card">
                  {group.models.map((option, index) => {
                    const selected =
                      current !== null &&
                      option.selection.instanceId === current.instanceId &&
                      option.selection.model === current.model;
                    return (
                      <Pressable
                        key={option.key}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        className={`flex-row items-center gap-3 px-3.5 py-3 active:opacity-70 ${
                          index > 0 ? "border-t border-border-subtle" : ""
                        }`}
                        onPress={() => pickModel(option)}
                      >
                        <ProviderIcon
                          iconUrl={option.providerIconUrl}
                          provider={option.providerDriver}
                          size={18}
                        />
                        <View className="min-w-0 flex-1">
                          <Text
                            className="text-base font-t3-medium text-foreground"
                            numberOfLines={1}
                          >
                            {option.label}
                          </Text>
                          {option.subtitle ? (
                            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                              {option.subtitle}
                            </Text>
                          ) : null}
                        </View>
                        {selected ? (
                          <SymbolView
                            name="checkmark"
                            size={18}
                            tintColorClassName="accent-primary"
                          />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
