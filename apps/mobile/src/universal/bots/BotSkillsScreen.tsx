import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, UniversalBotSkill, UniversalBotSkillText } from "@t3tools/contracts";
import {
  BOT_SKILL_BODY_MAX,
  BOT_SKILL_DESCRIPTION_MAX,
  botSkillNameFrom,
} from "@t3tools/shared/universal/botSkills";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAtomCommand } from "../../state/use-atom-command";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { EmptyLine } from "./BotsTabScreen";
import {
  universalBotListSkills,
  universalBotReadSkill,
  universalBotRemoveSkill,
  universalBotSaveSkill,
  universalBotSetSkillEnabled,
} from "./botsState";
import { usePhoneBots } from "./useBotsData";

export type BotSkillsParams = {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
};

interface SkillDraft {
  readonly original: UniversalBotSkillText | null;
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

const errorText = (cause: unknown, fallback: string) => {
  const error = squashAtomCommandFailure(cause as never);
  return error instanceof Error && error.message.trim() ? error.message : fallback;
};

/** Full skills manager for a bot on the phone: list, toggle, create, edit, and delete. */
export function BotSkillsScreen({ route }: StaticScreenProps<BotSkillsParams>) {
  const { environmentId, botId } = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { bots } = usePhoneBots(environmentId);
  const bot = bots.find((candidate) => candidate.id === botId) ?? null;

  const list = useAtomCommand(universalBotListSkills, { reportFailure: false });
  const read = useAtomCommand(universalBotReadSkill, { reportFailure: false });
  const save = useAtomCommand(universalBotSaveSkill, { reportFailure: false });
  const remove = useAtomCommand(universalBotRemoveSkill, { reportFailure: false });
  const setEnabled = useAtomCommand(universalBotSetSkillEnabled, { reportFailure: false });

  const [skills, setSkills] = useState<ReadonlyArray<UniversalBotSkill> | null>(null);
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = async () => {
    const result = await list({ environmentId, input: { botId } });
    if (result._tag === "Success") {
      setSkills(result.value);
    } else {
      setMessage(errorText(result, "These skills couldn't be read."));
    }
  };

  const loadInitial = useEffectEvent(() =>
    list({ environmentId, input: { botId } }).then((result) => {
      if (result._tag === "Success") setSkills(result.value);
      else setMessage(errorText(result, "These skills couldn't be read."));
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the bot's skills once on open.
  useEffect(() => {
    void loadInitial();
  }, []);

  const startEdit = async (name: string) => {
    setMessage("");
    setBusy(true);
    const result = await read({ environmentId, input: { botId, name } });
    setBusy(false);
    if (result._tag === "Failure") {
      setMessage(errorText(result, "This skill couldn't be read."));
      return;
    }
    setDraft({
      original: result.value,
      name: result.value.name,
      description: result.value.description,
      body: result.value.body,
    });
  };

  const saveDraft = async () => {
    if (!draft || busy) return;
    const slug = botSkillNameFrom(draft.name);
    if (!slug) {
      setMessage("Give this skill a short name.");
      return;
    }
    if (!draft.body.trim()) {
      setMessage("Write the steps for this skill.");
      return;
    }
    setBusy(true);
    setMessage("");
    const result = await save({
      environmentId,
      input: {
        botId,
        originalName: draft.original?.name ?? null,
        name: slug,
        description: draft.description.trim().slice(0, BOT_SKILL_DESCRIPTION_MAX),
        body: draft.body.slice(0, BOT_SKILL_BODY_MAX),
        enabled: draft.original?.enabled ?? true,
        revision: draft.original?.revision ?? null,
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setMessage(errorText(result, "This skill couldn't be saved. Try again."));
      return;
    }
    setDraft(null);
    await refresh();
  };

  const confirmDelete = async (name: string) => {
    setBusy(true);
    setMessage("");
    const result = await remove({ environmentId, input: { botId, name } });
    setBusy(false);
    setDeleting(null);
    if (result._tag === "Failure") {
      setMessage(errorText(result, "This skill couldn't be deleted."));
      return;
    }
    await refresh();
  };

  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar
        title={
          draft ? (draft.original ? "Edit skill" : "New skill") : `${bot?.name ?? "Bot"} skills`
        }
        onBack={() => (draft ? setDraft(null) : navigation.goBack())}
        actions={
          draft
            ? undefined
            : [
                {
                  accessibilityLabel: "New skill",
                  icon: "plus",
                  onPress: () => {
                    setMessage("");
                    setDraft({ original: null, name: "", description: "", body: "" });
                  },
                },
              ]
        }
      />
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-3 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 24 }}
          keyboardShouldPersistTaps="handled"
        >
          {message ? (
            <View className="rounded-[16px] border border-danger-border bg-danger/15 px-3.5 py-2.5">
              <Text className="text-sm text-danger-foreground">{message}</Text>
            </View>
          ) : null}

          {draft ? (
            <View className="gap-3">
              <View className="gap-1.5">
                <Text className="px-1 text-xs font-t3-bold tracking-[0.9px] text-foreground-muted uppercase">
                  Name
                </Text>
                <AppTextInput
                  accessibilityLabel="Skill name"
                  className="rounded-[16px] border border-border-subtle bg-grouped-card px-3.5 py-3 text-base text-foreground"
                  placeholder="daily-price-check"
                  autoCapitalize="none"
                  value={draft.name}
                  maxLength={64}
                  onChangeText={(name) => setDraft({ ...draft, name })}
                />
                {draft.name.trim() ? (
                  <Text className="px-1 text-xs text-foreground-muted">
                    Saved as: {botSkillNameFrom(draft.name) || "invalid name"}
                  </Text>
                ) : null}
              </View>

              <View className="gap-1.5">
                <Text className="px-1 text-xs font-t3-bold tracking-[0.9px] text-foreground-muted uppercase">
                  When to use it
                </Text>
                <AppTextInput
                  accessibilityLabel="Skill description"
                  className="rounded-[16px] border border-border-subtle bg-grouped-card px-3.5 py-3 text-base text-foreground"
                  placeholder="One-line summary of when this bot should follow these steps."
                  value={draft.description}
                  maxLength={BOT_SKILL_DESCRIPTION_MAX}
                  onChangeText={(description) => setDraft({ ...draft, description })}
                />
              </View>

              <View className="gap-1.5">
                <Text className="px-1 text-xs font-t3-bold tracking-[0.9px] text-foreground-muted uppercase">
                  Steps
                </Text>
                <AppTextInput
                  accessibilityLabel="Skill steps"
                  className="min-h-48 rounded-[16px] border border-border-subtle bg-grouped-card px-3.5 py-3 text-sm text-foreground"
                  placeholder="1. Open the page…&#10;2. Check the price…"
                  multiline
                  textAlignVertical="top"
                  value={draft.body}
                  maxLength={BOT_SKILL_BODY_MAX}
                  onChangeText={(body) => setDraft({ ...draft, body })}
                />
              </View>

              <Pressable
                accessibilityRole="button"
                disabled={busy}
                className="flex-row items-center justify-center gap-2 rounded-[16px] bg-primary px-4 py-3.5 active:opacity-70 disabled:opacity-50"
                onPress={() => void saveDraft()}
              >
                {busy ? <AppActivityIndicator size="small" /> : null}
                <Text className="text-base font-t3-bold text-primary-foreground">Save skill</Text>
              </Pressable>
            </View>
          ) : skills === null ? (
            <EmptyLine text="Loading skills…" />
          ) : skills.length === 0 ? (
            <View className="gap-3">
              <EmptyLine
                text={`No skills yet. Tap + to teach ${bot?.name ?? "this bot"} a reusable checklist.`}
              />
            </View>
          ) : (
            skills.map((skill) =>
              deleting === skill.name ? (
                <View
                  key={skill.name}
                  className="gap-2.5 rounded-[20px] border border-danger-border bg-grouped-card p-3.5"
                >
                  <Text className="text-sm text-foreground">
                    Delete "{skill.name}"? This can't be undone.
                  </Text>
                  <View className="flex-row gap-2">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      className="flex-1 items-center rounded-[12px] bg-danger px-3 py-2.5 active:opacity-70"
                      onPress={() => void confirmDelete(skill.name)}
                    >
                      <Text className="text-sm font-t3-bold text-danger-foreground">Delete</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      className="flex-1 items-center rounded-[12px] border border-border-subtle bg-secondary px-3 py-2.5 active:opacity-70"
                      onPress={() => setDeleting(null)}
                    >
                      <Text className="text-sm font-t3-medium text-foreground">Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View
                  key={skill.name}
                  className="gap-2 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5"
                >
                  <View className="flex-row items-center gap-3">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-base font-t3-medium text-foreground" numberOfLines={1}>
                        {skill.name}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                        {skill.description || "No description"}
                      </Text>
                    </View>
                    <ThemedSwitch
                      accessibilityLabel={`${skill.name} enabled`}
                      value={skill.enabled}
                      onValueChange={(enabled) => {
                        void setEnabled({
                          environmentId,
                          input: { botId, name: skill.name, enabled },
                        }).then(() => refresh());
                      }}
                    />
                  </View>
                  <View className="flex-row gap-2 pt-1">
                    <Pressable
                      accessibilityRole="button"
                      className="flex-row items-center gap-1.5 rounded-[12px] border border-border-subtle bg-secondary px-3 py-1.5 active:opacity-70"
                      onPress={() => void startEdit(skill.name)}
                    >
                      <SymbolView name="pencil" size={14} tintColorClassName="accent-foreground" />
                      <Text className="text-xs font-t3-medium text-foreground">Edit</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      className="flex-row items-center gap-1.5 rounded-[12px] border border-border-subtle bg-secondary px-3 py-1.5 active:opacity-70"
                      onPress={() => setDeleting(skill.name)}
                    >
                      <SymbolView name="trash" size={14} tintColorClassName="accent-danger" />
                      <Text className="text-xs font-t3-medium text-danger-foreground">Delete</Text>
                    </Pressable>
                  </View>
                </View>
              ),
            )
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
