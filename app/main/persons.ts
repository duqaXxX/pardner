/**
 * The persons of one app (persons design, P1 and P2): a main half each, over a folder of its own with its link, and one of them
 * in use, which is the one on screen. The first person is the data folder itself, under the name `1`; every other is a numbered
 * folder under `persons/`. The list is those folders and the names `person.json` holds, so that a `persons/` that cannot be listed
 * takes no one out. Nothing here deletes a file, and no phase takes a person out of the list.
 */
import { serial } from "../../src/serial.ts";
import { type AppUpdate, holds } from "../host-interface.ts";
import type { Disk } from "../link/host.ts";
import { join, KEYS_FOLDER, PAIRING_FOLDER } from "../link/path.ts";
import { fromJson, list, object, only, type Shape } from "../shape.ts";
import { utf8Encode } from "../utf8.ts";
import type { LinkClient } from "./link-client.ts";
import type { Router } from "./router.ts";

/** The first person's name, whose folder is the data folder. */
export const FIRST = "1";

/** A person's name inside the app: a number that counts from 1 and that JavaScript holds exactly. */
const NAME = /^[1-9]\d{0,8}$/;
/** Whether `v` is a person's name, as their folder has it. */
export const isPersonName = (v: unknown): v is string => typeof v === "string" && NAME.test(v);
const name: Shape<string> = { is: isPersonName };

/** `person.json`: who is in use, every person, and those whose removal is not finished. */
const personFile = object({
  version: only(1),
  current: name,
  persons: list(name, Number.MAX_SAFE_INTEGER),
  removing: list(name, Number.MAX_SAFE_INTEGER),
});

/** What the set asks of a person's half. */
export interface PersonHalf {
  /** For the phase it last told: at `sheet` a switch is refused. */
  router: Pick<Router, "latest">;
  /** Resolves at the first phase the person's link tells that says something. */
  phased: Promise<void>;
  /** Forks the person's link; the set calls it once. */
  fork(): Pick<LinkClient, "networkUp" | "stop">;
  /** The app's own update, for the person's Settings; none where the app does not update itself. */
  appUpdate?(state: AppUpdate): void;
}

