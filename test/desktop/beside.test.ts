/**
 * The main process's `beside` (#575): the link's `channels:send` as the app holds it adds it to a prompt while `askBeside` is No,
 * whoever asked for the send, and to nothing else.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArgOf, Prefs } from "../../desktop/host-interface.ts";
import { markingBeside } from "../../desktop/main/beside.ts";
import { DEFAULT_PREFS } from "../../desktop/main/prefs.ts";
import type { Sender } from "../../desktop/main/router.ts";

type Message = ArgOf<"channels:send">["message"];

const FROM = {} as Sender;
const PROMPT: Message = { is: "prompt", channel: "c", bot: "b", text: "t", files: [] };

/** The wrapped link over settings the test changes; `sent` is what reached the link. */
function rig(askBeside = true) {
  const sent: Message[] = [];
  const prefs: Prefs = { ...DEFAULT_PREFS, askBeside };
  const link = markingBeside(
    {
      send: async (_from, { message }) => {
        sent.push(message);
        return { is: "ended" as const };
      },
    },
    { get: async () => prefs },
  );
  const send = (message: Message) => link.send(FROM, { message });
  return { sent, prefs, send };
}

test("with the setting No a prompt carries beside, a composer's and a panel's alike", async () => {
  const r = rig(false);
  const panel: Message = { ...PROMPT, panel: "files", thread: { device: "d", name: "n" } };
  assert.deepEqual(await r.send(PROMPT), { is: "ended" }, "the link's answer comes back");
  await r.send(panel);
  assert.deepEqual(r.sent, [
    { ...PROMPT, beside: true },
    { ...panel, beside: true },
  ]);
});

test("with the setting Yes a prompt is sent as it came", async () => {
  const r = rig();
  await r.send(PROMPT);
  assert.deepEqual(r.sent, [PROMPT]);
});

test("a message that is no prompt carries no beside", async () => {
  const r = rig(false);
  const reply: Message = {
    is: "reply",
    channel: "c",
    request: { device: "d", name: "n" },
    answer: { type: "hold", send: true },
  };
  await r.send(reply);
  assert.deepEqual(r.sent, [reply]);
});

test("each send reads the setting as it is then", async () => {
  const r = rig();
  await r.send(PROMPT);
  r.prefs.askBeside = false;
  await r.send(PROMPT);
  r.prefs.askBeside = true;
  await r.send(PROMPT);
  assert.deepEqual(
    r.sent.map((m) => "beside" in m),
    [false, true, false],
  );
});
