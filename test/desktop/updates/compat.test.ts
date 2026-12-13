/**
 * The app's check of an update against what it knows of the other parts (`desktop/pages/updates/compat.ts`): the version an update
 * would install declares the oldest version of each other part it works with, and the app judges it against the versions it
 * reads now. `too-old` blocks, `unknown` warns and keeps the button, and nothing that cannot be read ever reads as fine.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Declared, PartName } from "../../../desktop/pages/updates/answer.ts";
import {
  checkUpdate,
  type Known,
  verdictOf,
  wordsOf,
} from "../../../desktop/pages/updates/compat.ts";

const KNOWN: Known = { app: "0.17.0", bot: "0.17.0", relay: "0.17.0" };
const needs = (requires: object): Declared =>
  ({ version: "0.18.0", kind: "declared", requires }) as Declared;

const PARTS: readonly PartName[] = ["app", "bot", "relay"];

test("each pair is judged on its own: a part older than the minimum another asks of it is too old", () => {
  for (const part of PARTS)
    for (const other of PARTS.filter((name) => name !== part)) {
      const requires = { [part]: { [other]: "0.18.0" } };
      assert.deepEqual(checkUpdate(part, needs(requires), KNOWN), {
        kind: "too-old",
        part: other,
        need: "0.18.0",
        have: "0.17.0",
      });
      // The minimum is met by a version equal to it or later, and one part's ask says nothing of the others.
      assert.deepEqual(checkUpdate(part, needs(requires), { ...KNOWN, [other]: "0.18.0" }), {
        kind: "ok",
      });
      assert.deepEqual(checkUpdate(part, needs(requires), { ...KNOWN, [other]: "1.0.0" }), {
        kind: "ok",
      });
      for (const unasked of PARTS.filter((name) => name !== part && name !== other))
        assert.equal(
          checkUpdate(part, needs(requires), { ...KNOWN, [other]: "0.18.0", [unasked]: null }).kind,
          "ok",
          `${part} asks nothing of ${unasked}`,
        );
    }
});

test("a pre-release is older than its release: a minimum of the release is not met by the pre-release", () => {
  const verdict = checkUpdate("bot", needs({ bot: { app: "0.18.0" } }), {
    ...KNOWN,
    app: "0.18.0-rc.1",
  });
  assert.equal(verdict.kind, "too-old");
});

test("nothing declared, or no minimum for this part, is fine and needs no version of the others", () => {
  const unreadable: Known = { app: null, bot: null, relay: null };
  assert.deepEqual(checkUpdate("bot", { version: "0.18.0", kind: "none" }, unreadable), {
    kind: "ok",
  });
  assert.deepEqual(checkUpdate("bot", needs({}), unreadable), { kind: "ok" });
  assert.deepEqual(checkUpdate("bot", needs({ bot: {} }), unreadable), { kind: "ok" });
  assert.deepEqual(checkUpdate("bot", needs({ app: { bot: "0.1.0" } }), unreadable), {
    kind: "ok",
  });
  // An older bot sends no declaration: nothing to check against.
  assert.deepEqual(checkUpdate("bot", undefined, unreadable), { kind: "ok" });
});

test("a declaration that was not read is unknown: a warning, never fine", () => {
  assert.deepEqual(checkUpdate("bot", { version: "0.18.0", kind: "unknown" }, KNOWN), {
    kind: "unknown",
    why: "declaration",
  });
});

test("a part whose version is not known is unknown when the minimum names it, and not otherwise", () => {
  const asked = needs({ bot: { app: "0.17.0", relay: "0.17.0" } });
  assert.deepEqual(checkUpdate("bot", asked, { ...KNOWN, relay: null }), {
    kind: "unknown",
    why: ["relay"],
  });
  assert.deepEqual(checkUpdate("bot", asked, { ...KNOWN, app: null, relay: null }), {
    kind: "unknown",
    why: ["app", "relay"],
  });
  assert.equal(
    checkUpdate("bot", needs({ bot: { app: "0.17.0" } }), { ...KNOWN, relay: null }).kind,
    "ok",
  );
});

test("a version that is no version is unknown, never fine: not newer is not the same as not older", () => {
  const asked = needs({ bot: { app: "0.17.0" } });
  for (const app of ["", "latest", "0.17", "v0.17.0", "0.17.0\n", "^0.17.0", "unknown"])
    assert.deepEqual(
      checkUpdate("bot", asked, { ...KNOWN, app }),
      { kind: "unknown", why: ["app"] },
      app,
    );
});

test("a minimum that is no version is a malformed declaration: unknown", () => {
  for (const minimum of ["", "latest", ">=0.17.0", "0.17", "1.0.0 --global"])
    assert.deepEqual(
      checkUpdate("bot", needs({ bot: { app: minimum } }), KNOWN),
      { kind: "unknown", why: "declaration" },
      minimum,
    );
});

test("a part too old wins over a part that is unknown, whichever comes first", () => {
  const asked = needs({ bot: { app: "0.17.0", relay: "0.18.0" } });
  assert.deepEqual(checkUpdate("bot", asked, { ...KNOWN, app: null }), {
    kind: "too-old",
    part: "relay",
    need: "0.18.0",
    have: "0.17.0",
  });
  assert.deepEqual(checkUpdate("bot", asked, { ...KNOWN, relay: null }), {
    kind: "unknown",
    why: ["relay"],
  });
});

test("when several parts are too old the first, in the order app, bot, relay, is the one named", () => {
  const asked = needs({ bot: { app: "0.18.0", relay: "0.18.0" } });
  assert.deepEqual(checkUpdate("bot", asked, KNOWN), {
    kind: "too-old",
    part: "app",
    need: "0.18.0",
    have: "0.17.0",
  });
});

test("the declaration is the one of the version asked: another version's is unknown", () => {
  const other = { ...needs({ bot: { app: "0.18.0" } }), version: "0.18.1" };
  assert.deepEqual(verdictOf("bot", "0.18.0", other, KNOWN), {
    kind: "unknown",
    why: "declaration",
  });
  assert.equal(verdictOf("bot", "0.18.1", other, KNOWN).kind, "too-old");
});

// ---- the sentences

test("a bot update that needs a newer app says to update the app first", () => {
  assert.deepEqual(
    wordsOf("bot", "0.18.0", { kind: "too-old", part: "app", need: "0.18.0", have: "0.17.0" }),
    {
      kind: "too-old",
      text: "Version 0.18.0 of the bot needs the app at 0.18.0 or later, and the app is 0.17.0. Update the app first.",
    },
  );
});

test("a relay too old for an update says it is updated by hand, by whoever runs it, with `pardner update`", () => {
  const words = wordsOf("bot", "0.18.0", {
    kind: "too-old",
    part: "relay",
    need: "0.18.0",
    have: "0.17.0",
  });
  assert.equal(words?.kind, "too-old");
  assert.match(
    words?.text ?? "",
    /^Version 0\.18\.0 of the bot needs the relay at 0\.18\.0 or later, and the relay is 0\.17\.0\./,
  );
  assert.match(words?.text ?? "", /by whoever runs it, by hand/);
  assert.match(words?.text ?? "", /`pardner update` on its machine/);
});

test("a bot too old for an update says to run `pardner update` on the machine that runs it", () => {
  const words = wordsOf("app", "0.18.0", {
    kind: "too-old",
    part: "bot",
    need: "0.18.0",
    have: "0.17.0",
  });
  assert.match(
    words?.text ?? "",
    /^Version 0\.18\.0 of the app needs the bot at 0\.18\.0 or later, and the bot is 0\.17\.0\./,
  );
  assert.match(words?.text ?? "", /`pardner update` on the machine that runs it/);
  assert.match(words?.text ?? "", /Update the bot first/);
});

test("an unknown says what could not be checked and that the update is not blocked", () => {
  const relay = wordsOf("bot", "0.18.0", { kind: "unknown", why: ["relay"] });
  assert.deepEqual(relay, {
    kind: "unknown",
    text: "Pardner cannot check that version 0.18.0 of the bot works with the relay: its version is not known here. The update is not blocked.",
  });
  assert.match(
    wordsOf("bot", "0.18.0", { kind: "unknown", why: ["app", "relay"] })?.text ?? "",
    /the app and the relay: their versions are not known here/,
  );
  assert.match(
    wordsOf("bot", "0.18.0", { kind: "unknown", why: "declaration" })?.text ?? "",
    /could not read what version 0\.18\.0 of the bot needs/,
  );
  assert.equal(wordsOf("bot", "0.18.0", { kind: "ok" }), undefined);
});

test("a minimum that does not read never hides a part that is too old, whichever comes first", () => {
  const verdict = checkUpdate("bot", needs({ bot: { app: "0.18.0", relay: "x" } }), {
    ...KNOWN,
    app: "0.17.0",
  });
  assert.equal(verdict.kind, "too-old");
  assert.deepEqual(
    checkUpdate("bot", needs({ bot: { app: "x", relay: "0.18.0" } }), KNOWN).kind,
    "too-old",
  );
});
