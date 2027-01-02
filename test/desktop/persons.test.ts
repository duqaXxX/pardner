/**
 * The set of persons of an app (persons design, P1 and P2) over a disk in memory and halves that record what they are asked: the
 * list read from the folders, who is in use, the order the links start in, a switch and an add, the quit.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppUpdate, Phase } from "../../app/host-interface.ts";
import { createPersons, type PersonHalf } from "../../app/main/persons.ts";
import type { Router } from "../../app/main/router.ts";
import { MemoryDisk } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";

const STATE = "/data/person.json";
const bytes = (text: string) => new TextEncoder().encode(text);

interface Fake extends PersonHalf {
  name: string;
  folder: string;
  inUse(): boolean;
  phase: Phase | undefined;
  /** The link tells its first phase. */
  tell(): void;
  stopped(): void;
}

/** How the rig's set is made: what its swap waits for and meets, and what its disk cannot list. */
interface Options {
  /** Keeps each swap before it takes and again before it resolves, each until `step` is called. */
  held?: boolean;
  /** Run in each swap just before it takes. */
  preparing?(): void;
  /** Run in each swap once it has taken. */
  taken?(): void;
  /** The set is given no swap. */
  bare?: boolean;
  /** Every link starts at once, as on the Mac. */
  together?: boolean;
  unlisted?: string[];
  /** Each half can leave (the iPhone's): this is run as it does, and what it answers is waited for. */
  leaving?(name: string): Promise<void> | undefined;
  /** A removal's steps wait for what these answer, and fail where it rejects. */
  ending?(name: string): Promise<void> | undefined;
  unnotifying?(name: string): Promise<void> | undefined;
  forgetting?(): Promise<void> | undefined;
  /** The disk as it is found, in place of the files named. */
  seed?: Map<string, Uint8Array>;
  /** A locked phone from the start. */
  locked?: boolean;
  /** The push folder of the app group, which the iPhone alone has. */
  pushFolder?: string;
}

/** A data folder that holds `files`, and the set over it. */
function rig(files: string[] = [], state?: unknown, options: Options = {}) {
  const disk = new MemoryDisk();
  for (const file of files) disk.files.set(`/data/${file}`, new Uint8Array());
  if (state !== undefined)
    disk.files.set(STATE, bytes(typeof state === "string" ? state : JSON.stringify(state)));
  for (const [path, held] of options.seed ?? []) disk.files.set(path, held);
  for (const folder of options.unlisted ?? []) disk.unreadable.add(folder);
  disk.locked = options.locked ?? false;
  const did: string[] = [];
  /** Who was in use at each word that the list, the person in use or a removal changed. */
  const changes: string[] = [];
  const made = new Map<string, Fake>();
  const shows: (() => void)[] = [];
  const failing = { swap: false, shown: false };
  const gate = () =>
    options.held ? new Promise<void>((resolve) => shows.push(resolve)) : Promise.resolve();
  const swap = async (from: Fake, to: Fake, take: () => boolean) => {
    did.push(`swap ${from.name} ${to.name}`);
    if (failing.swap) throw new Error("the window did not load");
    await gate();
    options.preparing?.();
    if (!take()) return void did.push(`dropped ${to.name}`);
    options.taken?.();
    await gate();
    if (failing.shown) throw new Error("the window did not show");
  };
  /** Lets the oldest swap held go one step on. */
  const step = async () => {
    await tick();
    const next = shows.shift();
    assert.ok(next, "no swap waits");
    next();
    await tick();
  };
  const persons = createPersons<Fake>({
    disk,
    data: "/data",
    forgetFirst: async () => {
      did.push("forget first");
      await options.forgetting?.();
    },
    unnotify: async (name) => {
      did.push(`unnotify ${name}`);
      await options.unnotifying?.(name);
    },
    changed: () => void changes.push(persons.current().name),
    late: (one) => void did.push(`late ${one.name}`),
    half(name, folder, inUse) {
      let tell = () => {};
      let stopped = () => {};
      const phased = new Promise<void>((resolve) => {
        tell = resolve;
      });
      const half: Fake = {
        name,
        folder,
        inUse,
        phase: undefined,
        router: { latest: (() => half.phase) as Router["latest"] },
        phased,
        tell: () => tell(),
        stopped: () => stopped(),
        fork() {
          did.push(`fork ${name}`);
          return {
            networkUp: () => void did.push(`network-up ${name}`),
            stop: () => {
              did.push(`stop ${name}`);
              return new Promise<void>((resolve) => {
                stopped = resolve;
              });
            },
          };
        },
        appUpdate: (update) => void did.push(`update ${name} ${update.done}`),
        end: async () => {
          did.push(`end ${name}`);
          await options.ending?.(name);
        },
        ...(options.leaving && {
          leave: async () => {
            did.push(`leave ${name}`);
            await options.leaving?.(name);
            return () => void did.push(`stay ${name}`);
          },
        }),
      };
      made.set(name, half);
      return half;
    },
    ...(!options.bare && { swap }),
    ...(options.together && { together: true }),
    ...(options.pushFolder !== undefined && { pushFolder: options.pushFolder }),
  });
  const half = (name: string) => {
    const found = made.get(name);
    assert.ok(found, `no half of ${name}`);
    return found;
  };
  return {
    disk,
    did,
    changes,
    made,
    persons,
    half,
    failing,
    names: () => [...persons.all()].map((one) => one.name),
    current: () => persons.current().name,
    written: (): unknown => disk.json(STATE),
    step,
    /** The oldest swap held takes and its new window is on screen. */
    async show() {
      await step();
      await step();
    },
  };
}

const TWO = ["keys/a", "persons/2/keys/a"];
/** `person.json` as the set writes it. */
const file = (current: string, persons: string[], removing: string[] = []) => ({
  version: 1,
  current,
  persons,
  removing,
});

test("a data folder with no other person is the first person, also before anything is in it", () => {
  for (const files of [[], ["keys/a"], ["prefs.json"]]) {
    const r = rig(files);
    assert.deepEqual(r.names(), ["1"], String(files));
    assert.equal(r.current(), "1");
    assert.equal(r.half("1").folder, "/data", "the first person's files stay where they were");
    assert.equal(r.written(), undefined, "nothing is written at the start");
  }
});

test("the folders are the list, by number, and what is no person's number is passed over", () => {
  const others = ["10", "2", ".DS_Store", "x", "0", "02", "1", "3.bak", "1234567890"];
  const r = rig(["keys/a", ...others.map((name) => `persons/${name}/prefs.json`)]);
  assert.deepEqual(r.names(), ["1", "2", "10"]);
  assert.equal(r.half("10").folder, "/data/persons/10");
});

