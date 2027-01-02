/**
 * The phone's main half over a stand-in shell, in this realm (`startPhoneMain`): a disk in memory, a
 * link that records what it is posted and answers what the test says, a page that records what it is
 * sent. The two scripts as the phone builds them run in `phone-contexts.ts`.
 */

import assert from "node:assert/strict";
import { decode, encode } from "../../app/codec.ts";
import type { Read, WriteOptions } from "../../app/link/host.ts";
import { isToLink, type ToLink, type ToMain } from "../../app/link-wire.ts";
import type { AppNotifications, MainHost, PageHost } from "../../app/main/host.ts";
import { startPhoneMain } from "../../app/main/phone.ts";
import type { Piece, Posted } from "../../app/pages/phone/host.ts";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { fromHex } from "../../src/protocol/bytes.ts";
import { sealPush } from "../../src/protocol/push.ts";
import { tick } from "./tick.ts";

export type Answer = { is: "ok"; value: unknown } | { is: "refused"; message: string };
type Call = Extract<ToLink, { is: "call" }>;

/** The files of the phone's data folder, and what the test makes the disk do. */
type MainDisk = MainHost["disk"];
export class MemoryDisk implements MainDisk {
  readonly files = new Map<string, Uint8Array>();
  /** Every write, removal and flush of a folder, in order. */
  readonly did: {
    is: "write" | "remove" | "flush";
    path: string;
    options?: WriteOptions | undefined;
  }[] = [];
  /** A locked phone: every file that is there reads as protected. */
  locked = false;
  /** Writes of these paths fail, and flushes of these folders. */
  readonly broken = new Set<string>();
  /** Reads and listings of these paths fail. */
  readonly unreadable = new Set<string>();
  /** Removals of these paths fail. */
  readonly stuck = new Set<string>();

  /** What a JSON file holds; undefined where there is none. */
  json = (path: string): unknown => {
    const bytes = this.files.get(path);
    return bytes === undefined ? undefined : JSON.parse(new TextDecoder().decode(bytes));
  };
  takeFolder = (path: string) => {
    const sync = () => {
      this.did.push({ is: "flush", path });
      return this.broken.has(path)
        ? ({ is: "failed", code: "EIO" } as const)
        : ({ is: "ok" } as const);
    };
    return { is: "ok" as const, folder: { sync, release: () => {} } };
  };
  /** A folder is one that holds a file: an empty one is not kept. */
  list = (folder: string) => {
    if (this.unreadable.has(folder)) return { is: "failed", code: "EIO" } as const;
    const under = `${folder}/`;
    const names = new Set(
      [...this.files.keys()]
        .filter((path) => path.startsWith(under))
        .map((path) => path.slice(under.length).split("/")[0] as string),
    );
    return names.size === 0
      ? ({ is: "absent" } as const)
      : { is: "ok" as const, names: [...names] };
  };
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
  removeTree = (path: string) => {
    this.did.push({ is: "remove", path });
    if (this.stuck.has(path)) return { is: "failed", code: "EIO" } as const;
    for (const file of this.files.keys()) if (file.startsWith(`${path}/`)) this.files.delete(file);
    return { is: "ok" } as const;
  };
}

export const DATA = "/data";
/** A push folder in an app group, for a shell that has one. */
export const PUSH_FOLDER = "/group/io.example.app/push";

const platform = createNodePlatform();

/**
 * An envelope of a bot for the phone `device`, as `pushAddress` reads it; `name` fills its thread's name, over the channel
 * `c3…` and the sender `d4…`. Only a link opens one, so the key is anyone's.
 */
export function pushedTo(device: string, name = 0): Uint8Array {
  return sealPush(
    platform,
    new Uint8Array(32).fill(1),
    { id: fromHex(device), key: new Uint8Array(32).fill(2) },
    {
      channel: fromHex("c3".repeat(32)),
      thread: { device: fromHex("d4".repeat(32)), name: new Uint8Array(16).fill(name) },
      title: "t",
      chip: "",
      body: "b",
    },
  );
}

