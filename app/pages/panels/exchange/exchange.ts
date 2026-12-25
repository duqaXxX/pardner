/**
 * What the Files panel, the GitHub panel, a new issue and the file viewer have in common:
 * a hidden prompt to a bot, its answer read from the reading, the blob fetched and decoded, and the request and the bot's messages
 * deleted once read. One object for a window, made beside its reading and outside the React tree, so a hidden or closed panel leaks no
 * request. What is read is held in memory alone: a page that reloads asks again.
 */
import { KIND_ANSWER } from "../../../../src/protocol/kinds.ts";
import type { ArgOf, HostApi, Results } from "../../../host-interface.ts";
import type { LinkStore } from "../../composer/view/hooks.ts";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { isAnswerKind } from "../../shared/reading/channel.ts";
import { type Hex, type Ref, refKey } from "../../shared/reading/ids.ts";
import type { FileInfo } from "../../shared/reading/message.ts";
import { shownBot, takesCard } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { callEach } from "../../shared/store.ts";
import { type PanelsGate, panelsChannel } from "./panels-channel.ts";

/** What a panel is about: a channel, the thread open in it (none: the channel's folder) and the bot asked. */
export interface PanelPlace {
  readonly channel: Hex;
  readonly thread?: string;
  readonly bot: Hex;
  /** The GitHub panel's alone: the subfolder whose repository is asked about, in a folder that holds its repositories in subfolders. */
  readonly repository?: string;
}

/** The panel word of a request, which its text `/word` repeats. */
export type PanelWord =
  | "files"
  | "github"
  | "commit"
  | "github-item"
  | "issue-templates"
  | "issue"
  | "updates"
  | "update"
  | "usage"
  | "card"
  | "agent";

/** The sentences a view shows for what its request came to when the bot gave none. */
export interface PanelWords {
  readonly unreadable: string;
  readonly notSent: string;
  readonly restarted: (bot: string) => string;
  readonly notRead: (bot: string) => string;
}

/** The sentences of a request whose view needs no words of its own about what was asked. */
export const BOT_WORDS: PanelWords = {
  unreadable: "The answer of the bot could not be read.",
  notSent: "The request could not be sent.",
  restarted: (bot) => `${bot} restarted before it answered.`,
  notRead: (bot) => `${bot} did not read the request.`,
};

/** Whether `bot`'s profile lists the panel `word`, or for `card` has the field; undefined while its profile is not read. */
export const panelServed = (
  profiles: ReadingState["profiles"],
  bot: Hex,
  word: string,
): boolean | undefined => {
  const profile = profiles.get(bot);
  if (!profile) return undefined;
  // `card` is said by the profile's own field (bot card design 1).
  return word === "card" ? takesCard(profiles, bot) : profile.panels?.includes(word) === true;
};

/** The line while a request waits for its bot. */
export const waitingWords = (bot: string): string => `Waiting for ${bot}…`;

export type Step = "idle" | "resolving" | "sending" | "waiting" | "fetching" | "done" | "failed";

export interface PanelState<V> {
  readonly step: Step;
  readonly place?: PanelPlace;
  /** Whether the bot lists the panel; absent while its profile is not read. */
  readonly served?: boolean;
  /** The last answer read, kept while a newer request waits and when one fails. */
  readonly value?: V;
  /** When the bot sent the answer `value` was read from. */
  readonly readAt?: number;
  /** What the last request came to when it brought no value. */
  readonly sentence?: string;
  /** Whether `sentence` is the bot's own refusal, which asking again would not change. */
  readonly refused: boolean;
  /** The last request was cut by the bot's restart, which asking again gets past. */
  readonly cut?: boolean;
  /** The file being fetched (`fetching`). */
  readonly file?: Pick<FileInfo, "name" | "type">;
}

/** Whether a request is on its way or its answer is. */
export const isWaiting = ({ step }: PanelState<unknown>): boolean =>
  step === "resolving" || step === "sending" || step === "waiting" || step === "fetching";

type Prompt = Extract<ArgOf<"channels:send">["message"], { is: "prompt" }>;

/** A request's own fields beside its word. */
export type PanelFields = Partial<
  Pick<
    Prompt,
    | "sha"
    | "item"
    | "number"
    | "title"
    | "body"
    | "by"
    | "template"
    | "answers"
    | "expect"
    | "restart"
    | "run"
    | "have"
    | "card"
    | "seed"
  >
