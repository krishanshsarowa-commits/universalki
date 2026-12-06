/**
 * Ready-made bots and channels are plain Markdown files in `templates/`, so adding one needs no
 * code. This reads them. A file it can't read is reported by name, and the app leaves it out.
 */

export interface TemplateSkill {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

export interface TemplateAutomation {
  readonly title: string;
  readonly prompt: string;
  readonly schedule: {
    readonly type: "fixed_time";
    readonly timeOfDay: string;
    readonly weekdays?: ReadonlyArray<number>;
  };
  /** The schedule as the file says it, such as "every day at 09:00". */
  readonly when: string;
}

export interface BotTemplate {
  readonly id: string;
  readonly order: number;
  readonly name: string;
  readonly title: string;
  readonly picture: string;
  readonly summary: string;
  /** Something the person must do for it to work, such as switching on an app. */
  readonly note: string | null;
  readonly instructions: string;
  readonly skills: ReadonlyArray<TemplateSkill>;
  readonly automations: ReadonlyArray<TemplateAutomation>;
}

export interface CouncilSeat {
  readonly name: string;
  readonly picture: string;
  readonly instructions: string;
}

export interface CouncilTemplate {
  readonly name: string;
  readonly summary: string;
  readonly instructions: string;
  readonly lead: CouncilSeat;
  readonly members: readonly [CouncilSeat, CouncilSeat];
}

/** A problem in a template file, named so whoever wrote it can find it. */
function templateProblem(file: string, problem: string): Error {
  return new Error(`${file}: ${problem}`);
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** The limits the server checks, so a template can't fail only when it's used. */
export const TEMPLATE_LIMITS = {
  name: 60,
  instructions: 16_000,
  skillName: 64,
  skillDescription: 1_024,
  skillBody: 256_000,
  skills: 10,
  automations: 5,
  automationTitle: 200,
} as const;

function frontMatter(file: string, text: string): { fields: Map<string, string>; rest: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) throw templateProblem(file, "it must start with a --- header.");
  const fields = new Map<string, string>();
  for (const line of match[1]!.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const field = /^([a-z]+):\s*(.*)$/i.exec(line);
    if (!field) throw templateProblem(file, `this header line isn't "name: value": ${line}`);
    fields.set(field[1]!.toLowerCase(), field[2]!.trim());
  }
  return { fields, rest: text.slice(match[0].length) };
}

interface Section {
  readonly heading: string;
  readonly body: string;
}

function sections(text: string): ReadonlyArray<Section> {
  const found: Array<Section> = [];
  const parts = text.split(/^## +(.+?)\s*$/m);
  for (let index = 1; index < parts.length; index += 2) {
    found.push({ heading: parts[index]!, body: (parts[index + 1] ?? "").trim() });
  }
  return found;
}

/** "Key: value" lines at the top of a section, then the rest. */
function leadingField(
  file: string,
  section: Section,
  key: string,
): { value: string; rest: string } {
  const match = new RegExp(`^${key}:[ \\t]*(.+)\\r?\\n?`, "i").exec(section.body);
  if (!match) {
    throw templateProblem(file, `"${section.heading}" must start with a "${key}:" line.`);
  }
  return { value: match[1]!.trim(), rest: section.body.slice(match[0].length).trim() };
}

const required = (file: string, fields: Map<string, string>, key: string): string => {
  const value = fields.get(key);
  if (!value) throw templateProblem(file, `the header needs "${key}".`);
  return value;
};

const checkName = (file: string, name: string) => {
  if (name.length > TEMPLATE_LIMITS.name) {
    throw templateProblem(file, `the name "${name}" is longer than 60 characters.`);
  }
};

const checkInstructions = (file: string, what: string, text: string) => {
  if (!text) throw templateProblem(file, `${what} are empty.`);
  if (text.length > TEMPLATE_LIMITS.instructions) {
    throw templateProblem(file, `${what} are longer than 16,000 characters.`);
  }
};

/** "every day at 09:00", "weekdays at 07:30" or "every Monday at 08:00". */
export function parseSchedule(file: string, text: string): TemplateAutomation["schedule"] {
  const match = /^(every day|weekdays|every ([a-z]+)) at ([01]\d|2[0-3]):([0-5]\d)$/i.exec(text);
  if (!match) {
    throw templateProblem(
      file,
      `the schedule "${text}" must be "every day at HH:MM", "weekdays at HH:MM" or "every Monday at HH:MM".`,
    );
  }
  const timeOfDay = `${match[3]}:${match[4]}`;
  const kind = match[1]!.toLowerCase();
  if (kind === "every day") return { type: "fixed_time", timeOfDay };
  if (kind === "weekdays") return { type: "fixed_time", timeOfDay, weekdays: [1, 2, 3, 4, 5] };
  const day = WEEKDAYS.indexOf(match[2]!.toLowerCase());
  if (day === -1) throw templateProblem(file, `"${match[2]}" isn't a day of the week.`);
  return { type: "fixed_time", timeOfDay, weekdays: [day] };
}

export function parseBotTemplate(file: string, text: string): BotTemplate {
  const { fields, rest } = frontMatter(file, text);
  const name = required(file, fields, "name");
  checkName(file, name);
  const order = Number(fields.get("order") ?? "1000");
  let instructions = "";
  const skills: Array<TemplateSkill> = [];
  const automations: Array<TemplateAutomation> = [];
  for (const section of sections(rest)) {
    const skill = /^Skill:\s*(.+)$/i.exec(section.heading);
    const automation = /^Automation:\s*(.+)$/i.exec(section.heading);
    if (/^Instructions$/i.test(section.heading)) {
      instructions = section.body;
    } else if (skill) {
      const skillName = skill[1]!.trim();
      if (!SKILL_NAME.test(skillName) || skillName.length > TEMPLATE_LIMITS.skillName) {
        throw templateProblem(
          file,
          `the skill name "${skillName}" must be lowercase words joined by hyphens.`,
        );
      }
      const { value: description, rest: body } = leadingField(file, section, "Description");
      if (description.length > TEMPLATE_LIMITS.skillDescription || !body) {
        throw templateProblem(
          file,
          `the skill "${skillName}" needs a short description and steps.`,
        );
      }
      skills.push({ name: skillName, description, body });
    } else if (automation) {
      const title = automation[1]!.trim();
      if (title.length > TEMPLATE_LIMITS.automationTitle) {
        throw templateProblem(file, `the automation title "${title}" is too long.`);
      }
      const { value: when, rest: prompt } = leadingField(file, section, "Schedule");
      if (!prompt) throw templateProblem(file, `the automation "${title}" has no prompt.`);
      automations.push({ title, prompt, schedule: parseSchedule(file, when), when });
    } else {
      throw templateProblem(file, `"## ${section.heading}" isn't a section a bot template has.`);
    }
  }
  checkInstructions(file, "the instructions", instructions);
  if (skills.length > TEMPLATE_LIMITS.skills) {
    throw templateProblem(file, "a template can bring at most 10 skills.");
  }
  if (automations.length > TEMPLATE_LIMITS.automations) {
    throw templateProblem(file, "a template can bring at most 5 automations.");
  }
  if (new Set(skills.map((candidate) => candidate.name)).size !== skills.length) {
    throw templateProblem(file, "two skills have the same name.");
  }
  return {
    id: file.replace(/^.*\//, "").replace(/\.md$/, ""),
    order: Number.isFinite(order) ? order : 1000,
    name,
    title: required(file, fields, "title"),
    picture: required(file, fields, "picture"),
    summary: required(file, fields, "summary"),
    note: fields.get("note") || null,
    instructions,
    skills,
    automations,
  };
}

function seat(file: string, name: string, section: Section): CouncilSeat {
  checkName(file, name);
  const { value: picture, rest: instructions } = leadingField(file, section, "Picture");
  checkInstructions(file, `${name}'s instructions`, instructions);
  return { name, picture, instructions };
}

export function parseCouncilTemplate(file: string, text: string): CouncilTemplate {
  const { fields, rest } = frontMatter(file, text);
  let instructions = "";
  let lead: CouncilSeat | null = null;
  const members: Array<CouncilSeat> = [];
  for (const section of sections(rest)) {
    const leadHeading = /^Lead:\s*(.+)$/i.exec(section.heading);
    const memberHeading = /^Member:\s*(.+)$/i.exec(section.heading);
    if (/^Shared instructions$/i.test(section.heading)) instructions = section.body;
    else if (leadHeading) lead = seat(file, leadHeading[1]!.trim(), section);
    else if (memberHeading) members.push(seat(file, memberHeading[1]!.trim(), section));
    else {
      throw templateProblem(file, `"## ${section.heading}" isn't a section a council has.`);
    }
  }
  if (!lead || members.length !== 2) {
    throw templateProblem(file, "a council needs one lead and two members.");
  }
  checkInstructions(file, "the shared instructions", instructions);
  return {
    name: required(file, fields, "name"),
    summary: required(file, fields, "summary"),
    instructions,
    lead,
    members: [members[0]!, members[1]!],
  };
}

/** Puts the names the person chose, and each bot's model, into a council's words. */
export function fillCouncilText(
  text: string,
  names: { readonly lead: string; readonly member1: string; readonly member2: string },
  models: string,
): string {
  return text
    .replaceAll("{{lead}}", names.lead)
    .replaceAll("{{member1}}", names.member1)
    .replaceAll("{{member2}}", names.member2)
    .replaceAll("{{models}}", models)
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}