/** Starts the phone's main half; `before` sets the disk before it reads it. */
export function phoneShell(disk = new MemoryDisk(), info: Partial<MainHost["info"]> = {}) {
  const posted: ToLink[] = [];
  const sent: { view: number; event: string; payload: unknown }[] = [];
  const written: string[] = [];
  const opened: string[] = [];
  /** Each scanner the system was asked for, closed when the test calls it. */
  const scans: ((answer: Parameters<Parameters<MainHost["system"]["scanCode"]>[0]>[0]) => void)[] =
    [];
  const readable: (() => void)[] = [];
  /** The notifications iOS shows, which the test fills, and the identifiers taken away, in order. */
  const shown: { identifier: string; envelope: Uint8Array }[] = [];
  const removed: string[] = [];
  const taps: ((envelope: Uint8Array) => void)[] = [];
  const presented: ((thread: string) => boolean)[] = [];
  const notified: ((told: AppNotifications) => void)[] = [];
  let asked = 0;
  const returned: (() => void)[] = [];
  const left: ((done: () => void) => void)[] = [];
  /**
   * What the link answers a call with: a send and a deletion are queued, and anything else is answered `undefined`. A
   * function answers by the call's argument.
   */
  const queued = { is: "queued", name: "cd".repeat(16) };
  const answers = new Map<string, unknown>([
    ["channels:send", queued],
    ["channels:delete-messages", queued],
  ]);
  /** The channels whose calls the link leaves unanswered: the test says their result when it wants. */
  const unanswered = new Set<string>();
  let fromLink: (text: string, beside: Uint8Array[]) => void = () => {};
  /** Each link forked, in order: the data folder its `init` named, what it was posted, what it says, and whether it was killed. */
  const links: {
    data: string;
    posted: ToLink[];
    killed: boolean;
    say(message: ToMain): void;
    /** The link's process ends, as after a fault. */
    exit(): void;
  }[] = [];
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
      const own = {
        data: "",
        posted: [] as ToLink[],
        killed: false,
        say: (message: ToMain) => link.message(encode(message), []),
        exit: () => link.exit(),
      };
      links.push(own);
      return {
        post(text, beside) {
          const message = decode(text, beside);
          assert.ok(isToLink(message), `the link would not take ${text}`);
          posted.push(message);
          own.posted.push(message);
          if (message.is === "init") own.data = message.data;
          // As the link: it says that it has stopped, and the client then kills it.
          if (message.is === "stop") setImmediate(() => own.say({ is: "stopped" }));
          if (message.is !== "call" || unanswered.has(message.channel)) return;
          const answer = answers.get(message.channel);
          setImmediate(() => {
            const value = typeof answer === "function" ? answer(message.argument) : answer;
            own.say({ is: "result", id: message.id, value });
          });
        },
        kill: () => {
          own.killed = true;
        },
      };
    },
    page: {
      listen: (listener) => {
        events = listener;
      },
      send: (view, event, text) => void sent.push({ view, event, payload: decode(text) }),
      // As the shell, which makes the view later: `renewed` is that.
      renew: () => void renewals++,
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
      scanCode: (done) => void scans.push(done),
      askNotifications: () => void asked++,
      delivered: (done) => void setImmediate(() => done([...shown])),
      removeDelivered: (identifiers) => {
        removed.push(...identifiers);
        for (let at = shown.length - 1; at >= 0; at--)
          if (identifiers.includes(shown[at]?.identifier as string)) shown.splice(at, 1);
      },
    },
    onTap: (listener) => void taps.push(listener),
    onPresent: (listener) => void presented.push(listener),
    onNotifications: (listener) => void notified.push(listener),
    onReturn: (listener) => void returned.push(listener),
    onLeave: (listener) => void left.push(listener),
    onReadable: (listener) => void readable.push(listener),
  };
  const say = (message: ToMain) => fromLink(encode(message), []);
  const main = startPhoneMain(host);
  const page = () => {
    if (events === undefined) throw new Error("the page is not listened to");
    return events;
  };
  let view = 0;
  let renewals = 0;
  let renewed = 0;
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
        [],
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
    links,
    sent,
    written,
    opened,
    scans,
    /** What iOS says of the app's notifications, as the shell tells it. */
    notified: (told: AppNotifications) => {
      for (const listener of notified) listener(told);
    },
    shownByIOS: shown,
    removedByIOS: removed,
    /** A tap on a notification, as the shell tells it. */
    tap: (envelope: Uint8Array) => {
      for (const listener of taps) listener(envelope);
    },
    /** Whether the main context draws the thread of a notification iOS is about to show. */
    presents: (thread: string): boolean => presented.some((listener) => listener(thread)),
    /** How often iOS's request was asked for. */
    asked: () => asked,
    answers,
    unanswered,
    say,
    /**
     * The shell's answer to a `page.renew()` that was asked: the view on screen is gone and the next one is opened, not yet
     * loaded. It answers the new view's number.
     */
    renewed: () => {
      assert.ok(renewed < renewals, "no new view was asked");
      renewed++;
      page().gone(view);
      view++;
      page().opened(view);
      return view;
    },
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
    /** The app went to the background: resolves once the main context is done. */
    leave: () =>
      Promise.all(left.map((listener) => new Promise<void>((done) => listener(done)))).then(
        () => {},
      ),
  };
}

