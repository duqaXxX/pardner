/**
 * The bot's profile (bot-profile design 3.2 and 4): its name, its icon, the owner's card (bot card
 * design), the agent's account, its model list and its folders, written into its person's space alone (personal space design 4.2), in the space's
 * current epoch, when what it would write differs from its newest profile there and from the
 * newest of its own run, and none of the run was written there in the last minute; a write the
 * minute holds back is made when it ends (session settings design 3.9), except a new card or
 * picture, which goes at once. The writer stores the card alone: the rest of what to write follows
 * from the sequence, the configuration and the run, so a restart or a store gone back writes one
 * again at worst.
 */

import type { ModelInfo } from "../../agent/seam.ts";
import { bytesEqual } from "../../protocol/bytes.ts";
import { activeDevices, idKey } from "../../protocol/device-log.ts";
import { KIND_PROFILE } from "../../protocol/kinds.ts";
import { openMessage } from "../../protocol/messages.ts";
import type { Run } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import {
  encodeProfile,
  type Profile,
  type ProfileCard,
  type ProfileModel,
  Profiles,
  readableBuild,
  readableFolders,
  readableModels,
  readableRoot,
  readableVersion,
  readProfile,
} from "../../protocol/profile.ts";
import type { Out, Reading } from "../../protocol/reading.ts";
import { type Card, type CardRequest, cardOf, mergeCard, profileCard } from "./card.ts";
import { type Clock, realClock } from "./connection.ts";
import { toHex } from "./hex.ts";
import type { Outbox } from "./outbox.ts";
import type { Store } from "./store.ts";

export interface ProfileOptions {
  platform: Platform;
  self: Bytes;
  run: Run;
  reading: Reading;
  outbox: Outbox;
  store: Store;
  /** The card kept across restarts (`CardFile`): what the bot holds before its newest profile's. */
  cards: { readonly held: Card | undefined; save(card: Card): void };
  /**
   * The name and the icon of the configuration (4.1), already checked by `encodeProfile`, and the
   * version and the build the bot runs: one the codec refuses is left out of what is written.
   */
  configured: Omit<Profile, "account" | "models" | "folders" | "root">;
  /** The daemon scans the folders: the run's first decision waits for `folders()`, at most `PROFILE_SCAN_WAIT_MS` (design 3.8). */
  scansFolders?: boolean;
  /** The time the one-minute interval of a run's writes is counted on. */
  clock?: Clock;
  log: (line: string) => void;
}

/**
 * The panels this bot serves (`Profile.panels`): the app asks for one only when it is named here.
 * `github` stands for `/issue` as well: the two ship together and the app makes no request of one without the other.
 * `issue-templates` is the New issue window's read of the repository's templates (#356): an app asks for it only when it is named here.
 * `commit` is a commit opened from the GitHub panel's list: a bot without it is never asked.
 * `github-item` is an issue or a pull request opened from the panel (`item` and `number`): a bot without it is never asked.
 * `updates` stands for the bot's update state (the read `updates`) and for installing one (the word `update`): neither takes `about`.
 * `usage` is a read of the account's usage made now, at the owner's ask; it takes no `about` either.
 * `agent` is a subagent's transcript, opened from its line: a bot without it is never asked. It is the
 * last name `MAX_PANELS` allows.
 */
export const PROFILE_PANELS = [
  "files",
  "github",
  "issue-templates",
  "commit",
  "github-item",
  "updates",
  "usage",
  "agent",
];

/** The most often a run writes a profile into one epoch (session settings design 3.9). */
export const PROFILE_INTERVAL_MS = 60_000;

/**
 * The longest the run's first decision waits for the folder scan. A scan of 2,220 folders took
 * 7 s on the Mac mini (measured 2026-12-01): a minute means the scan hangs, and it is the interval
 * of the profile's writes, so the bot's name and models are held back one interval at most.
 */
export const PROFILE_SCAN_WAIT_MS = 60_000;

/** The most bytes of the folder list in a profile, as JSON: far under the 1 MiB of a frame (design 3.8). */
const FOLDERS_BYTES = 262_144;

