/**
 * The app's message search (local copy design 8): a run reads the threads of its scope whole, newest first, batch by batch: those of the
 * device's copy, then, if it goes on, the older ones from the relay. It tells the texts a search reads, and who looks for words matches
 * them. The public calls and their contracts are `AppLink`'s.
 */
import { type Asks, lastOf } from "./app-asks.ts";
import type {
  AppEffect,
  FoundEffect,
  MessageView,
  PartHost,
  SearchAsk,
  SearchScope,
} from "./app-link-types.ts";
import { bytesEqual } from "./bytes.ts";
import { idKey } from "./device-log.ts";
import { GET_MAX } from "./frames.ts";
import { beginsThread, readItem, rowOf, searched, threadBot } from "./items.ts";
import type { Bytes } from "./platform.ts";
import { byPosition, type Reading } from "./reading.ts";
import { type RowName, TABLE } from "./table.ts";
import { recordKey, rootedAt } from "./thread-records.ts";

/** How many items of the copy one batch reads, so that no call of the link is long. */
const COPIED = 10_000;
/** The rows a search reads. */
const SEARCHED: ReadonlySet<RowName | undefined> = new Set(
  (Object.keys(TABLE) as RowName[]).filter((name) => searched(name)),
);

/** What the search asks of the link that holds it. */
export interface SearchLink extends Pick<PartHost, "guard" | "readable"> {
  reading: Pick<
    Reading,
    "channel" | "channels" | "erased" | "hides" | "key" | "record" | "records"
  >;
  asks: Pick<Asks, "askThread">;
  /** Whether `channel` is the Panels one. */
  panels(channel: Bytes): boolean;
  /** The messages the copy holds of the thread of the record `key`, in position order; `undefined`: the relay alone gives it. */
  copied(key: string): MessageView[] | undefined;
  /** Whether a deletion read takes the message of `view`: one made here only hides it, and may be refused. */
  drops(view: MessageView): boolean;
  /** Whether the message of `view`, which the relay gave, waits for the key of its epoch. */
  waits(view: MessageView): boolean;
  /** Lets go of what the link holds of the thread `key` for the search alone. */
  release(key: string): void;
}

/** A thread a run has still to read: its channel, the key of its record, and how many items it had as the run began. */
interface Wanted {
  channel: Bytes;
  key: string;
  size: number;
}

/** What is held of a thread, in position order. */
interface Held {
  channel: Bytes;
  views: readonly MessageView[];
}

/** What the relay gave of an older thread. */
interface Fetched extends Held {
  size: number; // how many items it gave; 0: it may lack one, and the thread is asked again
  locked: readonly MessageView[]; // those that waited for their key then: once one came, the thread is asked again
}

interface Run {
  id: number;
  scope: SearchScope;
  from: ReadonlySet<string>;
  since: number;
  copy: Wanted[]; // to look for in the copy, newest first
  older: Wanted[]; // not in it, newest first
  waits: boolean; // its batch is asked of the relay
  searched: number;
  total: number;
  unsearched: number;
}

export class Search {
  #reading: SearchLink["reading"];
  #asks: SearchLink["asks"];
  #guard: SearchLink["guard"];
  #readable: SearchLink["readable"];
  #panels: SearchLink["panels"];
  #copied: SearchLink["copied"];
  #drops: SearchLink["drops"];
  #waits: SearchLink["waits"];
  #release: SearchLink["release"];
  #run: Run | undefined;
  #ready: (() => FoundEffect) | undefined; // what the call in hand tells of the run, read at its end: a deletion of the same call may come after
  // What the relay gave of the older threads, by record key: kept from run to run until the search closes, less the texts a deletion read takes, and nowhere else
  #fetched = new Map<string, Fetched>();

  constructor(o: SearchLink) {
    this.#reading = o.reading;
    this.#asks = o.asks;
    this.#guard = o.guard;
    this.#readable = o.readable;
    this.#panels = o.panels;
    this.#copied = o.copied;
    this.#drops = o.drops;
    this.#waits = o.waits;
    this.#release = o.release;
  }