test("the first is a person when it holds keys or a pairing, or when there is no other", () => {
  assert.deepEqual(rig(["persons/2/keys/a"]).names(), ["2"]);
  assert.deepEqual(rig(["prefs.json", "persons/2/keys/a"]).names(), ["2"]);
  assert.deepEqual(rig(["keys/a", "persons/2/keys/a"]).names(), ["1", "2"]);
  assert.deepEqual(rig(["pairing/cards.json", "persons/2/keys/a"]).names(), ["1", "2"]);
});

test("person.json names who is in use; missing, unreadable or naming no one listed, it is the first", () => {
  const stored = file("2", ["1", "2"]);
  const r = rig(TWO, stored);
  assert.equal(r.current(), "2");
  assert.equal(r.half("2").inUse(), true);
  assert.equal(r.half("1").inUse(), false);
  for (const state of [
    undefined,
    "not json",
    "null",
    { ...stored, version: 2 },
    { ...stored, current: 2 },
    { version: 1, current: "2" },
    { version: 1, current: "2", removing: [] },
    { ...stored, persons: ["x"] },
    { ...stored, removing: ["../x"] },
    { ...stored, current: "7" },
  ])
    assert.equal(rig(TWO, state).current(), "1", JSON.stringify(state));
  const disk = new MemoryDisk();
  for (const file of TWO) disk.files.set(`/data/${file}`, new Uint8Array());
  disk.files.set(STATE, bytes(JSON.stringify(stored)));
  disk.locked = true;
  const persons = createPersons<PersonHalf & { name: string }>({
    disk,
    data: "/data",
    forgetFirst: async () => {},
    half: (name) => ({
      name,
      end: async () => {},
      router: { latest: () => undefined },
      phased: new Promise<void>(() => {}),
      fork: () => ({ networkUp: () => {}, stop: async () => {} }),
    }),
  });
  assert.equal(persons.current().name, "1", "a locked phone");
});

test("a name in removing is made no half, never switched to, and no new person takes it", async () => {
  const r = rig(
    ["keys/a", "persons/2/keys/a", "persons/3/keys/a"],
    file("3", ["1", "2", "3"], ["3", "5"]),
  );
  // Their removal cannot be finished, so that the names stay.
  for (const folder of ["3", "5"]) r.disk.stuck.add(`/data/persons/${folder}/keys`);
  r.persons.start();
  r.half("1").tell();
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.deepEqual(r.names(), ["1", "2"]);
  assert.equal(r.current(), "1");
  await r.persons.switchTo("3");
  assert.equal(r.current(), "1");
  assert.deepEqual(r.did, ["unnotify 3", "unnotify 5", "fork 1", "fork 2"]);
  await r.persons.add();
  assert.equal(r.current(), "6");
  assert.deepEqual(r.written(), file("6", ["1", "2", "6"], ["3", "5"]));
});

test("with every name being removed, the app has a new person and starts none of those", () => {
  const r = rig(["persons/2/keys/a"], file("2", ["2"], ["2"]));
  assert.deepEqual(r.names(), ["3"]);
});

test("the person in use starts first, and the others once it has told its first phase", async () => {
  const r = rig(["keys/a", "persons/2/keys/a", "persons/3/keys/a"], file("2", ["1", "2", "3"]));
  assert.deepEqual(r.did, [], "nothing starts before the app asks");
  r.persons.start();
  await tick();
  assert.deepEqual(r.did, ["fork 2"]);
  r.half("1").tell();
  await tick();
  assert.deepEqual(r.did, ["fork 2"], "another person's phase is not waited for");
  r.half("2").tell();
  await tick();
  assert.deepEqual(r.did, ["fork 2", "fork 1", "fork 3"]);
});

test("with every link to start together, the person in use is still asked first, and no phase is waited for", () => {
  const r = rig(["keys/a", "persons/2/keys/a", "persons/3/keys/a"], file("2", ["1", "2", "3"]), {
    together: true,
  });
  assert.deepEqual(r.did, []);
  r.persons.start();
  assert.deepEqual(r.did, ["fork 2", "fork 1", "fork 3"]);
});

test("a name the file holds stays listed when no folder of theirs can be listed", () => {
  const unlisted = rig(TWO, file("2", ["1", "2"]), { unlisted: ["/data/persons"] });
  assert.deepEqual(unlisted.names(), ["1", "2"]);
  assert.equal(unlisted.current(), "2", "their link says what is wrong with the folder");
  // A folder that is not there yet, of a person added and never set up.
  assert.deepEqual(rig(["keys/a"], file("1", ["1", "3"])).names(), ["1", "3"]);
  // The first, whose folders hold nothing that names them, beside another.
  assert.deepEqual(rig(["persons/2/keys/a"], file("2", ["1", "2"])).names(), ["1", "2"]);
});

test("the names are written at a start that finds a folder the file does not name, and then they keep it", async () => {
  for (const state of [undefined, file("2", ["1"])]) {
    const r = rig(TWO, state);
    assert.deepEqual(r.written(), state, "not before the app asks");
    r.persons.start();
    await tick();
    assert.deepEqual(r.written(), file(state?.current ?? "1", ["1", "2"]));
  }
  const named = rig(TWO, file("2", ["1", "2"]));
  named.disk.files.set(STATE, bytes(`${JSON.stringify(file("2", ["1", "2"]))} `));
  const before = named.disk.files.get(STATE);
  named.persons.start();
  await tick();
  assert.equal(named.disk.files.get(STATE), before, "every folder is named: no write");
  const alone = rig(["keys/a"]);
  alone.persons.start();
  await tick();
  assert.equal(alone.written(), undefined, "with one person the file is never written");
});

test("a switch starts the link that has not, takes the person when the swap says, and writes them once it has resolved", async () => {
  const r = rig(TWO, file("1", ["1", "2"]), { held: true });
  r.persons.start();
  const switched = r.persons.switchTo("2");
  await tick();
  assert.deepEqual(r.did, ["fork 1", "fork 2", "swap 1 2"]);
  assert.equal(r.current(), "1", "the swap is still making ready");
  assert.deepEqual(r.written(), file("1", ["1", "2"]));
  await r.step();
  assert.equal(r.current(), "2");
  assert.equal(r.half("2").inUse(), true);
  assert.deepEqual(r.written(), file("1", ["1", "2"]), "not before the new person is on screen");
  await r.step();
  await switched;
  assert.deepEqual(r.written(), file("2", ["1", "2"]));
  r.half("1").tell();
  await tick();
  assert.deepEqual(r.did, ["fork 1", "fork 2", "swap 1 2"], "no link starts twice");
});

test("what a swap opens once it has taken is the new person's: a view of the phone asks who is in use", async () => {
  let tied = "";
  const r = rig(TWO, undefined, {
    taken: () => {
      tied = r.current();
    },
  });
  await r.persons.switchTo("2");
  assert.equal(tied, "2");
});

