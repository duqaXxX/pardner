/**
 * What a send does (composer design 2): which of the five cases a draft is in and the message each gives, the checks
 * in their order, and the message the page hands to `composer:send` (without its files: the main process adds them). A typed
 * setting is a control instead, which the page sends itself (messages design 9).
 */

import { bareArgument, type Command, parseCommand, WORD } from "../../../../src/typed-command.ts";
import { blank, composedWith, isCommand, type Outgoing } from "../../../composer-rules.ts";
import { type ControlFields, controlContent } from "../../../message-content.ts";
import { isAnswerWord, typedWord } from "../../../word-rules.ts";
import { isActiveBot } from "../../shared/presence.ts";
import { refOfKey } from "../../shared/reading/ids.ts";
import { REMOVED_BOT } from "../../shared/sentences.ts";
import { availabilityOf, sessionBot, type Where } from "./availability.ts";
import { assemble, type Draft, type DraftPiece, imagesKey } from "./outgoing.ts";

/** What a composer is judged from, and what the page knows is going on in it. */
export interface Context extends Where {
  readonly busy?: {
    /** A file or a picture is being read: it may still join the message. */
    readonly reading?: boolean;
    /** The bot list is open: Return picks there. */
    readonly picking?: boolean;
  };
  /** The bot the Files panel's composer was addressed to. */
  readonly addressed?: string;
  /** The page can open the channel's settings window: the main window's composers can, the composer's own window cannot. */
  readonly opensSettings?: boolean;
  /** The page draws a word's answer in a card above the composer: every composer's but the composer's own window's. */
  readonly showsAnswers?: boolean;
}

/** Where a draft goes: a text to the people, a prompt to a bot, or nowhere (the field is off). */
export type SendCase =
  | { readonly is: "text" }
  | { readonly is: "prompt"; readonly bot: string }
  | { readonly is: "none" };

type Written = Extract<Outgoing, { is: "text" | "prompt" }>;
type Control = Extract<Outgoing, { is: "control" }>;
type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;

export type Plan =
  /** Nothing is sent and nothing is said: the composer cannot send, or the draft holds nothing. */
  | { readonly is: "nothing" }
  | { readonly is: "refused"; readonly notice: string }
  /** A bare `/bind` to a bot of the channel: the page opens the channel's settings, where the folder is chosen, and sends nothing. */
  | { readonly is: "settings"; readonly channel: string }
  /** A word the owner reads alone (`isAnswerWord`): `line` is asked of `bot` about `about`, and nothing goes to the channel. */
  | {
      readonly is: "answer";
      readonly bot: string;
      readonly about: { readonly channel: string; readonly thread?: string };
      readonly line: string;
    }
  /** A typed setting: `message` is sent, and its answer is drawn in the card under `line`. Nothing enters the conversation. */
  | { readonly is: "set"; readonly message: Control; readonly line: string }
  | {
      readonly is: "send";
      readonly message: Without<Written, "files">;
      /** The text as sent: what a row shows and a failure gives back. */
      readonly text: string;
      /** The files the message carries, under the names it sends them with. */
      readonly pieces: readonly DraftPiece[];
    };

const REFUSED_NOTICES = {
  removed: REMOVED_BOT,
  channelCommand:
    "Mention a bot to send it a command. To send people text that starts with / or !, begin it with a space.",
  threadCommand: "Commands go to a bot: use a session's thread.",
  noPanelBot: "There is no bot to send to from this list.",
  panelBotGone: "The bot of this list is not one of your active bots.",
  commandWithItems: "A command takes no ticked items. Untick them to send it.",
  bindInThread: "/bind works in the channel, not inside a thread.",
  unbindInThread: "/unbind works in the channel, not inside a thread.",
  resumeInThread: "/resume works in the channel, not inside a thread.",
  terminalInChannel: "/terminal works inside a session's thread, not in the channel.",
  contextInChannel: "/context works inside a session's thread, not in the channel.",
  openInChannel: "/open works inside a session's thread, not in the channel.",
  openNeedsPath: "/open takes the path of a file: /open <path>.",
  pardnerInThread: "/pardner update and /pardner restart work in the channel, not inside a thread.",
  pardnerAction: "Say update or restart after /pardner, or nothing.",
  unbindTakesNothing: "/unbind takes nothing after it.",
  planTakesNoText:
    "/plan takes no text: send /plan on its own, then your request as a separate message.",
  bypassOnOrOff: "Say on or off after /bypass-permissions.",
  bindPath: "/bind takes a folder's path, on one line.",
  modelValue: "/model takes one value: /model <value>, or /model default.",
  effortValue: "/effort takes one value: /effort <value>, or /effort default.",
  bindFromSidebar: "Open Channel Settings from the sidebar to choose a folder.",
  answerInConversation:
    "Close this window and send it from the conversation: the answer shows there.",
} as const;

