/** The words and the button of the versions the pages show (`desktop/pages/updates/view.ts`): every state of a bot has its line. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BotVersion, Versions } from "../../../desktop/host-interface.ts";
import {
  anyUpdate,
  botLine,
  botNotes,
  phaseLine,
  RELAY_BY_HAND,
  TERMINAL_SENTENCE,
  updateBlock,
  updateCall,
  versionWord,
} from "../../../desktop/pages/updates/view.ts";

const bot = (more: Partial<BotVersion> = {}): BotVersion => ({
  bot: "ab".repeat(32),
  served: true,
  version: "0.17.0",
  newer: "0.18.0",
  phase: { kind: "idle" },
  relays: [],
  old: false,
  asking: false,
  ...more,
});

test("a part with no version known says `unknown`, and a development build is marked with its commit", () => {
  assert.equal(versionWord(bot()), "0.17.0");
  assert.equal(versionWord(bot({ build: "abc1234" })), "0.17.0 (dev abc1234)");
  const { version: _, ...none } = bot();
  assert.equal(versionWord(none), "unknown");
  assert.equal(versionWord({ ...none, build: "abc1234" }), "unknown (dev abc1234)");
  assert.equal(versionWord(undefined), "unknown");
});

test("the bot's row says what it would update from and to", () => {
  assert.equal(botLine(bot()), "Update 0.17.0 to 0.18.0");
  assert.equal(botLine(bot({ newer: undefined })), undefined);
  const { version: _, ...none } = bot();
  assert.equal(botLine(none), "Update unknown to 0.18.0");
  // A dev pack is not offered the release: its row says what it runs, with no Update line.
  assert.equal(botLine(bot({ build: "abc1234" })), undefined);
});

test("the button is offered for a bot that names `updates`, has a newer version and no reason against it", () => {
  assert.deepEqual(updateCall(bot()), { label: "Update", disabled: false });
  assert.equal(updateCall(bot({ newer: undefined })), undefined);
  assert.equal(updateCall(bot({ served: false })), undefined);
  assert.equal(updateCall(bot({ blocked: "This copy updates outside the chat." })), undefined);
  // A dev pack is updated by hand, from its repository: the docs say it has no Update.
  assert.equal(updateCall(bot({ build: "abc1234" })), undefined);
});

test("while an update runs, or is asked, the button is off and says so", () => {
  for (const more of [
    { asking: true },
    { phase: { kind: "installing", version: "0.18.0" } as const },
    { phase: { kind: "restarting", version: "0.18.0" } as const },
  ])
    assert.deepEqual(updateCall(bot(more)), { label: "Updating…", disabled: true });
  // A failed one can be asked again.
  assert.equal(
    updateCall(bot({ phase: { kind: "failed", version: "0.18.0", text: "npm failed" } }))?.disabled,
    false,
  );
});

test("a bot that is offline is not told to update: its button is off, with the reason", () => {
  assert.deepEqual(updateCall(bot({ old: true })), {
    label: "Update",
    disabled: true,
    reason: "This bot is not connected now.",
  });
});

test("the block of a part is null today, and a block that is not null turns the button off with its reason", () => {
  assert.equal(updateBlock({ is: "bot", bot: bot() }), null);
  assert.deepEqual(
    updateCall(bot(), (part) => (part.is === "bot" ? "Needs a newer app." : null)),
    { label: "Update", disabled: true, reason: "Needs a newer app." },
  );
  // A block never gives a button to a part that has none.
  assert.equal(
    updateCall(bot({ served: false }), () => "Needs a newer app."),
    undefined,
  );
});

test("each phase has its line, and an idle bot has none", () => {
  assert.equal(phaseLine(bot()), undefined);
  assert.equal(
    phaseLine(bot({ phase: { kind: "installing", version: "0.18.0" } })),
    "Installing 0.18.0…",
  );
  assert.equal(
    phaseLine(bot({ phase: { kind: "restarting", version: "0.18.0" } })),
    "Restarting on 0.18.0…",
  );
  assert.equal(
    phaseLine(
      bot({ phase: { kind: "restarting", version: "0.18.0", note: "One did not restart." } }),
    ),
    "Restarting on 0.18.0… One did not restart.",
  );
  assert.equal(
    phaseLine(bot({ phase: { kind: "failed", version: "0.18.0", text: "npm failed." } })),
    "The update to 0.18.0 failed. npm failed.",
  );
});

test("the sentence for a bot that cannot be updated here names the command and the machine", () => {
  assert.match(TERMINAL_SENTENCE, /pardner update/);
  assert.match(TERMINAL_SENTENCE, /terminal on the bot's machine/);
});

test("what a relay's row says when a newer version is out names the command and that it is by hand", () => {
  assert.equal(
    RELAY_BY_HAND,
    "A newer version is out. A relay is updated by hand, on the machine that runs it, with `pardner update`.",
  );
});

test("the dot of the sidebar shows while some bot can be updated from the app, and not for one that cannot", () => {
  const some = (...bots: BotVersion[]): Versions => ({ bots });
  assert.equal(anyUpdate(some(bot())), true);
  assert.equal(anyUpdate(some(bot({ newer: undefined }), bot())), true);
  assert.equal(anyUpdate(some(bot({ newer: undefined }))), false);
  assert.equal(anyUpdate(some(bot({ blocked: "outside" }))), false);
  assert.equal(anyUpdate(some(bot({ served: false }))), false);
  assert.equal(anyUpdate(some(bot({ build: "abc1234" }))), false);
  // The same bots the notification and the banner count: idle or failed, not one that installs or restarts.
  assert.equal(anyUpdate(some(bot({ phase: { kind: "installing", version: "0.18.0" } }))), false);
  assert.equal(anyUpdate(some(bot({ phase: { kind: "restarting", version: "0.18.0" } }))), false);
  assert.equal(
    anyUpdate(some(bot({ phase: { kind: "failed", version: "0.18.0", text: "npm failed." } }))),
    true,
  );
  assert.equal(anyUpdate(some()), false);
  assert.equal(anyUpdate(undefined), false);
});

test("a refusal that the bot also gives as `blocked` is one note", () => {
  const same = "This copy also runs a relay, and a relay is updated by hand.";
  assert.deepEqual(botNotes(bot({ refusal: same, blocked: same })), [same]);
});
