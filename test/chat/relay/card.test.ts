/**
 * The owner's picture, name and description as the bot holds them (bot card design): a request's
 * fields read and refused whole, merged over the card held, and `card.json` beside the store.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  CardFile,
  cardOf,
  mergeCard,
  profileCard,
  readCardRequest,
} from "../../../src/chat/relay/card.ts";
import { ConfigError } from "../../../src/core/port.ts";
import { icon } from "../../support/icon.ts";
import { tempDirSync } from "../../support/temp.ts";

const PICTURE = icon(1);
const WHO = { device: new Uint8Array(32).fill(1), relay: new Uint8Array(65).fill(4) };

test("a request gives each field it changes: a value, or null for a removal, and the picture's file", () => {
  assert.deepEqual(readCardRequest({ card: { name: "Rosie", description: null } }, []), {
    card: { name: "Rosie", description: null },
  });
  assert.deepEqual(readCardRequest({ card: { picture: true } }, [PICTURE]), {
    card: { picture: PICTURE },
  });
  assert.deepEqual(readCardRequest({ card: { picture: null } }, []), { card: { picture: null } });
  assert.deepEqual(
    readCardRequest({ card: { name: "Rosie" }, seed: { description: "Old", picture: true } }, [
      PICTURE,
    ]),
    { card: { name: "Rosie" }, seed: { description: "Old", picture: PICTURE } },
  );
});

test("an unknown key inside card or seed is skipped", () => {
  assert.deepEqual(readCardRequest({ card: { later: 1 }, seed: { later: null } }, []), {
    card: {},
    seed: {},
  });
});

test("a request is refused whole when one of its parts does not read", () => {
  const bad: [string, Record<string, unknown>, Uint8Array[]][] = [
    ["no card", {}, []],
    ["a card that is no object", { card: true }, []],
    ["a seed that is no object", { card: {}, seed: "x" }, []],
    [
      "a long name beside a good description",
      { card: { name: "a".repeat(33), description: "d" } },
      [],
    ],
    ["an empty name", { card: { name: "" } }, []],
    ["a name with an @", { card: { name: "a@b" } }, []],
    ["a long description", { card: { description: "a".repeat(121) } }, []],
    ["a picture that is false", { card: { picture: false } }, []],
    ["a removal in a seed", { card: {}, seed: { name: null } }, []],
    ["a picture with no file", { card: { picture: true } }, []],
    ["a file no field claims", { card: { name: "Rosie" } }, [PICTURE]],
    ["a file beside a removal", { card: { picture: null } }, [PICTURE]],
    ["two files", { card: { picture: true } }, [PICTURE, PICTURE]],
    ["one file claimed twice", { card: { picture: true }, seed: { picture: true } }, [PICTURE]],
    [
      "a file for each of two",
      { card: { picture: true }, seed: { picture: true } },
      [PICTURE, PICTURE],
    ],
    ["a file that is no picture", { card: { picture: true } }, [Uint8Array.of(1, 2, 3)]],
    ["a picture of 8 pixels a side", { card: { picture: true } }, [icon(1, 8)]],
    ["a picture of 512 pixels a side", { card: { picture: true } }, [icon(1, 512)]],
    ["a picture past the icon's limit", { card: { picture: true } }, [new Uint8Array(65_537)]],
  ];
  for (const [what, fields, files] of bad)
    assert.equal(readCardRequest(fields, files), undefined, what);
});

test("a seed counts only while no card is held; the card's fields are merged over it", () => {
  const seed = { name: "Old", description: "Old line", picture: PICTURE };
  assert.deepEqual(mergeCard(undefined, { card: { name: "New" }, seed }), { ...seed, name: "New" });
  assert.deepEqual(mergeCard({ name: "Held" }, { card: { description: "Line" }, seed }), {
    name: "Held",
    description: "Line",
  });
  // A card whose values were removed is a card held: a seed brings nothing back.
  assert.deepEqual(mergeCard({}, { card: {}, seed }), {});
  assert.deepEqual(mergeCard({ name: "Held" }, { card: { name: null } }), {});
  assert.deepEqual(mergeCard(undefined, { card: { name: null }, seed }), {
    description: "Old line",
    picture: PICTURE,
  });
  assert.deepEqual(mergeCard(undefined, { card: {} }), {});
});

test("the card of a profile: none for true or no field, the icon only when the card says the picture", () => {
  assert.equal(cardOf(undefined), undefined);
  assert.equal(cardOf({ name: "mini", icon: PICTURE }), undefined);
  assert.equal(cardOf({ name: "mini", icon: PICTURE, card: true }), undefined);
  assert.deepEqual(cardOf({ name: "mini", icon: PICTURE, card: { name: "Rosie" } }), {
    name: "Rosie",
  });
  assert.deepEqual(cardOf({ name: "mini", icon: PICTURE, card: { picture: true } }), {
    picture: PICTURE,
  });
  assert.deepEqual(cardOf({ name: "mini", card: { picture: true } }), {});
  assert.deepEqual(profileCard({ name: "Rosie", picture: PICTURE }), {
    name: "Rosie",
    picture: true,
  });
  assert.deepEqual(profileCard({}), {});
});

test("card.json keeps the card across a restart, readable by its owner alone, and only for its pairing", () => {
  const dir = tempDirSync("pardner-test-card-");
  const path = join(dir, "card.json");
  assert.equal(new CardFile(dir, WHO).held, undefined, "no file, no card");
  const file = new CardFile(dir, WHO);
  file.save({ name: "Rosie", description: "Builds the app", picture: PICTURE });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(new CardFile(dir, WHO).held, {
    name: "Rosie",
    description: "Builds the app",
    picture: PICTURE,
  });
  assert.deepEqual(file.held, new CardFile(dir, WHO).held);
  // A new pairing of the folder, by its device or by its relay, starts with none.
  assert.equal(new CardFile(dir, { ...WHO, device: new Uint8Array(32).fill(2) }).held, undefined);
  assert.equal(new CardFile(dir, { ...WHO, relay: new Uint8Array(65).fill(5) }).held, undefined);
  // An emptied card is a card held.
  file.save({});
  assert.deepEqual(new CardFile(dir, WHO).held, {});
});

test("a card.json that does not read is a lost card; one that cannot be read stops the start", () => {
  const dir = tempDirSync("pardner-test-card-");
  const path = join(dir, "card.json");
  new CardFile(dir, WHO).save({ name: "Rosie", picture: PICTURE });
  const good = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  for (const content of [
    "",
    "not json",
    "[]",
    JSON.stringify({ ...good, version: 2 }),
    JSON.stringify({ ...good, name: "a".repeat(33) }),
    JSON.stringify({ ...good, picture: "AAAA" }),
  ]) {
    writeFileSync(path, content);
    assert.equal(new CardFile(dir, WHO).held, undefined, content.slice(0, 40));
  }
  const folder = tempDirSync("pardner-test-card-");
  mkdirSync(join(folder, "card.json"));
  assert.throws(
    () => new CardFile(folder, WHO),
    (e: Error) =>
      e instanceof ConfigError &&
      e.message === `${join(folder, "card.json")} does not read: remove it`,
  );
});

test("a card that cannot be written throws and the one held stays", () => {
  const file = new CardFile(join(tempDirSync("pardner-test-card-"), "missing"), WHO);
  assert.throws(() => file.save({ name: "Rosie" }));
  assert.equal(file.held, undefined);
});
