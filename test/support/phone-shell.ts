/**
 * The phone's main half over a stand-in shell, in this realm (`startPhoneMain`): a disk in memory, a
 * link that records what it is posted and answers what the test says, a page that records what it is
 * sent. The two scripts as the phone builds them run in `phone-contexts.ts`.
 */
import { decode, encode } from "../../app/codec.ts";
import type { Disk, Read, WriteOptions } from "../../app/link/host.ts";
import type { ToLink, ToMain } from "../../app/link-wire.ts";
import type { MainHost, PageHost } from "../../app/main/host.ts";
import { startPhoneMain } from "../../app/main/phone.ts";

export type Answer = { is: "ok"; value: unknown } | { is: "refused"; message: string };
type Call = Extract<ToLink, { is: "call" }>;

/** The files of the phone's data folder, and what the test makes the disk do. */
export class MemoryDisk implements Pick<Disk, "read" | "writeAtomic" | "remove"> {
  readonly files = new Map<string, Uint8Array>();
  /** Every write and removal, in order. */
  readonly did: { is: "write" | "remove"; path: string; options?: WriteOptions | undefined }[] = [];
  /** A locked phone: every file that is there reads as protected. */
  locked = false;
  /** Writes of these paths fail. */
  readonly broken = new Set<string>();
  /** Reads of these paths fail. */
  readonly unreadable = new Set<string>();
  /** Removals of these paths fail. */
  readonly stuck = new Set<string>();

  read = (path: string): Read => {
    if (this.unreadable.has(path)) return { is: "failed", step: "read", code: "EIO" };
    const bytes = this.files.get(path);
    if (bytes === undefined) return { is: "absent" };
    return this.locked ? { is: "protected" } : { is: "ok", bytes: bytes.slice() };
  };
  writeAtomic = (path: string, bytes: Uint8Array, options?: WriteOptions) => {
    this.did.push({ is: "write", path, options });
    if (this.broken.has(path)) return { is: "failed", code: "ENOSPC" } as const;
    this.files.set(path, bytes.slice());
    return { is: "ok" } as const;
  };
  remove = (path: string) => {
    this.did.push({ is: "remove", path });
    if (this.stuck.has(path)) return { is: "failed", code: "EIO" } as const;
    return this.files.delete(path) ? ({ is: "ok" } as const) : ({ is: "absent" } as const);
  };
}

export const DATA = "/data";

/** Starts the phone's main half; `before` sets the disk before it reads it. */
export function phoneShell(disk = new MemoryDisk(), info: Partial<MainHost["info"]> = {}) {
  const posted: ToLink[] = [];
  const sent: { view: number; event: string; payload: unknown }[] = [];
  const written: string[] = [];
  const opened: string[] = [];
  /** Each share sheet and scanner the system was asked for, closed when the test calls it. */
  const shared: { text: string; close(): void }[] = [];
  const scans: ((answer: Parameters<Parameters<MainHost["system"]["scanCode"]>[0]>[0]) => void)[] =
    [];
  const readable: (() => void)[] = [];
  const returned: (() => void)[] = [];
  /** What the link answers a call with: a send and a deletion are queued, and anything else is answered `undefined`. */
  const queued = { is: "queued", name: "cd".repeat(16) };
  const answers = new Map<string, unknown>([
    ["channels:send", queued],
    ["channels:delete-messages", queued],
  ]);
  let fromLink: (text: string) => void = () => {};
  let events: Parameters<PageHost["listen"]>[0] | undefined;
  const host: MainHost = {
    info: {
      data: DATA,
      set: "dev",
      version: "1.2.3",
      build: "7",
      deviceName: "iPhone",
      ...info,
    },
    monotonic: () => performance.now(),
    timer: (ms, fire) => {
      const timer = setTimeout(fire, ms);
      return () => clearTimeout(timer);
    },
    disk,
    forkLink: (link) => {
      fromLink = link.message;
      return {
        post(text) {
          const message = decode(text) as ToLink;
          posted.push(message);
          if (message.is !== "call") return;
          setImmediate(() =>
            say({ is: "result", id: message.id, value: answers.get(message.channel) }),
          );
        },
        kill: () => {},
      };
    },
    page: {
      listen: (listener) => {
        events = listener;
      },
      send: (view, event, text) => void sent.push({ view, event, payload: decode(text) }),
    },
    system: {
      writeText: (text, done) => {
        written.push(text);
        setImmediate(() => done(true));
      },
      openExternal: (url, done) => {
        opened.push(url);
        setImmediate(() => done(true));
      },
      // As a platform's parser: http and https alone, written its way.
      checkedLink: (url) => (/^https?:\/\//i.test(url) ? url.toLowerCase() : undefined),
      share: (text, close) => void shared.push({ text, close }),
      scanCode: (done) => void scans.push(done),
    },
    onReturn: (listener) => void returned.push(listener),
    onReadable: (listener) => void readable.push(listener),
  };
  const say = (message: ToMain) => fromLink(encode(message));
  const main = startPhoneMain(host);
  const page = () => {
    if (events === undefined) throw new Error("the page is not listened to");
    return events;
  };
  let view = 0;
  /** A page from its start: a new view, registered and loaded. */
  const open = () => {
    view++;
    page().opened(view);
    page().loaded(view);
    return view;
  };
  /** A request as the page's script sends it: the codec's text of its arguments. */
  const request = (
    channel: string,
    argument?: unknown,
    from: { view?: number; origin?: string | undefined; args?: string } = {},
  ) =>
    new Promise<Answer>((resolve) => {
      page().request(
        {
          view: from.view ?? view,
          origin: "origin" in from ? from.origin : "app://phone",
        },
        channel,
        from.args ?? encode(argument === undefined ? [] : [argument]),
        (answer) => resolve(answer.is === "ok" ? { is: "ok", value: decode(answer.text) } : answer),
      );
    });
  return {
    host,
    disk,
    main,
    page,
    open,
    request,
    posted,
    sent,
    written,
    opened,
    shared,
    scans,
    answers,
    say,
    calls: (channel: string) =>
      posted.filter((m): m is Call => m.is === "call" && m.channel === channel),
    phase: (phase: unknown) => say({ is: "event", event: "link:phase", payload: phase }),
    heard: (event: string, from = view) =>
      sent.filter((one) => one.event === event && one.view === from).map((one) => one.payload),
    readable: () => {
      for (const listener of readable) listener();
    },
    returned: () => {
      for (const listener of returned) listener();
    },
  };
}