test("a recovery key that comes on screen while the swap makes ready keeps its person in use", async () => {
  for (const ask of ["switch", "add"] as const) {
    const r = rig(TWO, undefined, {
      preparing: () => {
        r.half("1").phase = { is: "sheet", context: "setup" };
      },
    });
    await (ask === "add" ? r.persons.add() : r.persons.switchTo("2"));
    assert.equal(r.current(), "1", ask);
    assert.deepEqual(r.written(), ask === "add" ? file("1", ["1", "2", "3"]) : undefined, ask);
    const to = ask === "add" ? "3" : "2";
    assert.deepEqual(r.did, [`fork ${to}`, `swap 1 ${to}`, `dropped ${to}`], ask);
  }
});

test("a quit while the swap makes ready takes no one", async () => {
  const r = rig(TWO, undefined, { held: true });
  const switched = r.persons.switchTo("2");
  await tick();
  const stopping = r.persons.stop();
  r.half("2").stopped();
  await stopping;
  await r.step();
  await switched;
  assert.equal(r.current(), "1");
  assert.equal(r.written(), undefined);
  assert.deepEqual(r.did, ["fork 2", "swap 1 2", "stop 2", "dropped 2"]);
});

test("a quit that was asked takes no one, before anything stops", async () => {
  const r = rig(TWO, undefined, { held: true });
  const switched = r.persons.switchTo("2");
  await tick();
  r.persons.quitting();
  await r.step();
  await switched;
  assert.equal(r.current(), "1");
  assert.equal(r.written(), undefined);
  assert.deepEqual(r.did, ["fork 2", "swap 1 2", "dropped 2"]);
});

test("with no swap, a switch takes the person at once and writes them", async () => {
  const r = rig(TWO, undefined, { bare: true });
  await r.persons.switchTo("2");
  assert.equal(r.current(), "2");
  assert.deepEqual(r.written(), file("2", ["1", "2"]));
  r.half("2").phase = { is: "sheet", context: "setup" };
  await r.persons.switchTo("1");
  assert.equal(r.current(), "2");
});

test("of the switches asked while one is made, only the last is made", async () => {
  const r = rig(["keys/a", "persons/2/keys/a", "persons/3/keys/a"], undefined, { held: true });
  r.persons.start();
  const first = r.persons.switchTo("2");
  await tick();
  const skipped = r.persons.switchTo("1");
  const last = r.persons.switchTo("3");
  await r.show();
  await r.show();
  await Promise.all([first, skipped, last]);
  assert.deepEqual(
    r.did.filter((one) => one.startsWith("swap")),
    ["swap 1 2", "swap 2 3"],
  );
  assert.equal(r.current(), "3");
});

test("a switch to the one in use, or to no one, does nothing", async () => {
  const r = rig(TWO);
  await r.persons.switchTo("1");
  await r.persons.switchTo("9");
  assert.deepEqual(r.did, []);
  assert.equal(r.written(), undefined);
});

test("a switch that did not put the person on screen changes no one, and the next is made", async () => {
  const r = rig(TWO);
  r.failing.swap = true;
  await assert.rejects(r.persons.switchTo("2"), /did not load/);
  assert.equal(r.current(), "1");
  assert.equal(r.written(), undefined);
  r.failing.swap = false;
  await r.persons.switchTo("2");
  assert.equal(r.current(), "2");
});

test("a swap that rejects once it has taken writes nothing, and leaves that person in use", async () => {
  const r = rig(TWO);
  r.failing.shown = true;
  await assert.rejects(r.persons.switchTo("2"), /did not show/);
  assert.equal(r.current(), "2");
  assert.equal(r.written(), undefined, "the next start returns to the one before");
});

test("a person added whose swap fails stays in the list with their link running, and can be switched to", async () => {
  const r = rig(["keys/a"]);
  r.persons.start();
  r.failing.swap = true;
  await assert.rejects(r.persons.add(), /did not load/);
  assert.deepEqual(r.names(), ["1", "2"]);
  assert.equal(r.current(), "1");
  assert.deepEqual(r.written(), file("1", ["1", "2"]), "their row stays at the next start too");
  assert.deepEqual(r.did, ["fork 1", "fork 2", "swap 1 2"], "their link is not stopped");
  r.failing.swap = false;
  await r.persons.switchTo("2");
  assert.equal(r.current(), "2");
  assert.deepEqual(r.did.slice(3), ["swap 1 2"], "no second link");
});

test("a data folder that cannot be listed takes the first person out of no list", async () => {
  const r = rig(TWO, undefined, { unlisted: ["/data"] });
  assert.deepEqual(r.names(), ["1", "2"]);
  assert.equal(r.current(), "1");
});

test("no person is added while persons/ cannot be listed, so that no number is taken twice", async () => {
  const r = rig(TWO, undefined, { unlisted: ["/data/persons"] });
  assert.deepEqual(r.names(), ["1"], "the others cannot be named");
  await r.persons.add();
  assert.deepEqual(r.names(), ["1"]);
  assert.deepEqual(r.did, []);
  assert.equal(r.written(), undefined);
  r.disk.unreadable.clear();
  await r.persons.add();
  assert.equal(r.current(), "3", "2 is another's folder");
});

test("a recovery key to write down refuses a switch and an add; every other phase allows them", async () => {
  const r = rig(TWO);
  r.half("1").phase = { is: "sheet", context: "setup" };
  await r.persons.switchTo("2");
  await r.persons.add();
  assert.equal(r.current(), "1");
  assert.deepEqual(r.names(), ["1", "2"]);
  assert.deepEqual(r.did, []);
  r.half("1").phase = { is: "unpaired" };
  await r.persons.switchTo("2");
  assert.equal(r.current(), "2");
  // A recovery key being typed holds the window too, and refuses no switch.
  r.half("2").phase = { is: "recovering", step: { is: "type-key" } };
  await r.persons.switchTo("1");
  assert.equal(r.current(), "1");
});

test("add makes the next person after the highest number and switches to them", async () => {
  const r = rig(["keys/a", "persons/4/prefs.json"]);
  await r.persons.add();
  assert.equal(r.current(), "5");
  assert.equal(r.half("5").folder, "/data/persons/5");
  assert.deepEqual(r.did, ["fork 5", "swap 1 5"]);
  assert.deepEqual(r.written(), file("5", ["1", "4", "5"]));
  // No folder of 5 is there yet: the one in memory counts.
  await r.persons.add();
  assert.equal(r.current(), "6");
  assert.deepEqual(r.names(), ["1", "4", "5", "6"]);
});

