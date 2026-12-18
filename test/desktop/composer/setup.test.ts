/**
 * The first mention of a bot not set up (composer design 4, plan 5.6): when a message holds for the set-up, where the page may ask for one
 * (`canBind`), and the words of its three answers. The composer's side, with
 * `canBind` and `isSetUp`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canBind,
  firstMention,
  isSetUp,
  needsSetup,
  removedFolder,
  setupNotice,
} from "../../../desktop/pages/composer/model/setup.ts";
import { shownInProse } from "../../../desktop/pages/shared/markdown/marks.ts";
import { CHANNEL_ID, conversation, devices, id, MINI, STUDIO } from "./rig.ts";
import { withBound, withProfile } from "./world.ts";

const ROOT = { name: "mini", root: "/srv/code", folders: ["demo"] };
const bound = (state: "usable" | "untrusted", unbound = false) =>
  withBound(withProfile(conversation(), MINI, ROOT), MINI, state, unbound);
const mention = (
  reading: ReturnType<typeof conversation>,
  text = "fix it",
  bot = MINI,
  more = {},
) =>
  firstMention({
    reading,
    channel: CHANNEL_ID,
    canBind: true,
    bot: id(bot),
    text,
    files: false,
    ...more,
  });

test("a bot is set up in a channel by its state or its answer, usable and not removed", () => {
  assert.equal(isSetUp(conversation(), CHANNEL_ID, id(MINI)), false);
  assert.equal(
    isSetUp(bound("usable"), CHANNEL_ID, id(MINI)),
    true,
    "a state read before any answer",
  );
  assert.equal(
    isSetUp(bound("untrusted"), CHANNEL_ID, id(MINI)),
    false,
    "the later state says the folder is not usable",
  );
  assert.equal(
    isSetUp(bound("usable", true), CHANNEL_ID, id(MINI)),
    false,
    "the folder was removed",
  );
  assert.equal(isSetUp(bound("usable"), "ff".repeat(32), id(MINI)), false, "another channel");
});

test("a bot needs its set-up when its profile carries a root and it is not set up; an older bot is sent to as before", () => {
  assert.equal(needsSetup(withProfile(conversation(), MINI, ROOT), CHANNEL_ID, id(MINI)), true);
  assert.equal(needsSetup(bound("usable"), CHANNEL_ID, id(MINI)), false);
  assert.equal(
    needsSetup(withProfile(conversation(), MINI, { name: "mini" }), CHANNEL_ID, id(MINI)),
    false,
    "no root: an older bot",
  );
  assert.equal(needsSetup(conversation(), CHANNEL_ID, id(MINI)), false, "no profile");
  assert.equal(removedFolder(bound("usable", true), CHANNEL_ID, id(MINI)), true);
  assert.equal(removedFolder(bound("usable"), CHANNEL_ID, id(MINI)), false);
});

test("a message to a bot not set up is held for its window, one to a bot set up is held for the message window", () => {
  assert.deepEqual(mention(withProfile(conversation(), MINI, ROOT)), { is: "ask", bot: id(MINI) });
  assert.deepEqual(mention(bound("usable")), { is: "start", bot: id(MINI) });
  assert.deepEqual(mention(conversation()), { is: "start", bot: id(MINI) }, "a bot with no root");
  const other = mention(withProfile(conversation(), STUDIO, ROOT), "hi", STUDIO);
  assert.deepEqual(other, { is: "ask", bot: id(STUDIO) }, "another bot gets its own window");
});

test("a bot whose folder was removed is not set up and a word to it asks for the window, but a text of / is sent", () => {
  const removed = bound("usable", true);
  assert.deepEqual(mention(removed, "fix it"), { is: "ask", bot: id(MINI) });
  assert.deepEqual(
    mention(removed, "/status"),
    { is: "send" },
    "it answers /status and /bind itself (#118)",
  );
  assert.deepEqual(
    mention(removed, "/status", MINI, { settingUp: true }),
    { is: "ask", bot: id(MINI) },
    "while its window is open the notice comes first",
  );
});

test("while the first set-up window of the bot is open a mention asks again, set up or not, so that the answer says so", () => {
  assert.deepEqual(mention(bound("usable"), "again", MINI, { settingUp: true }), {
    is: "ask",
    bot: id(MINI),
  });
});

test("while the first set-up window is open the answer is ask even where canBind is false: the notice is not lost", () => {
  const unset = withProfile(conversation(), MINI, ROOT);
  assert.deepEqual(mention(unset, "fix it", MINI, { canBind: false, settingUp: true }), {
    is: "ask",
    bot: id(MINI),
  });
  assert.deepEqual(mention(bound("usable"), "again", MINI, { canBind: false, settingUp: true }), {
    is: "ask",
    bot: id(MINI),
  });
});

test("a text is a word of the daemon when its first character is a /: a / with a mark on it is not", () => {
  const removed = bound("usable", true);
  assert.deepEqual(mention(removed, "/\u0301status"), { is: "ask", bot: id(MINI) });
  assert.deepEqual(mention(removed, "/\u200dx"), { is: "ask", bot: id(MINI) }, "joiner");
  // `/ status` is a prompt to the bot, which needs its set-up for one: the set-up window, as any prompt's.
  assert.deepEqual(mention(removed, "/ status"), { is: "ask", bot: id(MINI) });
  assert.deepEqual(mention(removed, "/status"), { is: "send" });
});

test("canBind false asks nothing and sends nothing: the text stays", () => {
  const unset = withProfile(conversation(), MINI, ROOT);
  assert.deepEqual(mention(unset, "fix it", MINI, { canBind: false }), { is: "wait" });
  assert.deepEqual(
    mention(bound("usable"), "fix it", MINI, { canBind: false }),
    { is: "send" },
    "a channel that takes no window sends as it did",
  );
});

test("a bot set up gets the message window for any text but a word or a shell command", () => {
  const set = bound("usable");
  for (const text of [
    "fix it",
    "look at /etc/hosts",
    "`/model x`",
    "a ! b",
    "Fix\n/model",
    "\u{1f600}",
  ])
    assert.deepEqual(mention(set, text), { is: "start", bot: id(MINI) }, JSON.stringify(text));
});

test("a text that starts with / or ! goes as it did, also after the blanks the bot strips", () => {
  const set = bound("usable");
  const blanks = ["", " ", "\t", "\n", "\u00a0", "\u2003", "\u3000", "\u001c", "\u0085", "  \n "];
  for (const blank of blanks)
    for (const word of ["/model x", "!ls", "/status", "!", "! ", "!\n"])
      assert.deepEqual(
        mention(set, `${blank}${word}`),
        { is: "send" },
        JSON.stringify(blank + word),
      );
  // `!` alone is a shell command with none after it, which the bot answers as invalid: it is no prompt.
  // U+FEFF and a zero width space are no blank to Python's `strip`: `\uFEFF/model` is a prompt.
  assert.deepEqual(mention(set, "\ufeff/model x"), { is: "start", bot: id(MINI) });
  assert.deepEqual(mention(set, "\u200b/model x"), { is: "start", bot: id(MINI) });
});

test("a `/` that is no word is a prompt: it opens the window, as the bot reads it", () => {
  const set = bound("usable");
  for (const text of ["/", " /", "/ ", "/ model x", "/\n", "\n/\nmodel", "\u3000/\u3000x"])
    assert.deepEqual(mention(set, text), { is: "start", bot: id(MINI) }, JSON.stringify(text));
});

test("a message with files is a prompt whatever its text: the bot reads it literally, never as a word", () => {
  const set = bound("usable");
  for (const text of ["/model x", "!ls", "!", "  /status", "/bind", "fix it"])
    assert.deepEqual(
      mention(set, text, MINI, { files: true }),
      { is: "start", bot: id(MINI) },
      JSON.stringify(text),
    );
  // A window that cannot be asked for still sends it as it did.
  assert.deepEqual(mention(set, "/model x", MINI, { files: true, canBind: false }), {
    is: "send",
  });
});

test("a bot that needs its first set-up gets that window alone, whatever the text (D2)", () => {
  const unset = withProfile(conversation(), MINI, ROOT);
  assert.deepEqual(mention(unset, "fix it"), { is: "ask", bot: id(MINI) });
  assert.deepEqual(mention(unset, "fix it", MINI, { canBind: false }), { is: "wait" });
});

test("canBind: the device list read and the channel not in faulted", () => {
  const read = devices();
  assert.equal(canBind(read, { faulted: [] }, CHANNEL_ID), true);
  assert.equal(canBind(read, { faulted: [CHANNEL_ID] }, CHANNEL_ID), false);
  assert.equal(
    canBind(read, { faulted: ["ee".repeat(32)] }, CHANNEL_ID),
    true,
    "another channel's fault",
  );
  assert.equal(
    canBind(undefined, { faulted: [] }, CHANNEL_ID),
    false,
    "not before the log is read",
  );
  assert.equal(canBind({ ...read, rows: [] }, { faulted: [] }, CHANNEL_ID), false);
  assert.equal(
    canBind(read, undefined, CHANNEL_ID),
    true,
    "no channels state yet: nothing is faulted",
  );
});

test("the words of the three answers of window:open", () => {
  assert.equal(setupNotice({ is: "opened" }, "mini"), undefined);
  assert.equal(setupNotice({ is: "setting-up" }, "mini"), "mini is being set up in this channel.");
  assert.equal(setupNotice({ is: "busy" }, "mini"), "Close the open window to set up mini.");
  assert.equal(setupNotice(undefined, "mini"), undefined, "an answer that is none says nothing");
  const spoof = "mi\u202eni";
  assert.notEqual(shownInProse(spoof), spoof, "the name has a direction control to mark");
  assert.equal(
    setupNotice({ is: "setting-up" }, spoof),
    `${shownInProse(spoof)} is being set up in this channel.`,
  );
  assert.equal(
    setupNotice({ is: "busy" }, spoof),
    `Close the open window to set up ${shownInProse(spoof)}.`,
  );
});
