import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { ThreadId, type EnvironmentId, type UniversalBotSkillDraft } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomCommand } from "../../state/use-atom-command";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { BotAvatar } from "../bots/BotAvatar";
import { usePhoneBots } from "../bots/useBotsData";
import { setAsideSkillOffer, universalBotSaveSkill, universalBotSkillDraft } from "./waitingState";

export type SaveSkillParams = {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly offerKey: string;
};

type Step =
  | { readonly kind: "writing" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly draft: UniversalBotSkillDraft }
  | { readonly kind: "saved"; readonly name: string };

const failureText = (cause: unknown, fallback: string) => {
  const message = (cause as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
};

/**
 * The bot writes down how it did a task; you read it, then save it as a skill or leave it.
 * Changing the words stays on the PC, as bot editing does.
 */
export function SaveSkillScreen({ route }: StaticScreenProps<SaveSkillParams>) {
  const { environmentId, botId, threadId, runId, offerKey } = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { bots } = usePhoneBots(environmentId);
  const bot = bots.find((candidate) => candidate.id === botId) ?? null;
  const botName = bot?.name ?? "The bot";
  const askDraft = useAtomCommand(universalBotSkillDraft, { reportFailure: false });
  const save = useAtomCommand(universalBotSaveSkill, { reportFailure: false });
  const [step, setStep] = useState<Step>({ kind: "writing" });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  const write = useEffectEvent(() =>
    askDraft({
      environmentId,
      input: { botId, threadId: ThreadId.make(threadId), runId },
    }).then((result) =>
      setStep(
        result._tag === "Success"
          ? { kind: "ready", draft: result.value }
          : {
              kind: "failed",
              message: failureText(result.cause, "The draft couldn't be written. Try again."),
            },
      ),
    ),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bot is asked to write the draft once, when this page opens for a run, as the PC's Save how you did this does.
  useEffect(() => {
    void write();
  }, []);

  const writeAgain = () => {
    setStep({ kind: "writing" });
    void write();
  };

  const saveDraft = async (draft: UniversalBotSkillDraft) => {
    if (saving) return;
    setSaving(true);
    setProblem("");
    const result = await save({
      environmentId,
      input: {
        botId,
        originalName: draft.updates?.name ?? null,
        name: draft.name,
        description: draft.description,
        body: draft.body,
        enabled: draft.updates?.enabled ?? true,
        revision: draft.updates?.revision ?? null,
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      setAsideSkillOffer(offerKey);
      setStep({ kind: "saved", name: draft.name });
    } else {
      setProblem(failureText(result.cause, "The skill couldn't be saved. Try again."));
    }
  };

  const updating = step.kind === "ready" ? step.draft.updates : null;
  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar
        title={updating ? `Update ${updating.name}` : "Save as a skill"}
        subtitle={botName}
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-2.5 px-3.5 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 90 }}
      >
        {bot ? (
          <View className="flex-row items-center gap-3 px-1">
            <BotAvatar avatar={bot.avatar} size={40} />
            <Text className="shrink text-sm text-foreground-muted">
              {step.kind === "writing"
                ? `${botName} is writing down how it did this. This can take a few minutes.`
                : step.kind === "ready"
                  ? `${botName} wrote down how it did this. Read it, then save it or leave it.`
                  : step.kind === "saved"
                    ? `Saved as ${step.name}. ${botName} will read it before a task it fits.`
                    : "The draft couldn't be written."}
            </Text>
          </View>
        ) : null}
        {step.kind === "writing" ? (
          <View className="items-center pt-10">
            <AppActivityIndicator />
          </View>
        ) : null}
        {step.kind === "failed" ? (
          <>
            <Text className="px-1 text-sm text-danger-foreground">{step.message}</Text>
            <PageButton label="Try again" primary onPress={writeAgain} />
          </>
        ) : null}
        {step.kind === "ready" ? (
          <>
            <Field label="NAME" value={step.draft.name} />
            <Field label="WHEN TO USE IT" value={step.draft.description} />
            <Field label="HOW" value={step.draft.body} small />
            <Text className="px-1 text-xs text-foreground-muted">
              To change it, edit the skill on your PC after saving.
            </Text>
            {problem ? (
              <Text className="px-1 text-sm text-danger-foreground">{problem}</Text>
            ) : null}
            <View className="flex-row gap-2.5 pt-1">
              <PageButton
                label={saving ? "Saving…" : "Save skill"}
                primary
                disabled={saving}
                onPress={() => void saveDraft(step.draft)}
              />
              <PageButton label="Leave it" disabled={saving} onPress={() => navigation.goBack()} />
            </View>
          </>
        ) : null}
        {step.kind === "saved" ? (
          <PageButton label="Done" primary onPress={() => navigation.goBack()} />
        ) : null}
      </ScrollView>
    </View>
  );
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly small?: boolean;
}) {
  return (
    <View className="gap-1 rounded-[18px] border border-border-subtle bg-grouped-card px-4 py-3">
      <Text className="text-[11px] font-t3-bold tracking-[1.1px] text-foreground-muted">
        {props.label}
      </Text>
      <Text
        className={props.small ? "text-sm text-foreground" : "text-base text-foreground"}
        selectable
      >
        {props.value}
      </Text>
    </View>
  );
}

function PageButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      className={
        props.primary
          ? "flex-1 items-center rounded-[16px] bg-primary py-3.5 active:opacity-70 disabled:opacity-40"
          : "flex-1 items-center rounded-[16px] border border-border-subtle bg-grouped-card py-3.5 active:opacity-70 disabled:opacity-40"
      }
      onPress={props.onPress}
    >
      <Text
        className={
          props.primary
            ? "text-base font-t3-bold text-primary-foreground"
            : "text-base font-t3-medium text-foreground"
        }
      >
        {props.label}
      </Text>
    </Pressable>
  );
}
