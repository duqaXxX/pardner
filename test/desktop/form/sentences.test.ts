/**
 * What each answer of a form's act says (`ChannelsModel.finishCreate` and `finishName`): the tables of
 * `ChannelsModelTests`. No sentence means the act is done and the window closes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Results } from "../../../desktop/host-interface.ts";
import { createProblem, nameProblem } from "../../../desktop/pages/form/sentences.ts";

const channel = "09".repeat(32);

test("a creation's answers have their words, and a created channel none", () => {
  const table: [Results["channels:create"], string | undefined][] = [
    [{ is: "created", channel }, undefined],
    [{ is: "not-saved", channel }, "Pardner could not save the new channel. Try again."],
    [{ is: "ended" }, "Pardner is not connected. Try again in a moment."],
    [{ is: "refused", why: "busy" }, "Another channel is being created."],
    [
      { is: "refused", why: "not-ready" },
      "Pardner is still reading your devices. Try again in a moment.",
    ],
    [
      { is: "refused", why: "bad-input" },
      "Use only lowercase letters, digits, - and _, up to 80 characters.",
    ],
    [{ is: "refused", why: "odd" }, "The new channel could not be made (odd)."],
  ];
  for (const [answer, words] of table)
    assert.equal(createProblem(answer), words, JSON.stringify(answer));
});

test("a name's answers say something plain per target, and a queued one nothing", () => {
  type Row = [Results["channels:set-name"], "channel" | "device", string | undefined];
  const table: Row[] = [
    [{ is: "queued", name: "01".repeat(16) }, "channel", undefined],
    [{ is: "queued", name: "01".repeat(16) }, "device", undefined],
    [{ is: "not-saved" }, "channel", "Pardner could not save the name. Try again."],
    [{ is: "ended" }, "device", "Pardner is not connected. Try again in a moment."],
    [
      { is: "refused", why: "bad-input" },
      "channel",
      "Use only lowercase letters, digits, - and _, up to 80 characters.",
    ],
    [
      { is: "refused", why: "bad-input" },
      "device",
      "Use up to 64 characters, with no hidden characters.",
    ],
    [
      { is: "refused", why: "not-ready" },
      "device",
      "Pardner is still reading your devices. Try again in a moment.",
    ],
    [{ is: "refused", why: "not-member" }, "channel", "This Mac is not a member of this channel."],
    [
      { is: "refused", why: "something-new" },
      "device",
      "Pardner could not set the name. Try again in a moment.",
    ],
  ];
  for (const [answer, what, words] of table)
    assert.equal(nameProblem(answer, what), words, `${what} ${JSON.stringify(answer)}`);
});