type Setting = { fields: ControlFields } | { notice: string };

/** Whether the bot's reader takes a `set` of `fields`. */
function reads(fields: ControlFields): boolean {
  try {
    controlContent(fields);
    return true;
  } catch {
    return false;
  }
}

/** The one value of `/model` or `/effort`, or none for the word alone, which asks what is in force. */
function oneValue(key: "model" | "effort", value: string, notice: string): Setting {
  if (value === "") return { fields: { do: "set" } };
  const fields: ControlFields = { do: "set", [key]: value };
  return /\s/.test(value) || !reads(fields) ? { notice } : { fields };
}

/** What the typed word sets, as the bot reads the line (`command`, whose first word is `typed`); none for a word that sets nothing. */
function settingOf(command: Command, typed: string, value: string): Setting | undefined {
  switch (command.kind) {
    case "bind": {
      const fields: ControlFields = { do: "set", folder: command.path };
      return reads(fields) ? { fields } : { notice: REFUSED_NOTICES.bindPath };
    }
    case "unbind":
      return { fields: { do: "set", folder: null } };
    case "plan":
      return command.on === null
        ? { notice: REFUSED_NOTICES.planTakesNoText }
        : { fields: { do: "set", plan: command.on } };
    case "bypass":
      return { fields: { do: "set", bypass: command.on } };
    case "invalid":
      if (command.word === WORD.unbind) return { notice: REFUSED_NOTICES.unbindTakesNothing };
      return command.word === WORD.bypass ? { notice: REFUSED_NOTICES.bypassOnOrOff } : undefined;
    // The agent's words for its settings, which the bot takes with one value.
    case "passthrough":
      if (typed === "model") return oneValue("model", value, REFUSED_NOTICES.modelValue);
      return typed === "effort"
        ? oneValue("effort", value, REFUSED_NOTICES.effortValue)
        : undefined;
    default:
      return undefined;
  }
}

/**
 * The notice of a bot's word typed where it does not work (the channel's words in a thread, a session's in the channel) or with
 * what it does not take.
 */
function misplaced(
  command: Command,
  { word, rest }: { word: string; rest: string },
  inThread: boolean,
): string | undefined {
  if (command.kind === "invalid" && command.word === WORD.pardner)
    return REFUSED_NOTICES.pardnerAction;
  if (inThread) {
    if (word === WORD.unbind) return REFUSED_NOTICES.unbindInThread;
    if (command.kind === "resume") return REFUSED_NOTICES.resumeInThread;
    if (command.kind === "pardner" && command.action !== "show")
      return REFUSED_NOTICES.pardnerInThread;
    return command.kind === "open" && command.target === ""
      ? REFUSED_NOTICES.openNeedsPath
      : undefined;
  }
  if (command.kind === "terminal") return REFUSED_NOTICES.terminalInChannel;
  if (command.kind === "open") return REFUSED_NOTICES.openInChannel;
  // With text after it the word is the agent's, not the bot's.
  return word === "context" && rest === "" ? REFUSED_NOTICES.contextInChannel : undefined;
}

/** The five cases: a channel's label sends a prompt, with none a text; a thread of an own active bot a prompt to it, of a removed one nothing, any other a text. */
export function sendCase(context: Context, draft: Pick<Draft, "label">): SendCase {
  if (availabilityOf(context).is !== "ready") return { is: "none" };
  if (context.place.thread === undefined)
    return draft.label === undefined ? { is: "text" } : { is: "prompt", bot: draft.label };
  const bot = sessionBot(context);
  return bot ? { is: "prompt", bot: bot.id } : { is: "text" };
}