>;

/** The one file a request may carry: a card's picture. */
export type PanelFile = Prompt["files"][number];

interface View<V> {
  snapshot(): PanelState<V>;
  /** A view that waits: while there is one, a blob the link could not give is asked again. */
  subscribe(listener: () => void): () => void;
}

export interface Panel<V> extends View<V> {
  /** The panel is about `place` now; a new place forgets what the old one read and replaces its request. True when it changed. */
  use(place: PanelPlace | undefined): boolean;
  /**
   * `use`, and ask once it can when nothing was read yet; with `reload` also when something was. With `retrying` (the panel appears) a
   * sentence that is not the bot's refusal is asked again too. Called again when `served` changes.
   */
  follow(place: PanelPlace | undefined, options?: { reload?: boolean; retrying?: boolean }): void;
  /** Asks the bot again; the newest request wins. Nothing happens for a bot that does not serve the panel, or with the setting off. */
  refresh(fields?: PanelFields, file?: PanelFile): void;
  /** The request that waits is given up and deleted; what was read stays. */
  cancel(): void;
  /** Drops the value: held elsewhere now, or none the view shows. */
  forget(): void;
  /** A sentence with no request behind it. */
  say(sentence: string): void;
}

/** What the viewer is asked to open. */
export type FileTarget =
  /** A file of the Files panel's tree, by its absolute path on the bot's machine. */
  | { readonly from: "tree"; readonly place: PanelPlace; readonly path: string }
  /** A call's path, as the call wrote it, asked in the call's thread. */
  | {
      readonly from: "call";
      readonly channel: Hex;
      readonly root: Ref;
      readonly bot: Hex;
      readonly path: string;
    }
  /** A file a message holds, whose blob is fetched with no request. */
  | {
      readonly from: "sent";
      readonly channel: Hex;
      readonly blob: Hex;
      readonly name: string;
      readonly type: string;
      readonly at: number;
    };

export interface OpenedFile {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly type: string;
  /** When the file was last changed, on the bot's clock, when its answer names it. */
  readonly modified?: number;
}

export interface FileOpening extends View<OpenedFile> {
  /** Opens `target` in place of what was open. A path asks the bot at each call; a sent file whose bytes are held or on their way stays. */
  open(target: FileTarget): void;
  /** The viewer closed: its request is deleted and its bytes go. */
  close(): void;
}

export interface PanelSpec<V> {
  readonly word: PanelWord;
  readonly words: PanelWords;
  /** The value of the answer's blob; none for bytes of another shape. */
  readonly read: (bytes: Uint8Array) => V | undefined;
}

export interface Exchange {
  panel<V>(spec: PanelSpec<V>): Panel<V>;
  file(words: PanelWords): FileOpening;
  /** The keys of the requests deleted, or to be, whose bots may still answer. */
  lateReplies(): ReadonlySet<string>;
  /** An exchange that deletes at close: every request it made and what answered it, deleted now, in one call for each channel. */
  purge(): void;
  /** The pairing is over: everything held goes and nothing more is asked. */
  stop(): void;
}

/**
 * The profile's word each request needs, whether the `GitHub panel` setting must be on, and whether the request is about a channel
 * (`about`). A bot lists no `issue`: `github` says it, and `update` rides on `updates`. The words of the bot's own state (`updates`,
 * `update`, `usage`, `card`) are about no channel: their place's channel is never sent.
 */
const WORDS: Record<PanelWord, { serves: string; github: boolean; about: boolean }> = {
  files: { serves: "files", github: false, about: true },
  github: { serves: "github", github: true, about: true },
  commit: { serves: "commit", github: true, about: true },
  "github-item": { serves: "github-item", github: true, about: true },
  "issue-templates": { serves: "issue-templates", github: true, about: true },
  issue: { serves: "github", github: true, about: true },
  updates: { serves: "updates", github: false, about: false },
  update: { serves: "updates", github: false, about: false },
  usage: { serves: "usage", github: false, about: false },
  card: { serves: "card", github: false, about: false },
  agent: { serves: "agent", github: false, about: true },
};

/** The most messages one deletion takes (`channels:delete-messages`, `app/host-interface.ts`). */
export const MOST_TARGETS = 4096;

/** The most requests kept once deleted: a bot answers in order, so the newest are the ones still waited for. */
const MOST_DELETED = 32;

