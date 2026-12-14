/** `/guide`: the guide assembled from the parts of `texts.ts` that the agent and the chat can serve. */
import { COMMAND_PREFIX, WORD } from "./commands.ts";
import * as texts from "./texts.ts";
import { fill, type Named, type Names, named } from "./texts.ts";

/** What the agent and the chat have, each read from a capability: a part appears when its flag is on. */
export interface GuideOffer {
  /** The agent keeps a record of trust (`folderTrust`). */
  readonly folderTrust: boolean;
  /** The agent has a bypass mode (`permissionModes.bypass` is not null). */
  readonly bypass: boolean;
  /** The agent has a plan mode (`permissionModes.plan` is not null). */
  readonly plan: boolean;
  /** The agent's command that sets the model (`AgentWords.model`), when it lists models; else null. */
  readonly modelWord: string | null;
  /** The same for the effort level (`AgentWords.effort`), when the agent has levels; else null. */
  readonly effortWord: string | null;
  /** The same for the advisor (`AgentWords.advisor`), when the agent has one; else null. */
  readonly advisorWord: string | null;
  /** The agent has commands of its own (`commands`). */
  readonly commands: boolean;
  /** The agent asks questions (`questions`). */
  readonly questions: boolean;
  /** The agent runs background tasks (`backgroundTasks`). */
  readonly backgroundTasks: boolean;
  /** The agent lists its sessions (`sessionListing`). */
  readonly sessionListing: boolean;
  /** The agent copies a session and the chat opens a thread for it (`sessionForks`, `threadOpen`). */
  readonly forks: boolean;
  /** The agent lists what a session loaded (`loadedContext`). */
  readonly loadedContext: boolean;
  /** The chat shows a file (`fileUpload`). */
  readonly fileUpload: boolean;
  /** The chat has a picker and a search for `/open` (a provider `openFile`); without it only `/open <path>` is offered. */
  readonly filePicker: boolean;
  /** With `fileUpload`: the most bytes a shared file holds (`fileLimit`). */
  readonly fileLimit?: number;
  /** The chat shows lists and files in a thread, and the agent keeps a record of trust (`/diff`). */
  readonly diff: boolean;
  /** The agent goes back to a prompt and the chat shows lists in a thread (`/rewind`). */
  readonly rewind: boolean;
  /** The agent suggests a next prompt and the chat shows lists in a thread (`/next`). */
  readonly next: boolean;
  /** The chat tags a thread (`threadTags`). */
  readonly threadTags: boolean;
  /** The chat pins a thread (`threadPins`). */
  readonly threadPins: boolean;
  /** The chat deletes a thread (`threadDelete`). */
  readonly threadDelete: boolean;
  /** The chat cleans a channel (`channelClean`). */
  readonly channelClean: boolean;
  /** The agent reads a shell command's output (`shell`) and the instance has not turned it off. */
  readonly shell: boolean;
  /** pardner can update itself: the host gave the daemon a way to (`/pardner`). */
  readonly updates: boolean;
}