/** The set of persons over the folders of `data`: who is listed, who is in use, their links, a switch, an add and the quit. */
export function createPersons<H extends PersonHalf>(deps: {
  disk: Pick<Disk, "list" | "read" | "writeAtomic">;
  /** The app's data folder, which is the first person's. */
  data: string;
  /** A person's half over their `folder`, with no link yet. `inUse` says whether they are the person in use. */
  half(name: string, folder: string, inUse: () => boolean): H;
  /**
   * Puts `to` on screen in place of `from`. It makes ready what it needs, then calls `take` once, which makes `to` the person
   * in use and answers true; false means that no switch may be made any more (a quit, a recovery key to write down), and the
   * swap drops what it made ready. What it then opens is `to`'s. It resolves once `to` is on screen, and only then is `to`
   * written; a swap that rejects writes nothing, and one that rejects after `take` leaves `to` in use. With no swap, the set
   * takes at once.
   */
  swap?(from: H, to: H, take: () => boolean): Promise<void>;
  /** Every link starts at once: where each has a process of its own (the Mac). Else the person in use starts alone first. */
  together?: boolean;
}) {
  const { disk, data } = deps;
  const others = join(data, "persons");
  const file = join(data, "person.json");

  /** The numbered folders; undefined when `persons/` is there and cannot be listed. */
  const numbered = (): string[] | undefined => {
    const listed = disk.list(others);
    if (listed.is === "failed") return undefined;
    return listed.is === "ok" ? listed.names.filter((one) => one !== FIRST && name.is(one)) : [];
  };
  /** A file that is missing or cannot be read says no one and no removal. */
  const stored = (): { current?: string; persons: string[]; removing: string[] } => {
    const read = disk.read(file);
    const held = read.is === "ok" ? fromJson(read.bytes, personFile) : undefined;
    return held ?? { persons: [], removing: [] };
  };

  const { current: last, persons: kept, removing } = stored();
  const numbers = [
    ...new Set([...(numbered() ?? []), ...kept.filter((one) => one !== FIRST)]),
  ].sort((a, b) => Number(a) - Number(b));
  const own = disk.list(data);
  // The data folder is a person once it holds a person's stores, while it is the only one, or once the file has named it. A
  // listing that fails says nothing of what it holds, and takes no one out of the list.
  const first =
    numbers.length === 0 ||
    kept.includes(FIRST) ||
    own.is === "failed" ||
    (own.is === "ok" && own.names.some((one) => one === KEYS_FOLDER || one === PAIRING_FOLDER));

  const halves = new Map<string, H>();
  const links = new Map<string, ReturnType<PersonHalf["fork"]>>();
  const inTurn = serial();
  let current = "";
  let asked = 0;
  let stopped = false;
  let quitting = false;
  let update: AppUpdate | undefined;

  /** One past the highest number taken: by a folder, by a person not yet in one, or by one being removed. */
  const next = (listed: string[]): string =>
    String(Math.max(1, ...[...listed, ...halves.keys(), ...removing].map(Number)) + 1);
  const make = (person: string): H => {
    const half = deps.half(
      person,
      person === FIRST ? data : join(others, person),
      () => current === person,
    );
    halves.set(person, half);
    if (update) half.appUpdate?.(update);
    return half;
  };
  const inUse = (): H => halves.get(current) as H;
  const fork = (person: string): void => {
    if (stopped || links.has(person)) return;
    links.set(person, (halves.get(person) as H).fork());
  };

  // A name being removed gets no half: it is never forked nor switched to. A removal needs a second person, so a file that
  // leaves no one was not written by the app, and a new person is made in place of starting one that is being removed.
  const names = [...(first ? [FIRST] : []), ...numbers].filter((one) => !removing.includes(one));
  if (names.length === 0) names.push(next(numbers));
  current = last !== undefined && names.includes(last) ? last : (names[0] as string);
  for (const person of names) make(person);

  /** Called in the queue's turn, and only with two persons or more: one person's app has no such file. */
  const write = (): void => {
    const value = { version: 1, current, persons: [...halves.keys()], removing };
    disk.writeAtomic(file, utf8Encode(JSON.stringify(value)), { durable: false });
  };

  // At `sheet` a recovery key is on screen to be written down, and the window holds it.
  const held = (): boolean => holds(inUse().router.latest("link:phase")) === "sheet";

  async function change(person: string): Promise<void> {
    const to = halves.get(person);
    if (stopped || to === undefined || person === current || held()) return;
    fork(person);
    const take = (): boolean => {
      // Asked again: a quit or a recovery key may have come while the swap made ready.
      if (stopped || quitting || held()) return false;
      current = person;
      return true;
    };
    if (deps.swap) await deps.swap(inUse(), to, take);
    else take();
    if (current !== person) return;
    // Only now: a crash halfway returns to the person before. A write that fails does the same at the next start.
    write();
  }

  return {
    /** The person in use. */
    current: inUse,
    /** Every person, the one in use included. */
    all: (): IterableIterator<H> => halves.values(),
    /** The person of this name, if they are one of the app's. */
    get: (person: string): H | undefined => halves.get(person),
    /** How many persons there are. */
    size: (): number => halves.size,
    /** Whether the person in use stays: a recovery key is on their screen to be written down. */
    held,
    /** The app was asked to quit: no switch takes from here. */
    quitting(): void {
      quitting = true;
    },
    /**
     * Forks the links, once the app can hear them: the person in use first. The others start at once where `together`, else
     * after that one's first phase, so that the first screen waits for one link. A person the file does not name is kept in it.
     */
    start(): void {
      if (halves.size > 1 && [...halves.keys()].some((one) => !kept.includes(one)))
        void inTurn(async () => write());
      fork(current);
      const rest = () => {
        for (const person of halves.keys()) fork(person);
      };
      if (deps.together) rest();
      else void inUse().phased.then(rest);
    },
    /** Puts `person` on screen. Of the switches asked while one is made, only the last is made. */
    switchTo(person: string): Promise<void> {
      const turn = ++asked;
      return inTurn(async () => {
        if (turn === asked) await change(person);
      });
    },
    /**
     * Makes the next person and switches to them, in one turn. One whose swap fails or does not take stays in the list with
     * their link running: a row to switch to again. Makes none while `persons/` cannot be listed, since a number could be
     * taken twice.
     */
    add(): Promise<void> {
      return inTurn(async () => {
        const listed = numbered();
        if (stopped || held() || listed === undefined) return;
        const person = next(listed);
        make(person);
        // Before the switch: their row stays also when it fails, and their folder is made by the link alone.
        write();
        await change(person);
      });
    },
    /** The app's own update, told to every person and to each made later. */
    appUpdate(state: AppUpdate): void {
      update = state;
      for (const half of halves.values()) half.appUpdate?.(state);
    },
    /** The machine woke, or the app came back: every link dials at once. */
    networkUp(): void {
      for (const link of links.values()) link.networkUp();
    },
    /** Stops every link together, each with its own patience; resolves once all have ended. No link starts after it. */
    async stop(): Promise<void> {
      stopped = true;
      await Promise.all([...links.values()].map((link) => link.stop()));
    },
  };
}
