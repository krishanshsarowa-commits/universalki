import {
  parseBotTemplate,
  parseCouncilTemplate,
  type BotTemplate,
  type CouncilTemplate,
} from "./botTemplateFormat";

/** Every file in `templates/`, read as text when the app is built. */
const botFiles = import.meta.glob<string>("./templates/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});
const councilFile = import.meta.glob<string>("./templates/channels/council.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The ready-made bots, in the order their files give. One that can't be read is left out. */
export const BOT_TEMPLATES: ReadonlyArray<BotTemplate> = Object.entries(botFiles)
  .flatMap(([file, text]) => {
    try {
      return [parseBotTemplate(file, text)];
    } catch (error) {
      console.warn("A ready-made bot's file couldn't be read.", error);
      return [];
    }
  })
  .toSorted((a, b) => a.order - b.order || a.title.localeCompare(b.title));

function loadCouncil(): CouncilTemplate | null {
  const [entry] = Object.entries(councilFile);
  if (!entry) return null;
  try {
    return parseCouncilTemplate(entry[0], entry[1]);
  } catch (error) {
    console.warn("The council's file couldn't be read.", error);
    return null;
  }
}

export const COUNCIL_TEMPLATE: CouncilTemplate | null = loadCouncil();

/** The raw files, for the test that checks every one of them. */
export const TEMPLATE_FILES: Readonly<Record<string, string>> = { ...botFiles, ...councilFile };