/** Types `text` at `place`, as a page does. */
export async function typeDraft(
  phone: ReturnType<typeof phoneShell>,
  place: object,
  text: string,
  label?: string,
) {
  const answer = await phone.request("composer:draft", { place });
  assert.ok(answer.is === "ok");
  const { generation } = answer.value as { generation: number };
  const set = await phone.request("composer:set", {
    place,
    generation,
    text,
    ...(label !== undefined && { label }),
  });
  assert.deepEqual(set, { is: "ok", value: { kept: true, generation } });
}

/** A phone whose data folder holds two persons, both links running, with a page open; `files` are there beside their keys. */
export async function twoOnPhone(
  current = "1",
  files: Record<string, string> = {},
  info: Partial<MainHost["info"]> = {},
) {
  const disk = new MemoryDisk();
  for (const file of ["keys/a", "persons/2/keys/a"])
    disk.files.set(`${DATA}/${file}`, new Uint8Array());
  for (const [file, text] of Object.entries(files))
    disk.files.set(`${DATA}/${file}`, new TextEncoder().encode(text));
  if (current !== "1")
    disk.files.set(
      `${DATA}/person.json`,
      new TextEncoder().encode(
        JSON.stringify({ version: 1, current, persons: ["1", "2"], removing: [] }),
      ),
    );
  const phone = phoneShell(disk, info);
  const view = phone.open();
  const [inUse] = phone.links;
  assert.ok(inUse);
  assert.equal(phone.links.length, 1, "the other waits for the first phase");
  inUse.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await tick();
  const other = phone.links[1];
  assert.ok(other, "the other person's link was not forked");
  return { phone, disk, view, inUse, other };
}

/** A switch on the phone up to the new view: asked, and the view the shell makes for it, not yet loaded. */
export async function switching(phone: ReturnType<typeof phoneShell>, person: string) {
  const made = phone.main.persons.switchTo(person);
  await tick();
  return { made, view: phone.renewed() };
}

/** A whole switch on the phone: the new view has loaded. */
export async function switched(phone: ReturnType<typeof phoneShell>, person: string) {
  const { made, view } = await switching(phone, person);
  phone.page().loaded(view);
  await made;
  return view;
}

/**
 * The shell between the page's `window.host` and the main half (ios/Shell/PageBridge.swift): it joins the pieces of a request's
 * bytes, answering each some turns later, and refuses a message of a view that is no longer on screen.
 */
export function shellPost(
  phone: ReturnType<typeof phoneShell>,
  view: number,
  onScreen: () => number = () => view,
) {
  const joined: Uint8Array[] = [];
  return async (message: Posted | Piece): Promise<string> => {
    if (onScreen() !== view) throw new Error("refused: wrong shape");
    if ("data" in message) {
      joined[message.index] ??= new Uint8Array(message.size);
      joined[message.index]?.set(Buffer.from(message.data, "base64"), message.offset);
      for (let turn = 0; turn < 10; turn++) await tick();
      return "";
    }
    const beside = message.hand === undefined ? [] : joined.splice(0);
    return new Promise((resolve, reject) =>
      phone
        .page()
        .request(
          { view, origin: "app://phone" },
          message.channel,
          message.args,
          (answer) =>
            answer.is === "ok" ? resolve(answer.text) : reject(new Error(answer.message)),
          beside,
        ),
    );
  };
}
