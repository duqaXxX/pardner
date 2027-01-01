/**
 * The page's side of one place's draft (plan 5.3 to 5.6): what it holds of the main process's draft, the calls it makes (`composer:*`) and
 * the order of their writes, the one send at a time, the notice, and the words of the daemon with the failed row of one that did not go.
 * For a panel place it also ticks items and addresses the draft to the panel's bot (P8 plan 4).
 * No DOM: the frame is a port, and the field (U7b) reads the state and calls `edit`.
 */

import type { ComponentType } from "react";
import {
  appLabel,
  blank,
  type Entry,
  inFront,
  type Outgoing,
  untouched,
} from "../../../composer-rules.ts";
import type {
  ChannelsState,
  Device,
  DevicesState,
  DraftFile,
  DraftState,
  HostApi,
  TickedItem,
  TickedSource,
} from "../../../host-interface.ts";
import {
  BOT_WORDS,
  botSaid,
  controlOutcome,
  type Exchange,
  type Panel,
} from "../../panels/exchange/exchange.ts";
import { utf8 } from "../../panels/viewer/content.ts";
import { isActiveBot } from "../../shared/presence.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { held } from "../../shared/store.ts";
import type { Caret } from "../field/model.ts";
import {
  type Anchor,
  type Cut,
  edited,
  envOf,
  isPicking,
  listKey,
  moved as movedTo,
  type Press,
  pick as pickBot,
  startMention as starting,
  type Typing,
  backspaceAtStart as unlabel,
} from "../model/bots.ts";
import { commandLine, tookSet } from "../model/control.ts";
import { failureLine, SENT_THREW } from "../model/failure.ts";
import { IDLE, press, released } from "../model/gate.ts";
import type { Draft } from "../model/outgoing.ts";
import type { Place } from "../model/place.ts";
import { type Claims, noteSeen, type Row } from "../model/rows.ts";
import { plan } from "../model/send.ts";
import { createSetCard } from "../model/set-card.ts";
import { firstMention, setupNotice } from "../model/setup.ts";
import type { PartDraft, PartField } from "./field-part.ts";
import { botShown } from "./hint.ts";

/** What the page asks of the host for a place's composer. */
export type ComposerHost = Pick<
  HostApi,
  | "draft"
  | "setDraft"
  | "tickDraft"
  | "addressDraft"
  | "sendDraft"
  | "send"
  | "removeFile"
  | "dismiss"
  | "settled"
  | "askSetup"
  | "askStart"
  | "closeUpdate"
  | "acknowledgeUndelivered"
  | "showEmoji"
>;

/** What a composer is judged from, read when it is needed. */
export interface World {
  readonly reading: ReadingState;
  readonly devices: DevicesState | undefined;
  readonly channels?: ChannelsState | undefined;
}

export interface ControllerDeps {
  host: ComposerHost;
  place: Place;
  world(): World;
  /** The world changed: the reading, the devices or the channels' state. */
  changes(listener: () => void): () => void;
  /** Calls `run` at the next frame; answers what cancels it. */
  frame(run: () => void): () => void;
  /** This window can open a thread from a thread's composer. */
  newThread?: boolean;
  /** Opens the channel's settings window, where a bare `/bind` leads; none in a window that may not open one (the composer's own). */
  openSettings?: (channel: string) => void;
  /** How a word's answer (`isAnswerWord`) is asked and drawn; none in a window that draws no conversation (the composer's own). */
  answers?: Answers;
  /** The device a refusal's line names; the Mac where none. */
  device?: Device;
}

/** What the field says the draft is: its text, the bot label, block 0's own line and where the caret is (as `Typing.at` says). */
export type Edit = PartDraft;

/** What the controller asks of the field for a mention, which is an edit of the field's own text (a Markdown text is no place to find the caret in). */
export type FieldHandle = Pick<PartField, "cut" | "insert">;

/** The field's change as it tells it: the draft is read by the controller's frame, not on each key (serializing a long text costs milliseconds). */
export interface Change {
  readonly read: () => Edit;
}