/** The profile's entries for the folder list: those the codec reads, cut at its 500 or at 256 KB, at the end of the sorted list. */
export function profileFolders(folders: readonly string[]): string[] {
  const kept: string[] = [];
  let bytes = 2; // the brackets
  for (const folder of readableFolders(folders)) {
    bytes += Buffer.byteLength(JSON.stringify(folder)) + 1; // the comma
    if (bytes > FOLDERS_BYTES) break;
    kept.push(folder);
  }
  return kept;
}

/** The profile's entries for the agent's list: what the codec reads of it, in the agent's order. */
export function profileModels(models: readonly ModelInfo[]): ProfileModel[] {
  return readableModels(
    models.map((m) => ({
      value: m.value,
      name: m.displayName,
      ...(m.supportsEffort && m.supportedEffortLevels.length > 0
        ? { effort: [...m.supportedEffortLevels] }
        : {}),
      ...(m.isDefault ? { default: true as const } : {}),
    })),
  );
}

/** A profile of the bot's own read in the sequence. */
interface Own {
  epoch: string;
  run: string;
  position: number;
  name: string;
  profile: Profile;
}

export class ProfileWriter {
  #o: ProfileOptions;
  #profiles = new Profiles(); // every bot's, the bot's own included
  #senders = new Map<string, Bytes>(); // the bots whose profile was read
  #own = new Map<string, Own[]>(); // by channel
  #account: Profile["account"] | null | undefined; // undefined: not known yet in this run (4.3)
  #signedOut = false; // the agent holds no valid login: the carried account is written with `login: "signed-out"`
  // The end of the login a usage read gave, with the name of the account it read: undefined is not known in this run, and the newest profile's date is carried; `at: null` is a read whose result carried none.
  #loginEnds: { name: string; at: number | null } | undefined;
  #models: ProfileModel[] | undefined; // undefined: no session connected yet in this run (design 3.5)
  #folders: string[] | undefined; // undefined: no scan has read the root yet in this run (design 3.8)
  #root: string | undefined; // the root of the scan that gave `#folders`; the pair is replaced whole (bot setup design 3.6)
  #scanned = false; // the first scan told, its list or its failure, or the wait for it ended
  #scanWait: AbortController | undefined; // the wait for the first scan, once started
  #wrote = new Map<string, number>(); // by channel and epoch: when this run last wrote there, on the clock
  #scheduled = false; // a decision is waiting for the end of the tick (account() and models())
  #held: AbortController | undefined; // the wait for the end of the interval, while a write is held back
  #queuing = new Set<string>();
  // The store's last rejection: when, and whether the retry at the next tick it earns was made.
  #rejected: { at: number; retried: boolean } | undefined;
  #unqueued = false; // the outbox refused a profile's draft: none in this run
  #stopped = false; // stop() was called: no wait is held, nothing is decided
  #looked = false; // the line of 4.2, said at the run's first rest
  #twice = false; // the line of 3.2, said once

  constructor(options: ProfileOptions) {
    this.#o = options;
  }

  /** The account the agent reported, `null` when it does not say: known from now on in this run. */
  account(account: { name: string; plan: string | null } | null): void {
    this.#signedOut = false; // any read of the account first clears the mark; only `login` sets it
    this.#account = account && { name: account.name, plan: account.plan };
    this.#decideSoon();
  }

  /**
   * The end of the login of the account `name` as a usage read gave it: a date, `null` when the
   * result carried none, `undefined` when the read could not tell (what the writer knew stays).
   * A read that names no account is no news. The date is written on an account of that name alone,
   * whichever order the account and the read arrive in.
   */
  loginEnds(name: string | null, at: number | null | undefined): void {
    if (name === null || at === undefined) return;
    this.#loginEnds = { name, at };
    this.#decideSoon();
  }

  /**
   * The agent holds no valid login (its read said so, or a request failed to authenticate): the
   * account is written with `login: "signed-out"` until a read names one. Which account is
   * decided when the profile is, not here (`#signedOutAccount`).
   */
  login(_state: "signedOut"): void {
    this.#signedOut = true;
    this.#decideSoon();
  }

  /**
   * The models the agent listed when a session connected: known from now on in this run. A list
   * the codec leaves empty is not known: the carried one stays, and the bot never writes `[]`.
   */
  models(models: readonly ModelInfo[]): void {
    const listed = profileModels(models);
    if (listed.length === 0) return;
    this.#models = listed;
    this.#decideSoon();
  }

