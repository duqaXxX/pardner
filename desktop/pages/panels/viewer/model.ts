/**
 * The viewer's opener (`FileOpener` and `FileStates` of the Swift app; P8 plan 4, "The viewer card") over the exchange, which makes the request
 * and holds the bytes: what is open, the thread's files that the arrows move through, and the words of the header and of each state. One for a
 * pairing. Names, paths and a bot's sentences are another device's text.
 */

import { byteSize, showsFiles, titledImages } from "../../shared/files/rules.ts";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { type Hex, refKey } from "../../shared/reading/ids.ts";
import type { FileInfo } from "../../shared/reading/message.ts";
import {
  botName,
  botPictures,
  channelName,
  dateTime,
  type Region,
  senderName,
  time,
} from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { isBot } from "../../shared/rows/grouping.ts";
import {
  type Exchange,
  type FileTarget,
  type OpenedFile,
  type PanelState,
  type PanelWords,
  waitingWords,
} from "../exchange/exchange.ts";
import { typeWords } from "./content.ts";

type TargetOf<From extends FileTarget["from"]> = Extract<FileTarget, { from: From }>;

/** What the viewer is asked to open: the exchange's target, with what the header and the arrows need. */
export type ViewerTarget =
  | TargetOf<"tree">
  | (TargetOf<"call"> & {
      /** When the call ended (`WorkLine.ended`), which the file's change is compared with. */
      readonly lineEnd?: number | undefined;
    })
  | (TargetOf<"sent"> & {
      readonly sender: Hex;
      /** The key of the thread the file is in; none for one outside every thread. */
      readonly thread?: string | undefined;
    });

/** The target of a file a message or a call's images hold: `at` is the message's time, a call's its end or else its start. */
export const sentFile = (
  { blob, name, type }: FileInfo,
  where: {
    readonly channel: Hex;
    readonly thread?: string | undefined;
    readonly sender: Hex;
    readonly at: number;
  },
): ViewerTarget => ({ from: "sent", blob, name, type, ...where });

/** The channel and the thread the owner sees the file in, not the channel its bytes travel in. */
export function homeOf(target: ViewerTarget): { channel: Hex; thread?: string } {
  const channel = target.from === "tree" ? target.place.channel : target.channel;
  const thread =
    target.from === "tree"
      ? target.place.thread
      : target.from === "call"
        ? refKey(target.root)
        : target.thread;
  return { channel, ...(thread !== undefined && { thread }) };
}

/** The files of a thread in message order: a bot's file, a person's files and each call's images, as their click opens them. */
function threadFiles(reading: ReadingState, channel: Hex, key: string): ViewerTarget[] {
  const thread = reading.channels.get(channel)?.threads.get(key);
  if (!thread) return [];
  const sent = (files: readonly FileInfo[], sender: Hex, at: number) =>
    files.map((file) => sentFile(file, { channel, thread: key, sender, at }));
  return [...(thread.root ? [thread.root] : []), ...thread.items].flatMap((item) => {
    if (item.item === "line") {
      const images = thread.images.get(refKey(item.ref)) ?? [];
      return sent(titledImages(images, item.fields.path), item.ref.device, item.ended ?? item.time);
    }
    if (item.item !== "message") return [];
    const { body, files, sender, time: at } = item;
    if (body.is === "file") return sent(files.slice(0, 1), sender, at);
    return showsFiles(body, files, isBot(sender, reading)) ? sent(files, sender, at) : [];
  });
}

/** The file `step` places from `target` in its thread; none past either end, for a path and for a file outside a thread. */
export function neighbourOf(
  reading: ReadingState,
  target: ViewerTarget,
  step: -1 | 1,
): ViewerTarget | undefined {
  if (target.from !== "sent" || target.thread === undefined) return undefined;
  const files = threadFiles(reading, target.channel, target.thread);
  const same = (file: ViewerTarget) =>
    file.from === "sent" &&
    file.blob === target.blob &&
    file.name === target.name &&
    file.sender === target.sender &&
    file.at === target.at;
  // One file named twice in a message is one file to the arrows: they go past both, and never round in them.
  const at = step === 1 ? files.findLastIndex(same) : files.findIndex(same);
  return at < 0 ? undefined : files[at + step];
}

const FILE_WORDS: PanelWords = {
  unreadable: "This file can no longer be read.",
  notSent: "The request could not be sent. Click the path again.",
  restarted: (bot) => `${bot} restarted before sending the file. Click the path again.`,
  notRead: (bot) => `${bot} could not read the request. Click the path again.`,
};