interface Answered<V> {
  readonly blob: Hex;
  readonly at: number;
  readonly info: Pick<FileInfo, "name" | "type">;
  readonly decode: (bytes: Uint8Array) => V | undefined;
}

/** One request's life. The object is the generation: what a newer one replaced compares unequal and writes nothing. */
interface Pending<V> {
  readonly words: PanelWords;
  readonly bot?: Hex;
  /** Whether its messages are deleted once read or replaced: a panel's, not a click on a call's path. */
  readonly deletes: boolean;
  /** The value of the blob the answer carries. */
  readonly decode: (bytes: Uint8Array, file: FileInfo, modified?: number) => V | undefined;
  channel?: Hex;
  prompt?: Ref;
  answer?: Answered<V>;
  /** The wait before a fetch is asked again. */
  timer?: ReturnType<typeof setTimeout> | undefined;
  /** The fetch waits for a view. */
  stalled?: boolean;
}

interface Slot<V> extends View<V> {
  state: PanelState<V>;
  pending: Pending<V> | undefined;
  /** The profile's word of the place's bot that the slot needs, for `served`. */
  readonly serves: string | undefined;
  /** Whether a view waits. */
  listening(): boolean;
  put(change: Partial<Record<keyof PanelState<V>, unknown>>): void;
  drop(): void;
}

/** A request deleted or to be deleted, whose bot may not have said its last word. */
interface Superseded {
  readonly channel: Hex;
  readonly prompt: Ref;
  /** The bot it went to, once the reading held it and the first deletion was made. */
  bot?: Hex;
  readonly deleted: Set<string>;
}

export interface ExchangeDeps {
  readonly host: Pick<HostApi, "send" | "deleteMessages" | "fetchFile">;
  readonly reading: Pick<ReadingStore, "snapshot" | "subscribe">;
  /** The devices (this Mac's row) and the items the relay refused. */
  readonly link: LinkStore;
  readonly gate: PanelsGate;
  /** The `GitHub panel` setting. */
  readonly githubPanel: () => boolean;
  /** How long a fetch the link could not make waits before it asks again. */
  readonly retryMs?: number;
  /**
   * An agent's view, which asks again after every answer: each deletion makes the relay write its journal again, so what it
   * exchanged waits for `purge`, as the view is left.
   */
  readonly deletes?: "at-close";
}

/** Whether two places are one, none being a place of its own. */
export const samePlace = (a: PanelPlace | undefined, b: PanelPlace | undefined): boolean =>
  a?.channel === b?.channel &&
  a?.thread === b?.thread &&
  a?.bot === b?.bot &&
  a?.repository === b?.repository;

/** What a place that was not asked holds. */
const UNREAD: PanelState<never> = { step: "idle", refused: false };

/** The state of `place`: what is held of another one reads as not asked. */
export function stateAt<V>(state: PanelState<V>, place: PanelPlace | undefined): PanelState<V> {
  return samePlace(state.place, place) ? state : UNREAD;
}

/** What a request has to say, in this order: an old bot, a wait, what the last one came to. */
export type Said =
  { is: "update" } | { is: "waiting" } | { is: "sentence"; words: string; refused: boolean };

export function saidOf(state: PanelState<unknown>): Said | undefined {
  if (state.served === false && state.place) return { is: "update" };
  if (isWaiting(state)) return { is: "waiting" };
  const { sentence: words, refused } = state;
  return words === undefined ? undefined : { is: "sentence", words, refused };
}

/** The words of `saidOf` in a panel's status line. */
export function panelStatus(
  state: PanelState<unknown>,
  bot: string,
  update: string,
): { words: string; refused: boolean } | undefined {
  const said = saidOf(state);
  if (said?.is === "update") return { words: update, refused: false };
  if (said?.is === "waiting") return { words: waitingWords(bot), refused: false };
  return said && { words: said.words, refused: said.refused };
}

const bare = ({ device, name }: Ref): Ref => ({ device, name });

/** A state with nothing read and nothing asked. */
const EMPTY = {
  step: "idle",
  cut: undefined,
  value: undefined,
  readAt: undefined,
  sentence: undefined,
  refused: false,
  file: undefined,
} as const;