test("a return is told to every link that runs, and the quit stops them together and waits for all", async () => {
  const r = rig(TWO);
  r.persons.start();
  r.persons.networkUp();
  assert.deepEqual(r.did, ["fork 1", "network-up 1"]);
  r.half("1").tell();
  await tick();
  r.persons.networkUp();
  assert.deepEqual(r.did.slice(2), ["fork 2", "network-up 1", "network-up 2"]);
  let over = false;
  const stopping = r.persons.stop().then(() => {
    over = true;
  });
  assert.deepEqual(r.did.slice(-2), ["stop 1", "stop 2"], "both are asked at once");
  r.half("1").stopped();
  await tick();
  assert.equal(over, false, "one has not ended");
  r.half("2").stopped();
  await stopping;
});

test("a quit before the first phase starts no link after it, and no switch or add is made then", async () => {
  const r = rig(TWO);
  r.persons.start();
  const stopping = r.persons.stop();
  r.half("1").tell();
  r.half("1").stopped();
  await stopping;
  await r.persons.switchTo("2");
  await r.persons.add();
  assert.deepEqual(r.did, ["fork 1", "stop 1"]);
  assert.deepEqual(r.names(), ["1", "2"]);
});

test("the app's own update is told to every person, and to one added after it", async () => {
  const r = rig(TWO);
  const update: AppUpdate = { keys: [], working: false, done: "9.9.9" };
  r.persons.appUpdate(update);
  assert.deepEqual(r.did, ["update 1 9.9.9", "update 2 9.9.9"]);
  await r.persons.add();
  assert.ok(r.did.includes("update 3 9.9.9"), String(r.did));
});

test("the menu's list has every person by number, those being removed too, and is told of each change", async () => {
  const r = rig(
    ["keys/a", "persons/2/keys/a", "persons/3/keys/a"],
    file("1", ["1", "2", "3"], ["2"]),
  );
  assert.deepEqual(r.persons.list(), [
    { person: "1", folder: "/data", current: true, removing: false },
    { person: "2", folder: "/data/persons/2", current: false, removing: true },
    { person: "3", folder: "/data/persons/3", current: false, removing: false },
  ]);
  assert.deepEqual(r.changes, []);
  await r.persons.switchTo("3");
  assert.deepEqual(r.changes, ["3"]);
  assert.equal(await r.persons.add(), true);
  // Once the row is there, and again once they are on screen.
  assert.deepEqual(r.changes, ["3", "3", "4"]);
});

test("add answers that it made no one", async () => {
  const r = rig(["keys/a"], undefined, { unlisted: ["/data/persons"] });
  assert.equal(await r.persons.add(), false);
  assert.deepEqual(r.changes, []);
});

test("a switch another one takes the place of resolves once that one has been made", async () => {
  const r = rig([...TWO, "persons/3/keys/a"], file("1", ["1", "2", "3"]), { held: true });
  const settled: string[] = [];
  const first = r.persons.switchTo("2").then(() => settled.push("to 2"));
  await tick();
  const second = r.persons.switchTo("3").then(() => settled.push(`first to 3: ${r.current()}`));
  const third = r.persons.switchTo("3").then(() => settled.push(`second to 3: ${r.current()}`));
  await r.show();
  await tick();
  assert.deepEqual(settled, ["to 2"], "the one queued and passed over waits for the last");
  await r.show();
  await Promise.all([first, second, third]);
  assert.deepEqual(settled.sort(), ["first to 3: 3", "second to 3: 3", "to 2"]);
});

// Removing a person (persons design, P8).

const UUID = "0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f";
/** What the app and the link keep of a person in their folder, and what a write that never ended leaves beside it. */
const OF_PERSON = [
  "keys/a.sign",
  "keys/.tmp-ab",
  "pairing/pairing.json",
  "pairing/avatars/ab",
  "link/link.json",
  "copy/key",
  "copy/key.tmp",
  "copy/state",
  `copy/${"ab".repeat(32)}`,
  "drafts.json",
  "drafts.json.tmp",
  "windows.json",
  "windows.json.tmp",
  `windows.json.${UUID}.tmp`,
  "who.json",
  "who.json.tmp",
  "prefs.json.tmp",
];
/** What no removal touches: the common settings, the app's update, and the other persons. */
const OF_NO_ONE = ["updates/result", "updates/ab/Pardner.zip", "Local State"];
const ofPerson = (folder: string) => OF_PERSON.map((one) => `${folder}${one}`);
const files = (r: { disk: MemoryDisk }) =>
  [...r.disk.files.keys()]
    .filter((path) => path !== STATE)
    .map((path) => path.slice("/data/".length))
    .sort();
const THREE = [
  "prefs.json",
  ...OF_NO_ONE,
  ...ofPerson(""),
  ...ofPerson("persons/2/"),
  "persons/2/prefs.json",
  ...ofPerson("persons/3/"),
  "persons/3/prefs.json",
];
const without = (list: string[], gone: string[]) =>
  list.filter((one) => !gone.includes(one)).sort();
const OF_SECOND = [...ofPerson("persons/2/"), "persons/2/prefs.json"];
/** The first person's own: their folders and files, but not the common settings, whose file stays. */
const OF_FIRST = ofPerson("");
const removals = (r: { disk: MemoryDisk }) =>
  r.disk.did.filter((one) => one.is === "remove").map((one) => one.path.slice("/data/".length));
/** The removals and the flushes of folders, in order. */
const erasure = (r: { disk: MemoryDisk }) =>
  r.disk.did
    .filter((one) => one.is !== "write")
    .map((one) => `${one.is} ${one.path.slice("/data/".length)}`);
/** A promise and the hand that settles it. */
const latch = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

test("a removal deletes what is a numbered person's, in the design's order, and nothing else", async () => {
  const r = rig(THREE, file("1", ["1", "2", "3"]), { together: true });
  r.persons.start();
  await r.persons.remove("2");
  assert.deepEqual(files(r), without(THREE, OF_SECOND));
  assert.deepEqual(r.written(), file("1", ["1", "3"]));
  assert.deepEqual(r.names(), ["1", "3"]);
  assert.deepEqual(r.did.slice(3), ["end 2", "unnotify 2"], "no switch: they were not in use");
  assert.deepEqual(erasure(r), [
    "remove persons/2/copy/key",
    "remove persons/2/copy/key.tmp",
    "flush persons/2/copy",
    "remove persons/2/keys",
    "remove persons/2/pairing",
    "remove persons/2/link",
    "remove persons/2/copy",
    "remove persons/2/drafts.json",
    "remove persons/2/windows.json",
    "remove persons/2/who.json",
    "remove persons/2/push.json",
    "remove persons/2",
  ]);
  assert.deepEqual(
    r.persons.list().map((row) => row.person),
    ["1", "3"],
  );
  assert.equal(r.persons.get("2"), undefined);
  assert.equal(r.persons.size(), 2);
});