/** The header's strings, which a file's own window is given as they are (`window:held`). */
export interface ViewerHeader {
  readonly sender: string;
  readonly isBot: boolean;
  readonly pictures: readonly Uint8Array[];
  /** When and where a sent file came and its name and type, or a path. */
  readonly line: string;
  /** Whether the line is a path: monospace, to select. */
  readonly mono: boolean;
  /** A sent file's date and time, the line's tooltip. */
  readonly when?: string;
  /** A path's size and when it was read. */
  readonly read?: string;
  readonly note?: string;
}

export interface ViewerView {
  readonly header: ViewerHeader;
  /** The file, once its bytes are held. */
  readonly file?: Pick<OpenedFile, "bytes" | "name" | "type">;
  /** What stands in its place until then. `refused`: the words are a bot's sentence. */
  readonly status?: { readonly words: string; readonly refused: boolean };
}

export function viewOf(
  target: ViewerTarget,
  state: PanelState<OpenedFile>,
  reading: ReadingState,
  region: Region = {},
): ViewerView {
  const sender =
    target.from === "tree" ? target.place.bot : target.from === "call" ? target.bot : target.sender;
  const value = state.step === "done" ? state.value : undefined;
  // A sent file's name and type are its own: the bytes held may have been read for another file of the same blob.
  const file = value && {
    bytes: value.bytes,
    name: target.from === "sent" ? target.name : value.name,
    type: target.from === "sent" ? target.type : value.type,
  };
  const who = {
    sender: senderName(sender, reading),
    isBot: isBot(sender, reading),
    pictures: botPictures(sender, reading),
  };
  let header: ViewerHeader;
  if (target.from === "sent") {
    const channel = shownInProse(channelName(target.channel, reading));
    const type = shownInProse(typeWords(target.name, target.type));
    header = {
      ...who,
      line: `${time(target.at, region)} in ${channel} · ${shown(target.name)} · ${type}`,
      mono: false,
      when: dateTime(target.at, region),
    };
  } else {
    const lineEnd = target.from === "call" ? target.lineEnd : undefined;
    const modified = value?.modified;
    header = {
      ...who,
      line: shown(target.path),
      mono: true,
      ...(file && {
        read: `${byteSize(file.bytes.length, region.locale)} · Read at ${time(state.readAt ?? 0, region)}`,
      }),
      ...(lineEnd !== undefined &&
        modified !== undefined &&
        modified > lineEnd && {
          note: `Changed after this call (modified ${time(modified, region)})`,
        }),
    };
  }
  if (file) return { header, file };
  const status = (words: string, refused = false) => ({ header, status: { words, refused } });
  if (state.step === "failed")
    return status(state.sentence ?? FILE_WORDS.unreadable, state.refused);
  if (target.from === "sent") return status(`Opening ${shown(target.name)}…`);
  if (state.step === "fetching") return status(`Opening ${shown(state.file?.name ?? "")}…`);
  return status(waitingWords(shownInProse(botName(sender, reading))));
}

export interface ViewerShot {
  readonly target: ViewerTarget;
  readonly state: PanelState<OpenedFile>;
  /** The bar's `Hide thread`, which holds until the viewer closes. */
  readonly threadHidden: boolean;
}

export interface Viewer {
  /** What is open, the same object until something changes; none while the viewer is closed. */
  get(): ViewerShot | undefined;
  subscribe(listener: () => void): () => void;
  /** Shows `target` in place of what was open. A path asks the bot at each call. */
  open(target: ViewerTarget): void;
  close(): void;
  toggleThread(): void;
  /** The pairing is over. */
  stop(): void;
}

export function createViewer(exchange: Pick<Exchange, "file">): Viewer {
  const file = exchange.file(FILE_WORDS);
  const listeners = new Set<() => void>();
  let target: ViewerTarget | undefined;
  let threadHidden = false;
  let shot: ViewerShot | undefined;
  let stopped = false;

  function publish(): void {
    const state = file.snapshot();
    const same = target
      ? shot?.target === target && shot.state === state && shot.threadHidden === threadHidden
      : shot === undefined;
    if (same) return;
    shot = target && { target, state, threadHidden };
    for (const listener of [...listeners]) listener();
  }

  function close(): void {
    if (!target) return;
    target = undefined;
    threadHidden = false;
    file.close();
    publish();
  }

  // A view that waits, while a request is on its way: a blob the link could not give is asked again.
  file.subscribe(publish);

  return {
    get: () => shot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open(next) {
      if (stopped) return;
      target = next;
      file.open(next);
      // A sent file whose bytes are held changes nothing of the exchange.
      publish();
    },
    close,
    toggleThread() {
      if (!target) return;
      threadHidden = !threadHidden;
      publish();
    },
    stop() {
      stopped = true;
      close();
    },
  };
}
