/**
 * The first mention of a bot not set up (composer design 4, plan 5.6): when a message holds for the set-up, where the page may ask for one
 * (`canBind`), and the words of its three answers. Cases of Swift's `BotSetupModelTests` that are the composer's side, `ChannelsModelTests`
 * for `canBind` and `SessionSettingsComposerTests` for `isSetUp`.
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
) => firstMention({ reading, channel: CHANNEL_ID, canBind: true, bot: id(bot), text, ...more });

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

test("a message to a bot not set up is held for its window, one to a bot set up is sent", () => {
  assert.deepEqual(mention(withProfile(conversation(), MINI, ROOT)), { is: "ask", bot: id(MINI) });
  assert.deepEqual(mention(bound("usable")), { is: "send" });
  assert.deepEqual(mention(conversation()), { is: "send" }, "an older bot");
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
  assert.deepEqual(mention(removed, "/ status"), { is: "send" });
});

test("canBind false asks nothing and sends nothing: the text stays", () => {
  const unset = withProfile(conversation(), MINI, ROOT);
  assert.deepEqual(mention(unset, "fix it", MINI, { canBind: false }), { is: "wait" });
  assert.deepEqual(
    mention(bound("usable"), "fix it", MINI, { canBind: false }),
    { is: "send" },
    "a bot set up needs no window",
  );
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
