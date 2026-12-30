/**
 * What a send does (composer design 2): which of the five cases a draft is in and the kind each gives, the checks
 * in their order, and the message the page hands to `composer:send` (without its files: the main process adds them).
 */
import { KIND_PROMPT, KIND_TEXT } from "../../../../src/protocol/kinds.ts";
import { blank, composedWith, isCommand, type Outgoing } from "../../../composer-rules.ts";
import { isAnswerWord } from "../../../word-rules.ts";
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
  | {
      readonly is: "send";
      /** The wire's kind: a text or a prompt. */
      readonly kind: typeof KIND_TEXT | typeof KIND_PROMPT;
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
  bindFromSidebar: "Open Channel Settings from the sidebar to choose a folder.",
  answerInConversation:
    "Close this window and send it from the conversation: the answer shows there.",
} as const;

// The bot reads the word in any case, after blanks, and the argument as empty when only blanks or empty code marks follow it.
const BIND = /^\p{White_Space}*\/bind(?=\p{White_Space}|$)/iu;
const BARE_BIND = /^\p{White_Space}*\/bind(?:\p{White_Space}[\p{White_Space}`]*)?$/iu;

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
  // `/bind` is the channel's: a thread says so, and a channel's bare one is answered with the settings window, where the folders are listed.
  if (where.is === "prompt" && BIND.test(draft.text)) {
    if (place.thread !== undefined) return refuse(REFUSED_NOTICES.bindInThread);
    if (BARE_BIND.test(draft.text))
      return context.opensSettings
        ? { is: "settings", channel: place.channel }
        : refuse(REFUSED_NOTICES.bindFromSidebar);
  }
  // A message with files is a prompt: the bot reads no word in it.
  if (where.is === "prompt" && draft.pieces.length === 0 && isAnswerWord(draft.text)) {
    if (!context.showsAnswers) return refuse(REFUSED_NOTICES.answerInConversation);
    const { channel, thread } = place;
    return {
      is: "answer",
      bot: where.bot,
      about: { channel, ...(thread !== undefined && { thread }) },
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
    kind: where.is === "prompt" ? KIND_PROMPT : KIND_TEXT,
    message,
    text: made.text,
    pieces: made.files,
  };
}
