import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, UniversalChannel, UniversalChannelMessage } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from "react";
import { Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";
import { GalaxyBackdrop } from "../GalaxyBackdrop";
import { BotAvatar } from "./BotAvatar";
import { EmptyLine } from "./BotsTabScreen";
import {
  applyMention,
  channelAuthor,
  channelComposerHint,
  channelMembers,
  channelNext,
  mentionOptions,
  mentionQueryAt,
  mergeChannelMessages,
  messageParts,
  type MentionOption,
  type PhoneBot,
} from "./botsModel";
import { universalChannelMessages, universalChannelSend, universalChannelStop } from "./botsState";
import { ChannelAppRequestCards } from "../waiting/AppRequestCards";
import { universalChannelContinue } from "../waiting/waitingState";
import { usePhoneBots, usePhoneChannels } from "./useBotsData";

export type ChannelScreenParams = {
  readonly environmentId: EnvironmentId;
  readonly channelId: string;
};

const PAGE = 100;

/** A channel: several bots and you. Read, send, and stop the bots that are replying. */
export function ChannelScreen({ route }: StaticScreenProps<ChannelScreenParams>) {
  const { environmentId, channelId } = route.params;
  const navigation = useNavigation();
  const { channels, loaded } = usePhoneChannels(environmentId);
  const { bots } = usePhoneBots(environmentId);
  const channel = channels.find((candidate) => candidate.id === channelId) ?? null;
  // Lead first, which is also the order they answer in.
  const members = channel ? channelMembers(channel, bots) : [];
  return (
    <View className="flex-1 bg-screen">
      <GalaxyBackdrop kind="reading" />
      <AppBar
        title={channel?.name ?? "Channel"}
        subtitle={members.map((member) => member.name).join(", ") || null}
        onBack={() => navigation.goBack()}
      />
      {channel ? (
        <ChannelConversation
          environmentId={environmentId}
          channel={channel}
          bots={bots}
          members={members}
        />
      ) : (
        <EmptyLine text={loaded ? "This channel is no longer on your PC." : "Loading…"} />
      )}
    </View>
  );
}

function ChannelConversation(props: {
  readonly environmentId: EnvironmentId;
  readonly channel: UniversalChannel;
  readonly bots: ReadonlyArray<PhoneBot>;
  readonly members: ReadonlyArray<PhoneBot>;
}) {
  const { environmentId, channel, members } = props;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const botsById = new Map(props.bots.map((bot) => [bot.id, bot]));
  const read = useAtomCommand(universalChannelMessages, { reportFailure: false });
  const sendMessage = useAtomCommand(universalChannelSend, { reportFailure: false });
  const stopAll = useAtomCommand(universalChannelStop, { reportFailure: false });
  const carryOn = useAtomCommand(universalChannelContinue, { reportFailure: false });
  const [messages, setMessages] = useState<ReadonlyArray<UniversalChannelMessage>>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState("");
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [busy, setBusy] = useState(false);
  // A retry after a dropped connection reuses the id, so the message isn't posted twice.
  const request = useRef<{ key: string; id: string } | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const field = useRef<ComponentRef<typeof AppTextInput> | null>(null);

  // Up to the message the live channel list says is newest, which is what tells this to read again.
  const readNewest = useEffectEvent((lastSeq: number) =>
    read({ environmentId, input: { id: channel.id, limit: PAGE, beforeSeq: lastSeq + 1 } }).then(
      (result) => {
        setLoading(false);
        if (result._tag === "Failure") {
          setProblem("This channel couldn't be read. It tries again when something new arrives.");
          return;
        }
        setProblem("");
        setMessages((known) => mergeChannelMessages(known, result.value.messages));
      },
    ),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the live channel list says a new message exists, and its text is read from the PC, as the PC's channel page does.
  useEffect(() => {
    void readNewest(channel.lastSeq);
  }, [channel.lastSeq]);

  // Typing @ offers who to mention, as the PC's message box does.
  const mention = mentionQueryAt(text, caret);
  const options = mention ? mentionOptions(mention.query, members) : [];
  const pick = (option: MentionOption) => {
    if (!mention) return;
    const next = applyMention(text, mention, caret, option.name);
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => field.current?.setSelection(next.caret, next.caret));
  };

  const send = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (request.current?.key !== trimmed) request.current = { key: trimmed, id: uuidv4() };
    setBusy(true);
    const result = await sendMessage({
      environmentId,
      input: { id: channel.id, requestId: request.current.id, text: trimmed },
    });
    setBusy(false);
    if (result._tag === "Success") {
      setText("");
      setCaret(0);
      request.current = null;
      setProblem("");
      setMessages((known) => mergeChannelMessages(known, [result.value]));
    } else {
      setProblem("That message couldn't be sent. Your text is still here, so you can try again.");
    }
  };

  const replying = channel.active ? botsById.get(channel.active.botId) : undefined;
  const activeThreadId = channel.active?.threadId ?? null;
  const next = channelNext(channel, botsById);

  return (
    <KeyboardAvoidingView behavior="padding" className="flex-1">
      <ScrollView
        ref={scroller}
        className="flex-1"
        contentContainerClassName="gap-3 px-3 pt-3"
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}
      >
        {loading ? <EmptyLine text="Loading messages…" /> : null}
        {!loading && messages.length === 0 ? (
          <EmptyLine text="No messages yet. Say something below." />
        ) : null}
        {messages.map((message) => (
          <ChannelMessageRow key={message.id} message={message} bots={botsById} members={members} />
        ))}
        {channel.active ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open the reply in progress"
            className="flex-row items-center gap-2.5 px-1"
            onPress={() =>
              activeThreadId
                ? navigation.dispatch(
                    StackActions.push("Thread", { environmentId, threadId: activeThreadId }),
                  )
                : undefined
            }
          >
            {replying ? (
              <BotAvatar avatar={replying.avatar} size={30} expression="working" />
            ) : null}
            <AppActivityIndicator size="small" />
            <View className="min-w-0 flex-1">
              <Text className="text-sm text-foreground-muted">
                {replying?.name ?? "A bot"} is replying… tap to watch
              </Text>
              {next ? <Text className="text-xs text-foreground-muted">{next}</Text> : null}
            </View>
          </Pressable>
        ) : null}
        {channel.paused ? (
          <View className="gap-2 px-2">
            <Text className="text-sm text-foreground-muted">
              The bots have paused after a long exchange. They wait for you before going on.
            </Text>
            <View className="flex-row">
              <Pressable
                accessibilityRole="button"
                className="rounded-full bg-primary px-4 py-2 active:opacity-70"
                onPress={() =>
                  void carryOn({ environmentId, input: { id: channel.id } }).then((result) =>
                    result._tag === "Failure"
                      ? setProblem("Your PC didn't get that. Try again.")
                      : undefined,
                  )
                }
              >
                <Text className="text-sm font-t3-bold text-primary-foreground">
                  Let them carry on
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>
      <ChannelAppRequestCards environmentId={environmentId} channelId={channel.id} />
      <View
        className="gap-1.5 border-t border-border-subtle bg-screen px-3 pt-2"
        style={{ paddingBottom: Math.max(insets.bottom, 10) }}
      >
        {problem ? <Text className="px-2 text-sm text-danger-foreground">{problem}</Text> : null}
        {channel.active ? (
          <View className="flex-row justify-end">
            <Pressable
              accessibilityRole="button"
              className="flex-row items-center gap-1.5 rounded-full border border-danger-border bg-danger px-3 py-1.5 active:opacity-70"
              onPress={() => void stopAll({ environmentId, input: { id: channel.id } })}
            >
              <SymbolView
                name="stop.fill"
                size={12}
                tintColorClassName="accent-danger-foreground"
              />
              <Text className="text-sm font-t3-medium text-danger-foreground">Stop all</Text>
            </Pressable>
          </View>
        ) : null}
        {options.length > 0 ? (
          <View
            accessibilityLabel="Who to mention"
            className="flex-row flex-wrap gap-2"
            accessibilityRole="list"
          >
            {options.map((option) => (
              <Pressable
                key={option.bot?.id ?? option.name}
                accessibilityRole="button"
                accessibilityLabel={`Mention ${option.name}`}
                className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-grouped-card py-1 pr-3 pl-1 active:opacity-70"
                onPress={() => pick(option)}
              >
                {option.bot ? (
                  <BotAvatar avatar={option.bot.avatar} size={24} />
                ) : (
                  <View className="h-6 w-6 items-center justify-center">
                    <Text className="text-sm font-t3-bold text-primary">@</Text>
                  </View>
                )}
                <Text className="text-sm text-foreground">
                  {option.bot ? option.name : "everyone"}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View className="flex-row items-end gap-2 rounded-[24px] border border-border-subtle bg-grouped-card py-1.5 pr-1.5 pl-4">
          <AppTextInput
            ref={field}
            accessibilityLabel={`Message ${channel.name}`}
            className="max-h-36 min-h-10 flex-1 rounded-none border-0 bg-transparent px-0 py-2 text-base text-foreground"
            placeholder={channelComposerHint(channel, members)}
            multiline
            value={text}
            onChangeText={setText}
            onSelectionChange={(event) => setCaret(event.nativeEvent.selection.end)}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={!text.trim() || busy}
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
  );
}

function ChannelMessageRow(props: {
  readonly message: UniversalChannelMessage;
  readonly bots: ReadonlyMap<string, PhoneBot>;
  readonly members: ReadonlyArray<PhoneBot>;
}) {
  const author = channelAuthor(props.message, props.bots);
  const parts = messageParts(props.message.text, props.members);
  if (author.person) {
    return (
      <View className="ml-14 self-end rounded-[18px] bg-user-bubble px-4 py-3">
        <Text className="text-base text-user-bubble-foreground">
          {parts.map((part) =>
            part.mention ? (
              <Text key={part.start} className="font-t3-bold text-user-bubble-foreground">
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
        </Text>
      </View>
    );
  }
  return (
    <View className="flex-row gap-2.5 pr-6">
      {author.avatar ? <BotAvatar avatar={author.avatar} size={30} /> : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-xs font-t3-bold text-primary">{author.name}</Text>
        <Text
          className={
            props.message.failed ? "text-base text-danger-foreground" : "text-base text-foreground"
          }
          selectable
        >
          {parts.map((part) =>
            part.mention ? (
              <Text key={part.start} className="font-t3-bold text-primary">
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
          {props.message.stopped ? " (stopped)" : ""}
        </Text>
      </View>
    </View>
  );
}