/** Whether Return sends: the composer ready, no file being read, the list closed, and text beyond blanks (a label alone has none), a file or a ticked item. */
export function canSend(context: Context, draft: Draft): boolean {
  if (availabilityOf(context).is !== "ready") return false;
  if (context.busy?.reading || context.busy?.picking) return false;
  return draft.pieces.length > 0 || (draft.refs?.length ?? 0) > 0 || !blank(draft.text);
}

/** The send the draft asks for, or why there is none: the checks in their order. */
export function plan(context: Context, draft: Draft): Plan {
  if (!canSend(context, draft)) return { is: "nothing" };
  const { place } = context;
  const refuse = (notice: string): Plan => ({ is: "refused", notice });
  // The panel's own composer never sends text to the channel's people: it goes to the bot it was addressed to.
  let { label } = draft;
  if (place.panel) {
    if (context.addressed !== undefined && isActiveBot(context.devices, context.addressed))
      label = context.addressed;
    if (label === undefined)
      return refuse(
        context.addressed === undefined ? REFUSED_NOTICES.noPanelBot : REFUSED_NOTICES.panelBotGone,
      );
  }
  const where = sendCase(context, { label });
  if (place.thread === undefined && label !== undefined && !isActiveBot(context.devices, label))
    return refuse(REFUSED_NOTICES.removed);
  if (where.is !== "prompt" && /^[/!]/.test(draft.text))
    return refuse(
      place.thread === undefined ? REFUSED_NOTICES.channelCommand : REFUSED_NOTICES.threadCommand,
    );
  const items = draft.refs ?? [];
  // The command would reach the bot with the items' lines in it.
  if (items.length > 0 && isCommand(draft.text)) return refuse(REFUSED_NOTICES.commandWithItems);
  const typed = where.is === "prompt" ? typedWord(draft.text) : undefined;
  // What follows the word as the bot reads it, its inline code marks removed.
  const bare = draft.text.replaceAll("`", "");
  const value = typed ? (bareArgument(bare, typed.word) ?? typed.rest) : "";
  // `/bind` is the channel's: a thread says so, and a channel's bare one is answered with the settings window, where the folders are listed.
  if (typed?.word === "bind") {
    if (place.thread !== undefined) return refuse(REFUSED_NOTICES.bindInThread);
    if (value === "")
      return context.opensSettings
        ? { is: "settings", channel: place.channel }
        : refuse(REFUSED_NOTICES.bindFromSidebar);
  }
  // A message with files is a prompt: the bot reads no word in it.
  if (where.is === "prompt" && draft.pieces.length === 0) {
    const command = typed && parseCommand(draft.text, bare);
    const notice = command && misplaced(command, typed, place.thread !== undefined);
    if (notice) return refuse(notice);
    const set = command ? settingOf(command, typed.word, value) : undefined;
    const answered = isAnswerWord(draft.text);
    if (set && "notice" in set) return refuse(set.notice);
    if ((set || answered) && !context.showsAnswers)
      return refuse(REFUSED_NOTICES.answerInConversation);
    const { channel } = place;
    const thread = place.thread === undefined ? undefined : refOfKey(place.thread);
    if (set) {
      const message: Control = {
        is: "control",
        channel,
        bot: where.bot,
        ...(thread && { thread: { ...thread } }),
        ...set.fields,
        files: [],
      };
      return { is: "set", message, line: draft.text };
    }
    if (answered)
      return {
        is: "answer",
        bot: where.bot,
        about: { channel, ...(place.thread !== undefined && { thread: place.thread }) },
        line: draft.text,
      };
  }
  const text = composedWith(draft.text, items);
  const made = assemble(text, draft.pieces, where.is === "prompt");
  if (made.is === "refused") return refuse(made.line);
  const thread = place.thread === undefined ? undefined : refOfKey(place.thread);
  // A thread whose key names no reference must not become a message to the channel's top level.
  if (place.thread !== undefined && thread === undefined) return { is: "nothing" };
  const base = {
    channel: place.channel,
    ...(thread && { thread: { ...thread } }),
    text: made.text,
  };
  const images = imagesKey(made.images);
  const message =
    where.is === "prompt"
      ? {
          is: "prompt" as const,
          ...base,
          bot: where.bot,
          ...images,
        }
      : { is: "text" as const, ...base, ...images };
  return {
    is: "send",
    message,
    text: made.text,
    pieces: made.files,
  };
}
