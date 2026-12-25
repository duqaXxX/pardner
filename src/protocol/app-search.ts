/**
 * The app's message search (message search design 3): its run, its one batch, and the requests of its `get`s. Which messages a run opens is
 * `search.ts`'s; the public calls and their contracts are `AppLink`'s.
 */
import { type AppEffect, GET_WINDOW, type PartHost, type SearchScope } from "./app-link-types.ts";
import { toHex } from "./bytes.ts";
import { beginsThread } from "./kinds.ts";
import type { Effect } from "./link.ts";
import { openMessage } from "./messages.ts";
import { membersOf } from "./paging.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Out, Reading } from "./reading.ts";
import { candidatesOf, type SearchCandidate, type SearchFilters } from "./search.ts";

/** What the search asks of the link that holds it. */
export interface SearchLink
  extends Pick<PartHost, "get" | "guard" | "heads" | "note" | "readable"> {
  platform: Platform;
  reading: Pick<Reading, "channel" | "channels" | "key" | "listed">;
  /** The Panels channel last told, in hex. */
  panels(): string | null;
}

export class Search {
  #platform: Platform;
  #reading: SearchLink["reading"];
  #get: SearchLink["get"];
  #guard: SearchLink["guard"];
  #heads: SearchLink["heads"];
  #readable: SearchLink["readable"];
  #panels: SearchLink["panels"];
  #note: SearchLink["note"];
  // The message search (design 3.2, 3.5): its run, its one batch kept outside `Asks` (`left`: the positions not heard, ascending), and the requests of its `get`s until answered, a stopped run's too.
  #run: number | undefined;
  #last: number | undefined; // the highest run number seen: a run number never comes back once passed or stopped (design 4.3)
  #ask: { left: Set<number>; request?: number } | undefined;
  #sinks = new Set<number>();

  constructor(o: SearchLink) {
    this.#platform = o.platform;
    this.#reading = o.reading;
    this.#get = o.get;
    this.#guard = o.guard;
    this.#heads = o.heads;
    this.#readable = o.readable;
    this.#panels = o.panels;
    this.#note = o.note;
  }

  /** The `get`s not answered, a stopped run's too. */
  get flying(): number {
    return this.#sinks.size;
  }

  /** Whether `request` is a search's, a stopped run's too. */
  owns(request: number): boolean {
    return this.#sinks.has(request);
  }

