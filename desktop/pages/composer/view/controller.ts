/**
 * The page's side of one place's draft (plan 5.3 to 5.6): what it holds of the main process's draft, the calls it makes (`composer:*`) and
 * the order of their writes, the one send at a time, the notice, and the words of the daemon with the failed row of one that did not go.
 * For a panel place it also ticks items and addresses the draft to the panel's bot (P8 plan 4).
 * No DOM: the frame is a port, and the field (U7b) reads the state and calls `edit`.
 */
import { type Entry, type Outgoing, otherSource } from "../../../composer-rules.ts";
import type {
  ChannelsState,
  DevicesState,
  DraftFile,
  DraftState,
  HostApi,
  TickedItem,
  TickedSource,
} from "../../../host-interface.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import {
  edited,
  envOf,
  isPicking,
  listKey,
  type Press,
  pick as pickBot,
  startMention as starting,
  type Typing,
  backspaceAtStart as unlabel,
} from "../model/bots.ts";
import { failureLine, SENT_THREW } from "../model/failure.ts";
import { IDLE, press, released } from "../model/gate.ts";
import type { Draft } from "../model/outgoing.ts";
import type { Place } from "../model/place.ts";
import { type Claims, noteSeen, type Row } from "../model/rows.ts";
import { isActiveBot, plan } from "../model/send.ts";
import { canBind, firstMention, setupNotice } from "../model/setup.ts";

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
  | "versionsBanner"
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
  /** Opens the channel's settings window, where a bare `/bind` leads; none in a window that may not open one (the composer's own). */
  openSettings?: (channel: string) => void;
}

/** What the field says the draft is: its text, the bot label and the marker at each U+FFFC. */
export interface Edit {
  readonly text: string;
  readonly label?: string | undefined;
  readonly markers: readonly (string | undefined)[];
}

/** The field's change as it tells it: the draft is read by the controller's frame, not on each key (serializing a long text costs milliseconds). */
export interface Change {
  readonly read: () => Edit;
  readonly empty: boolean;
}

export interface ComposerState {
  /** The main process's draft was read: before it the field is not offered. */
  readonly loaded: boolean;
  readonly text: string;
  readonly label: string | undefined;
  readonly markers: readonly (string | undefined)[];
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
  readonly picker: { readonly closed: boolean; readonly index: number };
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
  readonly sending: boolean;
  /** The names an outbox listing held, and the refused items the owner closed. */
  readonly seen: ReadonlySet<string>;
  readonly dismissed: ReadonlySet<string>;
}

export interface Controller {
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
  /** Reads what the field announced and has not been read yet, so that `get()` holds the text as it stands (nothing is set to main). */
  read(): void;
  /** Takes the picture's marker and its U+FFFC out of the draft, as an edit of the controller's own; nothing when the draft holds none such. */
  removeMarker(marker: string): void;
  notify(text: string): void;
  closeNotice(): void;
  /** One press of Send; a repeat of a held key and a press during a send do nothing. */
  send(key?: { repeat?: boolean }): Promise<void>;
  dismiss(row: NonNullable<Row["dismiss"]>): void;
  /** The entries the rows no longer need, which the store may forget. */
  settle(ids: readonly string[]): void;
  removeFile(file: string): Promise<void>;
  /** A panel's tick or untick of an item of `source`; the draft's items come back with main's next state. */
  tick(source: TickedSource, item: TickedItem, on: boolean): void;
  /**
   * The panel's composer is about `bot`, and its list is of `folder` (none: not read yet): the items of
   * another bot or folder go, and a new thread's message is a prompt to `bot`. Nothing for a place that is no panel's.
   */
  address(bot: string, folder?: string): void;
  claim(claims: Claims): void;
  /** A key the open bot list takes (Return and Tab pick, Escape closes, Up and Down move); true when it was taken. */
  listKey(press: Press): boolean;
  /** A click on a bot of the open list: it becomes the label. */
  pick(bot: string): void;
  /** Backspace at the start of the text takes the bot label away; false when there is none to take (and in the panel's composer). */
  backspaceAtStart(): boolean;
  /** The mention button: types the leading `@` that opens the bot list; false where the button does nothing. */
  startMention(): boolean;
  /** The bot's guess becomes the field's text, as typed. */
  give(text: string): void;
  toggleFormatting(): void;
  /** A file main holds for the draft (a pick, or an attach that was answered): its chip. */
  took(file: DraftFile): void;
  /** A word of the daemon: sent as it is, with no draft; a failure leaves a failed row. */
  command(...messages: Outgoing[]): Promise<void>;
  emoji(): Promise<void>;
  close(): void;
}