test("a removal whose copy's key is not off the disk deletes nothing after it, and ends when asked again", async () => {
  const r = rig(THREE, file("1", ["1", "2", "3"]), { together: true });
  r.persons.start();
  r.disk.broken.add("/data/persons/2/copy");
  // Said of the person: the store's own words do not reach a page.
  await assert.rejects(r.persons.remove("2"), /person 2: a file could not be deleted/);
  assert.deepEqual(files(r), without(THREE, ["persons/2/copy/key", "persons/2/copy/key.tmp"]));
  r.disk.broken.clear();
  await r.persons.remove("2");
  assert.deepEqual(files(r), without(THREE, OF_SECOND));
});

test("a removal of a person with no copy takes no folder for one, which a full disk would refuse", async () => {
  const had = THREE.filter((path) => !path.startsWith("persons/2/copy/"));
  const r = rig(had, file("1", ["1", "2", "3"]), { together: true });
  r.persons.start();
  // A folder taken is flushed, which this disk refuses.
  r.disk.broken.add("/data/persons/2/copy");
  await r.persons.remove("2");
  assert.deepEqual(files(r), without(had, OF_SECOND));
  assert.deepEqual(r.names(), ["1", "3"]);
});

test("the first person's removal takes their own files and temporaries, and never the folder", async () => {
  const r = rig(THREE, file("2", ["1", "2", "3"]), { together: true });
  r.persons.start();
  await r.persons.remove("1");
  assert.deepEqual(files(r), without(THREE, OF_FIRST));
  assert.deepEqual(r.written(), file("2", ["2", "3"]));
  assert.deepEqual(r.did.slice(3), ["end 1", "unnotify 1", "forget first"]);
  assert.ok(!removals(r).includes(""), "the data folder stays");
  // A person who pairs there later, with an older app, is the first again.
  assert.deepEqual(rig([...files(r), "keys/new"], r.written()).names(), ["1", "2", "3"]);
  assert.deepEqual(rig(files(r), r.written()).names(), ["2", "3"]);
});

test("the person in use is left for the first other one before anything of theirs goes", async () => {
  for (const [current, other] of [
    ["1", "2"],
    ["3", "1"],
  ] as const) {
    const r = rig(THREE, file(current, ["1", "2", "3"]), { together: true });
    r.persons.start();
    await r.persons.remove(current);
    assert.equal(r.current(), other);
    assert.deepEqual(r.did.slice(3, 5), [`swap ${current} ${other}`, `end ${current}`]);
    assert.deepEqual((r.written() as { current: string }).current, other);
  }
});

test("a name being removed is written before anything of theirs ends, and nothing of them runs while it does", async () => {
  const ending = latch();
  const r = rig(THREE, file("1", ["1", "2", "3"]), { ending: () => ending.opened });
  r.persons.start();
  const removing = r.persons.remove("2");
  await tick();
  assert.deepEqual(r.written(), file("1", ["1", "2", "3"], ["2"]));
  assert.equal(files(r).length, THREE.length, "no file goes while the half has not ended");
  assert.equal(r.persons.get("2"), undefined, "a press on their notification finds no one");
  assert.equal(r.persons.size(), 2);
  assert.deepEqual(r.persons.list()[1], {
    person: "2",
    folder: "/data/persons/2",
    current: false,
    removing: false,
  });
  // Their link had not started: it never does.
  r.half("1").tell();
  await tick();
  assert.ok(!r.did.includes("fork 2"), String(r.did));
  // A switch asked meanwhile is made after the removal, and finds no one.
  const switched = r.persons.switchTo("2");
  r.changes.length = 0;
  ending.open();
  await removing;
  await switched;
  assert.equal(r.current(), "1");
  assert.ok(r.changes.length > 0, "the menu is told");
});

test("one person is never removed, and a removal is checked again when its turn comes", async () => {
  const alone = rig(["keys/a", "prefs.json"]);
  await alone.persons.remove("1");
  assert.deepEqual(files(alone), ["keys/a", "prefs.json"]);
  assert.equal(alone.written(), undefined);
  assert.deepEqual(alone.did, []);

  const r = rig(TWO, file("1", ["1", "2"]));
  await r.persons.remove("9");
  assert.deepEqual(r.did, []);
  const first = r.persons.remove("2");
  const second = r.persons.remove("1");
  await Promise.all([first, second]);
  assert.deepEqual(r.names(), ["1"]);
  assert.deepEqual(files(r), ["keys/a"]);
  assert.deepEqual(r.written(), file("1", ["1"]));
  await r.persons.remove("2");
  assert.deepEqual(r.did, ["end 2", "unnotify 2"], "a second ask does nothing");
});

test("two removals in a row take each their own person", async () => {
  const r = rig(THREE, file("3", ["1", "2", "3"]), { together: true });
  r.persons.start();
  await Promise.all([r.persons.remove("2"), r.persons.remove("3")]);
  assert.deepEqual(r.names(), ["1"]);
  assert.equal(r.current(), "1");
  assert.deepEqual(
    files(r),
    without(THREE, [...OF_SECOND, ...ofPerson("persons/3/"), "persons/3/prefs.json"]),
  );
  assert.deepEqual(r.written(), file("1", ["1"]));
});

test("a recovery key on screen refuses the removal that needs a switch, and no other", async () => {
  const r = rig(THREE, file("1", ["1", "2", "3"]));
  r.half("1").phase = { is: "sheet", context: "setup" };
  await r.persons.remove("1");
  assert.deepEqual(r.did, []);
  assert.deepEqual(r.written(), file("1", ["1", "2", "3"]));
  await r.persons.remove("2");
  assert.deepEqual(r.did, ["end 2", "unnotify 2"]);
  assert.equal(r.current(), "1");
});

test("a removal whose switch does not take ends before anything is written", async () => {
  const state = file("1", ["1", "2", "3"]);
  const failed = rig(THREE, state);
  failed.failing.swap = true;
  await assert.rejects(failed.persons.remove("1"), /did not load/);
  const late = rig(THREE, state, {
    preparing: () => {
      late.half("1").phase = { is: "sheet", context: "setup" };
    },
  });
  await late.persons.remove("1");
  const quit = rig(THREE, state, { preparing: () => quit.persons.quitting() });
  await quit.persons.remove("1");
  for (const r of [failed, late, quit]) {
    assert.equal(r.current(), "1");
    assert.deepEqual(r.written(), state);
    assert.equal(files(r).length, THREE.length);
    assert.ok(!r.did.some((one) => one.startsWith("end")), String(r.did));
    assert.deepEqual(r.names(), ["1", "2", "3"]);
  }
});

