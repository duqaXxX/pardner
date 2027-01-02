/**
 * The phone's two contexts as a stand-in shell runs them: `vm` contexts with no Node global, over a
 * `PhoneLinkHost` and a `MainHost` that stand on this Mac's own implementations and give what they give
 * in the context's realm, as Swift makes it. The test holds the clock, the network and the life of
 * the link's context. The interface's rules are kept: nothing calls back inside a call, and an ended
 * context's members refuse.
 */
import { dirname, join } from "node:path";
import { createContext, runInContext, Script } from "node:vm";
import { decode, encode } from "../../app/codec.ts";
import type {
  DialEvents,
  Disk,
  HeldFolder,
  PhoneLinkHost,
  RelaySocket,
} from "../../app/link/host.ts";
import type { ToLink, ToMain } from "../../app/link-wire.ts";
import type { MainHost } from "../../app/main/host.ts";
import { nodeDisk } from "../../desktop/link-node/disk.ts";
import { nodeServices } from "../../desktop/link-node/host.ts";
import { isBytes } from "../../src/protocol/bytes.ts";
import { fakeAddon } from "./fake-enclave.ts";

/** The globals a `JSContext` lacks (interface, section 4), and Node's own. */
export const ABSENT = (
  "Buffer TextEncoder TextDecoder performance structuredClone setTimeout setInterval " +
  "queueMicrotask URL crypto atob btoa AbortController SharedArrayBuffer process console"
).split(" ");

/** A context with the language alone, and a way to make a value of this realm one of its own. */
export function bareContext() {
  const context = createContext({});
  runInContext("delete globalThis.console; delete globalThis.SharedArrayBuffer;", context);
  const make = runInContext(
    `({
      bytes: (from) => { const out = new Uint8Array(from.length); out.set(from); return out; },
      list: (length, at) => Array.from({ length }, (_, i) => at(i)),
      object: (entries) => Object.fromEntries(entries),
    })`,
    context,
  );
  const own = <T>(value: T): T => {
    if (isBytes(value)) return make.bytes(value);
    if (Array.isArray(value)) return make.list(value.length, (i: number) => own(value[i]));
    if (typeof value !== "object" || value === null) return value;
    return make.object(Object.entries(value).map(([key, inner]) => [key, own(inner)]));
  };
  return { context, own, run: <T>(code: string): T => runInContext(code, context) as T };
}

interface Timer {
  readonly at: number;
  readonly fire: () => void;
  real?: NodeJS.Timeout | undefined;
}

/** The shell's clock: real time, until the test freezes it and sleeps. */
class Clock {
  #ahead = 0;
  #frozen = false;
  readonly timers = new Set<Timer>();
  readonly now = () => performance.now() + this.#ahead;

  set(ms: number, fire: () => void): () => void {
    const timer: Timer = { at: this.now() + ms, fire };
    this.timers.add(timer);
    if (!this.#frozen) this.#arm(timer);
    return () => {
      clearTimeout(timer.real);
      this.timers.delete(timer);
    };
  }

  #arm(timer: Timer) {
    timer.real = setTimeout(() => this.#run(timer), Math.max(0, timer.at - this.now()));
  }

  #run(timer: Timer) {
    if (this.timers.delete(timer)) timer.fire();
  }

  freeze() {
    this.#frozen = true;
    for (const timer of this.timers) clearTimeout(timer.real);
  }

  /** `slept` milliseconds went by: the timers that came due fire, earliest first. */
  thaw(slept: number) {
    this.#ahead += slept;
    this.#frozen = false;
    for (const timer of [...this.timers].sort((a, b) => a.at - b.at)) {
      clearTimeout(timer.real); // armed once: the clock is turned also while it runs
      if (timer.at <= this.now()) this.#run(timer);
      else this.#arm(timer);
    }
  }
}

interface Socket {
  readonly real: RelaySocket;
  /** A connection the network lost with no word: nothing comes, nothing goes. */
  dead: boolean;
  readonly events: DialEvents;
}

export interface Scripts {
  readonly link: string;
  readonly main: string;
}

/** One link context, until it ends. */
export class LinkContext {
  ended = false;
  /** A value of this realm as one of the context's. */
  readonly own: <T>(value: T) => T;
  dials = 0;
  readonly sockets = new Set<Socket>();
  readonly #cancels = new Set<() => void>();
  readonly #folders = new Set<HeldFolder>();
  #receive: ((text: string, beside: Uint8Array[]) => void) | undefined;
  readonly #held: { text: string; beside: Uint8Array[] }[] = [];

