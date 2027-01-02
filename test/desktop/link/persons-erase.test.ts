/**
 * The first person's folder holds every other person's under `persons/` (persons design, P1): nothing the link erases, of a
 * pairing that ends or a setup that stopped, reaches them.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { launched, rig, stored } from "./pairing-rig.ts";

/** Every file another person has there, as the apps write them. */
const THEIRS = [
  "person.json",
  "persons/2/keys/sign.sign",
  "persons/2/pairing/pairing.json",
  "persons/2/pairing/cards.json",
  "persons/2/pairing/avatars/ab",
  "persons/2/link/link.json",
  "persons/2/link/outbox.json",
  "persons/2/copy/key",
  "persons/2/copy/state",
  "persons/2/prefs.json",
  "persons/2/windows.json",
  "persons/2/drafts.json",
];

/** A data folder where another person is, and the first person's own files the erase takes. */
function twoPersons(): string {
  const data = join(tempDirSync("pardner-test-persons-"), "data");
  const own = [
    "pairing/cards.json",
    "pairing/avatars/ab",
    "link/link.json",
    "copy/key",
    "copy/state",
  ];
  for (const path of [...THEIRS, ...own]) {
    mkdirSync(dirname(join(data, path)), { recursive: true, mode: 0o700 });
    writeFileSync(join(data, path), path);
  }
  return data;
}

const untouched = (data: string) => {
  for (const path of THEIRS) assert.equal(readFileSync(join(data, path), "utf8"), path);
  assert.deepEqual(readdirSync(join(data, "persons")), ["2"]);
};
const gone = (data: string) => {
  assert.deepEqual(readdirSync(join(data, "keys")), []);
  assert.deepEqual(readdirSync(join(data, "link")), []);
  assert.deepEqual(readdirSync(join(data, "copy")), []);
  assert.deepEqual(readdirSync(join(data, "pairing")), []);
};

test("a setup that stopped erases the first person's stores and nothing of another's", async () => {
  const data = twoPersons();
  const r = await launched({ data, keys: true, state: stored("keys-made") });
  assert.equal(r.phase().is, "unpaired");
  gone(data);
  untouched(data);
  await r.stop();
});

test("Pair again of the first person erases their stores and nothing of another's", async () => {
  const data = twoPersons();
  const r = rig({ data, state: stored("paired") });
  await r.pairing.launch();
  assert.equal(r.phase().is, "keys-missing");
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  gone(data);
  untouched(data);
  await r.stop();
});