test("a quit that was asked, or made, starts no removal", async () => {
  for (const quit of ["asked", "made"] as const) {
    const r = rig(THREE, file("1", ["1", "2", "3"]));
    if (quit === "asked") r.persons.quitting();
    else await r.persons.stop();
    await r.persons.remove("2");
    assert.deepEqual(r.did, [], quit);
    assert.equal(files(r).length, THREE.length);
    assert.deepEqual(r.written(), file("1", ["1", "2", "3"]));
  }
});

test("a removal cut after any step is finished at the next start, before any link is forked", async () => {
  for (const [person, state] of [
    ["2", file("1", ["1", "2", "3"])],
    // The first person, in use: the switch is made first.
    ["1", file("1", ["1", "2", "3"])],
  ] as const) {
    /** The disk as a crash would find it: after each write and removal, and at each step that is not the disk's. */
    const cuts: { at: string; files: Map<string, Uint8Array> }[] = [];
    let r: ReturnType<typeof rig>;
    const cut = (at: string) => void cuts.push({ at, files: new Map(r.disk.files) });
    r = rig(THREE, state, {
      together: true,
      ending: async () => cut("the half ends"),
      unnotifying: async () => cut("the notifications go"),
      forgetting: async () => cut("the settings go"),
    });
    for (const step of ["writeAtomic", "remove", "removeTree"] as const) {
      const made = r.disk[step] as (...args: unknown[]) => unknown;
      r.disk[step] = ((...args: unknown[]) => {
        const answer = made(...args);
        cut(`${step} ${String(args[0])}`);
        return answer;
      }) as never;
    }
    r.persons.start();
    await r.persons.remove(person);
    const done = files(r);
    const listed = r.written() as { persons: string[] };
    // From the write of `removing` on: before it, the person is still whole.
    const from = cuts.findIndex(({ files }) =>
      new TextDecoder().decode(files.get(STATE)).includes(`"removing":["${person}"]`),
    );
    assert.ok(from >= 0 && cuts.length - from > 8, `${cuts.length} cuts from ${from}`);
    for (const { at, files: found } of cuts.slice(from)) {
      const again = rig([], undefined, { together: true, seed: found });
      again.persons.start();
      for (let turn = 0; turn < 20; turn++) await tick();
      assert.deepEqual(files(again), done, `${person} cut at ${at}`);
      assert.deepEqual((again.written() as { persons: string[] }).persons, listed.persons, at);
      assert.deepEqual((again.written() as { removing: string[] }).removing, [], at);
      const forked = again.did.filter((one) => one.startsWith("fork"));
      assert.deepEqual(forked.sort(), listed.persons.map((one) => `fork ${one}`).sort(), at);
      const first = again.did.findIndex((one) => one.startsWith("fork"));
      assert.ok(
        !again.did.slice(first).some((one) => !one.startsWith("fork")),
        `finished before any link: ${again.did}`,
      );
      assert.ok(!again.did.includes(`end ${person}`), "no half is made of them");
    }
  }
});

test("a removal left at the start is listed as running until it has failed", async () => {
  const unnotifying = latch();
  const r = rig(THREE, file("1", ["1", "2", "3"], ["2"]), {
    together: true,
    unnotifying: () => unnotifying.opened,
  });
  r.persons.start();
  await tick();
  assert.equal(r.persons.list()[1]?.removing, false, "it is running");
  assert.deepEqual(r.did, ["unnotify 2"], "no link is forked before it is over");
  r.disk.stuck.add("/data/persons/2/keys");
  r.changes.length = 0;
  unnotifying.open();
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.equal(r.persons.list()[1]?.removing, true, "it could not be finished");
  assert.ok(r.changes.length > 0);
  assert.deepEqual(r.did, ["unnotify 2", "fork 1", "fork 3"], "the others start all the same");
});

test("a step that fails keeps the row, and the removal is tried again when asked and at the next start", async () => {
  for (const broken of [
    "/data/persons/2/keys",
    "/data/persons/2/pairing",
    "/data/persons/2/link",
    "/data/persons/2/drafts.json",
    "/data/persons/2/windows.json",
    "/data/persons/2/who.json",
    "/data/persons/2",
  ]) {
    const r = rig(THREE, file("2", ["1", "2", "3"]), { together: true });
    r.persons.start();
    r.disk.stuck.add(broken);
    r.changes.length = 0;
    await assert.rejects(r.persons.remove("2"), /person 2/, broken);
    assert.deepEqual(r.persons.list()[1], {
      person: "2",
      folder: "/data/persons/2",
      current: false,
      removing: true,
    });
    // The name leaves `persons` with `removing`, once everything of theirs has gone.
    assert.deepEqual(r.written(), file("1", ["1", "2", "3"], ["2"]));
    assert.ok(r.changes.length > 0, "the menu is told");
    assert.equal(r.persons.get("2"), undefined);
    await r.persons.switchTo("2");
    assert.equal(r.current(), "1");

    const next = rig([], undefined, { together: true, seed: r.disk.files });
    next.persons.start();
    for (let turn = 0; turn < 10; turn++) await tick();
    assert.deepEqual(files(next), without(THREE, OF_SECOND), `${broken}: at the next start`);

    r.disk.stuck.clear();
    await r.persons.remove("2");
    assert.deepEqual(files(r), without(THREE, OF_SECOND), `${broken}: asked again`);
    assert.deepEqual(r.written(), file("1", ["1", "3"]));
  }
});

test("a half that does not end, or notifications that do not go, delete no file, and the next ask begins them again", async () => {
  for (const step of ["ending", "unnotifying", "forgetting"] as const) {
    let fails = true;
    const r = rig(THREE, file("2", ["1", "2", "3"]), {
      [step]: async () => {
        if (fails) throw new Error("no");
      },
    });
    const person = step === "forgetting" ? "1" : "2";
    await assert.rejects(r.persons.remove(person), new RegExp(`no|person ${person}`), step);
    assert.equal(r.persons.list().find((row) => row.person === person)?.removing, true, step);
    if (step !== "forgetting") assert.equal(files(r).length, THREE.length, step);
    fails = false;
    r.did.length = 0;
    await r.persons.remove(person);
    assert.equal(
      r.did.includes(`end ${person}`),
      step === "ending",
      "a half that ended is not ended again",
    );
    assert.ok(!r.persons.list().some((row) => row.person === person), step);
  }
});

test("a removal that cannot be written down is refused, and the person stays as they were", async () => {
  const r = rig(THREE, file("1", ["1", "2", "3"]));
  r.disk.broken.add(STATE);
  await assert.rejects(r.persons.remove("2"));
  assert.deepEqual(r.did, []);
  assert.equal(files(r).length, THREE.length);
  assert.ok(r.persons.get("2"));
  assert.equal(r.persons.list()[1]?.removing, false);
});

