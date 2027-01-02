/**
 * Design 6.1 and 6.6: what a connection's first frames do. Proofs are checked in the design's order
 * and answered `served` or `refused`; an enrolment places the first genesis and is never answered;
 * a head given back is decided by `giveback.ts`. A served device holds four connections.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bytesEqual } from "../protocol/bytes.ts";
import { Code } from "../protocol/codes.ts";
import { idKey } from "../protocol/device-log.ts";
import type { Frame } from "../protocol/frames.ts";
import { deviceId } from "../protocol/ids.ts";
import type { Bytes, Platform } from "../protocol/platform.ts";
import { checkProof, type Expect } from "../protocol/proofs.ts";
import { isNewer } from "../semver.ts";
import type { Apns } from "./apns.ts";
import type { Blobs } from "./blobs.ts";
import { changed, type RelayKeys, writeMark } from "./directory.ts";
import { Entries, type EntryEffect } from "./entry.ts";
import { giveBack } from "./giveback.ts";
import { DirectoryChanged, type Journal } from "./journal.ts";
import type { Limits } from "./limits.ts";
import { errorFields, type Log } from "./log.ts";
import { Presence } from "./presence.ts";
import { type Handler, Requests } from "./requests.ts";
import type { Rounds, Seam } from "./round.ts";
import type { Sequence } from "./sequence.ts";
import type { Peer, Session } from "./server.ts";

/** What a serving relay holds; a relay that started failed closed has none of it. */
export interface Serving {
  seq: Sequence;
  journal: Journal;
  rounds: Rounds;
  seam: Seam;
  dir: string;
  /** The directory's descriptor, which the mark's round syncs. */
  lock: number;
  incarnation: Bytes;
  blobs: Blobs;
}

export interface ProofsDeps {
  /** Where a bot's `ring` goes (push design 7). */
  push: Pick<Apns, "send">;
  platform: Platform;
  keys: Pick<RelayKeys, "id" | "marked">;
  limits: Limits;
  log: Log;
  /** The version this start read, or null when it is unreadable (relay version design 4, A3). */
  version: string | null;
  /** The oldest app the release declares (#705), or null when it declares none. */
  minApp: string | null;
  /** The oldest bot it declares (messages design 11), or null. */
  minBot: string | null;
  serving: Serving | null;
}

/** The reasons of `refused` and the code of a give-back that failed the relay closed (design 6.7). */
const Reason = {
  removed: 1,
  unknown: 2,
  notCurrent: 3,
  bad: 5,
  failedClosed: 6,
  outdated: 7,
} as const;
/** A device's served connections: a fifth closes the oldest; and the one frame after `prove upload` (4.6). */
const PER_DEVICE = 4;
const UPLOAD_FRAME_MAX = 4096;

export class Proofs {
  #d: ProofsDeps;
  /** A head given back is being decided: the mark is written, and until it is nothing is sent (6.5). */
  #deciding = false;
  /** The relay is failed closed: the mark is on disk, or it started so. */
  #failed: boolean;
  /** Rule 11 found the directory changed: nothing more is answered (3.7). */
  #stopped = false;
  #requests: Requests | null;
  #peers = new Set<Peer>();
  /** Per device id, its served connections in the order they were served. */
  #served = new Map<string, Set<Peer>>();
  /** Which bots are connected, from `#served` and the kinds recorded at `prove active` (connection lights design 3.3). */
  #presence: Presence | null;
  /** The open texts of an entry (entry design 4), and the timer that ends them at their hour. */
  #entries: Entries<Peer> | null;
  #sweep: NodeJS.Timeout | undefined;

