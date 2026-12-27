/**
 * Design 6.2, 6.3, 4.5 and 3.7: what a served connection's requests do. A frame is evaluated by the
 * sequence in the model's order and answered once its round is on disk, after the directory was
 * checked again (rule 11); a `read` stays open, and each round that completes pushes what it put on
 * disk to the connections that follow, after the connections of the devices it removed are told.
 * Everything is sent through the connection's outbox (4.5). Nothing is sent once the relay decided to
 * fail closed (6.5) or stopped (3.7): `silent` is the session's.
 */

import { bytesEqual } from "../protocol/bytes.ts";
import { idKey } from "../protocol/device-log.ts";
import { decodeHistorySeal, encodeHistorySeal } from "../protocol/epochs.ts";
import { encodeFrame, type Frame, RING_CODE } from "../protocol/frames.ts";
import { ITEM, type SubmitKind } from "../protocol/kinds.ts";
import { decodeMessage, encodeHeader } from "../protocol/messages.ts";
import type { Bytes } from "../protocol/platform.ts";
import type { Apns } from "./apns.ts";
import { erase } from "./erase.ts";
import type { Limits } from "./limits.ts";
import { Outbox } from "./outbox.ts";
import type { Placed } from "./placed.ts";
import type { Presence, Watching } from "./presence.ts";
import type { Serving } from "./proofs.ts";
import { Code, type Conn } from "./sequence.ts";
import type { Peer } from "./server.ts";

/** Seals in one `seals` frame: it stays under the limit of 1 MiB whatever the count (PD 6.7). */
const SEALS_MAX = 256;
/** What one `log` frame holds of entries, under the 1 MiB of a frame whatever its other fields (PD 6.7). */
const LOG_BYTES = (1 << 20) - 64;
/** The bytes an entry takes in a `log` frame beside its signed bytes: their length and the signature. */
const ENTRY_EXTRA = 4 + 64;
/** A connection with more answers than this waiting for their round is paused, and resumed at the lower bound (4.5). */
const WAITING_MAX = 64;
const WAITING_RESUME = 32;
/** Under this size a `submit` is far from the limit of the `item` frame that gives it back. */
const LARGE = 1 << 19;
type ResultCode = Extract<Frame, { type: "result" }>["code"];

/** What a connection does with the frames after its proof; `frame` returns false when the connection is over. */
export interface Handler {
  frame(frame: Frame): boolean;
  closed(): void;
}

export interface RequestsDeps {
  serving: Serving;
  /** How often a bot may ring (push design 7). */
  limits: Limits;
  /** Where a `ring` goes: the sender of the pushes to Apple. */
  push: Pick<Apns, "send">;
  /** Which bots are connected: what `watch` asks (connection lights design 3.3). */
  presence: Presence;
  /** The version this start read (relay version design 4, A3), or null: `about` is then closed with no answer. */
  version: string | null;
  /** The oldest app this release works with (#705), or null: no `min-app-is` is then sent. */
  minApp: string | null;
  /** The relay says nothing more: it is deciding to fail closed, has failed closed, or stopped. */
  silent: () => boolean;
  /** The devices a completed round removed: their connections are told and closed (6.1). */
  removed: (devices: Bytes[]) => void;
  /** Rule 11 (3.7): false when the directory changed under the relay, which then closes every connection and stops with 75. */
  unchanged: () => boolean;
  /** Whether the relay still answers for its directory: what a round's end and the journal's rewrite ask. */
  mayAct: () => boolean;
  /** An error nothing expected: the relay stops with 75 and says so in its log (2.4). */
  fail: (error: unknown) => void;
}

/** A connection's follow: where it is in the sequence, and whether a pass is writing for it. */
interface Follow {
  out: Outbox;
  conn: Conn;
  cursor: number;
  /** How many of the seals on disk it has been given, as of `Seals.generation` at `generation`. */
  seals: number;
  generation: number;
  /** The `position` frame of the read that started it is not sent yet. */
  starting: boolean;
  /** A `read-light` whose first pass has not sent its head: a message goes as a `stub`. */
  light: boolean;
  /** A pass is queued or running. */
  passing: boolean;
  /** A round completed while it was passing: another pass follows. */
  again: boolean;
  live: boolean;
}

