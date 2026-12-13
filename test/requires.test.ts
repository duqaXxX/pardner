/**
 * What a release declares of the other parts (`src/requires.ts`): read from the `pardner` field of
 * a published manifest. A field that does not read is `unknown`, never a block, and a minimum
 * above the release's own version is one that does not read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readDeclaration } from "../src/requires.ts";

const OWN = "0.18.0";
const declare = (requires: unknown) => readDeclaration({ requires }, OWN);

test("no field is none declared, and an empty declaration is declared with no minimum", () => {
  assert.deepEqual(readDeclaration(undefined, OWN), { kind: "none" });
  assert.deepEqual(declare({}), { kind: "declared", requires: {} });
  assert.deepEqual(declare({ app: {}, bot: {}, relay: {} }), {
    kind: "declared",
    requires: { app: {}, bot: {}, relay: {} },
  });
});

test("a declaration keeps each part's minimums", () => {
  assert.deepEqual(
    declare({ bot: { app: "0.17.0", relay: "0.18.0-rc.1" }, app: { bot: "0.1.0" } }),
    {
      kind: "declared",
      requires: { bot: { app: "0.17.0", relay: "0.18.0-rc.1" }, app: { bot: "0.1.0" } },
    },
  );
});

test("a minimum above the release's own version is malformed, so a typo cannot block a release for ever", () => {
  assert.deepEqual(declare({ bot: { app: "0.18.1" } }), { kind: "unknown" });
  assert.deepEqual(declare({ bot: { app: "1.0.0" } }), { kind: "unknown" });
  // A pre-release sorts below its release: 0.18.0 is above 0.18.0-rc.1.
  assert.deepEqual(readDeclaration({ requires: { bot: { app: "0.18.0" } } }, "0.18.0-rc.1"), {
    kind: "unknown",
  });
  // The release's own version is the highest a minimum may be.
  assert.deepEqual(declare({ bot: { app: OWN } }), {
    kind: "declared",
    requires: { bot: { app: OWN } },
  });
});

test("a field that is not the declaration's shape reads as unknown", () => {
  for (const field of [null, "0.17.0", 3, true, [], [{ requires: {} }], {}, { requires: null }]) {
    assert.deepEqual(readDeclaration(field, OWN), { kind: "unknown" }, JSON.stringify(field));
  }
  for (const requires of ["x", 3, null, [], { bot: null }, { bot: "0.1.0" }, { bot: ["0.1.0"] }]) {
    assert.deepEqual(declare(requires), { kind: "unknown" }, JSON.stringify(requires));
  }
});

test("a minimum that is not a version reads as unknown", () => {
  for (const minimum of [
    3,
    null,
    true,
    "",
    "latest",
    "^0.17.0",
    ">=0.17.0",
    "0.17",
    "v0.17.0",
    "0.17.0+build",
    " 0.17.0",
    "0.17.0\n",
    `0.17.0-${"a".repeat(64)}`,
  ]) {
    assert.deepEqual(declare({ bot: { app: minimum } }), { kind: "unknown" }, String(minimum));
  }
});

test("a name that is no part's name reads as unknown, and `__proto__` is never read as one", () => {
  for (const name of ["App", "a b", "", "1app", "a".repeat(17), "__proto__"]) {
    assert.deepEqual(declare({ [name]: {} }), { kind: "unknown" }, name);
    assert.deepEqual(declare({ bot: { [name]: "0.1.0" } }), { kind: "unknown" }, name);
  }
  const hostile = JSON.parse('{"requires":{"__proto__":{"app":"0.1.0"}}}');
  assert.deepEqual(readDeclaration(hostile, OWN), { kind: "unknown" });
});

test("more parts or minimums than any release declares is unknown", () => {
  const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
  assert.deepEqual(declare(Object.fromEntries(names.map((name) => [name, {}]))).kind, "unknown");
  assert.deepEqual(
    declare({ bot: Object.fromEntries(names.map((name) => [name, "0.1.0"])) }).kind,
    "unknown",
  );
  assert.equal(
    declare(Object.fromEntries(names.slice(0, 8).map((name) => [name, {}]))).kind,
    "declared",
  );
});
