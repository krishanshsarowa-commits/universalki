import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, UniversalBotNotes, UniversalBotUsage } from "@t3tools/contracts";
import { BOT_EXPRESSIONS, type BotExpression } from "@t3tools/shared/universal/botMascot";
import {
  BOT_CHARACTER_IDS,
  SHARED_BOT_TEMPLATES,
  type SharedBotTemplate,
} from "@t3tools/shared/universal/botTemplates";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, ScrollView as RNScrollView, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { environmentServerConfigsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { BotAvatar } from "./BotAvatar";
import {
  BOT_PERMISSION_CHOICES,
  applyTemplateToDraft,
  botConnectedAppRows,
  botCreateInputFromDraft,
  botDraftFromBot,
  botDraftProblem,
  botUpdateInputFromDraft,
  draftForOtherPc,
  emptyBotDraft,
  formatBotTokens,
  resolveDefaultBotModelSelection,
  templateExtrasSummary,
  type BotEditorDraft,
} from "./botEditorModel";
import { BotModelPickerModal } from "./BotModelPickerModal";
import { EmptyLine } from "./BotsTabScreen";
import { DEFAULT_BOT_AVATAR, thinkingLabelFromSelection } from "./botsModel";
import {
  previewClearProfile,
  universalAppsStatus,
  universalBotCreate,
  universalBotGenerateAvatar,
  universalBotReadNotes,
  universalBotRemove,
  universalBotUpdate,
  universalBotUsage,
  universalBotWriteNotes,
} from "./botsState";
import { usePhoneBots } from "./useBotsData";

export type BotEditorParams = {
  readonly environmentId: EnvironmentId;
  /** Absent when creating a new bot. */
  readonly botId?: string;
};

const MAX_UPLOAD_DATA_URL_LENGTH = 680_000;

const failureText = (cause: unknown, fallback: string) => {
  const err = squashAtomCommandFailure(cause as never);
  return err instanceof Error && err.message.trim() ? err.message : fallback;
};

/**
 * Create a new bot or edit every setting of an existing bot right from the phone:
 * templates, avatar (12 characters / AI generate / photo upload), instructions, model + thinking
 * level, permissions, memory/alerts/inbox, connected apps, notes, skills, usage, and delete.
 */
export function BotEditorScreen({ route }: StaticScreenProps<BotEditorParams>) {
  const { botId } = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const isEditing = botId !== undefined;
  // A new bot can go on any paired PC; an existing one stays on its own.
  const [chosenEnvironmentId, setChosenEnvironmentId] = useState(route.params.environmentId);
  const environmentId = isEditing ? route.params.environmentId : chosenEnvironmentId;
  const pcs = useRemoteConnections().connectedEnvironments.filter(
    (environment) => environment.isEnabled,
  );

  const { bots, loaded } = usePhoneBots(environmentId);
  const existingBot = isEditing ? (bots.find((candidate) => candidate.id === botId) ?? null) : null;
  const configs = useAtomValue(environmentServerConfigsAtom);
  const serverConfig = configs.get(environmentId) ?? null;
  const defaultModel = resolveDefaultBotModelSelection(serverConfig);

  const createBot = useAtomCommand(universalBotCreate, { reportFailure: false });
  const updateBot = useAtomCommand(universalBotUpdate, { reportFailure: false });
  const removeBot = useAtomCommand(universalBotRemove, { reportFailure: false });
  const clearProfile = useAtomCommand(previewClearProfile, { reportFailure: false });
  const generateAvatar = useAtomCommand(universalBotGenerateAvatar, { reportFailure: false });
  const readNotes = useAtomCommand(universalBotReadNotes, { reportFailure: false });
  const writeNotes = useAtomCommand(universalBotWriteNotes, { reportFailure: false });
  const loadUsage = useAtomCommand(universalBotUsage, { reportFailure: false });

  const appsQuery = useEnvironmentQuery(universalAppsStatus({ environmentId, input: {} }));

  const [edited, setEdited] = useState<BotEditorDraft | null>(null);
  const [avatarTab, setAvatarTab] = useState<"bot" | "generate" | "upload">("bot");
  const [previewExpression, setPreviewExpression] = useState<BotExpression>("idle");
  const [avatarPrompt, setAvatarPrompt] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarProblem, setAvatarProblem] = useState("");
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  // Edit-only sub-sections
  const [notes, setNotes] = useState<UniversalBotNotes | null>(null);
  const [notesText, setNotesText] = useState("");
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesStatus, setNotesStatus] = useState("");
  const [usage, setUsage] = useState<UniversalBotUsage | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const requestIdRef = useRef<string | null>(null);

  const initial = isEditing
    ? existingBot
      ? botDraftFromBot(existingBot)
      : null
    : emptyBotDraft(defaultModel);
  const draft = edited ?? initial;

  const existingBotId = existingBot?.id;
  const fetchUsage = useEffectEvent(() => {
    if (!botId) return;
    void loadUsage({ environmentId, input: { id: botId } }).then((result) => {
      if (result._tag === "Success") setUsage(result.value);
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads usage once when editing a bot.
  useEffect(() => {
    if (isEditing && existingBotId) fetchUsage();
  }, [isEditing, existingBotId]);

  if (isEditing && !existingBot) {
    return (
      <View className="flex-1 bg-screen">
        <GalaxyBackdrop kind="reading" />
        <AppBar title="Bot settings" onBack={() => navigation.goBack()} />
        <EmptyLine text={loaded ? "This bot is no longer on your PC." : "Loading…"} />
      </View>
    );
  }

  if (!draft) {
    return (
      <View className="flex-1 bg-screen">
        <GalaxyBackdrop kind="reading" />
        <AppBar title="New bot" onBack={() => navigation.goBack()} />
        <EmptyLine text="Loading…" />
      </View>
    );
  }

  const patch = (update: Partial<BotEditorDraft>) => {
    setEdited({ ...draft, ...update });
    setProblem("");
  };

  const choosePc = (nextEnvironmentId: EnvironmentId) => {
    if (nextEnvironmentId === environmentId) return;
    setChosenEnvironmentId(nextEnvironmentId);
    // Models and connected apps belong to a PC, so they start again on the new one.
    if (edited) {
      setEdited(
        draftForOtherPc(
          edited,
          resolveDefaultBotModelSelection(configs.get(nextEnvironmentId) ?? null),
        ),
      );
    }
    requestIdRef.current = null;
    setProblem("");
  };

  const pickTemplate = (template: SharedBotTemplate | null) => {
    setEdited(applyTemplateToDraft(draft, template));
    setProblem("");
  };

  const generatePicture = async () => {
    const prompt = avatarPrompt.trim();
    if (!prompt || avatarBusy) return;
    setAvatarBusy(true);
    setAvatarProblem("");
    const result = await generateAvatar({ environmentId, input: { description: prompt } });
    setAvatarBusy(false);
    if (result._tag === "Success") {
      patch({ avatar: { kind: "image", dataUrl: result.value.dataUrl } });
    } else {
      setAvatarProblem(failureText(result, "Couldn't generate a picture. Try again."));
    }
  };

  const pickPhotoFromPhone = async () => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarProblem("");
    try {
      const picker = await import("expo-image-picker");
      const result = await picker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.55,
        base64: true,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      if (!asset.base64) {
        setAvatarProblem("Couldn't read that photo. Choose another one.");
        return;
      }
      const mime = asset.mimeType || "image/jpeg";
      const dataUrl = `data:${mime};base64,${asset.base64}`;
      if (dataUrl.length > MAX_UPLOAD_DATA_URL_LENGTH) {
        setAvatarProblem("That photo is too large. Crop closer or pick a smaller image.");
        return;
      }
      patch({ avatar: { kind: "image", dataUrl } });
    } catch {
      setAvatarProblem("Couldn't open your photo library.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const openNotes = async () => {
    if (!botId || notesBusy) return;
    setNotesBusy(true);
    setNotesStatus("");
    const result = await readNotes({ environmentId, input: { id: botId } });
    setNotesBusy(false);
    if (result._tag === "Success") {
      setNotes(result.value);
      setNotesText(result.value.text);
    } else {
      setNotesStatus(failureText(result, "These notes couldn't be read."));
    }
  };

  const saveNotes = async () => {
    if (!botId || !notes || notesBusy) return;
    setNotesBusy(true);
    setNotesStatus("");
    const result = await writeNotes({
      environmentId,
      input: { id: botId, text: notesText, revision: notes.revision },
    });
    setNotesBusy(false);
    if (result._tag === "Success") {
      setNotes(result.value);
      setNotesStatus("Notes saved.");
    } else {
      setNotesStatus(failureText(result, "These notes couldn't be saved. Try again."));
    }
  };

  const submit = async () => {
    if (busy) return;
    const localProblem = botDraftProblem(draft);
    if (localProblem) {
      setProblem(localProblem);
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      if (isEditing && botId) {
        const result = await updateBot({
          environmentId,
          input: botUpdateInputFromDraft(botId, draft),
        });
        if (result._tag === "Failure") {
          setProblem(failureText(result, "This bot couldn't be saved. Try again."));
          return;
        }
        navigation.goBack();
        return;
      }
      requestIdRef.current ??= uuidv4();
      const result = await createBot({
        environmentId,
        input: botCreateInputFromDraft(draft, requestIdRef.current),
      });
      if (result._tag === "Failure") {
        setProblem(failureText(result, "This bot couldn't be created. Try again."));
        return;
      }
      requestIdRef.current = null;
      navigation.dispatch(StackActions.replace("Bot", { environmentId, botId: result.value.id }));
    } finally {
      setBusy(false);
    }
  };

  const deleteBot = async () => {
    if (!botId || busy) return;
    setBusy(true);
    setProblem("");
    const result = await removeBot({ environmentId, input: { id: botId } });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureText(result, "This bot couldn't be deleted. Try again."));
      return;
    }
    // Clear the bot's isolated browser profile on the PC too.
    void clearProfile({ environmentId, input: { profileId: botId } });
    navigation.dispatch(StackActions.pop(2));
  };

  const thinkingLabel = thinkingLabelFromSelection(draft.modelSelection);
  const connectedAppRows = botConnectedAppRows(appsQuery.data?.apps ?? [], draft.apps);
  const toggleApp = (slug: string, enabled: boolean) => {
    patch({
      apps: enabled
        ? [...new Set([...draft.apps, slug])]
        : draft.apps.filter((candidate) => candidate !== slug),
    });
  };

  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar
        title={isEditing ? "Bot settings" : "New bot"}
        onBack={() => navigation.goBack()}
        confirm={{
          label: isEditing ? "Save" : "Create",
          disabled: busy || !draft.name.trim(),
          loading: busy,
          onPress: () => void submit(),
        }}
      />
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 32 }}
          keyboardShouldPersistTaps="handled"
        >
          {problem ? (
            <View className="rounded-[16px] border border-danger-border bg-danger/15 px-3.5 py-2.5">
              <Text className="text-sm text-danger-foreground">{problem}</Text>
            </View>
          ) : null}

          {/* Which PC (New bot only, when more than one is paired) */}
          {!isEditing && pcs.length > 1 ? (
            <View className="gap-2">
              <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
                Make it on
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {pcs.map((pc) => {
                  const selected = pc.environmentId === environmentId;
                  return (
                    <Pressable
                      key={pc.environmentId}
                      accessibilityRole="radio"
                      accessibilityLabel={`Make it on ${pc.environmentLabel}`}
                      accessibilityState={{ selected }}
                      className={`max-w-full rounded-full border px-3.5 py-2 active:opacity-70 ${
                        selected
                          ? "border-primary bg-primary/15"
                          : "border-border-subtle bg-grouped-card"
                      }`}
                      onPress={() => choosePc(pc.environmentId)}
                    >
                      <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
                        {pc.environmentLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* Templates (New bot only) */}
          {!isEditing ? (
            <View className="gap-2">
              <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
                Start from a template
              </Text>
              <RNScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}
              >
                {[null, ...SHARED_BOT_TEMPLATES].map((template) => {
                  const selected = (draft.template?.id ?? null) === (template?.id ?? null);
                  return (
                    <Pressable
                      key={template?.id ?? "blank"}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      className={`w-40 gap-1.5 rounded-[18px] border p-3 active:opacity-70 ${
                        selected
                          ? "border-primary bg-primary/15"
                          : "border-border-subtle bg-grouped-card"
                      }`}
                      onPress={() => pickTemplate(template)}
                    >
                      <View className="flex-row items-center gap-2">
                        <BotAvatar
                          avatar={
                            template ? { kind: "preset", id: template.picture } : DEFAULT_BOT_AVATAR
                          }
                          size={28}
                        />
                        <Text
                          className="min-w-0 flex-1 text-sm font-t3-bold text-foreground"
                          numberOfLines={1}
                        >
                          {template?.title ?? "Blank"}
                        </Text>
                      </View>
                      <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                        {template?.summary ?? "Your own name, picture and job."}
                      </Text>
                    </Pressable>
                  );
                })}
              </RNScrollView>
              {draft.template ? (
                <View className="gap-1 rounded-[16px] border border-border-subtle bg-grouped-card p-3">
                  {templateExtrasSummary(draft.template, draft.modelSelection !== null).map(
                    (line) => (
                      <Text key={line} className="text-xs text-foreground-muted">
                        • {line}
                      </Text>
                    ),
                  )}
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Name */}
          <View className="gap-1.5">
            <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
              Name
            </Text>
            <AppTextInput
              accessibilityLabel="Bot name"
              className="rounded-[16px] border border-border-subtle bg-grouped-card px-3.5 py-3 text-base text-foreground"
              placeholder="Comet"
              value={draft.name}
              maxLength={60}
              onChangeText={(name) => patch({ name })}
            />
          </View>

          {/* Picture */}
          <View className="gap-2">
            <View className="flex-row items-center justify-between px-1">
              <Text className="text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
                Picture
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => patch({ avatar: DEFAULT_BOT_AVATAR })}
              >
                <Text className="text-xs text-foreground-muted">Reset</Text>
              </Pressable>
            </View>
            <View className="gap-3 rounded-[20px] border border-border-subtle bg-grouped-card p-3">
              <View className="flex-row items-center gap-3">
                <BotAvatar avatar={draft.avatar} size={52} expression={previewExpression} />
                <View className="flex-1 flex-row gap-1.5">
                  {(
                    [
                      { id: "bot", label: "Bot" },
                      { id: "generate", label: "Generate" },
                      { id: "upload", label: "Upload" },
                    ] as const
                  ).map((tab) => (
                    <Pressable
                      key={tab.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: avatarTab === tab.id }}
                      className={`flex-1 items-center rounded-[12px] py-2 active:opacity-70 ${
                        avatarTab === tab.id ? "bg-primary" : "bg-secondary"
                      }`}
                      onPress={() => {
                        setAvatarTab(tab.id);
                        setAvatarProblem("");
                      }}
                    >
                      <Text
                        className={`text-xs font-t3-bold ${
                          avatarTab === tab.id ? "text-primary-foreground" : "text-foreground"
                        }`}
                      >
                        {tab.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {avatarTab === "bot" ? (
                <View className="gap-2.5">
                  <View className="flex-row flex-wrap justify-between gap-y-2">
                    {BOT_CHARACTER_IDS.map((character) => {
                      const selected =
                        draft.avatar.kind === "preset" && draft.avatar.id === character.id;
                      return (
                        <Pressable
                          key={character.id}
                          accessibilityRole="radio"
                          accessibilityLabel={character.label}
                          accessibilityState={{ selected }}
                          className={`w-[23.5%] items-center rounded-[14px] border py-2 active:opacity-70 ${
                            selected
                              ? "border-primary bg-primary/15"
                              : "border-transparent bg-secondary/40"
                          }`}
                          onPress={() => patch({ avatar: { kind: "preset", id: character.id } })}
                        >
                          <BotAvatar
                            avatar={{ kind: "preset", id: character.id }}
                            size={40}
                            expression={previewExpression}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                  <RNScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6, paddingHorizontal: 2 }}
                  >
                    {BOT_EXPRESSIONS.map((item) => {
                      const active = previewExpression === item.id;
                      return (
                        <Pressable
                          key={item.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          className={`rounded-full px-3 py-1 active:opacity-70 ${
                            active ? "bg-primary" : "bg-secondary"
                          }`}
                          onPress={() => setPreviewExpression(item.id)}
                        >
                          <Text
                            className={`text-xs font-t3-medium ${
                              active ? "text-primary-foreground" : "text-foreground-muted"
                            }`}
                          >
                            {item.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </RNScrollView>
                </View>
              ) : avatarTab === "generate" ? (
                <View className="gap-2">
                  <AppTextInput
                    accessibilityLabel="Picture description"
                    className="rounded-[14px] border border-border-subtle bg-screen px-3 py-2.5 text-sm text-foreground"
                    placeholder="A friendly cosmic owl wearing glasses…"
                    value={avatarPrompt}
                    maxLength={1_000}
                    onChangeText={setAvatarPrompt}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={avatarBusy || !avatarPrompt.trim()}
                    className="flex-row items-center justify-center gap-2 rounded-[14px] bg-primary py-2.5 active:opacity-70 disabled:opacity-40"
                    onPress={() => void generatePicture()}
                  >
                    {avatarBusy ? (
                      <AppActivityIndicator size="small" />
                    ) : (
                      <SymbolView
                        name="paintbrush"
                        size={16}
                        tintColorClassName="accent-primary-foreground"
                      />
                    )}
                    <Text className="text-sm font-t3-bold text-primary-foreground">
                      Generate picture
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={avatarBusy}
                  className="flex-row items-center justify-center gap-2 rounded-[14px] border border-border-subtle bg-secondary py-3 active:opacity-70"
                  onPress={() => void pickPhotoFromPhone()}
                >
                  {avatarBusy ? (
                    <AppActivityIndicator size="small" />
                  ) : (
                    <SymbolView name="photo" size={18} tintColorClassName="accent-foreground" />
                  )}
                  <Text className="text-sm font-t3-medium text-foreground">
                    Choose from phone gallery
                  </Text>
                </Pressable>
              )}

              {avatarProblem ? (
                <Text className="text-xs text-danger-foreground">{avatarProblem}</Text>
              ) : null}
            </View>
          </View>

          {/* Instructions */}
          <View className="gap-1.5">
            <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
              Instructions
            </Text>
            <AppTextInput
              accessibilityLabel="Bot instructions"
              className="min-h-28 rounded-[16px] border border-border-subtle bg-grouped-card px-3.5 py-3 text-base text-foreground"
              placeholder="What should this bot do, and how should it talk?"
              multiline
              textAlignVertical="top"
              value={draft.instructions}
              maxLength={16_000}
              onChangeText={(instructions) => patch({ instructions })}
            />
          </View>

          {/* Model & Thinking Level */}
          <View className="gap-1.5">
            <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
              Model & thinking level
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose model and thinking level"
              className="flex-row items-center gap-3 rounded-[20px] border border-border-subtle bg-grouped-card px-3.5 py-3.5 active:opacity-70"
              onPress={() => setModelPickerOpen(true)}
            >
              <View className="h-9 w-9 items-center justify-center rounded-full bg-secondary">
                <SymbolView name="brain" size={18} tintColorClassName="accent-primary" />
              </View>
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base font-t3-medium text-foreground" numberOfLines={1}>
                  {draft.modelSelection?.model ?? "Choose a model"}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {draft.modelSelection
                    ? thinkingLabel
                      ? `Thinking: ${thinkingLabel}`
                      : "Default thinking · Tap to change"
                    : "Tap to select model and thinking level"}
                </Text>
              </View>
              <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
            </Pressable>
            {isEditing ? (
              <Text className="px-1 text-xs text-foreground-muted">
                Applies to new conversations and scheduled automations.
              </Text>
            ) : null}
          </View>

          {/* Permissions */}
          <View className="gap-2">
            <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
              What this bot can do
            </Text>
            {BOT_PERMISSION_CHOICES.map((option) => {
              const selected = draft.permission === option.id;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  className={`flex-row items-center gap-3 rounded-[18px] border p-3.5 active:opacity-70 ${
                    selected
                      ? "border-primary bg-primary/15"
                      : "border-border-subtle bg-grouped-card"
                  }`}
                  onPress={() => patch({ permission: option.id })}
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-base font-t3-medium text-foreground">{option.label}</Text>
                    <Text className="text-xs text-foreground-muted">{option.description}</Text>
                  </View>
                  {selected ? (
                    <SymbolView
                      name="checkmark.circle.fill"
                      size={20}
                      tintColorClassName="accent-primary"
                    />
                  ) : (
                    <SymbolView
                      name="circle"
                      size={20}
                      tintColorClassName="accent-foreground-muted"
                    />
                  )}
                </Pressable>
              );
            })}
            {draft.permission === "full-access" ? (
              <View className="gap-2 rounded-[16px] border border-warning/40 bg-warning/10 p-3">
                <View className="flex-row gap-2">
                  <SymbolView
                    name="exclamationmark.triangle"
                    size={16}
                    tintColorClassName="accent-warning"
                  />
                  <Text className="flex-1 text-xs text-foreground">
                    This bot can use your whole PC without asking, including your files and saved
                    keys. Web pages it reads could try to trick it.
                  </Text>
                </View>
                <Pressable onPress={() => patch({ permission: "approval-required" })}>
                  <Text className="text-xs font-t3-bold text-primary underline">
                    Switch to Ask for approval
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {/* Edit-only desktop parity sections */}
          {isEditing && botId ? (
            <>
              {/* Memory, Notifications, Inbox Access toggles */}
              <View className="gap-1.5">
                <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
                  Behavior
                </Text>
                <View className="overflow-hidden rounded-[20px] border border-border-subtle bg-grouped-card">
                  <View className="flex-row items-center justify-between gap-3 px-3.5 py-3">
                    <Text className="flex-1 text-sm text-foreground">
                      Keep notes between conversations
                    </Text>
                    <ThemedSwitch
                      accessibilityLabel="Keep notes between conversations"
                      value={draft.memoryEnabled}
                      onValueChange={(memoryEnabled) => patch({ memoryEnabled })}
                    />
                  </View>
                  <View className="flex-row items-center justify-between gap-3 border-t border-border-subtle px-3.5 py-3">
                    <Text className="flex-1 text-sm text-foreground">
                      Notify me when this bot finishes or needs me
                    </Text>
                    <ThemedSwitch
                      accessibilityLabel="Notify me when this bot finishes or needs me"
                      value={draft.notificationsEnabled}
                      onValueChange={(notificationsEnabled) => patch({ notificationsEnabled })}
                    />
                  </View>
                  <View className="flex-row items-center justify-between gap-3 border-t border-border-subtle px-3.5 py-3">
                    <Text className="flex-1 text-sm text-foreground">
                      Let this bot read your Inbox, for briefs
                    </Text>
                    <ThemedSwitch
                      accessibilityLabel="Let this bot read your Inbox, for briefs"
                      value={draft.inboxAccess}
                      onValueChange={(inboxAccess) => patch({ inboxAccess })}
                    />
                  </View>
                </View>
              </View>

              {/* Connected Apps */}
              <View className="gap-1.5">
                <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
                  Connected apps
                </Text>
                <View className="gap-2 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5">
                  {appsQuery.data === undefined && !appsQuery.error ? (
                    <Text className="text-sm text-foreground-muted">Loading connected apps…</Text>
                  ) : connectedAppRows.length === 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      {appsQuery.data?.configured
                        ? "No apps are connected on your PC yet."
                        : "Connected apps aren't set up on your PC yet."}
                    </Text>
                  ) : (
                    <>
                      <Text className="text-xs text-foreground-muted">
                        This bot can read and draft in enabled apps. Sending always asks first.
                      </Text>
                      {connectedAppRows.map((app) => (
                        <View
                          key={app.slug}
                          className="flex-row items-center justify-between gap-3 border-t border-border-subtle pt-2.5"
                        >
                          <View className="min-w-0 flex-1">
                            <Text className="text-sm font-t3-medium text-foreground">
                              {app.name}
                            </Text>
                            {!app.connected ? (
                              <Text className="text-xs text-foreground-muted">
                                Not connected now
                              </Text>
                            ) : null}
                          </View>
                          <ThemedSwitch
                            accessibilityLabel={`Enable ${app.name}`}
                            value={draft.apps.includes(app.slug)}
                            onValueChange={(on) => toggleApp(app.slug, on)}
                          />
                        </View>
                      ))}
                    </>
                  )}
                </View>
              </View>

              {/* Skills */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Manage bot skills"
                className="flex-row items-center gap-3 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5 active:opacity-70"
                onPress={() =>
                  navigation.dispatch(StackActions.push("BotSkills", { environmentId, botId }))
                }
              >
                <View className="h-9 w-9 items-center justify-center rounded-full bg-secondary">
                  <SymbolView
                    name="wrench.and.screwdriver"
                    size={17}
                    tintColorClassName="accent-primary"
                  />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-t3-medium text-foreground">Skills</Text>
                  <Text className="text-xs text-foreground-muted">
                    View, toggle, create, and edit this bot's how-to skills
                  </Text>
                </View>
                <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
              </Pressable>

              {/* Notes (MEMORY.md) */}
              <View className="gap-1.5">
                <Text className="px-1 text-xs font-t3-bold tracking-[1px] text-foreground-muted uppercase">
                  Notes (Memory)
                </Text>
                <View className="gap-2.5 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5">
                  <Text className="text-xs text-foreground-muted">
                    What {draft.name || "this bot"} remembers between conversations.
                  </Text>
                  {notes === null ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={notesBusy}
                      className="flex-row items-center justify-center gap-2 rounded-[14px] border border-border-subtle bg-secondary py-2.5 active:opacity-70"
                      onPress={() => void openNotes()}
                    >
                      {notesBusy ? (
                        <AppActivityIndicator size="small" />
                      ) : (
                        <SymbolView
                          name="doc.text"
                          size={16}
                          tintColorClassName="accent-foreground"
                        />
                      )}
                      <Text className="text-sm font-t3-medium text-foreground">
                        View and edit notes
                      </Text>
                    </Pressable>
                  ) : (
                    <>
                      <AppTextInput
                        accessibilityLabel="Bot notes"
                        className="min-h-36 rounded-[14px] border border-border-subtle bg-screen px-3 py-2.5 text-xs text-foreground"
                        multiline
                        textAlignVertical="top"
                        value={notesText}
                        maxLength={256_000}
                        onChangeText={setNotesText}
                      />
                      <Pressable
                        accessibilityRole="button"
                        disabled={notesBusy || notesText === notes.text}
                        className="items-center rounded-[14px] bg-primary py-2.5 active:opacity-70 disabled:opacity-40"
                        onPress={() => void saveNotes()}
                      >
                        <Text className="text-sm font-t3-bold text-primary-foreground">
                          {notesBusy ? "Saving…" : "Save notes"}
                        </Text>
                      </Pressable>
                    </>
                  )}
                  {notesStatus ? (
                    <Text className="text-xs text-foreground-muted">{notesStatus}</Text>
                  ) : null}
                </View>
              </View>

              {/* Usage */}
              <View className="gap-1 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5">
                <Text className="text-xs font-t3-bold tracking-[0.8px] text-foreground-muted uppercase">
                  Usage
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {usage === null
                    ? "Counting…"
                    : `${formatBotTokens(usage.inputTokens)} tokens in, ${formatBotTokens(usage.outputTokens)} tokens out, across ${usage.threads} ${usage.threads === 1 ? "thread" : "threads"}.${usage.complete ? "" : " Some connections don't report usage."}`}
                </Text>
              </View>

              {/* Delete Bot */}
              <View className="gap-2 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5">
                {confirmDelete ? (
                  <>
                    <Text className="text-sm text-foreground">
                      Delete {existingBot?.name}, with all its threads, notes, skills, automations,
                      and browser sign-ins? This can't be undone.
                    </Text>
                    <View className="flex-row gap-2">
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        className="flex-1 items-center rounded-[14px] bg-danger py-2.5 active:opacity-70"
                        onPress={() => void deleteBot()}
                      >
                        <Text className="text-sm font-t3-bold text-danger-foreground">
                          Delete bot
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        className="flex-1 items-center rounded-[14px] border border-border-subtle bg-secondary py-2.5 active:opacity-70"
                        onPress={() => setConfirmDelete(false)}
                      >
                        <Text className="text-sm font-t3-medium text-foreground">Cancel</Text>
                      </Pressable>
                    </View>
                  </>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    className="flex-row items-center justify-center gap-2 rounded-[14px] border border-danger-border py-2.5 active:opacity-70"
                    onPress={() => setConfirmDelete(true)}
                  >
                    <SymbolView name="trash" size={16} tintColorClassName="accent-danger" />
                    <Text className="text-sm font-t3-bold text-danger-foreground">Delete bot…</Text>
                  </Pressable>
                )}
              </View>
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <BotModelPickerModal
        visible={modelPickerOpen}
        environmentId={environmentId}
        value={draft.modelSelection}
        onChange={(modelSelection) => patch({ modelSelection })}
        onClose={() => setModelPickerOpen(false)}
      />
    </View>
  );
}
