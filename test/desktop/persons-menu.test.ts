/**
 * The persons' menu's rows and `who.json` (persons design, P7) over a disk in memory and a set of persons that records what each
 * one's router is told. The set itself is `persons.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PersonRow, Phase } from "../../app/host-interface.ts";
import { createPersonsMenu } from "../../app/main/persons-menu.ts";
import type { Router } from "../../app/main/router.ts";
import { MemoryDisk } from "../support/phone-shell.ts";

const PICTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const folderOf = (person: string) => (person === "1" ? "/data" : `/data/persons/${person}`);

interface Held {
  phase?: Phase | undefined;
  removing?: true;
  waiting?: number;
}

/** A set of persons of these names, each with a folder the link made unless it is in `unmade`. */
function rig(persons: Record<string, Held> = { "1": {}, "2": {} }, unmade: string[] = []) {
  const disk = new MemoryDisk();
  for (const person of Object.keys(persons))
    if (!unmade.includes(person)) disk.files.set(`${folderOf(person)}/keys/a`, new Uint8Array());
  // A copy of each: `set` changes them.
  const held = new Map(Object.entries(persons).map(([name, one]) => [name, { ...one }]));
  const state = { current: "1" };
  const told = new Map<string, PersonRow[][]>();
  const drawn: PersonRow[][] = [];
  const menu = createPersonsMenu({
    disk,
    persons: () => ({
      list: () =>
        [...held.keys()].map((person) => ({
          person,
          folder: folderOf(person),
          current: person === state.current,
          removing: held.get(person)?.removing === true,
        })),
      get: (person) => {
        const one = held.get(person);
        if (!one || one.removing) return undefined;
        const router: Pick<Router, "deliver" | "latest"> = {
          deliver: (event, payload) => {
            assert.equal(event, "persons:changed");
            told.set(person, [...(told.get(person) ?? []), payload as PersonRow[]]);
          },
          latest: (() => one.phase) as Router["latest"],
        };
        return { router };
      },
    }),
    waiting: (person) => held.get(person)?.waiting,
    drawn: (rows) => void drawn.push(rows),
  });
  /** The rows the menu would tell now. */
  const rows = (): PersonRow[] => {
    menu.changed();
    return drawn.at(-1) as PersonRow[];
  };
  const who = (person: string): string | undefined => {
    const bytes = disk.files.get(`${folderOf(person)}/who.json`);
    return bytes && new TextDecoder().decode(bytes);
  };
  const set = (person: string, change: Held) => Object.assign(held.get(person) as Held, change);
  return { disk, menu, state, told, drawn, rows, who, set };
}

const paired: Held = { phase: { is: "paired" } };

test("every person is a row, by number, the one in use checked, and each with no name says its number", () => {
  const r = rig({ "1": {}, "2": {}, "10": {} });
  assert.deepEqual(r.rows(), [{ person: "1", current: true }, { person: "2" }, { person: "10" }]);
});

test("a tell of a paired person writes their name and picture, left out of the backup, and every page is told", () => {
  const r = rig({ "1": paired, "2": paired });
  r.menu.tell("2", { name: "Test", picture: PICTURE });
  assert.deepEqual(r.rows()[1], { person: "2", name: "Test", picture: PICTURE });
  const write = r.disk.did.find((one) => one.path === "/data/persons/2/who.json");
  assert.equal(write?.options?.excludeFromBackup, true);
  assert.equal(r.who("1"), undefined, "one person's tell writes their own folder alone");
  assert.deepEqual([...r.told.keys()], ["1", "2"]);
  assert.deepEqual(r.told.get("1")?.at(-1), r.told.get("2")?.at(-1), "the same rows to each");
});

test("a tell with no name replaces what was stored, and one with a picture alone keeps the picture", () => {
  const r = rig({ "1": paired });
  r.menu.tell("1", { name: "Sam" });
  r.menu.tell("1", { picture: PICTURE });
  assert.deepEqual(r.rows(), [{ person: "1", picture: PICTURE, current: true }]);
  r.menu.tell("1", {});
  assert.deepEqual(r.rows(), [{ person: "1", current: true }]);
  assert.equal(r.who("1"), "{}");
});

test("a tell is taken only while that person's link says paired", () => {
  const phases: (Phase | undefined)[] = [
    undefined,
    { is: "starting" },
    { is: "unpaired" },
    { is: "removed" },
    { is: "keys-missing" },
    { is: "recovering", step: { is: "reading" } },
    { is: "fault", kind: "failed", advice: "Retry." },
    { is: "put-back", advice: "Pair again." },
  ];
  for (const phase of phases) {
    const r = rig({ "1": { phase } });
    r.menu.tell("1", { name: "Sam" });
    assert.equal(r.who("1"), undefined, JSON.stringify(phase));
  }
});

test("nothing is written for a person whose folder the link has not made, or who is being removed, or who is not listed", () => {
  const unmade = rig({ "1": paired, "2": paired }, ["2"]);
  unmade.menu.tell("2", { name: "Test" });
  assert.deepEqual(unmade.disk.did, []);
  const removing = rig({ "1": paired, "2": { ...paired, removing: true } });
  removing.menu.tell("2", { name: "Test" });
  assert.deepEqual(removing.disk.did, []);
  const unknown = rig({ "1": paired });
  unknown.menu.tell("7", { name: "Test" });
  assert.deepEqual(unknown.disk.did, []);
});