  /** `AppLink.searchOpen`, once the screens are `loaded`: why the batch is refused, or `undefined`. */
  open(id: number, ask: SearchAsk): "bad-input" | "busy" | undefined {
    let run = this.#run;
    if (run?.id !== id) {
      const copy = this.#threadsOf(ask.scope);
      if (!copy) {
        if (run) this.stop(run.id);
        return "bad-input";
      }
      run = {
        id,
        scope: ask.scope,
        from: new Set((ask.from ?? []).map(idKey)),
        since: ask.since ?? 0,
        copy,
        older: [],
        waits: false,
        searched: 0,
        total: copy.reduce((sum, { size }) => sum + size, 0),
        unsearched: 0,
      };
      this.#run = run;
    }
    if (run.waits) return "busy";
    if (run.copy.length) this.#inCopy(run);
    else if (ask.older && run.older.length) this.#inOlder(run);
    else this.#tell(run, []);
    return undefined;
  }

  /** What the call in hand tells of the run. */
  told(): FoundEffect[] {
    const ready = this.#ready;
    this.#ready = undefined;
    return ready ? [ready()] : [];
  }

  /** `AppLink.searchStop`. */
  stop(id: number): void {
    if (this.#run?.id !== id) return;
    this.#run = undefined;
    this.#fetched.clear();
  }

  /** A deletion in `channel`: the texts of older threads that the ones read take are held no more. */
  erase(channel: Bytes): void {
    for (const held of this.#fetched.values())
      if (bytesEqual(held.channel, channel))
        held.views = held.views.filter((view) => !this.#drops(view));
  }

  /**
   * A deletion the relay refused hides nothing in `channel` any more: what was fetched meanwhile may lack what it hid, so the next run asks
   * those threads again. The one that goes on tells what it has of them.
   */
  restore(channel: Bytes): void {
    for (const held of this.#fetched.values()) if (bytesEqual(held.channel, channel)) held.size = 0;
  }

  /** A conversation channel a search may open: neither the space nor the Panels one. */
  #searchable(channel: Bytes): boolean {
    const view = this.#reading.channel(channel);
    return !!view && !view.space && !this.#panels(channel);
  }

  #channelsOf({ channel }: SearchScope): Bytes[] {
    const channels = channel ? [channel] : this.#reading.channels();
    return channels.filter((c) => this.#searchable(c));
  }

  /** The threads of `scope` that hold any talk, newest first; `undefined` for a scope no search takes. One in a channel that cannot be read has none. */
  #threadsOf(scope: SearchScope): Wanted[] | undefined {
    const { channel, root } = scope;
    const channels = this.#channelsOf(scope);
    if (channel ? !channels.length : root) return undefined;
    const key = channel && root && rootedAt(channel, root);
    const threads = channels
      .filter((c) => this.#readable(c))
      .flatMap((c) =>
        this.#guard(c, [], () =>
          this.#reading
            .records(c)
            .filter((record) => record.talk && (!key || recordKey(record) === key))
            .map((record) => ({
              channel: c,
              key: recordKey(record),
              size: record.positions.length,
              at: record.positions.at(-1) as number,
            })),
        ),
      );
    if (key && !threads.length && this.#readable(channel)) return undefined;
    return threads.sort((a, b) => b.at - a.at);
  }

  /** The next threads of the copy; one it lacks is left for the relay. */
  #inCopy(run: Run): void {
    const held: Held[] = [];
    let items = 0;
    while (items < COPIED) {
      const next = run.copy.shift();
      if (!next) break;
      const { channel, key } = next;
      // One of a channel that broke since the run began has nothing to read, nor has one that is gone with its channel.
      const views = this.#readable(channel)
        ? this.#guard(channel, [], () => this.#copied(key))
        : [];
      if (!views && this.#reading.record(key)) {
        run.older.push(next);
        continue;
      }
      items += next.size;
      run.searched += next.size;
      if (views) held.push({ channel, views });
    }
    this.#tell(run, held);
  }

  /** The next older threads, up to one `get` of them: those the search has fetched are read at once, the others once the relay gave all of them. */
  #inOlder(run: Run): void {
    const given: string[] = []; // the keys of the threads the search has, whose texts `#fetched` alone holds
    const asks: Wanted[] = [];
    let items = 0;
    while (items < GET_MAX) {
      const next = run.older.shift();
      if (!next) break;
      const record = this.#reading.record(next.key);
      const fetched = this.#fetched.get(next.key);
      // One whose messages are all before the filter's time is not asked, nor one of a channel that broke since the run began.
      const before = record && record.latest < run.since;
      if (!record || before || !this.#readable(next.channel)) run.searched += next.size;
      else if (
        fetched?.size === record.positions.length &&
        !fetched.locked.some((view) => this.#reading.key(view.channel, view.epoch))
      ) {
        run.searched += next.size;
        given.push(next.key);
      } else {
        this.#fetched.delete(next.key);
        asks.push(next);
        items += next.size;
      }
    }
    const tell = () =>
      this.#tell(
        run,
        given.flatMap((key) => this.#fetched.get(key) ?? []),
      );
    if (!asks.length) {
      tell();
      return;
    }
    run.waits = true;
    const one = lastOf(asks.length, () => {
      if (this.#run !== run) return;
      run.waits = false;
      tell();
    });
    for (const { channel, key, size } of asks)
      this.#asks.askThread(key, {
        ahead: true,
        done: (answered, effects, items) => {
          run.searched += size;
          const record = this.#reading.record(key);
          // Of a channel that broke nothing came, and the channel is what the run counts.
          if (answered && record && this.#readable(channel)) {
            const views = viewsOf(effects);
            const locked = views.filter((view) => this.#waits(view));
            // Of a fetch two runs asked the first to hear writes it: the release below then lets go of what waits for its key.
            if (this.#run && !this.#fetched.has(key))
              this.#fetched.set(key, { channel, size: items, views, locked });
            given.push(key);
          } else if (this.#readable(channel))
            run.unsearched += record?.positions.filter((p) => !this.#reading.erased(p)).length ?? 0;
          this.#release(key);
          one(answered);
        },
      });
  }

  /**
   * Of `views`, a thread's in position order, those the run is to find: of the rows a search reads, that no deletion hides and the filters
   * keep. Of its titles the newest that reads, by the bot its root's signed `to` names, which is the thread's name: with no root, none.
   */
  #read(run: Run, views: readonly MessageView[]): MessageView[] {
    const shown = views.filter((view) => !this.#reading.hides({ h: view }));
    const root = shown.find(beginsThread);
    const bot = root && threadBot(root);
    const title =
      bot &&
      shown.findLast(
        (view) =>
          rowOf(view) === "title" &&
          bytesEqual(view.sender, bot) &&
          view.text !== undefined &&
          readItem("title", view.text, "app").is === "read",
      );
    const kept = shown.filter(
      (view) =>
        SEARCHED.has(rowOf(view)) &&
        (!run.from.size || run.from.has(idKey(view.sender))) &&
        view.time >= run.since,
    );
    const texts = kept.filter((view) => view.text !== undefined);
    run.unsearched += kept.length - texts.length;
    return texts.filter((view) => rowOf(view) !== "title" || view === title);
  }

  /** A batch of `run` ended: tells what it found in `threads`, and where the run stands. */
  #tell(run: Run, threads: readonly Held[]): void {
    this.#ready = () => {
      const read = threads.flatMap(({ channel, views }) =>
        this.#guard(channel, [], () => this.#read(run, views)),
      );
      // A channel that broke in this batch is counted as not searched, with what was read of it before.
      const views = read.filter((view) => this.#readable(view.channel));
      const left = run.copy.length ? "copy" : run.older.length ? "older" : undefined;
      return {
        do: "found",
        run: run.id,
        views,
        searched: run.searched,
        total: run.total,
        unsearched: run.unsearched,
        unreadable: this.#channelsOf(run.scope).filter((c) => !this.#readable(c)).length,
        ...(left && { left }),
      };
    };
  }
}

/** The messages among `effects` that a search reads, in position order. */
const viewsOf = (effects: readonly AppEffect[]): MessageView[] =>
  effects
    .flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : []))
    .filter((view) => SEARCHED.has(rowOf(view)))
    .sort(byPosition);