  constructor(deps: ProofsDeps) {
    this.#d = deps;
    this.#failed = deps.serving === null;
    this.#presence = deps.serving
      ? new Presence(
          this.#served,
          deps.serving.rounds,
          () => this.#unchanged(),
          () => this.#requests?.removalsDue() ?? false,
        )
      : null;
    const { serving } = deps;
    this.#entries =
      serving &&
      new Entries<Peer>(
        deps.platform,
        {
          app: (device) => this.#presence?.kindOf(device) === "app",
          onDisk: (device) => serving.seq.activeOnDisk(device),
        },
        serving.seam.now,
      );
    this.#requests = deps.serving
      ? new Requests({
          serving: deps.serving,
          presence: this.#presence as Presence,
          limits: deps.limits,
          push: deps.push,
          version: deps.version,
          minApp: deps.minApp,
          silent: () => this.#silent,
          removed: (devices) => this.removed(devices),
          invite: (by, hashed) => {
            const effects = (this.#entries as Entries<Peer>).invite(by, hashed);
            if (effects === "refused") return false;
            this.#enter(effects);
            return true;
          },
          written: () => this.#enter((this.#entries as Entries<Peer>).tellAdded()),
          unchanged: () => this.#unchanged(),
          mayAct: () => this.#mayAct(),
          fail: (error) => this.#fail(error),
        })
      : null;
  }

  /** A connection's frames; an error nothing expected stops the relay with 75 (design 2.4), never the process with 1. */
  session(peer: Peer): Session {
    const session = this.#session(peer);
    return {
      closed: session.closed,
      frame: (f) => {
        try {
          return session.frame(f);
        } catch (error) {
          this.#fail(error);
          return false;
        }
      },
    };
  }

  #session(peer: Peer): Session {
    this.#peers.add(peer);
    if (this.#deciding) peer.pause();
    let enrolled = false;
    let uploads = false;
    let device: string | undefined;
    let knocked = false;
    // What the device says it runs, judged once its proof holds (messages design 11).
    let said: string | undefined;
    // What the connection's requests do, once a proof that allows them is served.
    let handler: Handler | undefined;
    return {
      closed: () => {
        handler?.closed();
        if (knocked) this.#entries?.gone(peer);
        this.#peers.delete(peer);
        const set = device === undefined ? undefined : this.#served.get(device);
        set?.delete(peer);
        if (set?.size === 0) {
          this.#served.delete(device as string);
          this.#presence?.closed(device as string);
        }
      },
      frame: (f) => {
        // A frame read before the connection was paused: answered nothing, its connection is refused 6 below.
        if (this.#deciding || this.#stopped) return false;
        if (this.#failed) {
          // A relay that failed closed serves nothing, to anyone: every proof is answered unchecked.
          if (f.type === "enrol" || f.type === "my-version") return true;
          if (f.type.startsWith("prove-")) {
            this.#d.limits.refusedProof();
            peer.end({ type: "refused", reason: Reason.failedClosed });
          } else peer.close();
          return false;
        }
        // One knock to a connection, and nothing after it: the new device dials again to prove itself.
        if (knocked) {
          peer.close();
          return false;
        }
        if (f.type === "knock" && !enrolled) {
          knocked = true;
          if (!this.#unchanged()) return false;
          this.#enter((this.#entries as Entries<Peer>).knock(peer, f.token, f.device, f.box));
          return true;
        }
        if (f.type === "enrol" && !enrolled) {
          enrolled = true;
          this.#enrol(f);
          return true;
        }
        if (f.type === "my-version" && said === undefined) {
          said = f.version;
          return true;
        }
        if (f.type === "upload-done" && uploads) return this.#uploadDone(peer, f);
        if (f.type === "prove-active") {
          device = this.#active(peer, f, said);
          uploads = device !== undefined;
          if (uploads)
            handler = this.#requests?.open(
              peer,
              { person: f.proof.person, device: f.proof.device },
              "active",
            );
          return uploads;
        }
        if (!enrolled && f.type === "prove-upload") {
          // The head first, by its mark: the key the proof carries reaches the platform only after it.
          const { platform, keys } = this.#d;
          if (
            !keys.marked(f.proof.head, f.mark) ||
            !checkProof(platform, f.proof, [f.deviceSig], this.#expect(peer)).ok
          )
            return this.#refuse(peer, Reason.bad);
          this.#d.limits.upload(peer.held);
          peer.allow(UPLOAD_FRAME_MAX);
          uploads = true;
          return true;
        }
        if (!enrolled && f.type === "prove-recovery") {
          handler = this.#recovery(peer, f);
          return handler !== undefined;
        }
        if (handler) return handler.frame(f);
        peer.close();
        return false;
      },
    };
  }

  /**
   * The hourly removal of the blobs no message names (3.11), under the guard of a round's: rule 11
   * first (3.7), and nothing while deciding, once failed closed or stopped (6.5).
   */
  expire(): void {
    const s = this.#d.serving;
    if (!s || !this.#mayAct()) return;
    try {
      s.blobs.expire();
    } catch (error) {
      this.#fail(error);
    }
  }

  /** Sends and closes what the list of open texts says (entry design 4), and sets the timer of the next record's end. */
  #enter(effects: EntryEffect<Peer>[]): void {
    if (this.#silent) return;
    for (const e of effects) {
      if (e.do === "tell") {
        for (const peer of this.#served.get(idKey(e.device)) ?? [])
          (this.#requests as Requests).tell(peer, e.frame);
      } else if (e.do === "close") {
        e.conn.close();
      } else if (e.frame.state === "closed") {
        // A knock on no open record costs what a refused proof does, and ends once the answer is written.
        this.#d.limits.refusedProof();
        e.conn.end(e.frame);
      } else {
        if (e.frame.state === "waiting") {
          this.#d.limits.wait(e.conn.held);
          e.conn.keepAlive();
        }
        e.conn.send(e.frame);
      }
    }
    const entries = this.#entries as Entries<Peer>;
    const next = entries.next();
    clearTimeout(this.#sweep);
    if (next === undefined) return;
    const wait = next - (this.#d.serving as Serving).seam.now();
    this.#sweep = setTimeout(() => this.#enter(entries.sweep()), wait).unref();
  }

  /** Design 6.1: the devices a round's removal took out lose their connections, told why. */
  removed(devices: readonly Bytes[]): void {
    if (this.#silent) return;
    for (const id of devices) {
      for (const peer of this.#served.get(idKey(id)) ?? []) {
        peer.end({ type: "refused", reason: Reason.removed });
      }
      this.#served.delete(idKey(id));
      this.#presence?.removed(idKey(id));
    }
  }

  /** Deciding, failed closed or stopped: no answer is sent but the failed-closed ones (6.5, 3.7). */
  get #silent(): boolean {
    return this.#deciding || this.#failed || this.#stopped;
  }

  /** Rule 11 (design 3.7) before an answer: false when the directory changed, and the relay has stopped. */
  #unchanged(): boolean {
    const { dir, lock, journal } = this.#d.serving as Serving;
    const check = changed(dir, lock, journal);
    if (check !== null)
      this.#stop(`rule 11: the directory differs from what the relay wrote (${check})`);
    return check === null;
  }

  /** Whether the relay still answers for its directory, which work of no one frame asks: not once it is silent, its storage failed or the directory changed. */
  #mayAct(): boolean {
    return !this.#silent && !(this.#d.serving as Serving).rounds.failed && this.#unchanged();
  }

  /** An error nothing expected (design 2.4): no answer, every connection closed, the process starts again. */
  #fail(error: unknown): void {
    if (error instanceof DirectoryChanged)
      this.#stop("rule 11: the directory differs from what the relay wrote (journal)");
    else
      this.#stop(
        `unexpected ${error instanceof Error ? error.name : typeof error} (${errorFields(error)})`,
      );
  }

  #stop(line: string): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#d.log.error(`${line}: answering nothing, stopping`);
    for (const peer of this.#peers) peer.close();
    (this.#d.serving as Serving).seam.stop(75);
  }

  #expect(peer: Peer): Expect {
    return { relay: this.#d.keys.id, relayNonce: peer.nonce, binding: peer.binding };
  }

  /**
   * Refuses and closes. A refusal that rests on what the sequence holds, a removal or the current
   * recovery key, waits until everything placed is on disk (SD 5.3: an answer is never sent from a
   * state a restart could lose).
   */
  #refuse(peer: Peer, reason: 1 | 2 | 3 | 5 | 7): false {
    this.#d.limits.refusedProof();
    if (reason === Reason.removed || reason === Reason.notCurrent) {
      const { rounds } = this.#d.serving as Serving;
      void rounds.wait(rounds.written).then(() => {
        if (!this.#silent) peer.end({ type: "refused", reason });
      });
    } else peer.end({ type: "refused", reason });
    return false;
  }

  /**
   * `prove active` in the order of 6.1; the device's idKey once it is served, else undefined. A device that said no version is
   * served: it would not know the refusal's reason.
   */
  #active(
    peer: Peer,
    f: Extract<Frame, { type: "prove-active" }>,
    said: string | undefined,
  ): string | undefined {
    const s = this.#d.serving as Serving;
    const { proof } = f;
    const found = s.seq.standing(proof.person, proof.device);
    if (!found?.device) return void this.#refuse(peer, Reason.unknown);
    if (!checkProof(this.#d.platform, proof, [f.sig], this.#expect(peer), found.device).ok)
      return void this.#refuse(peer, Reason.bad);
    if (!found.active) return void this.#refuse(peer, Reason.removed);
    const least = found.device.kind === "app" ? this.#d.minApp : this.#d.minBot;
    if (said !== undefined && least !== null && isNewer(least, said))
      return void this.#refuse(peer, Reason.outdated);
    this.#d.limits.serve(peer.held, "active");
    peer.allow();
    const key = idKey(proof.device);
    const set = this.#served.get(key) ?? new Set<Peer>();
    this.#served.set(key, set);
    if (set.size >= PER_DEVICE) {
      const oldest = set.values().next().value as Peer;
      set.delete(oldest);
      oldest.close();
    }
    set.add(peer);
    this.#presence?.connected(proof.device, found.device.kind, proof.person);
    // Served once what the proof depends on, a genesis just placed, is on disk (6.6).
    void s.rounds.wait(s.rounds.written).then(() => {
      if (this.#silent) return;
      peer.send({ type: "served", incarnation: s.incarnation });
      this.#enter((this.#entries as Entries<Peer>).connected(proof.device));
    });
    return key;
  }

  /**
   * `prove recovery`: no answer; the connection moves to the recovery pool, and may submit its reset.
   * A key the log named and replaced is told "not current" only after the signatures verify against
   * it, so that a client without the key learns nothing of which key is current.
   */
  #recovery(peer: Peer, f: Extract<Frame, { type: "prove-recovery" }>): Handler | undefined {
    const { proof } = f;
    const found = (this.#d.serving as Serving).seq.standing(proof.person);
    if (!found) return void this.#refuse(peer, Reason.unknown);
    const named = found.recoveries.get(idKey(proof.recovery));
    const sigs = [f.recoverySig, f.deviceSig];
    if (named && !checkProof(this.#d.platform, proof, sigs, this.#expect(peer), named).ok)
      return void this.#refuse(peer, Reason.bad);
    if (!named || !found.recoveryId || !bytesEqual(found.recoveryId, proof.recovery))
      return void this.#refuse(peer, Reason.notCurrent);
    if (!this.#d.limits.serve(peer.held, "recovery")) return void peer.close();
    peer.allow();
    const device = deviceId(this.#d.platform, proof.newDevice);
    return (this.#requests as Requests).open(
      peer,
      { person: proof.person, device, recovery: proof.recovery },
      "recovery",
    );
  }

  /** Design 6.6: never answered; the proof that follows tells whether it was taken. */
  #enrol(f: Extract<Frame, { type: "enrol" }>): void {
    const s = this.#d.serving as Serving;
    let spent = false;
    const ticket = s.seq.enrol(f.signed, f.sig, () => (spent = this.#secretHolds(s.dir, f.secret)));
    // The secret is no longer needed once the genesis it allowed is on disk (design 3.3).
    if (ticket !== null && spent) {
      void s.rounds.wait(ticket).then(() => {
        try {
          rmSync(join(s.dir, "enrol"), { force: true });
        } catch (error) {
          this.#d.log.error(`the enrolment file could not be removed (${errorFields(error)})`);
        }
      });
    }
  }

  #secretHolds(dir: string, secret: Bytes): boolean {
    try {
      const kept = readFileSync(join(dir, "enrol"));
      const given = createHash("sha256").update(secret).digest();
      return kept.length === given.length && timingSafeEqual(kept, given);
    } catch {
      return false;
    }
  }

  /** Design 3.12: the head alone decides; the connection is closed once it is answered. */
  #uploadDone(peer: Peer, f: Extract<Frame, { type: "upload-done" }>): boolean {
    if (!this.#unchanged()) return false;
    const s = this.#d.serving as Serving;
    const given = giveBack(this.#d.keys, s.journal.placed, f.head, f.mark);
    if (given.verdict === "closed") this.#failClosed(peer, f.request, given.first);
    else {
      const code = given.verdict === "accepted" ? Code.accepted : Code.refused;
      peer.end({ type: "result", request: f.request, code });
    }
    return false;
  }

  /**
   * Design 6.5, for the connections PR 6 has: no frame is read from any of them from now on, those
   * that arrive meanwhile included, and nothing is sent until the mark is on disk. Only then is the
   * relay failed closed: the uploader is told, the others are refused, and every connection closes.
   * A mark that fails stops the relay (75) with nothing sent.
   */
  #failClosed(uploader: Peer, request: number, first: number): void {
    const s = this.#d.serving as Serving;
    this.#deciding = true;
    for (const peer of this.#peers) peer.pause();
    this.#d.log.error(`failed closed: a head given back differs from the sequence at ${first}`);
    writeMark(s.rounds, s.seam, s.dir, s.lock, first).then(
      () => {
        this.#deciding = false;
        this.#failed = true;
        uploader.end({ type: "result", request, code: Code.putBack });
        for (const peer of this.#peers) {
          if (peer !== uploader) peer.end({ type: "refused", reason: Reason.failedClosed });
        }
      },
      () => {},
    );
  }
}
