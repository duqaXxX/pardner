/** Why the app and the relay cannot work together (#705): each direction, and what says nothing. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { linkWarning } from "../../../app/pages/updates/together.ts";
import { DECLARATION_FIELD, readDeclaration } from "../../../src/requires.ts";

/** What a build of `version` says of itself, asking the relay at `relay` or later. */
const own = (relay?: string, version = "0.25.0") => ({
  version,
  declaration: readDeclaration(
    relay === undefined ? undefined : { requires: { app: { relay } } },
    version,
  ),
});

const relayOld = (need: string, have: string) => ({
  update: "relay",
  text: `This app needs the relay at ${need} or later, and the relay is ${have}, so they cannot work together. Update the relay, by whoever runs it, by hand: \`pardner update\` on its machine.`,
});
const appOld = (need: string, have: string) => ({
  update: "app",
  text: `The relay needs this app at ${need} or later, and this app is ${have}, so they cannot work together. Update this app.`,
});

test("a relay older than this app needs says to update the relay", () => {
  assert.deepEqual(linkWarning({ version: "0.23.0" }, own("0.24.0")), relayOld("0.24.0", "0.23.0"));
  assert.deepEqual(
    linkWarning({ version: "0.24.0-rc.1" }, own("0.24.0")),
    relayOld("0.24.0", "0.24.0-rc.1"),
  );
});

test("an app older than the relay asks says to update the app", () => {
  assert.deepEqual(
    linkWarning({ version: "0.27.0", minApp: "0.26.0" }, own()),
    appOld("0.26.0", "0.25.0"),
  );
});

test("versions that satisfy each other, also at the minimum itself, say nothing", () => {
  assert.equal(linkWarning({ version: "0.25.0", minApp: "0.20.0" }, own("0.24.0")), undefined);
  assert.equal(
    linkWarning({ version: "0.24.0", minApp: "0.24.0" }, own("0.24.0", "0.24.0")),
    undefined,
  );
  assert.equal(linkWarning({ version: "0.26.0", minApp: "0.25.0" }, own()), undefined);
});

test("a version that is not known says nothing: no relay, a silent one, none reported", () => {
  const silent: { version?: string; silent: true } = { silent: true };
  for (const relay of [undefined, {}, silent, { minApp: "9.0.0" }])
    assert.equal(linkWarning(relay, own("0.24.0")), undefined, JSON.stringify(relay));
});

test("a relay that asks no app, ahead of this one, says nothing", () => {
  assert.equal(linkWarning({ version: "0.30.0" }, own("0.24.0")), undefined);
});

test("a minimum above the relay's own version asks nothing, so the two sentences never hold together", () => {
  assert.equal(linkWarning({ version: "0.26.0", minApp: "0.27.0" }, own()), undefined);
  assert.deepEqual(
    linkWarning({ version: "0.23.0", minApp: "0.99.0" }, own("0.24.0")),
    relayOld("0.24.0", "0.23.0"),
  );
});

test("an own declaration that does not read says nothing of the relay", () => {
  const unreadable = own("a range", "0.25.0");
  assert.equal(unreadable.declaration.kind, "unknown");
  assert.equal(linkWarning({ version: "0.1.0" }, unreadable), undefined);
});

test("the repository's own declaration reads, and this build is judged by it and its version", () => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "..", "..", "package.json"), "utf8"),
  );
  assert.equal(
    readDeclaration(manifest[DECLARATION_FIELD], manifest.version).kind,
    "declared",
    "the field of package.json reads",
  );
  assert.deepEqual(
    linkWarning({ version: "999.0.0", minApp: "999.0.0" }),
    appOld("999.0.0", manifest.version),
  );
});

test("messages rules 5 and 6: a link that asks a newer Pardner says so, whatever the versions", () => {
  for (const [update, text] of [
    ["required", "Update Pardner."],
    ["to-go-on", "Update Pardner to go on."],
  ] as const) {
    assert.deepEqual(linkWarning({ update }, own()), { update: "app", text }, update);
    assert.deepEqual(
      linkWarning({ version: "0.23.0", update }, own("0.24.0")),
      { update: "app", text },
      "before what the versions say",
    );
  }
});