/** `a`, `a and b`, `a, b and c`. */
function joined(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The guide for these names, with only the parts `offered` says the pair can serve. */
export function guideText(names: Names, offered: GuideOffer): string {
  const say = (text: string | Named): string =>
    typeof text === "string" ? text : named(text, names);

  const start = [
    texts.GUIDE_START,
    say(offered.folderTrust ? texts.GUIDE_BIND_TRUSTED : texts.GUIDE_BIND_ANY),
    say(texts.GUIDE_FIRST_MESSAGE),
  ];

  const approvals = [
    say(texts.GUIDE_PERMISSION),
    ...(offered.questions ? [say(texts.GUIDE_QUESTION)] : []),
  ];

  const sessions =
    texts.GUIDE_SESSIONS_STATUS +
    (offered.backgroundTasks ? texts.GUIDE_SESSIONS_TASKS : "") +
    texts.GUIDE_SESSIONS_STOP +
    (offered.sessionListing ? ` ${texts.GUIDE_SESSIONS_RESUME}` : "") +
    (offered.loadedContext ? ` ${texts.GUIDE_SESSIONS_LOADED}` : "") +
    (offered.forks ? ` ${texts.GUIDE_SESSIONS_FORK}` : "") +
    ` ${texts.GUIDE_SESSIONS_TERMINAL}`;

  const [first, ...others] = names.newSession.map((name) => `\`${COMMAND_PREFIX}${name}\``);
  const newSession =
    first === undefined
      ? ""
      : ` ${fill(texts.GUIDE_NEW_SESSION, { names: others.length > 0 ? `${first} (${others.join(", ")})` : first })}`;
  const commands = say(texts.GUIDE_COMMANDS) + newSession;

  const defaults = [
    offered.modelWord === null ? null : `\`${COMMAND_PREFIX}${offered.modelWord} <name>\``,
    offered.effortWord === null ? null : `\`${COMMAND_PREFIX}${offered.effortWord} <level>\``,
    offered.advisorWord === null ? null : `\`${COMMAND_PREFIX}${offered.advisorWord} <name>|off\``,
    offered.bypass ? `\`${COMMAND_PREFIX}${WORD.bypass} on|off\`` : null,
    offered.plan ? `\`${COMMAND_PREFIX}${WORD.plan} on|off\`` : null,
  ].flatMap((item) => (item === null ? [] : [item]));

  const sections = [
    say(texts.GUIDE_INTRO),
    start.join("\n"),
    ...(offered.commands ? [commands] : []),
    `${offered.questions ? texts.GUIDE_APPROVALS_AND_QUESTIONS : texts.GUIDE_APPROVALS}\n${approvals.join(" ")}`,
    sessions,
    ...(offered.fileUpload ? [filesSection(offered, say)] : []),
    ...(offered.diff ? [say(texts.GUIDE_DIFF)] : []),
    ...(offered.rewind ? [say(texts.GUIDE_REWIND)] : []),
    ...(offered.next ? [say(texts.GUIDE_NEXT)] : []),
    ...(offered.bypass ? [say(texts.GUIDE_BYPASS)] : []),
    ...(offered.plan ? [say(texts.GUIDE_PLAN)] : []),
    ...(defaults.length > 0 ? [fill(texts.GUIDE_DEFAULTS, { words: joined(defaults) })] : []),
    ...(offered.threadTags ? [say(texts.GUIDE_TAGS)] : []),
    ...(offered.threadPins ? [say(texts.GUIDE_PINS)] : []),
    ...(offered.shell ? [say(texts.GUIDE_SHELL)] : []),
    ...(offered.threadDelete ? [say(texts.GUIDE_DELETE)] : []),
    ...(offered.channelClean ? [say(texts.GUIDE_CLEAN)] : []),
    ...(offered.updates ? [texts.GUIDE_UPDATES] : []),
    texts.GUIDE_END,
  ];
  return sections.join("\n\n");
}

/** The Files section: the picker's text when the chat has one, else the typed `/open <path>` alone. */
function filesSection(offered: GuideOffer, say: (text: string | Named) => string): string {
  const { fileLimit } = offered;
  if (offered.filePicker) return say(texts.GUIDE_FILES) + fileLimitLine(fileLimit);
  const limit =
    fileLimit === undefined
      ? ""
      : ` ${fill(texts.GUIDE_FILES_TYPED_LIMIT, { size: sizeText(fileLimit) })}`;
  return say(texts.GUIDE_FILES_TYPED) + limit;
}

/** The guide's sentence on the largest file, with a space before it; empty with no limit. */
function fileLimitLine(limit: number | undefined): string {
  if (limit === undefined) return "";
  return ` ${fill(texts.GUIDE_FILES_LIMIT, { size: sizeText(limit) })}`;
}

/** A file limit as the owner reads it: `30 MB`, or `300 bytes` under a mebibyte. */
export function sizeText(limit: number): string {
  return limit >= MEBIBYTE ? `${Math.floor(limit / MEBIBYTE)} MB` : `${limit} bytes`;
}

const MEBIBYTE = 1 << 20;