  /** Another incarnation: the run ends, told `stopped`. */
  rewind(): void {
    // The waiting ask and the run belong to the old incarnation; its requests answer `unanswered` already and stay sinks until then (search design 3.2).
    if (this.#run !== undefined) this.#note({ do: "found", run: this.#run, stopped: true });
    this.#run = this.#ask = undefined;
  }

  /**
   * Sends the one batch when it waits, no search `get` is in flight and the window, with `flying` taken, has room: its effects go to `sent`, and
   * it answers how many went. `refused` for a list the reading will never take, which the caller ends.
   */
  send(now: number, flying: number, sent: Effect[]): 0 | 1 | "refused" {
    const search = this.#ask;
    if (!search || search.request !== undefined || this.#sinks.size || flying >= GET_WINDOW)
      return 0;
    const got = this.#get([...search.left], now);
    if (got === "bad-input") return "refused";
    if (got === "busy") return 0;
    search.request = got.request;
    this.#sinks.add(got.request);
    sent.push(...got.effects);
    return 1;
  }

  /**
   * A message a search's `get` brought, opened as the reading's checks left it and told at once, never held: the screens, their files and the side models see nothing of it (design 3.2).
   * One of a stopped run, or of a batch a new run replaced, is dropped.
   */
  found(out: Extract<Out, { do: "message" }>, request: number): AppEffect[] {
    const ask = this.#ask;
    const run = this.#run;
    if (!ask || run === undefined || ask.request !== request) return [];
    const { position, message } = out;
    ask.left.delete(position);
    // The bot of a thread is the `to` of its root, signed: told with the root's found, whatever the body does, and never from a stub.
    const { header } = message;
    const bot = beginsThread(header) && header.to ? { bot: header.to } : {};
    const key = this.#reading.key(header.channel, header.epoch);
    if (!key) return [{ do: "found", run, position, unread: "no-key", ...bot }];
    const body = openMessage(this.#platform, key, message);
    return [
      body.ok
        ? { do: "found", run, position, text: body.value.content, ...bot }
        : { do: "found", run, position, unread: "unopened", ...bot },
    ];
  }

  /**
   * The answer to a search's `get` (design 3.2's table): 0 ends the batch; `unanswered` keeps it, with the positions not heard, for the next rest to ask again under a new request
   * (every heard ends it); any other code ends it with the positions not heard counted. The answer of a stopped run's request ends nothing.
   */
  answered(request: number, code: number | "unanswered"): AppEffect[] {
    this.#sinks.delete(request);
    const ask = this.#ask;
    if (!ask || this.#run === undefined || ask.request !== request) return [];
    ask.request = undefined;
    if (code === "unanswered" && ask.left.size) return [];
    return this.end(code !== 0 && code !== "unanswered");
  }

  /** Ends the search's batch: with `refused`, the positions it left unheard are counted. */
  end(refused: boolean): AppEffect[] {
    const [ask, run] = [this.#ask, this.#run];
    if (!ask || run === undefined) return [];
    this.#ask = undefined;
    const unsearched = refused ? ask.left.size : 0;
    return [{ do: "found", run, done: true, ...(unsearched > 0 && { unsearched }) }];
  }

  /** A conversation channel a search may open: neither the space nor the Panels channel the sections name. */
  #searchable(c: Bytes): boolean {
    const view = this.#reading.channel(c);
    return !!view && !view.space && toHex(c) !== this.#panels();
  }

  /** `AppLink.searchCandidates`, once the start set is answered. */
  candidates(scope: SearchScope, filters: SearchFilters): SearchCandidate[] | "bad-input" {
    const r = this.#reading;
    const { channel, root } = scope;
    if (root && !channel) return "bad-input";
    const channels = channel ? [channel] : r.channels();
    if (channel && !this.#searchable(channel)) return "bad-input";
    // A channel in the set (also one the check itself put there) answers no candidates, not a refusal: `searchUnreadable` counts it for the same answer.
    if (
      root &&
      !this.#guard(
        channel as Bytes,
        false,
        () => membersOf(this.#heads(channel as Bytes), root).length > 0,
      ) &&
      this.#readable(channel as Bytes)
    )
      return "bad-input";
    return channels
      .filter((c) => this.#searchable(c))
      .flatMap((c) => this.#guard(c, [], () => candidatesOf(this.#heads(c), filters, root)))
      .sort((a, b) => b.position - a.position);
  }

  /** `AppLink.searchUnreadable`. */
  unreadable(scope: SearchScope): number {
    const { channel } = scope;
    return (channel ? [channel] : this.#reading.channels()).filter(
      (c) => this.#searchable(c) && !this.#readable(c),
    ).length;
  }

  /** `AppLink.searchOpen`, once the start set is answered: the refusal, or `undefined` when the batch waits to be sent. */
  open(run: number, positions: readonly number[]): "bad-input" | "busy" | undefined {
    // A run number already passed, or the last one once stopped, cannot come back: a stopped run's candidates may be of another sequence (design 4.3).
    if (this.#last !== undefined && (run < this.#last || (run === this.#last && this.#run !== run)))
      return "bad-input";
    const list = [...new Set(positions)].sort((a, b) => a - b);
    const r = this.#reading;
    if (!r.listed(list)) return "bad-input";
    // A conversation channel's stubs only, from the same channels `searchCandidates` lists: an allow-list, since the reading holds stubs of
    // channels it does not list (a spare of the space, a deleted channel).
    const allowed = new Set(
      r
        .channels()
        .filter((c) => this.#searchable(c))
        .flatMap((c) => this.#guard(c, [], () => this.#heads(c).map((h) => h.position))),
    );
    if (list.some((p) => !allowed.has(p))) return "bad-input";
    if (this.#run === run && this.#ask) return "busy";
    this.#run = this.#last = run;
    this.#ask = { left: new Set(list) };
    return undefined;
  }

  /** `AppLink.searchStop`. */
  stop(run: number): void {
    if (this.#run !== run) return;
    this.#run = this.#ask = undefined;
  }
}
