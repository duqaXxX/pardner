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
}

/** A data folder that holds `files`, and the set over it. */
function rig(files: string[] = [], state?: unknown, options: Options = {}) {
  const disk = new MemoryDisk();
  for (const file of files) disk.files.set(`/data/${file}`, new Uint8Array());
  if (state !== undefined)
    disk.files.set(STATE, bytes(typeof state === "string" ? state : JSON.stringify(state)));
  for (const folder of options.unlisted ?? []) disk.unreadable.add(folder);
  const did: string[] = [];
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
      };
      made.set(name, half);
      return half;
    },
    ...(!options.bare && { swap }),
    ...(options.together && { together: true }),
  });
  const half = (name: string) => {
    const found = made.get(name);
    assert.ok(found, `no half of ${name}`);
    return found;
  };
  return {
    disk,
    did,
    made,
    persons,
    half,
    failing,
    names: () => [...persons.all()].map((one) => one.name),
    current: () => persons.current().name,
    written: (): unknown => {
      const file = disk.files.get(STATE);
      return file === undefined ? undefined : JSON.parse(new TextDecoder().decode(file));
    },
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
    half: (name) => ({
      name,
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
  r.persons.start();
  r.half("1").tell();
  await tick();
  assert.deepEqual(r.names(), ["1", "2"]);
  assert.equal(r.current(), "1");
  await r.persons.switchTo("3");
  assert.equal(r.current(), "1");
  assert.deepEqual(r.did, ["fork 1", "fork 2"]);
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