test("a person.json that cannot be read is never written over, and no removal is made while it cannot", async () => {
  const state = file("1", ["1", "2", "3"], ["3"]);
  const found = rig([...TWO, "persons/3/keys/a"], state).disk.files;
  for (const how of ["failed", "protected"] as const) {
    const r = rig([], undefined, {
      seed: found,
      ...(how === "protected" ? { locked: true } : { unlisted: [STATE] }),
    });
    const stored = r.disk.files.get(STATE);
    await r.persons.switchTo("2");
    assert.equal(r.current(), "2", how);
    assert.equal(r.disk.files.get(STATE), stored, how);
    await assert.rejects(r.persons.remove("1"), how);
    assert.ok(!r.did.some((one) => one.startsWith("end")), String(r.did));
    assert.equal(r.disk.files.get(STATE), stored, how);

    r.disk.locked = false;
    r.disk.unreadable.clear();
    await r.persons.switchTo("1");
    assert.deepEqual(r.written(), file("1", ["1", "2", "3"], ["3"]), `${how}: kept`);
    await r.persons.switchTo("3");
    assert.equal(r.current(), "1", "it is a name being removed");
    assert.equal(r.persons.list()[2]?.removing, true);
    assert.equal(r.persons.get("3"), undefined);
    await r.persons.remove("3");
    assert.deepEqual(r.written(), file("1", ["1", "2"]), how);
  }
});

test("a person added while person.json cannot be read is not taken for one that was being removed", async () => {
  // Their folder is gone already, and the name alone was left to be taken out.
  const r = rig(["keys/a"], file("1", ["1"], ["2"]), { unlisted: [STATE] });
  await r.persons.add();
  assert.equal(r.current(), "2");
  r.disk.unreadable.clear();
  await r.persons.switchTo("1");
  await r.persons.switchTo("2");
  assert.equal(r.current(), "2");
  assert.deepEqual(r.written(), file("2", ["1", "2"]));
});

test("a person added and never set up is removed, though no folder of theirs was made", async () => {
  const r = rig(["keys/a"], file("1", ["1", "3"]));
  await r.persons.remove("3");
  assert.deepEqual(r.names(), ["1"]);
  assert.deepEqual(files(r), ["keys/a"]);
  assert.deepEqual(r.written(), file("1", ["1"]));
});

test("a removal that fails says whose it was, and nothing of the disk's own words", async () => {
  const r = rig(THREE, file("2", ["1", "2", "3"]), {
    forgetting: async () => {
      throw new Error(`EACCES: ${"/Us" + "ers/alice/data/prefs.json"}`);
    },
  });
  await assert.rejects(r.persons.remove("1"), (error: Error) => {
    assert.match(error.message, /person 1/);
    assert.ok(!error.message.includes("/"), error.message);
    return true;
  });
  const unlisted = rig(THREE, file("2", ["1", "2", "3"]));
  unlisted.disk.unreadable.add("/data");
  await assert.rejects(unlisted.persons.remove("1"), /person 1/);
  assert.equal(unlisted.persons.list()[0]?.removing, true);
});

test("a switch that was made does not wait for one asked while it was being made", async () => {
  const r = rig([...TWO, "persons/3/keys/a"], file("1", ["1", "2", "3"]), { held: true });
  let made = false;
  const first = r.persons.switchTo("2").then(() => {
    made = true;
  });
  // The swap has begun: this one does not take the first one's place.
  await r.step();
  const second = r.persons.switchTo("3");
  await r.step();
  await tick();
  assert.equal(made, true, "the switch to 2 is answered before the switch to 3 is made");
  // And it does not fail with it.
  r.failing.shown = true;
  const rejected = assert.rejects(second, /did not show/);
  await r.show();
  await rejected;
  await first;
});

test("a person the file names and no folder holds stays listed after a start that could not read the file", async () => {
  // The third was added and never set up: a row with no folder.
  const r = rig(TWO, file("1", ["1", "2", "3"]), { unlisted: [STATE] });
  assert.deepEqual(r.names(), ["1", "2"]);
  r.disk.unreadable.clear();
  await r.persons.switchTo("2");
  assert.deepEqual(r.names(), ["1", "2", "3"]);
  assert.deepEqual(r.written(), file("2", ["1", "2", "3"]));
});

test("every write of person.json is flushed while a removal is unfinished, since a damaged file says no removal", async () => {
  const r = rig([...TWO, "persons/3/keys/a"], file("1", ["1", "2", "3"], ["3"]), {
    unnotifying: () => Promise.reject(new Error("not now")),
  });
  r.persons.start();
  r.half("1").tell();
  await tick();
  r.disk.did.length = 0;
  await r.persons.switchTo("2");
  const writes = r.disk.did.filter((one) => one.is === "write" && one.path === STATE);
  assert.deepEqual(
    writes.map((one) => one.options?.durable),
    [true],
  );
});

test("the menu is told when a removal left unfinished starts to run again", async () => {
  let release = () => {};
  let gate: Promise<void> | undefined;
  const r = rig(TWO, file("1", ["1", "2"]), { unnotifying: () => gate });
  r.disk.stuck.add("/data/persons/2/keys");
  await assert.rejects(r.persons.remove("2"));
  r.disk.stuck.clear();
  gate = new Promise((resolve) => {
    release = resolve;
  });
  const told = r.changes.length;
  const again = r.persons.remove("2");
  await tick();
  assert.equal(r.persons.list()[1]?.removing, false, "it runs again");
  assert.equal(r.changes.length, told + 1, "and the menu has been told");
  release();
  await again;
});

test("a person named by a file that reads late gets their link, once the others have theirs", async () => {
  const r = rig(TWO, file("1", ["1", "2", "3"]), { unlisted: [STATE], together: true });
  r.persons.start();
  r.disk.unreadable.clear();
  await r.persons.switchTo("2");
  assert.deepEqual(
    r.did.filter((one) => one.startsWith("fork") || one.startsWith("late")),
    ["fork 1", "fork 2", "fork 3", "late 3"],
  );
});

test("where the others wait for the first phase of the person in use, a person read late waits with them", async () => {
  const r = rig(TWO, file("1", ["1", "2", "3"]), { unlisted: [STATE] });
  const forked = () => r.did.filter((one) => one.startsWith("fork"));
  r.persons.start();
  r.disk.unreadable.clear();
  // Waits for the turn: the write `start()` queued reads the file again and makes person 3.
  await r.persons.switchTo("1");
  assert.deepEqual(forked(), ["fork 1"]);
  r.half("1").tell();
  await tick();
  assert.deepEqual(forked(), ["fork 1", "fork 2", "fork 3"]);
});