/** An `item` is a `submit` and 4 bytes more, a `got` 8 (PD 6.7): a submit whose `got` would pass the frame limit is placed nowhere, so that no item is one the relay cannot give. */
function itemFits(f: Extract<Frame, { type: "submit" }>): boolean {
  if (f.signed.length < LARGE) return true;
  try {
    encodeFrame(
      { type: "got", request: 0, position: 0, kind: f.kind, signed: f.signed, sig: f.sig },
      true,
    );
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

/** A message as a `stub` (PD 6.7): the id the journal holds at its position and its header as signed. */
function stubOf(position: number, id: Bytes, signed: Bytes): Frame {
  const message = decodeMessage(signed);
  if (!message.ok) throw new Error("a message of the journal that does not decode");
  return { type: "stub", position, id, header: encodeHeader(message.value.header) };
}

export class Requests {
  #d: RequestsDeps;
  #follows = new Set<Follow>();
  /** Removals placed and not yet on disk, in ticket order. */
  #removals: { ticket: number; devices: Bytes[] }[] = [];

  constructor(deps: RequestsDeps) {
    this.#d = deps;
    deps.serving.rounds.onRound = () => this.#guard(() => this.#settle());
  }

  /** The requests of a connection that proved itself as `conn`; a recovery's may only submit its one reset. */
  open(peer: Peer, conn: Conn, kind: "active" | "recovery"): Handler {
    const s = this.#d.serving;
    const out = new Outbox(peer, this.#d.silent, this.#d.fail);
    const blobs = s.blobs.session();
    let waiting = 0;
    let paused = false;
    let submitted = false;
    // The connection's own reset is on the sequence: the key it replaced is no reason to refuse its log.
    let resetPlaced = false;
    let logged = false;
    // How many `about`s this connection was answered (#705).
    let abouts = 0;
    let follow: Follow | undefined;
    let watching: Watching | undefined;
    // An answer is built once its ticket is on disk and the socket has room, after rule 11 looked at
    // the directory again; the outbox builds none once the relay went silent (6.5) or the connection closed.
    const answer = <T>(ready: Promise<T>, build: (value: T) => void) => {
      if (++waiting > WAITING_MAX && !paused) {
        paused = true;
        peer.pause();
      }
      ready
        .then((value) =>
          out.answer(() => {
            waiting--;
            if (paused && waiting <= WAITING_RESUME) {
              paused = false;
              peer.resume();
            }
            if (this.#d.unchanged()) build(value);
          }),
        )
        .catch(this.#d.fail);
    };
    const after = (ticket: number) => s.rounds.wait(ticket);
    const reply = (request: number, code: number) =>
      out.send({ type: "result", request, code: code as ResultCode });
    // A refusal that rests on the state in memory waits for what is written now (3.6).
    const settled = async (code: number) => {
      if (code !== 0) await after(s.rounds.written);
      return code;
    };
    // A get: a chunk per step while the socket takes them (4.5), a `result` when the blob is not given.
    const chunks = function* (request: number, blob: Bytes, from: number): Generator<void> {
      for (let offset = from; ; ) {
        const got = s.blobs.get(conn, blob, offset);
        if (got.code !== 0) return answer(settled(got.code), (code) => reply(request, code));
        const { size, chunk } = got as { size: number; chunk: Bytes };
        out.send({ type: "blob", request, size, offset, chunk });
        offset += chunk.length;
        if (offset >= size) return;
        yield;
      }
    };
    // A recovery log: the device log in as many `log` frames as it takes, in order, each whole, and a
    // `result` with the request id and code 0 that closes them (PD 6.7). The entries are read as each
    // frame is built. The key may have been replaced since the proof by a reset that is on disk, and not
    // by the connection's own: then the log is no longer the connection's (the model's `recoveryLog`).
    const log = function* (request: number): Generator<void> {
      const current = s.seq.recoveryOnDisk(conn.person);
      if (!resetPlaced && (!current || !conn.recovery || !bytesEqual(current, conn.recovery))) {
        out.end({ type: "refused", reason: 3 });
        return;
      }
      const entries = (s.seq.recoveryLog(conn.person) ?? [])[Symbol.iterator]();
      let next = entries.next();
      do {
        // At least one entry to a frame, so that the list ends.
        const frame: { signed: Bytes; sig: Bytes }[] = [];
        for (let bytes = 0; !next.done; next = entries.next()) {
          bytes += next.value.signed.length + ENTRY_EXTRA;
          if (frame.length > 0 && bytes > LOG_BYTES) break;
          frame.push(next.value);
        }
        out.send({ type: "log", request, entries: frame });
        yield;
      } while (!next.done);
      out.send({ type: "result", request, code: 0 });
    };
    // A get: a `got` per step while the socket takes them (4.5), then its `result`; a pass of the outbox, which goes ahead of a file's stream (4.2).
    const pages = function* (request: number, positions: number[]): Generator<void> {
      const page = s.seq.page(conn, positions);
      if (!("items" in page)) return answer(settled(page.code), (code) => reply(request, code));
      for (const { position, kind, signed, sig, tombstone } of page.items()) {
        out.send(
          tombstone
            ? { type: "got", request, position, kind: ITEM.tombstone, tombstone }
            : { type: "got", request, position, kind: kind as SubmitKind, signed, sig },
        );
        yield;
      }
      out.send({ type: "result", request, code: 0 });
    };
    const stop = () => {
      if (follow) follow.live = false;
      if (follow) this.#follows.delete(follow);
    };
    /** A device the log names and no longer holds as active: its submit is answered 5 before its size is looked at (6.2). */
    const removed = () => {
      const standing = s.seq.standing(conn.person, conn.device);
      return standing?.device !== undefined && !standing.active;
    };
    const evaluate = (f: Frame): boolean => {
      // A chunk of a put is no answer: rule 11 looks at the directory before the one it ends with (3.7).
      if (f.type !== "put-blob" && !this.#d.unchanged()) return false;
      if (f.type === "submit" && (kind === "active" || (!submitted && f.kind === ITEM.device))) {
        submitted = true;
        const placed =
          itemFits(f) || removed()
            ? s.seq.submit(conn, f.kind, f.signed, f.sig)
            : { code: Code.tooLarge, ticket: 0, removed: [] };
        if (placed.removed.length > 0)
          this.#removals.push({ ticket: placed.ticket, devices: placed.removed });
        if (kind === "recovery" && placed.code === Code.accepted) resetPlaced = true;
        // What it covers is served to nobody once this handler ends; the file is written again while the relay serves (deletion design 3.5).
        if (f.kind === ITEM.deletion && placed.code === Code.accepted) {
          erase(s);
          s.journal.rewrite(s.dir, s.lock, this.#d.mayAct).catch(this.#d.fail);
        }
        const result: Frame = {
          type: "result",
          request: f.request,
          code: placed.code as ResultCode,
        };
        answer(after(placed.ticket), () =>
          kind === "recovery" ? out.end(result) : out.send(result),
        );
      } else if (kind === "active" && (f.type === "read" || f.type === "read-light")) {
        const read = f;
        answer(after(s.rounds.written), () => {
          // A removed device gets no follow: the fetch finds it removed, and the round that placed
          // its removal tells it (6.3, step 2).
          stop();
          follow = {
            out,
            conn,
            cursor: read.from,
            seals: 0,
            generation: s.seals.generation,
            starting: true,
            light: read.type === "read-light",
            passing: false,
            again: false,
            live: true,
          };
          this.#follows.add(follow);
          // The removals this round covers are told first (C4): its settle, a microtask away, then
          // gives every follower its pass, this one included. Else this follow alone is given its.
          if (!this.removalsDue()) this.#kick(follow);
        });
      } else if (kind === "active" && f.type === "watch") {
        // A device removed in memory is told at its removal's round, as a read is: no set and no refusal here (6.3, 3.3).
        if (removed()) return true;
        watching ??= this.#d.presence.watch(conn, out, removed);
        // A bot's `watch` is no frame its proof allows (7.2): closed with no answer.
        if (!watching) {
          peer.close();
          return false;
        }
        watching.ask();
      } else if (kind === "active" && f.type === "ring") {
        // A device removed in memory is told at its removal's round; it rings nothing meanwhile.
        if (removed()) return true;
        // Only a bot rings (push design 7).
        if (this.#d.presence.kindOf(conn.device) !== "bot") {
          peer.close();
          return false;
        }
        const ring = f;
        const sent = this.#d.limits.ring(idKey(conn.device))
          ? this.#d.push.send(ring)
          : Promise.resolve(RING_CODE.failed);
        answer(sent, (code) => reply(ring.request, code));
      } else if (kind === "active" && f.type === "about") {
        // As a `watch`: a device removed in memory is told at its removal's round, and only an app asks (relay version design 4, A1).
        if (removed()) return true;
        const { version, minApp } = this.#d;
        if (version === null || this.#d.presence.kindOf(conn.device) !== "app") {
          peer.close();
          return false;
        }
        // An app that asks a second time also reads `min-app-is`: one that asks once, as every app
        // before #705, is sent no frame it cannot read (the model's `min app (#705), N1`).
        const asksMinimum = ++abouts > 1;
        // Through the answers, so that backpressure and the waiting pause bound a flood (A2); a second `about` is answered again.
        answer(Promise.resolve(version), (v) => {
          if (removed()) return;
          out.send({ type: "about-is", version: v });
          if (asksMinimum && minApp !== null) out.send({ type: "min-app-is", version: minApp });
        });
      } else if (kind === "active" && f.type === "get") {
        const get = f;
        // As a read waits (6.3): what a page is read from is what the disk holds.
        answer(after(s.rounds.written), () =>
          out.follow(
            pages(
              get.request,
              get.positions.map((p) => p.position),
            ),
          ),
        );
      } else if (kind === "active" && f.type === "give-seal") {
        const given = s.seals.give(conn, encodeHistorySeal(f.seal), f.sig);
        answer(after(given.ticket), () => reply(f.request, given.code));
      } else if (kind === "recovery" && f.type === "recovery-log" && !logged) {
        const asked = f;
        // One log to a recovery connection (4.6): each asks for the whole device log.
        logged = true;
        // What the recovery reads is what is on disk: its answer waits for the writes so far (3.6).
        answer(after(s.rounds.written), () => out.stream(log(asked.request)));
      } else if (kind === "active" && f.type === "put-blob") {
        const put = s.blobs.put(conn, blobs, f.blob, f.size, f.offset, f.chunk);
        if (put === null) return true;
        if ("done" in put) answer(put.done.then(settled), (code) => reply(f.request, code));
        else answer(after(put.ticket), () => reply(f.request, put.code));
      } else if (kind === "active" && f.type === "get-blob") {
        const get = f;
        // The bytes are given only from a state a restart keeps: a blob's names wait for the next round (3.6).
        answer(after(s.rounds.written), () =>
          out.stream(chunks(get.request, get.blob, get.offset)),
        );
      } else {
        peer.close();
        return false;
      }
      return true;
    };
    return {
      closed: () => {
        out.close();
        s.blobs.closeSession(blobs);
        watching?.stop();
        stop();
      },
      frame: evaluate,
    };
  }

  /** What runs on a round's completion must not throw out of it: the relay stops with 75. */
  #guard(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.#d.fail(error);
    }
  }

  /** Design 6.3, in its order: the removals the disk covers are told and closed and the blobs the round made unwanted removed, then each follower is given what is new. */
  #settle(): void {
    const { rounds } = this.#d.serving;
    if (!this.#d.mayAct()) return;
    const { blobs } = this.#d.serving;
    while (this.#removals[0] && this.#removals[0].ticket <= rounds.synced) {
      const { devices } = this.#removals.shift() as { devices: Bytes[] };
      this.#d.removed(devices);
      blobs.dropRemoved(devices);
    }
    blobs.sweep();
    // After the removals: a set built here cannot list a bot that this round removed, nor reach a watcher it removed (3.3).
    this.#d.presence.round();
    for (const f of this.#follows) this.#kick(f);
  }

  /** Whether a round has completed that covers a removal not yet told. */
  removalsDue(): boolean {
    const [next] = this.#removals;
    return next !== undefined && next.ticket <= this.#d.serving.rounds.synced;
  }

  #kick(f: Follow): void {
    if (f.passing) f.again = true;
    else {
      f.passing = true;
      f.out.follow(this.#pass(f));
    }
  }

  /**
   * One frame per step while the socket takes them (4.5): the position and the seals of a read, the
   * seals added since, then each item up to what is on disk and the head that ends them. A peer that
   * does not read holds the frame that filled its socket, not the sequence. A new read replaces the
   * follow while the socket holds a slice: its run ends after the frame it was held at.
   */
  *#pass(f: Follow): Generator<void> {
    const { seq, seals, journal, incarnation } = this.#d.serving;
    try {
      do {
        f.again = false;
        // The seals after a dropped one moved up: what was given is counted again (deletion design 3.5).
        const fresh = () => {
          if (f.generation !== seals.generation) [f.generation, f.seals] = [seals.generation, 0];
          return seals.since(f.conn, f.seals);
        };
        // Nothing is read, and no head signed, for a follower that has nothing new (C6).
        let more = fresh();
        if (!f.starting && journal.durable <= f.cursor && more.length === 0) return;
        const erasures = journal.erasures;
        const got = seq.fetch(f.conn, f.cursor);
        // A device removed in memory is told at its removal's round, not by silence here.
        if (got.removed || !f.live) return;
        if (f.starting) {
          f.out.send({ type: "position", from: f.cursor, incarnation });
          yield;
          if (!f.live) return;
          // A deletion may have dropped seals while the socket held the frame.
          if (f.generation !== seals.generation) more = fresh();
        }
        if (f.starting || more.length > 0) {
          f.seals += more.length;
          // A read's seals come before its first item even when there are none (PD 6.7). Each frame's
          // are decoded when it leaves: a follower whose socket is full
          // holds one frame of them decoded.
          for (let at = 0; at === 0 || at < more.length; at += SEALS_MAX) {
            const items = more.slice(at, at + SEALS_MAX).flatMap((r) => {
              const seal = decodeHistorySeal(r.signed);
              return seal.ok ? [{ seal: seal.value, sig: r.sig }] : [];
            });
            f.out.send({ type: "seals", items });
            yield;
            if (!f.live) return;
          }
        }
        f.starting = false;
        for (const { position, kind, signed, sig, tombstone } of got.items()) {
          f.cursor = position + 1;
          f.out.send(
            tombstone
              ? { type: "item", position, kind: ITEM.tombstone, tombstone }
              : f.light && kind === ITEM.message
                ? stubOf(position, (journal.placed.at(position) as Placed).id, signed)
                : { type: "item", position, kind: kind as SubmitKind, signed, sig },
          );
          yield;
          if (!f.live) return;
        }
        // A deletion erased records since the fetch: its head ends before the deletion, which the next fetch reaches (3.6, point 2).
        if (journal.erasures !== erasures) {
          f.again = true;
          continue;
        }
        f.out.send({ type: "head", n: got.head.n, chain: got.head.chain, sig: got.sig });
        f.light = false; // a read-light's later rounds go whole (4.2)
        yield;
      } while (f.again);
    } finally {
      f.passing = false;
    }
  }
}
