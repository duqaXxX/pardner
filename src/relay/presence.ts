/**
 * Which of a person's bots are connected, told to the person's apps that ask (connection lights design
 * 3.2 and 3.3, security design 5.14). The set is the person's bots with a served connection, read from
 * `Proofs`' own table of served connections and the kind each device proved as; the log's active state
 * is never read, since it is held in memory and can be ahead of the disk. A `present` is built at a
 * round's completion, after the removals that round covers, once the disk holds what the set depends
 * on, and nothing here is stored: a start forgets every watcher.
 */
import { idKey } from "../protocol/device-log.ts";
import type { Bytes } from "../protocol/platform.ts";
import type { Outbox } from "./outbox.ts";
import type { Rounds } from "./round.ts";
import type { Conn } from "./sequence.ts";
import type { Peer } from "./server.ts";

/** A connection that watches: what it waits for, and whether a build is queued in its outbox. */
interface Watcher {
  key: string;
  person: string;
  out: Outbox;
  /** The device is removed, in memory or on disk: its removal's round tells it, a set never does. */
  gone: () => boolean;
  /** The ticket the next set waits for (what was written when the set last changed); undefined when none is owed. */
  need: number | undefined;
  queued: boolean;
}

/** What a watching connection does with its watch. */
export interface Watching {
  /** Asks for the current set again, at once or at the round the set depends on. */
  ask(): void;
  /** The connection is over. */
  stop(): void;
}

export class Presence {
  #served: ReadonlyMap<string, ReadonlySet<Peer>>;
  #rounds: Rounds;
  #unchanged: () => boolean;
  #removalsDue: () => boolean;
  /** Per device id, its id, kind and person as it proved: held while the device has a served connection. */
  #devices = new Map<string, { id: Bytes; kind: "app" | "bot"; person: string }>();
  #watchers = new Set<Watcher>();

  /**
   * `served` is `Proofs`' table, read and never changed here; `unchanged` is rule 11 (3.7); `removalsDue` says
   * whether a completed round covers a removal not yet told, while which no set is built.
   */
  constructor(
    served: ReadonlyMap<string, ReadonlySet<Peer>>,
    rounds: Rounds,
    unchanged: () => boolean,
    removalsDue: () => boolean,
  ) {
    this.#served = served;
    this.#rounds = rounds;
    this.#unchanged = unchanged;
    this.#removalsDue = removalsDue;
  }

  /** A device's connection was served (the kind it proved as is recorded): a bot's first one changes its person's set. */
  connected(id: Bytes, kind: "app" | "bot", person: Bytes): void {
    const key = idKey(id);
    this.#devices.set(key, { id, kind, person: idKey(person) });
    if (kind === "bot" && this.#served.get(key)?.size === 1) this.#changed(idKey(person));
  }

  /** A device's last served connection closed: its person's set changes if it was a bot. */
  closed(key: string): void {
    const d = this.#devices.get(key);
    this.#devices.delete(key);
    if (d?.kind === "bot") this.#changed(d.person);
  }

  /**
   * A removal's round took the device out: its person's set changes if it was a bot, and is built by `round()`,
   * once, after the removals of the round are all told (design 3.3).
   */
  removed(key: string): void {
    const d = this.#devices.get(key);
    this.#devices.delete(key);
    if (d?.kind === "bot") this.#changed(d.person, false);
  }

  /**
   * What `id` proved as on a connection that is served now, undefined with none: what `watch`, `about`
   * (relay version design 4, A1) and `ring` (push design 7) ask.
   */
  kindOf(id: Bytes): "app" | "bot" | undefined {
    return this.#devices.get(idKey(id))?.kind;
  }

  /**
   * A connection of `conn.device` asks for the set. Undefined when the device is no app, which the caller closes
   * the connection for (7.2); `gone` says whether the device is removed in memory.
   */
  watch(conn: Conn, out: Outbox, gone: () => boolean): Watching | undefined {
    if (this.kindOf(conn.device) !== "app") return undefined;
    const w: Watcher = {
      key: idKey(conn.device),
      person: idKey(conn.person),
      out,
      gone,
      need: undefined,
      queued: false,
    };
    this.#watchers.add(w);
    return { ask: () => this.#ask(w), stop: () => void this.#watchers.delete(w) };
  }

  /** A round completed, and the removals it covers were told: the sets that waited for it are built (design 3.3). */
  round(): void {
    for (const w of this.#watchers) this.#pump(w);
  }

  /** The bots of `person` with a served connection, ascending as unsigned bytes. */
  #bots(person: string): Bytes[] {
    const bots: Bytes[] = [];
    for (const [key, d] of this.#devices)
      if (d.kind === "bot" && d.person === person && (this.#served.get(key)?.size ?? 0) > 0)
        bots.push(d.id);
    return bots.sort((a, b) => Buffer.compare(a, b));
  }

  #changed(person: string, pump = true): void {
    for (const w of this.#watchers) if (w.person === person) this.#ask(w, pump);
  }

  /** The newest set replaces one not yet built: it waits for everything written so far. */
  #ask(w: Watcher, pump = true): void {
    w.need = this.#rounds.written;
    if (pump) this.#pump(w);
  }

  /** Queues the build in the outbox's answers, one at a time per connection; the build itself waits for the disk. */
  #pump(w: Watcher): void {
    if (w.need === undefined || w.queued) return;
    w.queued = true;
    w.out.answer(() => {
      w.queued = false;
      this.#give(w);
    });
  }

  /**
   * Runs with the socket's room: builds the set now, from what is served now, if the disk still holds what it needs and rule 11 does.
   * While a completed round's removal is untold the set waits: the `round()` that follows the removals builds it.
   */
  #give(w: Watcher): void {
    if (w.need === undefined || w.need > this.#rounds.synced || !this.#watchers.has(w)) return;
    if (this.#removalsDue()) return;
    if (!this.#unchanged()) return;
    w.need = undefined;
    if (!w.gone()) w.out.send({ type: "present", bots: this.#bots(w.person) });
  }
}
