import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { ThreadId, type EnvironmentId, type ModelSelection } from "@t3tools/contracts";
import { deriveBotExpressionFromThreads } from "@t3tools/shared/universal/botMascot";
import { isChannelThreadId } from "@t3tools/shared/universal/chatWorkspace";
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { StatusPill } from "../../components/StatusPill";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { useThreadShells } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { BotAvatar } from "./BotAvatar";
import { BotModelPickerModal } from "./BotModelPickerModal";
import { EmptyLine } from "./BotsTabScreen";
import {
  botConversations,
  conversationTitle,
  formatSince,
  thinkingLabelFromSelection,
  type BotConversation,
} from "./botsModel";
import { universalBotStartThread } from "./botsState";
import { usePhoneBotPreviews, usePhoneBots } from "./useBotsData";

export type BotScreenParams = { readonly environmentId: EnvironmentId; readonly botId: string };

/** One bot: its conversations, newest first, and a new one started from the phone. */
export function BotScreen({ route }: StaticScreenProps<BotScreenParams>) {
  const { environmentId, botId } = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const now = useNowMinuteMs();
  const { bots, loaded } = usePhoneBots(environmentId);
  const bot = bots.find((candidate) => candidate.id === botId) ?? null;
  const previews = usePhoneBotPreviews(environmentId);
  const threads = useThreadShells().filter((thread) => thread.environmentId === environmentId);
  const botThreads = bot
    ? threads.filter(
        (thread) =>
          thread.projectId === bot.projectId &&
          thread.archivedAt === null &&
          !isChannelThreadId(thread.id),
      )
    : [];
  const conversations = bot ? botConversations(bot, botThreads, previews) : [];
  const start = useAtomCommand(universalBotStartThread, { reportFailure: false });
  const field = useRef<ComponentRef<typeof AppTextInput> | null>(null);
  // A retry after a dropped connection reuses the id, so it can't start a second conversation.
  const request = useRef<{ key: string; id: string } | null>(null);
  const [message, setMessage] = useState("");
  const [chosenModel, setChosenModel] = useState<ModelSelection | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const activeSelection = chosenModel ?? bot?.modelSelection ?? null;
  const activeThinkingLabel = thinkingLabelFromSelection(activeSelection);
  const botExpression = busy
    ? "thinking"
    : problem
      ? "error"
      : deriveBotExpressionFromThreads(botThreads, { nowMs: now, allowSleeping: true });

  const openThread = (threadId: string) =>
    navigation.dispatch(
      StackActions.push("Thread", { environmentId, threadId: ThreadId.make(threadId) }),
    );

  const send = async () => {
    const text = message.trim();
    if (!bot || !text || busy) return;
    if (request.current?.key !== text) request.current = { key: text, id: uuidv4() };
    setBusy(true);
    setProblem("");
    const result = await start({
      environmentId,
      input: {
        botId: bot.id,
        requestId: request.current.id,
        title: conversationTitle(text),
        firstMessage: text,
        ...(activeSelection ? { modelSelection: activeSelection } : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      setMessage("");
      request.current = null;
      openThread(result.value.threadId);
    } else {
      setProblem(
        activeSelection === null
          ? "Choose a model for this bot first."
          : "That message couldn't be sent. Your text is still here, so you can try again.",
      );
    }
  };

  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar
        title={bot?.name ?? "Bot"}
        subtitle={
          bot ? [bot.model, bot.thinkingLabel, bot.permission].filter(Boolean).join(" · ") : null
        }
        onBack={() => navigation.goBack()}
        actions={
          bot
            ? [
                {
                  accessibilityLabel: `Settings for ${bot.name}`,
                  icon: "gearshape",
                  onPress: () =>
                    navigation.dispatch(
                      StackActions.push("BotEditor", { environmentId, botId: bot.id }),
                    ),
                },
              ]
            : undefined
        }
      />
      {!bot ? (
        <EmptyLine text={loaded ? "This bot is no longer on your PC." : "Loading…"} />
      ) : (
        <KeyboardAvoidingView behavior="padding" className="flex-1">
          <ScrollView
            className="flex-1"
            contentContainerClassName="gap-2 px-3 pt-3"
            contentContainerStyle={{ paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
          >
            <View className="flex-row items-center gap-3 px-1 pb-2">
              <BotAvatar avatar={bot.avatar} size={52} expression={botExpression} />
              <Pressable
                accessibilityRole="button"
                className="flex-1 flex-row items-center justify-center gap-2 rounded-[16px] bg-primary px-4 py-3.5 active:opacity-70"
                onPress={() => field.current?.focus()}
              >
                <SymbolView name="plus" size={16} tintColorClassName="accent-primary-foreground" />
                <Text className="text-base font-t3-bold text-primary-foreground">
                  New conversation
                </Text>
              </Pressable>
            </View>
            <Text className="px-2 pt-2 text-xs font-t3-bold tracking-[1.2px] text-foreground-muted uppercase">
              Conversations
            </Text>
            {conversations.length === 0 ? (
              <EmptyLine text="No conversations yet. Send a message below to start one." />
            ) : (
              conversations.map((conversation) => (
                <ConversationRow
                  key={conversation.threadId}
                  conversation={conversation}
                  now={now}
                  onPress={() => openThread(conversation.threadId)}
                />
              ))
            )}
          </ScrollView>
          <View
            className="gap-1.5 border-t border-border-subtle bg-screen px-3 pt-2"
            style={{ paddingBottom: Math.max(insets.bottom, 10) }}
          >
            {problem ? (
              <Text className="px-2 text-sm text-danger-foreground">{problem}</Text>
            ) : null}
            <View className="flex-row items-center gap-2 px-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Change model and thinking level"
                className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-grouped-card px-3 py-1.5 active:opacity-70"
                onPress={() => setModelPickerOpen(true)}
              >
                <SymbolView name="brain" size={14} tintColorClassName="accent-primary" />
                <Text className="max-w-52 text-xs font-t3-medium text-foreground" numberOfLines={1}>
                  {activeSelection?.model ?? "Choose model"}
                  {activeThinkingLabel ? ` · ${activeThinkingLabel}` : ""}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                />
              </Pressable>
            </View>
            <View className="flex-row items-end gap-2 rounded-[24px] border border-border-subtle bg-grouped-card py-1.5 pr-1.5 pl-4">
              <AppTextInput
                ref={field}
                accessibilityLabel={`Message ${bot.name}`}
                className="max-h-36 min-h-10 flex-1 rounded-none border-0 bg-transparent px-0 py-2 text-base text-foreground"
                placeholder={`Message ${bot.name}…`}
                multiline
                value={message}
                onChangeText={setMessage}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send"
                disabled={!message.trim() || busy}
                className="h-10 w-10 items-center justify-center rounded-full bg-primary active:opacity-70 disabled:opacity-40"
                onPress={() => void send()}
              >
                {busy ? (
                  <AppActivityIndicator size="small" />
                ) : (
                  <SymbolView
                    name="arrow.up"
                    size={18}
                    tintColorClassName="accent-primary-foreground"
                  />
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      )}
      <BotModelPickerModal
        visible={modelPickerOpen}
        environmentId={environmentId}
        value={activeSelection}
        title="Model & thinking for chat"
        onChange={setChosenModel}
        onClose={() => setModelPickerOpen(false)}
      />
    </View>
  );
}

function ConversationRow(props: {
  readonly conversation: BotConversation;
  readonly now: number;
  readonly onPress: () => void;
}) {
  const { conversation } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Conversation ${conversation.title}`}
      className="gap-1 rounded-[20px] border border-border-subtle bg-grouped-card p-3.5 active:opacity-70"
      onPress={props.onPress}
    >
      <View className="flex-row items-baseline justify-between gap-2">
        <Text className="shrink text-base font-t3-medium text-foreground" numberOfLines={1}>
          {conversation.title}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {formatSince(conversation.lastActive, props.now)}
        </Text>
      </View>
      <View className="flex-row items-center gap-1.5">
        {conversation.activity === "working" ? <AppActivityIndicator size="small" /> : null}
        <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
          {conversation.activity === "working"
            ? `Working${conversation.text ? ` · ${conversation.text}` : ""}`
            : conversation.text}
        </Text>
      </View>
      {conversation.activity === "waiting" ? (
        <View className="flex-row">
          <StatusPill
            label="Waiting for you"
            pillClassName="bg-update"
            textClassName="text-update-foreground"
            size="compact"
          />
        </View>
      ) : null}
    </Pressable>
  );
}