export interface ComposerState {
  /** The main process's draft was read: before it the field is not offered. */
  readonly loaded: boolean;
  readonly text: string;
  readonly label: string | undefined;
  /** Where the field's caret is, for the bot list (`Typing.at`). */
  readonly caret: Caret | null;
  readonly files: readonly DraftFile[];
  /** The ticked items of a panel place, as main told them last: a page never writes them with the draft. */
  readonly refs: DraftState["refs"];
  /** What the channel's panels queued, which this composer does not draw; the registry tells it. */
  readonly claims: Claims | undefined;
  /** The order of writes: what main told last. */
  readonly generation: number;
  /** Bumped when the controller sets the text itself (a main move, a send's clearing, a restore, a pick, a suggestion), never by `edit`: the field draws it again. */
  readonly revision: number;
  /** What that text is: typed (the bot's guess stays as typed) or Markdown to be read back. */
  readonly typed: boolean;
  /** The bot list: Escape closed it, and the highlighted bot. */
  readonly picker: {
    readonly closed: boolean;
    readonly closedAt?: Anchor | undefined;
    readonly index: number;
  };
  /** The formatting row is shown (one for each place). */
  readonly formatting: boolean;
  /** The sends the main process holds. */
  readonly entries: readonly Entry[];
  /** The words of the daemon that did not go: the store never held them. */
  readonly local: readonly Entry[];
  /** A window shows the draft: the small composer shows its stub. */
  readonly window: boolean;
  /** A first mention is held while its set-up works. */
  readonly held: boolean;
  readonly notice: { readonly text: string; readonly count: number } | undefined;
  /** A bot's update, as main holds it for the place (`DraftState.update`): never copied into `notice`, this page's own. */
  readonly update: DraftState["update"];
  /** Main says files of a message from here were not sent (`DraftState.unsent`). */
  readonly unsent: boolean;
  /** The word the card above the composer answers, and the request of its answer; none with no card. */
  readonly answer:
    | {
        readonly line: string;
        readonly bot: string;
        readonly panel: Pick<Panel<string>, "subscribe" | "snapshot">;
      }
    | undefined;
  readonly sending: boolean;
  /** What the bot said of a picker's `set` it refused, under the pickers until the next press (messages design 9). */
  readonly refusedSet: string | undefined;
  /** The names an outbox listing held, and the refused items the owner closed. */
  readonly seen: ReadonlySet<string>;
  readonly dismissed: ReadonlySet<string>;
}

/** What draws the card of a word's answer. */
export interface AnswerCardProps {
  readonly answer: NonNullable<ComposerState["answer"]>;
  /** The bot's name as the composer shows it. */
  readonly bot: string;
  onClose(keyboard: boolean): void;
}

export interface Answers {
  /** The exchange of the pairing that lasts, which the request goes through. */
  readonly exchange: () => Pick<Exchange, "panel">;
  /** The card's drawing, here so that a window with no answers bundles no markdown view. */
  readonly Card: ComponentType<AnswerCardProps>;
}

