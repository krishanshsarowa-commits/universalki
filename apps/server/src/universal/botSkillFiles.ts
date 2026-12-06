import {
  BOT_SKILL_FILE,
  BOT_SKILLS_FOLDER,
  isBotSkillName,
  parseBotSkill,
} from "@t3tools/shared/universal/botSkills";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** A file larger than this isn't a how-to note, whoever wrote it. */
const MAX_SKILL_FILE_BYTES = 1_048_576;

export interface BotSkillFile {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly text: string;
}

export const botSkillFolder = Effect.fn("botSkillFiles.folder")(function* (
  botFolder: string,
  name: string,
) {
  const path = yield* Path.Path;
  return path.join(botFolder, BOT_SKILLS_FOLDER, name);
});

/** Undefined when it's missing or can't be read, because a bot can leave anything in its folder. */
export const readBotSkillFile = Effect.fn("botSkillFiles.read")(function* (
  botFolder: string,
  name: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(yield* botSkillFolder(botFolder, name), BOT_SKILL_FILE);
  const readable = yield* fs.stat(file).pipe(
    Effect.map((info) => info.type === "File" && Number(info.size) <= MAX_SKILL_FILE_BYTES),
    Effect.orElseSucceed(() => false),
  );
  if (!readable) return undefined;
  return yield* fs.readFileString(file).pipe(
    Effect.map((text): BotSkillFile | undefined => {
      const parsed = parseBotSkill(text);
      return { name, description: parsed.description, body: parsed.body, text };
    }),
    Effect.orElseSucceed(() => undefined),
  );
});

/** Every readable skill in a bot's folder, by name. The folder's name is what identifies it. */
export const listBotSkillFiles = Effect.fn("botSkillFiles.list")(function* (botFolder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs
    .readDirectory(path.join(botFolder, BOT_SKILLS_FOLDER))
    .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
  const found = yield* Effect.forEach(
    names.filter(isBotSkillName).toSorted(),
    (name) => readBotSkillFile(botFolder, name),
    { concurrency: 4 },
  );
  return found.filter((skill): skill is BotSkillFile => skill !== undefined);
});