/** One page's exchange of panel requests: its panels and its viewer, over the gate its caller gives. */
export function createExchange({
  host,
  reading,
  link,
  gate,
  githubPanel,
  retryMs = 3000,
  deletes,
}: ExchangeDeps): Exchange {
  const slots = new Set<Slot<never>>();
  let superseded: Superseded[] = [];
  /** What waits for `purge`, where deletions do. */
  let kept: { readonly channel: Hex; readonly prompt: Ref }[] = [];
  let stopped = false;
  /** Set by `purge`, after which an exchange that deletes at close keeps nothing. */
  let purged = false;

  const state = () => reading.snapshot().reading;
  const thisDevice = () => link.get().devices?.rows.find((row) => row.isThisMac)?.id;
  const refusedByRelay = (channel: Hex, name: string): boolean =>
    link.get().channels?.undelivered[channel]?.some((item) => item.name === name) === true;
  const servedBy = (bot: Hex, word: string) => panelServed(state().profiles, bot, word);

  // MARK: deleting

  function remove(channel: Hex, refs: readonly Ref[]): void {
    // A refused deletion leaves the messages in a channel no screen shows.
    void host.deleteMessages({ channel, targets: refs.map(bare) }).catch(() => {});
  }

  /**
   * Deletes the replaced requests the reading holds now, and what their bots sent since. The echo of a request comes before the bot's
   * start and answer, so an entry stays until the bot's last word (an answer, a restart, a not-read). It is looked for in the channel's
   * messages, not in `panels`: a deletion takes the request out of those, and what comes after it is found all the same. An entry whose
   * request was never held stays however many there are: the outbox holds each one.
   */
  function sweep(): void {
    superseded = superseded.filter((entry) => {
      const channel = state().channels.get(entry.channel);
      if (entry.bot === undefined) {
        const request = channel?.panels.get(refKey(entry.prompt));
        if (!request) return true;
        const refs = [entry.prompt, ...request.replies];
        remove(entry.channel, refs);
        // A request that names no bot has no one to wait for.
        if (request.prompt.to === undefined) return false;
        entry.bot = request.prompt.to;
        for (const ref of refs) entry.deleted.add(refKey(ref));
      }
      const prompt = refKey(entry.prompt);
      const sent = (channel?.messages ?? []).filter(
        (m) => m.re && refKey(m.re) === prompt && m.sender === entry.bot && isAnswerKind(m.kind),
      );
      const fresh = sent.filter((m) => !entry.deleted.has(m.key));
      if (fresh.length > 0) {
        for (const m of fresh) entry.deleted.add(m.key);
        remove(
          entry.channel,
          fresh.map((m) => ({ device: m.sender, name: m.name })),
        );
      }
      return !sent.some((m) => m.kind >= KIND_ANSWER);
    });
    let excess = superseded.filter((entry) => entry.bot !== undefined).length - MOST_DELETED;
    if (excess > 0)
      superseded = superseded.filter((entry) => entry.bot === undefined || excess-- <= 0);
  }

  function supersede(channel: Hex, prompt: Ref): void {
    if (deletes === "at-close") {
      // A request sent as the view was left lands after `purge`: nothing else would delete it.
      if (purged) remove(channel, [prompt]);
      else kept.push({ channel, prompt });
      return;
    }
    if (stopped) return;
    superseded.push({ channel, prompt, deleted: new Set() });
    sweep();
  }

  // MARK: one request's life

  function slot<V>(serves: string | undefined): Slot<V> {
    const listeners = new Set<() => void>();
    const held: Slot<V> = {
      state: { step: "idle", refused: false },
      pending: undefined,
      serves,
      listening: () => listeners.size > 0,
      snapshot: () => held.state,
      subscribe(listener) {
        listeners.add(listener);
        const { pending } = held;
        if (pending?.stalled) {
          pending.stalled = false;
          void fetch(held, pending);
        }
        return () => {
          listeners.delete(listener);
          const waits = held.pending;
          if (listeners.size > 0 || waits?.timer === undefined) return;
          clearTimeout(waits.timer);
          waits.timer = undefined;
          waits.stalled = true;
        };
      },
      /** The state with `change`, a field set to `undefined` taken out; the same object when nothing differs. */
      put(change) {
        const next: Record<string, unknown> = { ...held.state, ...change };
        const place = next.place as PanelPlace | undefined;
        next.served = place && held.serves ? servedBy(place.bot, held.serves) : undefined;
        for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key];
        const keys = Object.keys(next) as (keyof PanelState<V>)[];
        if (
          keys.length === Object.keys(held.state).length &&
          keys.every((key) => next[key] === held.state[key])
        )
          return;
        held.state = next as unknown as PanelState<V>;
        callEach([...listeners]);
      },
      /** The request that waits is replaced or left: it is deleted, with its answers, as soon as the reading holds it. */
      drop() {
        const old = held.pending;
        if (!old) return;
        held.pending = undefined;
        clearTimeout(old.timer);
        if (old.deletes && old.channel && old.prompt) supersede(old.channel, old.prompt);
      },
    };
    slots.add(held as unknown as Slot<never>);
    return held;
  }

  /** The request came to nothing: the value stays, the sentence says why. */
  function fail<V>(held: Slot<V>, sentence: string, refused: boolean, cut?: true): void {
    held.pending = undefined;
    held.put({ step: "failed", sentence, refused, cut, file: undefined });
  }

  /**
   * The answer is read: the request and the bot's messages go. They go as a replaced request does, so that a reading which holds none
   * of them now (a link restart) has them deleted when it does.
   */
  function discard<V>({ deletes, channel, prompt }: Pending<V>): void {
    if (deletes && channel && prompt) supersede(channel, prompt);
  }

  function end<V>(
    held: Slot<V>,
    pending: Pending<V>,
    sentence: string,
    refused: boolean,
    cut?: true,
  ): void {
    discard(pending);
    fail(held, sentence, refused, cut);
  }

  interface Request<V> extends Pick<Pending<V>, "words" | "bot" | "deletes" | "decode"> {
    /** The channel of a request that asks no gate: a click on a call's path, in its thread's. */
    readonly channel?: Hex;
    readonly message: (channel: Hex) => Prompt;
  }

  function begin<V>(held: Slot<V>, request: Request<V>): void {
    held.drop();
    const { words, bot, deletes, decode } = request;
    const pending: Pending<V> = { words, deletes, decode, ...(bot && { bot }) };
    held.pending = pending;
    held.put({
      step: "resolving",
      sentence: undefined,
      refused: false,
      cut: undefined,
      file: undefined,
    });
    void ask(held, pending, request);
  }

  async function ask<V>(held: Slot<V>, pending: Pending<V>, request: Request<V>): Promise<void> {
    const mine = () => held.pending === pending;
    const notSent = () => {
      if (mine()) end(held, pending, pending.words.notSent, false);
    };
    let channel = request.channel;
    const gated = channel === undefined;
    if (channel === undefined) {
      const target = await gate.target().catch(() => undefined);
      if (!mine()) return;
      if (target?.is === "unavailable") return end(held, pending, target.sentence, false);
      if (!target) return notSent();
      channel = target.channel;
    }
    const device = thisDevice();
    if (device === undefined || (gated && !(await gate.allows(channel)))) return notSent();
    // Replaced while the channel was checked: nothing was queued, so nothing is left to delete.
    if (!mine()) return;
    held.put({ step: "sending" });
    let name: string | undefined;
    try {
      const sent = await host.send({ message: request.message(channel) });
      if (sent.is === "queued" && !refusedByRelay(channel, sent.name)) name = sent.name;
    } catch {
      // Not sent.
    }
    if (name === undefined) return notSent();
    const prompt = { device, name };
    if (!mine()) {
      // Replaced while the call was in flight: the request is queued all the same, and nobody waits for it.
      if (pending.deletes) supersede(channel, prompt);
      return;
    }
    pending.channel = channel;
    pending.prompt = prompt;
    held.put({ step: "waiting" });
    settle(held);
  }

  /** Reads the answer, once the reading holds the bot's last word to the request. */
  function settle<V>(held: Slot<V>): void {
    const { pending } = held;
    if (!pending?.channel || !pending.prompt || pending.answer) return;
    const channel = state().channels.get(pending.channel);
    const store = pending.deletes ? channel?.panels : channel?.opens;
    const answer = store?.get(refKey(pending.prompt))?.answer;
    if (!answer) return;
    const { words } = pending;
    // A bot names itself: its hidden code points are made visible before the name joins a sentence.
    const bot = () => shownInProse(shownBot(pending.bot ?? "", state()));
    switch (answer.is) {
      case "cut":
        end(held, pending, words.restarted(bot()), false, true);
        break;
      case "not-read":
        end(held, pending, words.notRead(bot()), false);
        break;
      case "refused":
        end(held, pending, answer.text || words.unreadable, answer.text !== "");
        break;
      case "file": {
        const { file, modified, at } = answer;
        const decode = (bytes: Uint8Array) => pending.decode(bytes, file, modified);
        read(held, pending, { blob: file.blob, at, info: file, decode });
      }
    }
  }

  function read<V>(held: Slot<V>, pending: Pending<V>, answer: Answered<V>): void {
    pending.answer = answer;
    const { name, type } = answer.info;
    held.put({ step: "fetching", file: { name, type } });
    void fetch(held, pending);
  }

  /** The blob of the answer: asked again while the link cannot give it and a view waits; gone, or of another shape, is final. */
  async function fetch<V>(held: Slot<V>, pending: Pending<V>): Promise<void> {
    const { channel, answer } = pending;
    if (held.pending !== pending || !channel || !answer) return;
    let got: Results["files:fetch"];
    try {
      got = await host.fetchFile({ channel, blob: answer.blob });
    } catch {
      got = { is: "ended" };
    }
    if (held.pending !== pending) return;
    if (got.is === "ended") return wait(held, pending);
    let value: V | undefined;
    try {
      if (got.is === "file") value = answer.decode(got.bytes);
    } catch {
      // Bytes of another shape.
    }
    if (value === undefined) return end(held, pending, pending.words.unreadable, false);
    discard(pending);
    held.pending = undefined;
    held.put({
      step: "done",
      value,
      readAt: answer.at,
      sentence: undefined,
      refused: false,
      file: undefined,
    });
  }

  function wait<V>(held: Slot<V>, pending: Pending<V>): void {
    // A view that comes later starts it again (`subscribe`).
    if (!held.listening()) {
      pending.stalled = true;
      return;
    }
    pending.timer = setTimeout(() => {
      pending.timer = undefined;
      void fetch(held, pending);
    }, retryMs);
  }

  // MARK: what the window hears

  function onReading(): void {
    if (superseded.length > 0) sweep();
    for (const held of slots) {
      // The profile may have come, or changed.
      held.put({});
      settle(held);
    }
  }

  /** The relay refused items: a request among them was not delivered, and a replaced one is never read. */
  function onLink(): void {
    if (!link.get().channels) return;
    superseded = superseded.filter(
      (entry) => entry.bot !== undefined || !refusedByRelay(entry.channel, entry.prompt.name),
    );
    for (const held of slots) {
      const { pending } = held;
      // Nothing is left to delete: the relay never took it.
      if (
        pending?.channel &&
        pending.prompt &&
        refusedByRelay(pending.channel, pending.prompt.name)
      )
        fail(held, pending.words.notSent, false);
    }
  }

  const offReading = reading.subscribe(onReading);
  const offLink = link.subscribe(onLink);

  // MARK: what the views ask

  function panel<V>({ word, words, read: decode }: PanelSpec<V>): Panel<V> {
    const { serves, github, about } = WORDS[word];
    const held = slot<V>(serves);

    const view: Panel<V> = {
      snapshot: held.snapshot,
      subscribe: held.subscribe,
      use(place) {
        if (samePlace(place, held.state.place)) return false;
        held.drop();
        held.put({ ...EMPTY, place });
        return true;
      },
      follow(place, { reload = false, retrying = false } = {}) {
        view.use(place);
        const { value, sentence, refused } = held.state;
        const nothing = value === undefined && (sentence === undefined || (retrying && !refused));
        if (!held.pending && (reload || nothing)) view.refresh();
      },
      refresh(fields = {}, file) {
        const { place } = held.state;
        if (stopped || !place || servedBy(place.bot, serves) !== true) return;
        if (github && !githubPanel()) return;
        const { channel, thread, bot, repository } = place;
        // The contract takes no empty `by`.
        const { by, ...own } = fields;
        begin(held, {
          words,
          bot,
          deletes: true,
          decode,
          message: (to) => ({
            ...own,
            ...(by && { by }),
            is: "prompt",
            channel: to,
            bot,
            text: `/${word}`,
            files: file ? [file] : [],
            open: true,
            panel: word,
            ...(about && {
              about: {
                channel,
                ...(thread !== undefined && { thread }),
                ...(repository !== undefined && { repository }),
              },
            }),
          }),
        });
      },
      cancel() {
        held.drop();
        const { sentence, value } = held.state;
        const step = sentence !== undefined ? "failed" : value !== undefined ? "done" : "idle";
        held.put({ step, file: undefined });
      },
      forget() {
        held.put({
          value: undefined,
          readAt: undefined,
          ...(held.state.step === "done" && { step: "idle" }),
        });
      },
      say(sentence) {
        held.put({ sentence, refused: false, ...(!held.pending && { step: "failed" }) });
      },
    };
    return view;
  }

  function file(words: PanelWords): FileOpening {
    const held = slot<OpenedFile>(undefined);
    /** The blob of the sent file that is open. */
    let sent: string | undefined;
    const opened = (
      bytes: Uint8Array,
      { name, type }: Pick<FileInfo, "name" | "type">,
      modified?: number,
    ): OpenedFile => ({ bytes, name, type, ...(modified !== undefined && { modified }) });

    const clear = () => {
      held.drop();
      sent = undefined;
      held.put({ ...EMPTY, place: undefined });
    };

    return {
      snapshot: held.snapshot,
      subscribe: held.subscribe,
      close: clear,
      open(target) {
        if (stopped) return;
        const key = target.from === "sent" ? `${target.channel} ${target.blob}` : undefined;
        if (key !== undefined && key === sent && held.state.step !== "failed") return;
        clear();
        if (target.from === "sent") {
          const { channel, blob, name, type, at } = target;
          sent = key;
          const pending: Pending<OpenedFile> = {
            words,
            deletes: false,
            decode: opened,
            channel,
          };
          held.pending = pending;
          const decode = (bytes: Uint8Array) => opened(bytes, { name, type });
          read(held, pending, { blob, at, info: { name, type }, decode });
          return;
        }
        const text = `/open ${target.path}`;
        if (target.from === "call") {
          const { channel, root, bot } = target;
          const message: Prompt = {
            is: "prompt",
            channel,
            bot,
            thread: bare(root),
            text,
            files: [],
            open: true,
          };
          begin(held, {
            words,
            bot,
            deletes: false,
            decode: opened,
            channel,
            message: () => message,
          });
          return;
        }
        const { channel, thread, bot } = target.place;
        // A bot that does not serve the panel gets nothing it would refuse or take for a prompt.
        if (servedBy(bot, "files") !== true) {
          held.put({ step: "failed", sentence: words.notSent });
          return;
        }
        begin(held, {
          words,
          bot,
          deletes: true,
          decode: opened,
          message: (to) => ({
            is: "prompt",
            channel: to,
            bot,
            text,
            files: [],
            open: true,
            panel: "open",
            about: { channel, ...(thread !== undefined && { thread }) },
          }),
        });
      },
    };
  }

  return {
    panel,
    file,
    lateReplies: () => new Set([...superseded, ...kept].map((entry) => refKey(entry.prompt))),
    purge() {
      for (const held of slots) held.drop();
      purged = true;
      const targets = new Map<Hex, Ref[]>();
      for (const { channel, prompt } of kept) {
        const replies = state().channels.get(channel)?.panels.get(refKey(prompt))?.replies ?? [];
        targets.set(channel, [...(targets.get(channel) ?? []), prompt, ...replies]);
      }
      kept = [];
      for (const [channel, refs] of targets)
        for (let at = 0; at < refs.length; at += MOST_TARGETS)
          remove(channel, refs.slice(at, at + MOST_TARGETS));
    },
    stop() {
      if (stopped) return;
      stopped = true;
      offReading();
      offLink();
      superseded = [];
      for (const held of slots) {
        held.drop();
        held.put({ ...EMPTY, place: undefined });
      }
      slots.clear();
    },
  };
}

/**
 * The main window's exchange: what needs the Panels channel finds or makes it through `gate`, which a New issue window is also
 * given. A thread's own window makes no channel and builds its own exchange over `namedChannel`.
 */
export function mainExchange(
  deps: Omit<ExchangeDeps, "gate" | "host" | "reading"> & {
    host: ExchangeDeps["host"] & Parameters<typeof panelsChannel>[0]["host"];
    reading: ExchangeDeps["reading"] & Pick<ReadingStore, "pages">;
  },
): Exchange & { readonly gate: PanelsGate } {
  const gate = panelsChannel({
    host: deps.host,
    reading: deps.reading,
    late: () => exchange.lateReplies(),
  });
  const exchange: Exchange = createExchange({ ...deps, gate });
  return { ...exchange, gate };
}
