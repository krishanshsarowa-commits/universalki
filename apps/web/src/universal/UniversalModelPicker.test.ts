import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { describe, expect, it } from "@effect/vitest";

import type { ProviderInstanceEntry } from "../providerInstances";
import { carryCompatibleModelOptions } from "./UniversalModelPicker";

function makeEntry(
  id: string,
  driverKind: ProviderDriverKind,
  models: ProviderInstanceEntry["models"],
): ProviderInstanceEntry {
  return {
    instanceId: ProviderInstanceId.make(id),
    driverKind,
    displayName: id,
    enabled: true,
    installed: true,
    status: "ready",
    isDefault: true,
    isAvailable: true,
    snapshot: {} as ProviderInstanceEntry["snapshot"],
    models,
  };
}

describe("carryCompatibleModelOptions", () => {
  const effortCaps = createModelCapabilities({
    optionDescriptors: [
      {
        id: "reasoningEffort",
        label: "Reasoning effort",
        type: "select",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", isDefault: true },
          { id: "high", label: "High" },
        ],
      },
      {
        id: "fastMode",
        label: "Fast",
        type: "boolean",
      },
    ],
  });

  const limitedCaps = createModelCapabilities({
    optionDescriptors: [
      {
        id: "reasoningEffort",
        label: "Reasoning effort",
        type: "select",
        options: [
          { id: "low", label: "Low", isDefault: true },
          { id: "medium", label: "Medium" },
        ],
      },
    ],
  });

  const entry = makeEntry("api-openai", ProviderDriverKind.make("universalApi"), [
    { slug: "model-a", name: "Model A", isCustom: false, capabilities: effortCaps },
    { slug: "model-b", name: "Model B", isCustom: false, capabilities: limitedCaps },
  ]);

  it("keeps options that the newly chosen model supports", () => {
    expect(
      carryCompatibleModelOptions(entry, "model-a", [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: true },
      ]),
    ).toEqual([
      { id: "reasoningEffort", value: "high" },
      { id: "fastMode", value: true },
    ]);
  });

  it("drops options or values that the target model does not support", () => {
    expect(
      carryCompatibleModelOptions(entry, "model-b", [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: true },
      ]),
    ).toBeUndefined();

    expect(
      carryCompatibleModelOptions(entry, "model-b", [
        { id: "reasoningEffort", value: "medium" },
        { id: "fastMode", value: true },
      ]),
    ).toEqual([{ id: "reasoningEffort", value: "medium" }]);
  });
});