export interface Controller {
  /** The window's `Answers.Card`, which draws `ComposerState.answer`. */
  readonly AnswerCard: Answers["Card"] | undefined;
  readonly place: Place;
  get(): ComposerState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  /** The main process told a state of the place: it is adopted (the text only when main moved the draft). */
  changed(state: DraftState): void;
  /** The field's change: its draft is read, and set to the main process, at the next frame. */
  edit(change: Change): void;
  /** Sets what is pending now: a pagehide, a blur, a document turned hidden. */
  flush(): void;
  notify(text: string): void;
  /** Closes this page's own notice: no one else is told. */
  closeNotice(): void;
  /** Closes the words main holds, the notice of the files not sent or else the update's: they go in every window that shows the place. */
  closeUpdate(): void;
  /** Closes the card of a word's answer: a request still waiting is deleted. */
  closeAnswer(): void;
  /**
   * A composer of the place is drawn; the answer takes it away. A place no composer draws any more forgets its card. One that only
   * moves in the window, under the viewer or a panel, is drawn again in the same turn and keeps it.
   */
  shown(): () => void;
  /** One press of Send; a repeat of a held key and a press during a send do nothing. */
  send(key?: { repeat?: boolean }): Promise<void>;
  /** A thread's composer in a window that can open a thread: it can send its draft to a new one. */
  readonly sendsNew: boolean;
  /** Sends the draft to a new thread of the ticked items' bot, as the channel's composer would; nothing with no ticked item. */
  sendNew(): Promise<void>;
  dismiss(row: NonNullable<Row["dismiss"]>): void;
  /** The entries the rows no longer need, which the store may forget. */
  settle(ids: readonly string[]): void;
  removeFile(file: string): Promise<void>;
  /** A tick or untick of an item of `source`, in a panel's composer or a thread's; the draft's items come back with main's next state. */
  tick(source: TickedSource, item: TickedItem, on: boolean): void;
  /**
   * The panel's composer is about `bot`: a new thread's message is a prompt to it, and the ticked items stay. Nothing for a place
   * that is no panel's.
   */
  address(bot: string): void;
  claim(claims: Claims): void;
  /** The field this controller's mentions are made in: the part gives it when it mounts one; the answer takes it away again. */
  bindField(field: FieldHandle): () => void;
  /** The caret moved with no edit (none: no mention can be made where it is): the list follows it. */
  caret(at: Caret | null): void;
  /** A key the open bot list takes (Return, Tab and a Space after a whole name pick, Escape closes, Up and Down move); true when it was taken. */
  listKey(press: Press): boolean;
  /** A click on a bot of the open list: it becomes the label, and the `@word` the caret ends leaves the text. */
  pick(bot: string): void;
  /** Backspace at the start of the text takes the bot label away; false when there is none to take (and in the panel's composer). */
  backspaceAtStart(): boolean;
  /** The mention button: types an `@` at the caret, which opens the bot list; false where the button does nothing. */
  startMention(): boolean;
  /** The bot's guess becomes the field's text, as typed. */
  give(text: string): void;
  toggleFormatting(): void;
  /** A file main holds for the draft (a pick, or an attach that was answered): its chip, or its tile with a thumbnail when it is an image. */
  took(file: DraftFile): void;
  /** A word of the daemon: sent as it is, with no draft; a failure leaves a failed row. A `set` is then waited for (`refusedSet`). */
  command(message: Extract<Outgoing, { is: "control" }>): Promise<void>;
  emoji(): Promise<void>;
  close(): void;
}

/** The draft as the send's checks read it. */
export const draftOf = (state: ComposerState): Draft => ({
  text: state.text,
  ...(state.label !== undefined && { label: state.label }),
  ...(state.refs && { refs: state.refs.items }),
  pieces: state.files.map(({ id, name, type, size }) => ({ id, name, type, size })),
});

/** What the bot list is judged from, of a state: the controller's own reading of it and the card's, which draws the list. */
export const typingOf = (state: ComposerState): Typing => ({
  text: state.text,
  ...(state.label !== undefined && { label: state.label }),
  at: state.caret,
  closed: state.picker.closed,
  closedAt: state.picker.closedAt,
  index: state.picker.index,
});

const sameCaret = (a: Caret | null, b: Caret | null): boolean =>
  a === b || (!!a && !!b && a.block === b.block && a.offset === b.offset && a.line === b.line);