/** The draft as the send's checks read it. */
export const draftOf = (state: ComposerState): Draft => ({
  text: state.text,
  markers: state.markers,
  ...(state.label !== undefined && { label: state.label }),
  ...(state.refs && { refs: state.refs.items }),
  pieces: state.files.map(({ id, name, type, size, marker }) => ({
    id,
    name,
    type,
    size,
    ...(marker !== undefined && { marker }),
  })),
});

/** The controller of one place's draft, over the host's calls; it holds the state the card, the rows and the field read. */
export function createController(deps: ControllerDeps): Controller {
  const { host, place } = deps;
  const listeners = new Set<() => void>();
  let state: ComposerState = {
    loaded: false,
    text: "",
    label: undefined,
    markers: [],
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
    sending: false,
    seen: new Set(),
    dismissed: new Set(),
  };
  let gate = IDLE;
  let closed = false;
  let cancelFrame: (() => void) | undefined;
  // An edit the main process has not kept yet, and the one a set was last made for.
  let dirty = false;
  // What the field last announced and the controller has not read yet.
  let reader: (() => Edit) | undefined;
  let serial = 0;
  let sentSerial = -1;
  let local = 0;
  const asked = new Set<string>();
  // The first read of the main process's draft while it is in flight: a second ask shares it, and a failed one is made again by the next ask.
  let loading: Promise<void> | undefined;
  // What the panel's view last addressed this composer to: a send addresses it again, as the label may be gone.
  let about: TickedSource | undefined;

  const put = (change: Partial<ComposerState>) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  const world = () => deps.world();

  /** The text, label and markers the controller sets itself: the field draws them. */
  const given = (
    text: string,
    label: string | undefined,
    markers: readonly (string | undefined)[],
    typed = false,
  ) => put({ text, label, markers, typed, revision: state.revision + 1 });

  const typing = (): Typing => ({
    text: state.text,
    markers: state.markers,
    ...(state.label !== undefined && { label: state.label }),
    closed: state.picker.closed,
    index: state.picker.index,
    restored: false,
  });
  const env = () => envOf({ place, ...world() });

  /**
   * A panel's label is written by `address`, in main, from this page or the one that shows the panel: it is main's as the files are,
   * unless an edit of this page is still to be kept.
   */
  const heardLabel = (next: DraftState) =>
    place.panel === true && place.thread === undefined && !dirty ? { label: next.label } : {};

  /** What main alone writes of a draft, taken from each state it tells. */
  const mains = (next: DraftState) => ({
    entries: next.entries,
    files: next.files,
    refs: next.refs,
    window: next.window,
    held: next.held === true,
    ...heardLabel(next),
  });

  function readdress() {
    if (closed || !about) return;
    const source = about;
    const label =
      place.thread === undefined && state.label !== source.bot && isActiveBot(world(), source.bot)
        ? source.bot
        : undefined;
    const stale = state.refs !== undefined && otherSource(state.refs.source, source);
    if (label === undefined && !stale) return;
    if (label !== undefined) put({ label });
    // As main drops them: a send right after writes none of them.
    if (stale) put({ refs: undefined });
    void host
      .addressDraft({ place, source, ...(label !== undefined && { label }) })
      .catch(() => {});
  }

  function adopt(next: DraftState, takeText: boolean) {
    put({ generation: next.generation, ...mains(next) });
    if (!takeText) return;
    cancelFrame?.();
    cancelFrame = undefined;
    dirty = false;
    reader = undefined;
    given(next.text, next.label, [...next.markers]);
  }

  /** Reads the draft the field announced, once (the frame, a flush or a send reads it first); a typed mention becomes the label here. */
  function take() {
    if (closed || !reader) return;
    const read = reader;
    reader = undefined;
    const edit = read();
    const next = edited(
      { ...typing(), ...(edit.label !== undefined && { label: edit.label }) },
      edit.text,
      env(),
      edit.markers,
    );
    const picker = { closed: next.closed, index: next.index };
    // A mention that became the label leaves the text that followed the name: the field draws it again, read back as the Markdown it was typed as.
    const revision = next.label === edit.label ? state.revision : state.revision + 1;
    put({
      text: next.text,
      label: next.label,
      markers: next.markers,
      typed: false,
      picker,
      revision,
    });
  }

  /** A change of the draft the controller makes itself, which the main process must hear. */
  function own(
    text: string,
    label: string | undefined,
    markers: readonly (string | undefined)[],
    typed = false,
  ) {
    serial += 1;
    dirty = true;
    reader = undefined;
    given(text, label, markers, typed);
    schedule();
  }

  function flush() {
    // A closed controller is of a place that is unpaired: nothing of its draft goes to main.
    if (closed) return;
    cancelFrame?.();
    cancelFrame = undefined;
    take();
    if (!state.loaded || !dirty || serial === sentSerial) return;
    const mine = serial;
    sentSerial = mine;
    const { generation, text, label, markers } = state;
    host
      .setDraft({
        place,
        generation,
        text,
        ...(label !== undefined && { label }),
        markers: [...markers],
      })
      .then((answer) => {
        if (closed) return;
        if (answer.kept) {
          if (serial === mine) dirty = false;
        } else void moved(answer.generation);
      })
      // The text was not kept: the next flush sends it again.
      .catch(() => {
        if (sentSerial === mine) sentSerial = -1;
      });
  }

  /** A set was not kept: main moved the draft to `generation` since the page last heard. */
  async function moved(generation: number) {
    if (state.generation < generation) {
      // The event that tells the move may be on its way: main's own state is read, which is the truth either way.
      const next = await host.draft({ place }).catch(() => undefined);
      if (closed) return;
      if (next === undefined) {
        // The text is still not main's: the next flush sets it again.
        sentSerial = -1;
        return;
      }
      adopt(next, true);
    }
    // What was typed since main moved the draft, or after the page's own send, is not main's: it is set again.
    sentSerial = -1;
    if (dirty) flush();
  }

  const schedule = () => {
    cancelFrame ??= deps.frame(() => {
      cancelFrame = undefined;
      flush();
    });
  };

  const notify = (text: string) => put({ notice: { text, count: (state.notice?.count ?? 0) + 1 } });

  async function submit() {
    // A panel's items are main's: a tick the page made, or another window's, may not have reached it, and the message is written
    // from them. Main answers this after the calls the page has already made.
    if (place.panel) {
      const heard = await host.draft({ place }).catch(() => undefined);
      if (closed) return;
      if (heard === undefined) return notify(SENT_THREW);
      put({ refs: heard.refs });
    }
    take();
    // The panel's composer is addressed again, whether or not its view is there to do it.
    readdress();
    const { reading, devices, channels } = world();
    // The open bot list takes Return; a press of Send or Command-Return meanwhile sends nothing.
    const picking = isPicking(typing(), env());
    const draft = draftOf(state);
    const planned = plan(
      {
        place,
        reading,
        devices,
        busy: { picking },
        ...(about && { addressed: about.bot }),
        ...(deps.openSettings && { opensSettings: true }),
      },
      draft,
    );
    if (planned.is === "nothing") return;
    if (planned.is === "refused") return notify(planned.notice);
    if (planned.is === "settings") {
      // The command is answered here, not sent: the draft is emptied as a send empties it, and main hears the empty text.
      deps.openSettings?.(planned.channel);
      own("", undefined, []);
      put({ notice: undefined, picker: { closed: false, index: 0 } });
      return readdress();
    }
    const { message } = planned;
    if (place.thread === undefined && message.is === "prompt") {
      const first = firstMention({
        reading,
        channel: place.channel,
        bot: message.bot,
        text: planned.text,
        files: planned.pieces.length > 0,
        canBind: canBind(devices, channels, place.channel),
      });
      if (first.is === "wait") return;
      if (first.is === "ask") {
        // Main holds its own copy of the draft: it is told what the field says now, before it is asked to.
        flush();
        const answer = await host.askSetup({ place, bot: first.bot });
        const words = setupNotice(answer, senderName(first.bot, reading));
        if (words !== undefined) notify(words);
        return;
      }
      if (first.is === "start") {
        // As for the set-up: main holds its own copy of the draft, and the window's Send takes the message from it.
        flush();
        await host.askStart({ place, bot: first.bot });
        return;
      }
    }
    // In a panel's place main may answer `stale` for the items alone, the draft not moved: it is given the text as it stands before
    // the call, so that the answer brings it back.
    if (place.panel) flush();
    const { text, label, markers, generation, typed } = state;
    // The page's copy is empty and no frame is left before the call: a late set can never refill what the send emptied.
    cancelFrame?.();
    cancelFrame = undefined;
    dirty = false;
    reader = undefined;
    given("", undefined, []);
    put({ notice: undefined, picker: { closed: false, index: 0 } });
    // The text goes back only into an empty field with no label and no edit since (plan 5.3): what was typed meanwhile is never
    // overwritten. A panel's own label, which `address` writes again at once, is no later choice.
    const restore = (words: string) => {
      const free =
        state.label === undefined ||
        (place.panel === true && place.thread === undefined && state.label === label);
      if (state.text === "" && free && !dirty) {
        given(text, label, markers, typed);
        dirty = true;
        serial += 1;
        schedule();
      }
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
      adopt(next, true);
      return;
    }
    // Only the files of this message go: one attached to the next draft during the send stays.
    const sentFiles = new Set(planned.pieces.map((piece) => piece.id));
    put({
      generation: answer.generation,
      files: state.files.filter((file) => !sentFiles.has(file.id)),
    });
    // The first message to a bot in this launch carries the notice of an update, when it has one. It is asked once the message is out, never
    // awaited by the send, and never a message on the relay.
    if (message.is === "prompt")
      void host
        .versionsBanner({ bot: message.bot })
        .then((banner) => {
          if (banner !== undefined && !closed) notify(banner);
        })
        .catch(() => {});
  }

  /** Reads the main process's draft once; a read in flight is shared and one that failed is made again by the next call. */
  function load(): Promise<void> {
    if (state.loaded || closed) return Promise.resolve();
    loading ??= host
      .draft({ place })
      .catch(() => undefined)
      .then((next) => {
        loading = undefined;
        if (closed || next === undefined) return;
        // An event that came before the answer may be newer than it.
        if (next.generation >= state.generation) adopt(next, true);
        put({ loaded: true });
      });
    return loading;
  }

  const unwatch = deps.changes(() => {
    if (closed) return;
    const next = noteSeen(state.seen, world().channels?.outboxes[place.channel] ?? []);
    if (next !== state.seen) put({ seen: next });
  });

  return {
    place,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    load,
    changed(next) {
      if (closed) return;
      // A send in flight moves the draft by itself: its answer says where, and what is typed meanwhile is the next message's. The files are
      // main's, as they stand: a file attached to the next draft is not the send's.
      if (state.sending) {
        put(mains(next));
        return;
      }
      // A window that had the draft has closed: its text, set under the generation both pages hold, is main's now.
      const main =
        next.generation > state.generation ||
        (state.window && !next.window && next.generation === state.generation);
      adopt(main ? next : { ...next, generation: state.generation }, main);
      // The first read failed: this event is a second chance.
      void load();
    },
    edit(change) {
      if (closed || !state.loaded) return;
      serial += 1;
      dirty = true;
      reader = change.read;
      // The text is read in the frame; only what a key changes at once is put now.
      if (state.notice !== undefined) put({ notice: undefined });
      schedule();
    },
    flush,
    read: take,
    removeMarker(marker) {
      take();
      const at = state.markers.indexOf(marker);
      if (at < 0 || closed) return;
      // The marker is the one of the `at`th U+FFFC of the text.
      let seen = -1;
      const text = state.text.replace(/\uFFFC/g, (mark) => (++seen === at ? "" : mark));
      own(
        text,
        state.label,
        state.markers.filter((_, index) => index !== at),
      );
    },
    listKey(press) {
      take();
      const before = typing();
      const result = listKey(before, env(), press);
      if (!result.taken) return false;
      const { state: next } = result;
      // A pick starts the list over for the next `@`.
      const picked = next.label !== before.label;
      if (picked) own("", next.label, [], false);
      put({
        picker: picked ? { closed: false, index: 0 } : { closed: next.closed, index: next.index },
      });
      return true;
    },
    pick(bot) {
      take();
      const next = pickBot(typing(), env(), bot);
      if (next.label === state.label) return;
      own("", next.label, []);
      put({ picker: { closed: false, index: 0 } });
    },
    backspaceAtStart() {
      take();
      const result = unlabel(typing(), env());
      if (result.removed) own(state.text, undefined, state.markers);
      return result.removed;
    },
    startMention() {
      take();
      const next = starting(typing(), env());
      if (next === undefined) return false;
      own(next.text, next.label, next.markers);
      put({ picker: { closed: next.closed, index: next.index } });
      return true;
    },
    give(text) {
      own(text, state.label, [], true);
    },
    toggleFormatting: () => put({ formatting: !state.formatting }),
    tick(source, item, on) {
      if (!closed && place.panel) void host.tickDraft({ place, source, item, on }).catch(() => {});
    },
    address(bot, folder) {
      if (closed || !place.panel) return;
      about = { bot, ...(folder !== undefined && { folder }) };
      readdress();
    },
    claim: (claims) => put({ claims }),
    took(file) {
      if (!closed && !state.files.some((one) => one.id === file.id))
        put({ files: [...state.files, file] });
    },
    notify,
    closeNotice: () => put({ notice: undefined }),
    async send(key = {}) {
      const pressed = press(gate, key);
      if (!pressed.go || closed) return;
      gate = pressed.gate;
      put({ sending: true });
      try {
        await submit();
      } catch {
        notify(SENT_THREW);
      } finally {
        gate = released();
        put({ sending: false });
      }
    },
    dismiss(row) {
      if (row.entry !== undefined) {
        const mine = state.local.find((entry) => entry.id === row.entry);
        if (mine) put({ local: state.local.filter((entry) => entry !== mine) });
        else void host.dismiss({ place, entry: row.entry }).catch(() => {});
      }
      if (row.acknowledge !== undefined) {
        put({ dismissed: new Set([...state.dismissed, row.acknowledge]) });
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
        put({ files: state.files.filter((one) => one.id !== file) });
        return;
      }
      // Main did not drop it, or the answer is lost: its draft says which chips are left.
      const next = await host.draft({ place }).catch(() => undefined);
      if (next !== undefined && !closed) put({ files: next.files });
    },
    async command(...messages) {
      for (const message of messages) {
        let line: string | undefined;
        try {
          line = failureLine(await host.send({ message }));
        } catch {
          line = SENT_THREW;
        }
        if (line === undefined) continue;
        if (closed) return;
        local += 1;
        const failed: Entry = {
          id: `local-${local}`,
          text: message.is === "reply" ? "" : message.text,
          ...(message.is === "prompt" && { label: message.bot }),
          phase: "failed",
          line,
          control: true,
        };
        put({ local: [...state.local, failed] });
        // The words after one that was not queued stay: each counts on the one before it.
        return;
      }
    },
    emoji: async () => {
      await host.showEmoji().catch(() => {});
    },
    close() {
      closed = true;
      reader = undefined;
      dirty = false;
      cancelFrame?.();
      unwatch();
      listeners.clear();
    },
  };
}