test("a pairing that ends, or a recovery, deletes the name and picture, so that no one is shown under an old one", () => {
  for (const phase of [
    { is: "unpaired" },
    { is: "recovering", step: { is: "type-key" } },
  ] as Phase[]) {
    const r = rig({ "1": paired, "2": paired });
    r.menu.tell("2", { name: "Test", picture: PICTURE });
    r.disk.files.set("/data/persons/2/who.json.tmp", new Uint8Array());
    r.set("2", { phase });
    r.menu.phase("2", phase);
    assert.equal(r.who("2"), undefined, phase.is);
    assert.equal(r.disk.files.has("/data/persons/2/who.json.tmp"), false, "a write cut short too");
    assert.deepEqual(r.drawn.at(-1)?.[1], { person: "2", mark: "not-set-up" });
  }
});

test("any other phase keeps the name last read, so that a person in fault or removed keeps it", () => {
  const phases: Phase[] = [
    { is: "starting" },
    { is: "removed" },
    { is: "keys-missing" },
    { is: "fault", kind: "failed", advice: "Retry." },
    { is: "link-faulted", advice: "Pair again." },
  ];
  for (const phase of phases) {
    const r = rig({ "1": paired, "2": paired });
    r.menu.tell("2", { name: "Test" });
    r.set("2", { phase });
    r.menu.phase("2", phase);
    assert.equal(r.rows()[1]?.name, "Test", phase.is);
  }
});

test("a person is marked by the phase their link holds, the one in use included", () => {
  const marks: [Phase | undefined, PersonRow["mark"]][] = [
    [undefined, undefined],
    [{ is: "starting" }, undefined],
    [{ is: "paired" }, undefined],
    [{ is: "unpaired" }, "not-set-up"],
    [{ is: "setting-up" }, "not-set-up"],
    [{ is: "sheet", context: "setup" }, "not-set-up"],
    [{ is: "enrolling", asksSecret: false }, "not-set-up"],
    [
      {
        is: "entering",
        address: "a",
        name: "n",
        asking: false,
        reading: false,
        closed: false,
        unanswered: false,
      },
      "not-set-up",
    ],
    [{ is: "recovering", step: { is: "type-key" } }, "not-set-up"],
    [{ is: "removed" }, "removed"],
    [{ is: "keys-missing" }, "keys-missing"],
    [{ is: "fault", kind: "newer-store", advice: "Update." }, "fault"],
    [{ is: "put-back", advice: "Pair again." }, "fault"],
    [{ is: "link-faulted", advice: "Pair again." }, "fault"],
  ];
  for (const [phase, mark] of marks) {
    const r = rig({ "1": { phase }, "2": { phase } });
    const [current, other] = r.rows() as [PersonRow, PersonRow];
    assert.equal(current.mark, mark, JSON.stringify(phase));
    assert.equal(other.mark, mark, JSON.stringify(phase));
    // Nothing of a phase but its mark reaches another person's page.
    assert.deepEqual(Object.keys(other).sort(), mark ? ["mark", "person"] : ["person"]);
  }
});

test("a person whose removal is not finished says so, and keeps their name", () => {
  const r = rig({ "1": {}, "2": paired });
  r.menu.tell("2", { name: "Test" });
  r.set("2", { removing: true });
  assert.deepEqual(r.rows()[1], { person: "2", name: "Test", mark: "not-removed" });
});

test("what waits is counted for a persons not in use, none for zero and none for one being removed", () => {
  const r = rig({
    "1": { waiting: 3 },
    "2": { waiting: 2 },
    "3": { waiting: 0 },
    "4": { waiting: 4, removing: true },
  });
  assert.deepEqual(
    r.rows().map((row) => row.waiting),
    [undefined, 2, undefined, undefined],
  );
  r.state.current = "2";
  assert.deepEqual(
    r.rows().map((row) => row.waiting),
    [3, undefined, undefined, undefined],
  );
});

test("a person is called by the name kept for them, and by their number with none", () => {
  const r = rig({ "1": paired, "2": paired });
  r.menu.tell("2", { name: "Test" });
  assert.equal(r.menu.label("2"), "Test");
  assert.equal(r.menu.label("1"), "Person 1");
});

test("a who.json that cannot be read, or holds what is no name and picture, gives no name", () => {
  const long = "n".repeat(65);
  const big = `{"picture":"${new Uint8Array(65_537).toBase64()}"}`;
  for (const text of [
    "",
    "not json",
    "null",
    "[]",
    '"Sam"',
    '{"name":7}',
    '{"name":""}',
    `{"name":"${long}"}`,
    '{"name":"Sam","other":1}',
    '{"picture":7}',
    '{"picture":"not base64"}',
    big,
  ]) {
    const r = rig({ "1": paired });
    r.disk.files.set("/data/who.json", new TextEncoder().encode(text));
    assert.deepEqual(r.rows(), [{ person: "1", current: true }], text.slice(0, 40));
  }
  const unreadable = rig({ "1": paired });
  unreadable.menu.tell("1", { name: "Sam" });
  unreadable.disk.unreadable.add("/data/who.json");
  assert.deepEqual(unreadable.rows(), [{ person: "1", current: true }]);
});

test("a name of 64 characters outside the Basic Multilingual Plane, with spaces, is kept as it is", () => {
  const name = `Zoë ${"𝒮".repeat(60)}`;
  const r = rig({ "1": paired });
  r.menu.tell("1", { name });
  assert.equal(r.rows()[0]?.name, name);
});