// The iPhone's push folder, in the app group (iPhone push design 11.1).

const PUSH = "/group/push";
const DEVICE_1 = "a1".repeat(32);
const DEVICE_2 = "b2".repeat(32);
const inGroup = (device: string) =>
  ["entry.json", "push.p256-receive"].map((name) => `${PUSH}/${device}/${name}`);
const marker = (device: string) => JSON.stringify({ version: 1, device });
const groupFiles = (r: { disk: MemoryDisk }) =>
  [...r.disk.files.keys()].filter((path) => path.startsWith(`${PUSH}/`)).sort();
const removedPaths = (r: { disk: MemoryDisk }) =>
  r.disk.did.filter((one) => one.is === "remove").map((one) => one.path);

/** Two persons of an iPhone, each with their device's folder in the group; `second` is what the other one's `push.json` holds. */
function phonePersons(second = marker(DEVICE_2), pushFolder: string | null = PUSH) {
  const seed = new Map([
    ["/data/push.json", bytes(marker(DEVICE_1))],
    ["/data/persons/2/push.json", bytes(second)],
    ...[DEVICE_1, DEVICE_2]
      .flatMap(inGroup)
      .map((path) => [path, new Uint8Array()] as [string, Uint8Array]),
  ]);
  return rig(TWO, file("1", ["1", "2"]), {
    together: true,
    seed,
    ...(pushFolder !== null && { pushFolder }),
  });
}

test("a removal deletes the person's folder of the app group before the push.json that names it, and no other", async () => {
  for (const [person, gone, left, folder] of [
    ["2", DEVICE_2, DEVICE_1, "/data/persons/2"],
    ["1", DEVICE_1, DEVICE_2, "/data"],
  ] as const) {
    const r = phonePersons();
    r.persons.start();
    await r.persons.remove(person);
    assert.deepEqual(groupFiles(r), inGroup(left), person);
    const order = removedPaths(r);
    assert.ok(order.includes(`${PUSH}/${gone}`), person);
    assert.ok(order.indexOf(`${PUSH}/${gone}`) < order.indexOf(`${folder}/push.json`), person);
  }
});

test("a folder of the group that cannot be removed keeps the removal, which is tried again", async () => {
  const r = phonePersons();
  r.persons.start();
  r.disk.stuck.add(`${PUSH}/${DEVICE_2}`);
  await assert.rejects(r.persons.remove("2"), /person 2/);
  assert.equal(r.persons.list()[1]?.removing, true);
  assert.ok(r.disk.files.has("/data/persons/2/push.json"), "it still names the folder");

  const next = rig([], undefined, { together: true, seed: r.disk.files, pushFolder: PUSH });
  next.persons.start();
  for (let turn = 0; turn < 10; turn++) await tick();
  assert.deepEqual(groupFiles(next), inGroup(DEVICE_1), "at the next start");
  assert.ok(!next.disk.files.has("/data/persons/2/push.json"));

  r.disk.stuck.clear();
  await r.persons.remove("2");
  assert.deepEqual(groupFiles(r), inGroup(DEVICE_1), "asked again");
});

test("a push.json that cannot be read is not taken for none: nothing of the person goes until it reads", async () => {
  for (const answer of [
    { is: "protected" },
    { is: "failed", step: "read", code: "EIO" },
  ] as const) {
    const r = phonePersons();
    r.persons.start();
    const read = r.disk.read;
    r.disk.read = (path) => (path === "/data/persons/2/push.json" ? answer : read(path));
    const before = [...r.disk.files.keys()].filter((path) => path !== STATE);
    await assert.rejects(r.persons.remove("2"), /person 2/, answer.is);
    assert.deepEqual(
      [...r.disk.files.keys()].filter((path) => path !== STATE),
      before,
      answer.is,
    );
    r.disk.read = read;
    await r.persons.remove("2");
    assert.deepEqual(groupFiles(r), inGroup(DEVICE_1), answer.is);
  }
});

test("a push.json that names no device removes nothing of the group, and the person goes", async () => {
  for (const text of ["", "no", marker("../.."), marker(DEVICE_2.toUpperCase()), marker("")]) {
    const r = phonePersons(text);
    r.persons.start();
    await r.persons.remove("2");
    assert.deepEqual(groupFiles(r), [...inGroup(DEVICE_1), ...inGroup(DEVICE_2)], text);
    assert.ok(!r.disk.files.has("/data/persons/2/push.json"), text);
  }
});

test("with no push folder, the Mac's case, a removal touches none", async () => {
  const r = phonePersons(marker(DEVICE_2), null);
  r.persons.start();
  await r.persons.remove("2");
  assert.deepEqual(groupFiles(r), [...inGroup(DEVICE_1), ...inGroup(DEVICE_2)]);
});

test("a person leaves after the switch away from them and before their removal is written down", async () => {
  let written: unknown;
  let release = () => {};
  const r = rig(TWO, file("2", ["1", "2"]), {
    together: true,
    leaving: () => {
      written = r.written();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  });
  r.persons.start();
  const removed = r.persons.remove("2");
  await tick();
  assert.deepEqual(r.did.slice(2), ["swap 2 1", "leave 2"], "nothing of theirs ends meanwhile");
  assert.deepEqual(written, file("1", ["1", "2"]), "no removal is written down yet");
  release();
  await removed;
  assert.deepEqual(r.did.slice(4), ["end 2", "unnotify 2"]);
});

test("a removal that cannot be written down puts the person back; one asked again does not leave twice", async () => {
  const r = rig(TWO, file("1", ["1", "2"]), { together: true, leaving: () => undefined });
  r.persons.start();
  r.disk.broken.add(STATE);
  await assert.rejects(r.persons.remove("2"), /could not be written down/);
  assert.deepEqual(r.did.slice(2), ["leave 2", "stay 2"]);
  r.disk.broken.clear();
  r.disk.stuck.add("/data/persons/2/keys");
  r.did.length = 0;
  await assert.rejects(r.persons.remove("2"));
  r.disk.stuck.clear();
  await r.persons.remove("2");
  assert.equal(r.did.filter((one) => one === "leave 2").length, 1);
  assert.ok(!r.did.includes("stay 2"));
});

test("a switch or an add asked counts as a choice; a removal does not", async () => {
  const r = rig(TWO, file("1", ["1", "2"]), { together: true });
  r.persons.start();
  const at = r.persons.chosen();
  const switched = r.persons.switchTo("2");
  assert.equal(r.persons.chosen(), at + 1);
  await switched;
  await r.persons.add();
  assert.equal(r.persons.chosen(), at + 2);
  await r.persons.remove("2");
  assert.equal(r.persons.chosen(), at + 2);
});