  /**
   * The folders the scan found, `null` when it could not read the root: the list is then unknown, as
   * before the scan, and the carried one stays. The first call, whichever it is, lets the run's
   * first decision go (design 3.8). `root` is the root the list was scanned under: both are replaced
   * or neither, so a list carried over a failed scan keeps the root it was listed under. A root the
   * codec refuses is left out and the list goes alone, as an older bot's does.
   */
  folders(folders: readonly string[] | null, root: string): void {
    this.#scanned = true;
    this.#scanWait?.abort();
    if (folders !== null) {
      this.#folders = profileFolders(folders);
      this.#root = readableRoot(root) ? root : undefined;
    }
    this.#decideSoon();
  }

  /**
   * A card request of the owner's (bot card design 3): merged over the card held, stored, and
   * written in the profile. What the bot holds now, without the picture's bytes, or `undefined` when
   * it could not be stored.
   */
  card(request: CardRequest): ProfileCard | undefined {
    const card = mergeCard(this.#heldCard(), request);
    try {
      this.#o.cards.save(card);
    } catch (error) {
      this.#o.log(`relay: the bot's card was not stored: ${(error as Error).message}`);
      return undefined;
    }
    this.#decideSoon();
    return profileCard(card);
  }

  /** The card the bot holds: the stored one, else its newest profile's; `undefined` for none. */
  #heldCard(): Card | undefined {
    return this.#o.cards.held ?? cardOf(this.#profiles.of(this.#o.self));
  }

  /** Nothing more is written: the wait for the interval's end is dropped, and none is held again. */
  stop(): void {
    this.#stopped = true;
    this.#held?.abort();
    this.#scanWait?.abort();
  }

  /** Told of each `Out` of the connection, after the outbox. */
  take(out: Out): void {
    if (out.do === "incarnation" && out.changed) {
      // The reading starts again from the start: two sequences have no one order.
      this.#profiles = new Profiles();
      this.#senders.clear();
      this.#own.clear();
    } else if (out.do === "message" && out.message.header.kind === KIND_PROFILE) {
      const { message, place, position } = out;
      const h = message.header;
      // Only the space's own: a spare is of the same class and is accepted as a message, so the filter is here (design 2.3).
      const space = this.#o.reading.space();
      if (!space || !bytesEqual(h.channel, space)) return;
      // The key `place` gives is its current epoch's: a profile of another epoch is not opened.
      if (!place.key || !bytesEqual(place.epoch, h.epoch)) return;
      const body = openMessage(this.#o.platform, place.key, message);
      if (!body.ok) return;
      this.#profiles.take(position, h, body.value.content);
      this.#senders.set(idKey(h.sender), h.sender);
      const read = readProfile(body.value.content);
      if (!bytesEqual(h.sender, this.#o.self) || !read.ok || h.blobs.length > 0) return;
      const key = toHex(h.channel);
      const own = this.#own.get(key) ?? [];
      own.push({
        epoch: idKey(h.epoch),
        run: idKey(h.run),
        position,
        name: toHex(h.name),
        profile: read.value,
      });
      this.#own.set(key, own);
    } else if (out.do === "rest") {
      this.#look();
      this.#decideAll();
    }
  }

  /**
   * One decision at the end of the tick for every change made in it: the connect tells the account
   * and the models back to back, and a decision made between them would queue the account alone and
   * hold the models a minute.
   */
  #decideSoon(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      this.#decideAll();
    });
  }

  #decideAll(): void {
    if (this.#stopped || !this.#o.reading.sendable) return;
    if (this.#o.scansFolders && !this.#scanned) {
      this.#awaitScan();
      return;
    }
    const space = this.#o.reading.space();
    if (space) void this.#decide(space);
  }