  constructor(phone: Phone, post: (text: string, beside: readonly Uint8Array[]) => void) {
    const realm = bareContext();
    const { own } = realm;
    this.own = own;
    const node = nodeServices(() => fakeAddon());
    const call = (callback: () => void) => phone.call(callback);
    const ifLive = <T extends unknown[]>(socket: Socket, callback: (...args: T) => void) => {
      return (...args: T) => {
        if (!this.ended && !socket.dead) call(() => callback(...args));
      };
    };
    const linkHost: PhoneLinkHost = {
      crypto: refusing(node.crypto, () => false, {}, own),
      enclave: refusing(
        node.enclave,
        () => this.ended,
        {
          available: false,
          ...Object.fromEntries(
            "makeAgreement makeMldsa makeMlkem publicKey mldsaPublic mlkemPublic mldsaSign mlkemDecapsulate agree excludeFromBackup"
              .split(" ")
              .map((member) => [member, { is: "fault", message: "the context ended" }]),
          ),
        },
        own,
      ),
      disk: this.#disk(phone, own),
      port: {
        listen: (receive) => {
          this.#receive = receive;
          for (const { text, beside } of this.#held.splice(0)) this.deliver(text, beside);
        },
        post: (text, beside = []) => {
          if (!this.ended) post(text, beside);
        },
      },
      dial: (options, events) => {
        if (this.ended) return own({ is: "failed" });
        this.dials++;
        let socket: Socket;
        let asked = false;
        const dialed = node.dial(options, {
          opened: (binding, relayBinding) =>
            ifLive(socket, events.opened)(own(binding), own(relayBinding)),
          received: (bytes) => ifLive(socket, events.received)(own(bytes)),
          closed: () => {
            this.sockets.delete(socket);
            // A dead connection says so only once the link closed it.
            if (!this.ended && (!socket.dead || asked)) call(() => events.closed());
          },
          failed: () => ifLive(socket, events.failed)(),
        });
        if (dialed.is === "failed") return own(dialed);
        socket = { real: dialed.socket, dead: false, events };
        this.sockets.add(socket);
        return {
          is: "socket",
          socket: {
            send: (bytes, written) => {
              if (this.ended || socket.dead) return;
              socket.real.send(bytes, written && ifLive(socket, written));
            },
            close: () => {
              asked = true;
              socket.real.close();
            },
          },
        };
      },
      monotonic: () => phone.clock.now(),
      timer: (ms, fire) => {
        if (this.ended) return () => {};
        const cancel = phone.clock.set(ms, () => {
          this.#cancels.delete(cancel);
          call(fire);
        });
        this.#cancels.add(cancel);
        return cancel;
      },
      onNetworkUp: () => () => {},
      log: (word) => {
        if (!this.ended) phone.logged.push(word);
      },
      errnoText: () => undefined,
    };
    Object.assign(realm.context, { linkHost });
    phone.realms.push(realm);
    new Script(phone.scripts.link, { filename: "link.js" }).runInContext(realm.context);
  }

  #disk(phone: Phone, own: <T>(value: T) => T): Disk {
    const failed = { is: "failed", code: "ENDED" };
    const real = nodeDisk();
    const held: Disk = {
      ...real,
      takeFolder: (path) => {
        const taken = real.takeFolder(path);
        if (taken.is !== "ok") return taken;
        const { folder } = taken;
        this.#folders.add(folder);
        return {
          is: "ok",
          folder: {
            sync: () =>
              this.ended ? { is: "failed", code: "ENDED" } : phone.did("sync", folder.sync()),
            release: () => {
              this.#folders.delete(folder);
              phone.did("release", folder.release());
            },
          },
        };
      },
    };
    return refusing(
      held,
      () => this.ended,
      {
        takeFolder: { is: "not-opened", code: "ENDED" },
        list: failed,
        exists: false,
        lstat: failed,
        read: { ...failed, step: "open" },
        writeAtomic: failed,
        createExclusive: { ...failed, step: "write" },
        remove: failed,
        removeTree: failed,
      },
      own,
      (member, result) => phone.did(member, result),
    );
  }