/** The controller of one place's draft, over the host's calls; it holds the state the card, the rows and the field read. */
export function createController(deps: ControllerDeps): Controller {
  const { host, place } = deps;
  const state = held<ComposerState>({
    loaded: false,
    text: "",
    label: undefined,
    caret: null,
    files: [],
    refs: undefined,
    claims: undefined,
    generation: 0,
    revision: 0,
    typed: false,
    picker: { closed: false, index: 0 },
    formatting: false,
    entries: [],
    local: [],
    window: false,
    held: false,
    notice: undefined,
    update: undefined,
    unsent: false,
    answer: undefined,
    sending: false,
    refusedSet: undefined,
    seen: new Set(),
    dismissed: new Set(),
  });
  let gate = IDLE;
  let closed = false;
  let cancelFrame: (() => void) | undefined;
  // An edit the main process has not kept yet, and the one a set was last made for.
  let dirty = false;
  // What the field last announced and the controller has not read yet.
  let reader: (() => Edit) | undefined;
  // The field the part mounted, which the mentions edit.
  let field: FieldHandle | undefined;
  let serial = 0;
  let sentSerial = -1;
  // The latest generation main told while a send was in flight: the send's end reads the draft when it has not reached it.
  let told = 0;
  let local = 0;
  const asked = new Set<string>();
  // The first read of the main process's draft while it is in flight: a second ask shares it, and a failed one is made again by the next ask.
  let loading: Promise<void> | undefined;
  // What the panel's view last addressed this composer to: a send addresses it again, as the label may be gone.
  let about: string | undefined;
  /** This page ticked in this place: its send reads main's items first. */
  let ticked = false;
  /** The card's requests, made at the first word; a new word replaces the one before. */
  let card: Panel<string> | undefined;
  /** The set whose answer the card holds, in place of a word's. */
  let setting: ReturnType<typeof createSetCard> | undefined;
  /** The picker's `set` whose answer is waited for. */
  let picked: { name: string; set: Extract<Outgoing, { is: "control" }> } | undefined;

  function readPicked() {
    if (!picked) return;
    const { name, set } = picked;
    const came = controlOutcome(world(), set.channel, name);
    if (!came) return;
    picked = undefined;
    // The relay's refusal has its row above the composer.
    if (!("body" in came) || tookSet(set, came)) return;
    put({ refusedSet: botSaid(came, botShown(world(), set.bot)) ?? BOT_WORDS.unreadable });
  }
  /** The composers that draw the place now. */
  let drawn = 0;

  const { put } = state;
  const world = () => deps.world();

  /** The text and label the controller sets itself: the field draws them. */
  const given = (text: string, label: string | undefined, typed = false) =>
    put({
      text,
      label,
      typed,
      caret: null,
      // The Escape of an `@` other than the start's is of the text that went; the part reports the caret of the new one in the same call.
      picker: { ...state.get().picker, closedAt: undefined },
      revision: state.get().revision + 1,
    });

  const typing = (): Typing => typingOf(state.get());
  const env = () => envOf({ place, ...world() });

  /**
   * A panel's label is written by `address`, in main, from this page or the one that shows the panel: it is main's as the files are,
   * unless an edit of this page is still to be kept.
   */
  const heardLabel = (next: DraftState) =>
    place.panel === true && !dirty ? { label: next.label } : {};

  /** What main alone writes of a draft, taken from each state it tells. */
  const mains = (next: DraftState) => ({
    entries: next.entries,
    files: next.files,
    refs: next.refs,
    window: next.window,
    held: next.held === true,
    update: next.update,
    unsent: next.unsent === true,
    ...heardLabel(next),
  });

  function readdress() {
    if (closed || !about || state.get().label === about) return;
    if (!isActiveBot(world().devices, about)) return;
    put({ label: about });
    void host.addressDraft({ place, label: about }).catch(() => {});
  }

  function adopt(next: DraftState, takeText: boolean) {
    const held = state.get().generation;
    put({ generation: next.generation, ...mains(next) });
    if (!takeText) return;
    // A restore may have replaced a draft this page has written since without its knowing: what it holds then is the newer one.
    // Texts that came back are in main's draft alone: what the page holds goes behind them, in place of neither.
    if (next.restored || next.cameBack) {
      take();
      if (dirty) {
        if (next.cameBack) {
          // Those that came back after the draft this page held: the others are in front of its text already.
          const fresh = next.cameBack.filter((one) => one.generation > held);
          const joined = inFront(fresh, state.get());
          own(joined.text, joined.label);
        }
        // An untouched field takes main's and says so: field and draft stay equal.
        else if (untouched(state.get(), next.label)) own(next.text, next.label);
        else schedule();
        return;
      }
    }
    cancelFrame?.();
    cancelFrame = undefined;
    dirty = false;
    reader = undefined;
    given(next.text, next.label);
  }

  /**
   * Reads the draft the field announced, once (the frame, a flush or a send reads it first). A mention made of it (the start's rule) becomes
   * the label through `chosen`, and its `@name` goes from the field, whose edit is announced and read in its turn.
   */
  function take() {
    if (closed || !reader) return;
    const read = reader;
    reader = undefined;
    const edit = read();
    const next = edited(
      { ...typing(), ...(edit.label !== undefined && { label: edit.label }) },
      edit.text,
      env(),
      { first: edit.first, at: edit.caret },
    );
    // What was read is put with the label the draft had, before the cut: a cut the field refuses (an input method began since the edit) then
    // leaves no label beside an `@name` still in the text, and the put of `chosen` is the later one, over the text after the cut.
    put({
      text: next.text,
      label: next.cut ? state.get().label : next.label,
      caret: next.at,
      typed: false,
      picker: { closed: next.closed, closedAt: next.closedAt, index: next.index },
    });
    if (next.cut && next.label !== undefined) chosen(next.label, next.cut);
  }

  /** A mention made the label: the field takes its `@word` out, and the draft is read again from what is left; false when the field takes no edit now. */
  function chosen(bot: string, cut: Cut): boolean {
    if (!field?.cut(cut.from, cut.to)) return false;
    // `closed` is the start's Escape: it ends with the `@` that is picked, and a later `@`'s pick leaves it (`pick`).
    put({ label: bot, picker: { closed: state.get().picker.closed, index: 0 } });
    take();
    return true;
  }

  /** A change of the draft the controller makes itself, which the main process must hear. */
  function own(text: string, label: string | undefined, typed = false) {
    serial += 1;
    dirty = true;
    reader = undefined;
    given(text, label, typed);
    schedule();
  }

  function flush() {
    // A closed controller is of a place that is unpaired: nothing of its draft goes to main.
    if (closed) return;
    cancelFrame?.();
    cancelFrame = undefined;
    take();
    if (!state.get().loaded || !dirty || serial === sentSerial) return;
    const mine = serial;
    sentSerial = mine;
    const { generation, text, label } = state.get();
    host
      .setDraft({ place, generation, text, ...(label !== undefined && { label }) })
      .then((answer) => {
        if (closed) return;
        if (answer.kept) {
          // Kept against a draft a restore replaced: the page is at main's generation from here.
          if (answer.generation > state.get().generation) put({ generation: answer.generation });
          if (serial === mine) dirty = false;
        } else void moved(answer.generation);
      })
      // The text was not kept: the next flush sends it again.
      .catch(() => {
        if (sentSerial === mine) sentSerial = -1;
      });
  }

  /** Main moved the draft to `generation` since the page last heard: it did not keep a set, or told it during a send. */
  async function moved(generation: number) {
    let next: DraftState | undefined;
    if (!state.get().sending && state.get().generation < generation) {
      // The event that tells the move may be on its way: main's own state is read, which is the truth either way.
      next = await host.draft({ place }).catch(() => undefined);
      if (closed) return;
      if (next === undefined) {
        // The text is still not main's: the next flush sets it again.
        sentSerial = -1;
        return;
      }
    }
    // What was typed since main moved the draft, or after the page's own send, is not main's: it is set again.
    sentSerial = -1;
    // While a send is in flight nothing of main's draft is taken and nothing is set again: the send's end does both.
    if (state.get().sending) {
      told = Math.max(told, next?.generation ?? generation);
      return;
    }
    // The event may have come during the read and been taken, with what was typed since.
    if (next !== undefined && next.generation > state.get().generation) adopt(next, true);
    if (dirty) flush();
  }

  const schedule = () => {
    cancelFrame ??= deps.frame(() => {
      cancelFrame = undefined;
      // The send in flight moves the draft: what is typed meanwhile is set when it ends.
      if (state.get().sending) take();
      else flush();
    });
  };

  const notify = (text: string) =>
    put({ notice: { text, count: (state.get().notice?.count ?? 0) + 1 } });

  function ask(bot: string, about: { channel: string; thread?: string }, line: string) {
    if (!deps.answers) return;
    setting = undefined;
    // A word's answer is the markdown the channel would show.
    card ??= deps.answers.exchange().panel({ word: "word", words: BOT_WORDS, read: utf8 });
    // The card of the word before goes whole, its answer included.
    card.use(undefined);
    card.use({ ...about, bot });
    card.refresh({ text: line });
    put({ answer: { line, bot, panel: card } });
  }

  function askSet(message: Extract<Outgoing, { is: "control" }>, line: string, unsent: () => void) {
    card?.use(undefined);
    setting = createSetCard({
      host,
      message,
      world,
      botName: () => botShown(world(), message.bot),
      device: deps.device,
      unsent,
    });
    put({ answer: { line, bot: message.bot, panel: setting } });
  }

  function closeAnswer() {
    card?.use(undefined);
    setting = undefined;
    put({ answer: undefined });
  }

  /**
   * The text of a send that did not go comes back only into an empty field with no label and no edit since (plan 5.3): what was typed
   * meanwhile is never overwritten. A panel's own label, which `address` writes again at once, is no later choice.
   */
  function giveBack(text: string, label: string | undefined, typed: boolean, edited: boolean) {
    if (!untouched(state.get(), appLabel({ panel: place.panel === true }, label)) || edited) return;
    given(text, label, typed);
    dirty = true;
    serial += 1;
    schedule();
  }

  async function submit(toNew = false) {
    // The ticked items are main's: a tick the page made, or another window's, may not have reached it, and the message is written
    // from them. Main answers this after the calls the page has already made.
    if (place.panel || ticked || toNew) {
      const heard = await host.draft({ place }).catch(() => undefined);
      if (closed) return;
      if (heard === undefined) return notify(SENT_THREW);
      put({ refs: heard.refs });
    }
    take();
    // The panel's composer is addressed again, whether or not its view is there to do it.
    readdress();
    const { reading, devices } = world();
    // The open bot list takes Return; a press of Send or Command-Return meanwhile sends nothing.
    const picking = isPicking(typing(), env());
    // A new thread from a thread's composer is judged and sent as the channel's composer's, to the bot whose items are ticked.
    const bot = toNew ? state.get().refs?.source.bot : undefined;
    if (toNew && bot === undefined) return;
    const target: Place = toNew ? { channel: place.channel } : place;
    const draft = { ...draftOf(state.get()), ...(bot !== undefined && { label: bot }) };
    const planned = plan(
      {
        place: target,
        reading,
        devices,
        busy: { picking },
        ...(about && { addressed: about }),
        ...(deps.openSettings && { opensSettings: true }),
        ...(deps.answers && { showsAnswers: true }),
      },
      draft,
    );
    if (planned.is === "nothing") return;
    if (planned.is === "refused") return notify(planned.notice);
    if (planned.is === "settings" || planned.is === "answer" || planned.is === "set") {
      // The command is answered here, no message of the conversation: the draft is emptied as a send empties it, and main hears
      // the empty text.
      if (planned.is === "settings") deps.openSettings?.(planned.channel);
      else if (planned.is === "set") {
        // A `set` that cannot be queued gives the line back, unless the field was written in since it was emptied.
        const { text, label, typed } = state.get();
        askSet(planned.message, planned.line, () => {
          if (!closed) giveBack(text, label, typed, serial !== emptied);
        });
      } else ask(planned.bot, planned.about, planned.line);
      own("", undefined);
      const emptied = serial;
      put({ notice: undefined, picker: { closed: false, index: 0 } });
      return readdress();
    }
    const { message } = planned;
    const asNew = toNew && { newThread: true };
    if (target.thread === undefined && message.is === "prompt") {
      const first = firstMention({
        reading,
        channel: place.channel,
        bot: message.bot,
        text: planned.text,
        files: planned.pieces.length > 0,
      });
      if (first.is === "ask") {
        // Main holds its own copy of the draft: it is told what the field says now, before it is asked to.
        flush();
        const answer = await host.askSetup({ place, bot: first.bot, ...asNew });
        const words = setupNotice(answer, senderName(first.bot, reading));
        if (words !== undefined) notify(words);
        return;
      }
      if (first.is === "start") {
        // As for the set-up: main holds its own copy of the draft, and the window's Send takes the message from it.
        flush();
        await host.askStart({ place, bot: first.bot, ...asNew });
        return;
      }
    }
    // Main may answer `stale` for the items alone, the draft not moved: it is given the text as it stands before the call, so that
    // the answer brings it back.
    if (place.panel || draft.refs) flush();
    const { text, label, generation, typed } = state.get();
    // The page's copy is empty and no frame is left before the call: a late set can never refill what the send emptied.
    cancelFrame?.();
    cancelFrame = undefined;
    dirty = false;
    reader = undefined;
    given("", undefined);
    put({ notice: undefined, picker: { closed: false, index: 0 } });
    const restore = (words: string) => {
      giveBack(text, label, typed, dirty);
      notify(words);
    };
    let answer: Awaited<ReturnType<HostApi["sendDraft"]>>;
    try {
      answer = await host.sendDraft({
        place,
        generation,
        message,
        files: planned.pieces.map((piece) => piece.id),
        ...(draft.refs && { refs: [...draft.refs] }),
        ...asNew,
      });
    } catch {
      return restore(SENT_THREW);
    }
    if (answer.is === "refused") return restore(answer.line);
    if (answer.is === "stale") {
      // Nothing went: the draft is main's, as it stands.
      const next = await host.draft({ place }).catch(() => undefined);
      if (closed) return;
      // Main's draft cannot be read: nothing went, and the text it held is the owner's still.
      if (next === undefined) return restore(SENT_THREW);
      // Texts came back while the message was on its way, and main's draft may hold neither it nor what was typed since: both
      // stay, in this order, and `adopt` puts the texts that came back in front of them.
      if (next.cameBack) {
        take();
        const kept = inFront([{ text, label }], state.get());
        own(kept.text, kept.label);
        return adopt(next, true);
      }
      // Main's draft holds the message that did not go, and it is nowhere else: what was typed since is not kept over it, and
      // `own` sets it back where a set has carried that typing. Blanks are no message: files and items are main's.
      if (!blank(text) && next.text === text) {
        adopt(next, false);
        own(next.text, next.label);
        // Where main has not moved, its draft is older than what the page holds unset.
      } else adopt(next, !dirty || next.generation > generation);
      return;
    }
    // Only the files of this message go: one attached to the next draft during the send stays.
    const sentFiles = new Set(planned.pieces.map((piece) => piece.id));
    put({
      generation: answer.generation,
      files: state.get().files.filter((file) => !sentFiles.has(file.id)),
    });
  }

  /** Reads the main process's draft once; a read in flight is shared and one that failed is made again by the next call. */
  function load(): Promise<void> {
    if (state.get().loaded || closed) return Promise.resolve();
    loading ??= host
      .draft({ place })
      .catch(() => undefined)
      .then((next) => {
        loading = undefined;
        if (closed || next === undefined) return;
        // An event that came before the answer may be newer than it.
        if (next.generation >= state.get().generation) adopt(next, true);
        put({ loaded: true });
      });
    return loading;
  }

  const sendsNew = deps.newThread === true && place.thread !== undefined;

  /** One send at a time: a repeat of a held key and a press during a send do nothing. */
  async function pressed(key: { repeat?: boolean }, toNew: boolean): Promise<void> {
    const made = press(gate, key);
    if (!made.go || closed) return;
    gate = made.gate;
    put({ sending: true });
    try {
      await submit(toNew);
    } catch {
      notify(SENT_THREW);
    } finally {
      gate = released();
      put({ sending: false });
      // What main told during the send is read now; else what it has not kept yet is set.
      if (!closed && told > state.get().generation) void moved(told);
      else if (dirty) schedule();
    }
  }

  const unwatch = deps.changes(() => {
    if (closed) return;
    // A word typed before the bot's profile was read was not asked: it is as soon as the profile says the bot serves it.
    const waiting = state.get().answer;
    if (card && waiting?.panel === card && card.snapshot().step === "idle")
      card.refresh({ text: waiting.line });
    setting?.read();
    readPicked();
    const next = noteSeen(state.get().seen, world().channels?.outboxes[place.channel] ?? []);
    if (next !== state.get().seen) put({ seen: next });
  });

  return {
    AnswerCard: deps.answers?.Card,
    place,
    get: state.get,
    subscribe: state.subscribe,
    load,
    changed(next) {
      if (closed) return;
      // A send in flight moves the draft by itself: its answer says where, and what is typed meanwhile is the next message's. The files are
      // main's, as they stand: a file attached to the next draft is not the send's. The generation told is noted for the send's end.
      if (state.get().sending) {
        put(mains(next));
        told = Math.max(told, next.generation);
        return;
      }
      // A window that had the draft has closed: its text, set under the generation both pages hold, is main's now.
      const main =
        next.generation > state.get().generation ||
        (state.get().window && !next.window && next.generation === state.get().generation);
      adopt(main ? next : { ...next, generation: state.get().generation }, main);
      // The first read failed: this event is a second chance.
      void load();
    },
    edit(change) {
      if (closed || !state.get().loaded) return;
      serial += 1;
      dirty = true;
      reader = change.read;
      // The text is read in the frame; only what a key changes at once is put now.
      if (state.get().notice !== undefined) put({ notice: undefined });
      schedule();
    },
    flush,
    bindField(handle) {
      field = handle;
      return () => {
        if (field === handle) field = undefined;
      };
    },
    caret(at) {
      // An edit not read yet carries the caret as it will be when it is read.
      if (closed || reader) return;
      const next = movedTo(typing(), at);
      const same =
        next.closedAt === state.get().picker.closedAt &&
        next.index === state.get().picker.index &&
        sameCaret(next.at, state.get().caret);
      if (!same)
        put({
          caret: next.at,
          picker: { closed: next.closed, closedAt: next.closedAt, index: next.index },
        });
    },
    listKey(press) {
      take();
      const before = typing();
      const result = listKey(before, env(), press);
      if (!result.taken) return false;
      const { state: next } = result;
      if (next.cut && next.label !== undefined) chosen(next.label, next.cut);
      else put({ picker: { closed: next.closed, closedAt: next.closedAt, index: next.index } });
      return true;
    },
    pick(bot) {
      take();
      const next = pickBot(typing(), env(), bot);
      if (next.cut && next.label !== undefined) chosen(next.label, next.cut);
    },
    backspaceAtStart() {
      take();
      const result = unlabel(typing(), env());
      if (result.removed) own(state.get().text, undefined);
      return result.removed;
    },
    startMention() {
      take();
      const typed = starting(typing(), env());
      if (typed === undefined || !field?.insert(typed)) return false;
      // The field announced the `@`: read now, so that the list is open as the button is pressed.
      take();
      return true;
    },
    give(text) {
      own(text, state.get().label, true);
    },
    toggleFormatting: () => put({ formatting: !state.get().formatting }),
    tick(source, item, on) {
      if (closed || (!place.panel && place.thread === undefined)) return;
      ticked = true;
      void host.tickDraft({ place, source, item, on }).catch(() => {});
    },
    address(bot) {
      if (closed || !place.panel) return;
      about = bot;
      readdress();
    },
    claim: (claims) => put({ claims }),
    took(file) {
      if (closed) return;
      // Main closed its notice of files not sent as it took the file, and tells no state for it.
      if (state.get().unsent) put({ unsent: false });
      if (!state.get().files.some((one) => one.id === file.id))
        put({ files: [...state.get().files, file] });
    },
    notify,
    closeNotice: () => put({ notice: undefined }),
    closeAnswer,
    shown() {
      drawn += 1;
      return () => {
        drawn -= 1;
        queueMicrotask(() => {
          if (drawn === 0 && !closed) closeAnswer();
        });
      };
    },
    closeUpdate() {
      if (!closed) void host.closeUpdate({ place }).catch(() => {});
    },
    send: (key = {}) => pressed(key, false),
    sendsNew,
    sendNew: async () => {
      if (sendsNew) await pressed({}, true);
    },
    dismiss(row) {
      if (row.entry !== undefined) {
        const mine = state.get().local.find((entry) => entry.id === row.entry);
        if (mine) put({ local: state.get().local.filter((entry) => entry !== mine) });
        else void host.dismiss({ place, entry: row.entry }).catch(() => {});
      }
      if (row.acknowledge !== undefined) {
        put({ dismissed: new Set([...state.get().dismissed, row.acknowledge]) });
        void host
          .acknowledgeUndelivered({ channel: place.channel, names: [row.acknowledge] })
          .catch(() => {});
      }
    },
    settle(ids) {
      const fresh = ids.filter((id) => !asked.has(id));
      if (fresh.length === 0) return;
      for (const id of fresh) asked.add(id);
      void host.settled({ place, entries: fresh }).catch(() => {
        for (const id of fresh) asked.delete(id);
      });
    },
    async removeFile(file) {
      const gone = await host.removeFile({ place, file }).catch(() => false);
      if (closed) return;
      if (gone) {
        put({ files: state.get().files.filter((one) => one.id !== file) });
        return;
      }
      // Main did not drop it, or the answer is lost: its draft says which files are left.
      const next = await host.draft({ place }).catch(() => undefined);
      if (next !== undefined && !closed) put({ files: next.files });
    },
    async command(message) {
      const set = message.do === "set";
      if (set) {
        picked = undefined;
        put({ refusedSet: undefined });
      }
      let line: string | undefined;
      try {
        const sent = await host.send({ message });
        line = failureLine(sent, deps.device);
        if (set && sent.is === "queued" && !closed) picked = { name: sent.name, set: message };
        readPicked();
      } catch {
        line = SENT_THREW;
      }
      if (line === undefined || closed) return;
      local += 1;
      const failed: Entry = {
        id: `local-${local}`,
        text: commandLine(message),
        label: message.bot,
        phase: "failed",
        line,
        control: true,
        at: Date.now(),
      };
      put({ local: [...state.get().local, failed] });
    },
    emoji: async () => {
      await host.showEmoji().catch(() => {});
    },
    close() {
      closeAnswer();
      closed = true;
      reader = undefined;
      dirty = false;
      cancelFrame?.();
      unwatch();
      state.clear();
    },
  };
}