  /** Lets the first decision go without the scan once `PROFILE_SCAN_WAIT_MS` has passed (design 3.8). */
  #awaitScan(): void {
    if (this.#scanWait) return;
    const wait = new AbortController();
    this.#scanWait = wait;
    void (this.#o.clock ?? realClock).wait(PROFILE_SCAN_WAIT_MS, wait.signal).then((passed) => {
      if (!passed) return;
      this.#scanned = true;
      this.#decideAll();
    });
  }

  /**
   * The account a signed-out bot writes: this run's own, when it named one, else the newest that
   * any run of this bot named in the space (`#own`, never this run's account-less profile: a run
   * that started on the dead login wrote one, and the next run must still find the account
   * before it). None when the bot never named one.
   */
  #signedOutAccount(key: string): Profile["account"] {
    const named = this.#account ?? undefined;
    const carried =
      named ??
      (this.#own.get(key) ?? [])
        .filter((o) => o.profile.account !== undefined)
        .reduce<Own | undefined>((a, o) => (!a || o.position > a.position ? o : a), undefined)
        ?.profile.account;
    return carried && { name: carried.name, plan: carried.plan, login: "signed-out" };
  }

  /**
   * The date to write on the account `name`: the usage read's, when it read that account; while no
   * read gave one in this run, the newest profile's, when its account has that name. A date never
   * crosses to an account of another name, in a run or across a restart (`/login` as another account).
   */
  #loginEndsOf(name: string, newest: Profile["account"]): number | undefined {
    const read = this.#loginEnds;
    if (read === undefined) return newest?.name === name ? newest.loginEndsAt : undefined;
    return read.name === name ? (read.at ?? undefined) : undefined;
  }

  /** What the bot would write into the space, with the account, the models and the folders (3.5, 3.8, 4.3). */
  #wanted(key: string): Profile {
    const newest = this.#profiles.of(this.#o.self);
    const account = this.#signedOut
      ? this.#signedOutAccount(key)
      : this.#account === undefined
        ? newest?.account
        : this.#account;
    const models = this.#models === undefined ? newest?.models : this.#models;
    const scanned = this.#folders !== undefined;
    const folders = scanned ? this.#folders : newest?.folders;
    const root = scanned ? this.#root : newest?.root;
    // A carried list of models is never empty in what is written: `[]` is no list (design 3.5).
    // An empty list of folders is one: the root holds none (design 3.8).
    // A version or a build the codec refuses is left out: it never costs the bot its models, folders and panels.
    const { version, build, icon, ...rest } = this.#o.configured;
    const held = this.#heldCard();
    // The owner's picture is the profile's icon when the bot holds one, else the configured one.
    const picture = held?.picture ?? icon;
    const configured = {
      ...rest,
      ...(picture && { icon: picture }),
      card: held ? profileCard(held) : (true as const),
    };
    const marks = {
      ...(readableVersion(version) ? { version } : {}),
      ...(readableBuild(build) ? { build } : {}),
    };
    const named = {
      ...configured,
      panels: PROFILE_PANELS,
      // The bot reads a prompt's `start`: the app lets its owner choose a new thread's settings only for a bot that says so.
      start: true as const,
      ...marks,
      ...(models?.length ? { models } : {}),
      ...(folders ? { folders, ...(root === undefined ? {} : { root }) } : {}),
    };
    // The account is written bare and then dated: a date on the carried account is the newest
    // profile's, which only the rule of `#loginEndsOf` may bring.
    const bare = account && { ...account, loginEndsAt: undefined };
    const ends = account && this.#loginEndsOf(account.name, newest?.account);
    const full = bare
      ? { ...named, account: { ...bare, ...(ends === undefined ? {} : { loginEndsAt: ends }) } }
      : named;
    const undated = bare ? { ...named, account: bare } : named;
    // An account the codec refuses is left out, the name and the models still go; a date it
    // refuses goes alone, before the account does.
    for (const p of [full, undated, named]) {
      try {
        encodeProfile(p);
        return p;
      } catch {}
    }
    return { ...configured, ...marks };
  }

  async #decide(channel: Bytes): Promise<void> {
    const { reading, outbox, run, platform } = this.#o;
    const clock = this.#o.clock ?? realClock;
    const key = toHex(channel);
    const view = reading.channel(channel);
    const epoch = view?.epochs.at(-1);
    if (!view?.key || !epoch || this.#queuing.has(key)) return;
    if (outbox.profileDropped || this.#unqueued) return;
    const queued = this.#o.store.saved.outboxes.get(key) ?? [];
    if (queued.some((i) => i.kind === KIND_PROFILE)) return;
    const want = this.#wanted(key);
    const mine = (this.#own.get(key) ?? []).filter((o) => o.epoch === idKey(epoch.id));
    const newest = mine.reduce<Own | undefined>(
      (a, o) => (!a || o.position > a.position ? o : a),
      undefined,
    );
    // An account, a model list or a folder list not known yet is no difference (condition 2).
    const known = this.#account !== undefined;
    const listed = this.#models !== undefined;
    const scanned = this.#folders !== undefined;
    // No read gave the date in this run: it is carried, and one that differs is no difference either.
    const dated = this.#loginEnds !== undefined;
    const comparable = (p: Profile) =>
      encodeProfile({
        ...p,
        ...(known
          ? dated || !p.account
            ? {}
            : { account: { ...p.account, loginEndsAt: undefined } }
          : { account: undefined }),
        ...(listed ? {} : { models: undefined }),
        ...(scanned ? {} : { folders: undefined, root: undefined }),
      });
    const same = (p: Profile) => comparable(p) === comparable(want);
    if (newest && same(newest.profile)) return;
    // Condition 3 (design 3.9): what the run's own newest profile in this epoch says, never another
    // copy's, so that two copies cannot answer each other; and one write a minute.
    const ofRun = mine.filter((o) => o.run === idKey(run.id));
    const last = ofRun.reduce<Own | undefined>(
      (a, o) => (!a || o.position > a.position ? o : a),
      undefined,
    );
    if (last && same(last.profile)) return;
    const slot = `${key}/${idKey(epoch.id)}`;
    const wrote = this.#wrote.get(slot);
    // A card or a picture that differs from the newest profile's does not wait the minute: the owner just set it.
    const shows = (p: Profile) => encodeProfile({ name: "bot", icon: p.icon, card: p.card });
    const recarded = newest !== undefined && shows(newest.profile) !== shows(want);
    if (!recarded && wrote !== undefined && clock.now() - wrote < PROFILE_INTERVAL_MS) {
      this.#hold(wrote + PROFILE_INTERVAL_MS - clock.now());
      return;
    }
    // A store that keeps rejecting is asked again once at the next tick, then once a minute.
    const rejected = this.#rejected;
    if (rejected?.retried && clock.now() - rejected.at < PROFILE_INTERVAL_MS) {
      this.#hold(rejected.at + PROFILE_INTERVAL_MS - clock.now());
      return;
    }
    const name = platform.random(16);
    this.#queuing.add(key);
    try {
      const draft = { kind: KIND_PROFILE, name, content: encodeProfile(want) };
      if (await outbox.queue(channel, draft)) this.#wrote.set(slot, clock.now());
      else this.#unqueued = true;
      this.#rejected = undefined;
    } catch (error) {
      // A rejection means the store applied nothing (a failed write held in memory resolves true):
      // `#unqueued` and the minute's count stay as they were, so the next tick queues the profile
      // again, once; after that the rejection's own minute holds it, and the line is told once
      // for it. Never a rejection nobody handles.
      this.#rejected = { at: clock.now(), retried: rejected !== undefined };
      if (rejected === undefined || rejected.retried) {
        this.#o.log(
          `relay: the store did not write the bot's profile: ${(error as Error).message}`,
        );
      }
    } finally {
      this.#queuing.delete(key);
    }
  }

  /** Decides again when the interval ends, with what the bot would write then. */
  #hold(ms: number): void {
    if (this.#stopped || this.#held) return;
    const held = new AbortController();
    this.#held = held;
    void (this.#o.clock ?? realClock).wait(ms, held.signal).then((passed) => {
      this.#held = undefined;
      if (passed) this.#decideAll();
    });
  }

  /** At rest: a second process with this bot's key (3.2); at the run's first, another bot of the same name (4.2). */
  #look(): void {
    const { log, platform, reading, self, run, configured } = this.#o;
    for (const own of this.#twice ? [] : this.#own.values()) {
      // A profile of another run placed after one of this run's: the key runs twice.
      const first = Math.min(...own.filter((o) => o.run === idKey(run.id)).map((o) => o.position));
      if (own.some((o) => o.run !== idKey(run.id) && o.position > first)) {
        log("relay: another process is writing as this bot");
        this.#twice = true;
        break;
      }
    }
    if (this.#looked) return;
    this.#looked = true;
    for (const [id, d] of activeDevices(platform, reading.devices)) {
      const sender = this.#senders.get(id);
      if (d.kind !== "bot" || !sender || bytesEqual(sender, self)) continue;
      if (this.#profiles.of(sender)?.name === configured.name)
        log(`relay: another bot of this owner is also named ${configured.name}`);
    }
  }
}