  deliver(text: string, beside: Uint8Array[] = []) {
    if (this.ended) return;
    if (this.#receive) this.#receive(text, this.own(beside));
    else this.#held.push({ text, beside });
  }

  /** The end of the context, in M3's order: revoked, then its timers, sockets and folders. */
  end() {
    if (this.ended) return;
    this.ended = true;
    for (const cancel of this.#cancels) cancel();
    for (const socket of this.sockets) socket.real.close();
    for (const folder of this.#folders) folder.release();
  }
}

/** `members`, each answering `refusals[name]` once `ended`, what it gives made the context's own. */
function refusing<T extends object>(
  members: T,
  ended: () => boolean,
  refusals: Record<string, unknown>,
  own: <V>(value: V) => V,
  did: (member: string, result: unknown) => void = () => {},
): T {
  return Object.fromEntries(
    Object.entries(members).map(([name, member]) => [
      name,
      (...args: unknown[]) => {
        if (ended() && name in refusals) return own(refusals[name]);
        const result = (member as (...args: unknown[]) => unknown)(...args);
        did(name, result);
        return own(result);
      },
    ]),
  ) as T;
}

/** The phone: its data folder, its clock, what crossed the wire and the contexts it ran. */
export class Phone {
  readonly clock = new Clock();
  /** The disk's members called by a context that had not ended. */
  readonly disk = new Set<string>();
  readonly toLink: ToLink[] = [];
  readonly fromLink: ToMain[] = [];
  /** The length of each array that crossed beside a message's text, by the way it went. */
  readonly beside: { to: "link" | "main"; length: number }[] = [];
  readonly logged: string[] = [];
  /** What a callback into a context threw: on the phone, the context's exit. */
  readonly faults: unknown[] = [];
  readonly realms: ReturnType<typeof bareContext>[] = [];
  link: LinkContext | undefined;
  readonly #returned: (() => void)[] = [];
  readonly #left: ((done: () => void) => void)[] = [];
  #exit: (() => void) | undefined;

  readonly data: string;
  /** The push folder of the app group, beside the data folder. */
  readonly pushFolder: string;
  readonly scripts: Scripts;

  constructor(data: string, scripts: Scripts) {
    this.data = data;
    this.pushFolder = join(dirname(data), "group", "push");
    this.scripts = scripts;
  }

  did<T>(member: string, result: T): T {
    this.disk.add(member);
    return result;
  }

  call(callback: () => void) {
    try {
      callback();
    } catch (error) {
      this.faults.push(error);
    }
  }

  #mainHost(own: <T>(value: T) => T, fork: MainHost["forkLink"]): MainHost {
    const real = nodeDisk();
    return {
      monotonic: () => this.clock.now(),
      timer: (ms, fire) => this.clock.set(ms, () => this.call(fire)),
      info: own({
        data: this.data,
        set: "dev" as const,
        version: "0.0.0",
        deviceName: "Phone",
        pushFolder: this.pushFolder,
      }),
      disk: refusing(
        {
          read: real.read,
          writeAtomic: real.writeAtomic,
          remove: real.remove,
          list: real.list,
          removeTree: real.removeTree,
          takeFolder: real.takeFolder,
        },
        () => false,
        {},
        own,
      ),
      forkLink: fork,
      page: { listen: () => {}, send: () => {}, renew: () => {} },
      system: {
        writeText: () => {},
        openExternal: () => {},
        checkedLink: () => undefined,
        scanCode: () => {},
        askNotifications: () => {},
        delivered: () => {},
        removeDelivered: () => {},
      },
      onTap: () => {},
      onPresent: () => {},
      onNotifications: () => {},
      onReturn: (listener) => void this.#returned.push(listener),
      onLeave: (listener) => void this.#left.push(listener),
      onReadable: () => {},
    };
  }

  /** Runs the main script over this phone; its link is forked as it asks. A test may give its own `fork`. */
  startMain(fork?: MainHost["forkLink"]) {
    const realm = bareContext();
    const own = fork ?? ((events) => this.#fork(events, realm.own));
    Object.assign(realm.context, { mainHost: this.#mainHost(realm.own, own) });
    this.realms.push(realm);
    new Script(this.scripts.main, { filename: "main.js" }).runInContext(realm.context);
    return realm;
  }

  /** The host's own copy of each array, as Swift's `Carried`, made before the post returns. */
  #carry(to: "link" | "main", beside: readonly Uint8Array[]) {
    for (const { length } of beside) this.beside.push({ to, length });
    return beside.map((bytes) => new Uint8Array(bytes));
  }

  #fork(
    events: Parameters<MainHost["forkLink"]>[0],
    main: <T>(value: T) => T,
  ): ReturnType<MainHost["forkLink"]> {
    this.link?.end(); // the last one is done before the next starts
    const context = new LinkContext(this, (text, beside) => {
      const carried = this.#carry("main", beside);
      this.fromLink.push(decode(text, carried) as ToMain);
      setImmediate(() => {
        if (!context.ended) this.call(() => events.message(text, main(carried)));
      });
    });
    this.link = context;
    this.#exit = events.exit;
    return {
      post: (text, beside = []) => {
        const carried = this.#carry("link", beside);
        this.toLink.push(decode(text, carried) as ToLink);
        setImmediate(() => this.call(() => context.deliver(text, carried)));
      },
      kill: () => void setImmediate(() => context.end()),
    };
  }

  /** The end of the test: nothing of this phone holds the process. */
  close() {
    this.link?.end();
    this.clock.freeze();
  }

  /** The link's context fails: ended, then the main half is told. */
  crash() {
    this.link?.end();
    setImmediate(() => this.call(() => this.#exit?.()));
  }

  /** The network drops the connections, and each side hears it. */
  drop() {
    for (const socket of this.link?.sockets ?? []) socket.real.close();
  }

  /** The app goes to the background: its timers stop and its connections die without a word. */
  freeze() {
    this.clock.freeze();
    for (const socket of this.link?.sockets ?? []) socket.dead = true;
  }

  /** The app returns after `slept` milliseconds. */
  thaw(slept: number) {
    this.clock.thaw(slept);
    for (const listener of this.#returned) this.call(listener);
  }

  /** Every payload of `event` the link told so far. */
  told(event: string): unknown[] {
    return this.fromLink.flatMap((m) => (m.is === "event" && m.event === event ? [m.payload] : []));
  }

  /** Whether a reading the link told holds `text`. */
  read(text: string): boolean {
    return this.told("link:reading").some((payload) => encode(payload).includes(text));
  }
}
