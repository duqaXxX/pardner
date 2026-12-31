/**
 * The relay chat's part of `pardner setup` (entry design 8): the pasted text it takes, and what it says while the bot's entry goes
 * on, over an entry whose view the test sets. The entry itself, against a relay, is `enter.test.ts`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BotEntry } from "../../../src/chat/relay/enter.ts";
import { followEntry, relayChat } from "../../../src/chat/relay/module.ts";
import { DEFAULT_INSTANCE } from "../../../src/core/instance.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { encodeEntryText } from "../../../src/protocol/entry-text.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";

const platform = createNodePlatform();
const text = {
  address: "mac-mini.local:4433",
  relay: new Uint8Array(32).fill(1),
  person: new Uint8Array(32).fill(2),
  secret: new Uint8Array(32).fill(3),
};

test("setup says where the text is, and asks for it once, hidden: the relay's address is what it writes", async () => {
  const setup = relayChat().setup?.(DEFAULT_INSTANCE);
  assert.deepEqual(setup?.intro, [
    "In the app, open Settings, Bots, Add a bot, and copy the text.",
  ]);
  assert.deepEqual(
    setup?.questions.map((q) => [q.variable, q.message, q.secret]),
    [["RELAY_ADDRESS", "Paste the text:", true]],
  );
  const check = setup?.questions[0]?.check as (answer: string) => Promise<unknown>;
  const pasted = encodeEntryText(platform, text);
  assert.deepEqual(await check(pasted), { value: "mac-mini.local:4433" });
  for (const [answer, refusal] of [
    ["hello world", "This is not a text of Pardner: copy it in the app."],
    [pasted.slice(0, -3), "This text was cut or changed: copy it again."],
    [
      encodeEntryText(platform, { ...text, person: undefined }),
      "This text is for your first Mac: paste it in Pardner.",
    ],
    [
      encodeEntryText(platform, { ...text, address: "no-port" }),
      "This is not a text of Pardner: copy it in the app.",
    ],
  ] as const) {
    assert.deepEqual(await check(answer), { refusal }, answer.slice(0, 20));
  }
});

type View = ReturnType<BotEntry["view"]>;

/** An entry whose view the test sets, and a terminal that records what it is told and asked. */
function following(how: { refused?: boolean } = {}) {
  let view: View = {
    code: undefined,
    asking: false,
    reading: false,
    closed: false,
    unanswered: false,
  };
  let changed = () => {};
  const said: string[] = [];
  const asked: string[] = [];
  const calls: string[] = [];
  let answer: (yes: boolean | Error) => void = () => assert.fail("nothing was asked");
  let finish: (how: "still-in" | "added") => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const done = new Promise<"still-in" | "added">((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const show = (next: Partial<View>) => {
    view = { ...view, ...next };
    changed();
  };
  const ended = followEntry(
    (told) => {
      changed = told;
      if (how.refused) return { refused: "damaged" };
      return {
        name: "mac-mini",
        address: "mac-mini.local:4433",
        view: () => view,
        yes: () => {
          calls.push("yes");
          show({ reading: true });
        },
        stop: () => void calls.push("stop"),
        done,
      };
    },
    {
      say: (line) => void said.push(line),
      confirm: (question) => {
        asked.push(question);
        return new Promise((resolve, reject) => {
          answer = (yes) => (yes instanceof Error ? reject(yes) : resolve(yes));
        });
      },
    },
  );
  /** Answers the open question and waits for what follows it. */
  const reply = async (yes: boolean | Error) => {
    answer(yes);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { ended, show, said, asked, calls, reply, finish: finish, fail: fail };
}

const code = new Uint8Array([7, 2, 22, 20, 26, 4, 24, 9, 27, 25, 13, 14, 3]);
const CODE_LINE = `\nType this code in the app:   ${entryCodeText(code)}\n`;
const QUESTION = 'Does the app say that "mac-mini" is added?';
const UNANSWERED_LINE =
  "Setup cannot reach the relay at mac-mini.local:4433, or the relay refuses this bot. It goes on trying; Ctrl-C stops it.";
const CLOSED_LINE = "If the app no longer asks for this code, press Ctrl-C and run setup again.";
const UNLISTED_LINE =
  "The relay's list of devices cannot be read, or does not hold this bot. Answer Yes to read it again; Ctrl-C stops setup.";

test("the code and the question are said once; a log that does not hold the bot brings the same question again", async () => {
  const f = following();
  f.show({ code });
  f.show({ code });
  f.show({ code, asking: true });
  f.show({ code, asking: true });
  assert.deepEqual(f.said, [CODE_LINE]);
  assert.deepEqual(f.asked, [QUESTION]);
  await f.reply(true);
  assert.deepEqual(f.calls, ["yes"]);
  assert.deepEqual(f.asked, [QUESTION], "not while the log is read");
  f.show({ reading: false, unlisted: true }); // the log did not hold the bot
  f.show({ reading: false });
  assert.deepEqual(f.said, [CODE_LINE, UNLISTED_LINE], "said before the question comes back");
  assert.deepEqual(f.asked, [QUESTION, QUESTION]);
  await f.reply(true);
  f.finish("added");
  assert.deepEqual(await f.ended, { name: "mac-mini", stillIn: false });
  assert.deepEqual(f.said, [CODE_LINE, UNLISTED_LINE]);
  assert.deepEqual(f.calls, ["yes", "yes"]);
});

test("No keeps nothing, and says to look at the app's list", async () => {
  const f = following();
  f.show({ code, asking: true });
  await f.reply(false);
  assert.equal(await f.ended, null);
  assert.deepEqual(f.said, [
    CODE_LINE,
    "Nothing was kept. If the app lists this bot, remove it there.",
  ]);
  assert.deepEqual(f.calls, ["stop"]);
});

test("a text closed before its code asks for another one", async () => {
  const f = following();
  f.show({ closed: true });
  assert.equal(await f.ended, "again");
  assert.deepEqual(f.said, [
    "This text is closed or was already used: make a new one in the app, and paste it here.",
  ]);
  assert.deepEqual(f.calls, ["stop"]);
});

test("a text closed after its code is said once, and the entry goes on", async () => {
  const f = following();
  f.show({ code });
  f.show({ closed: true });
  f.show({ closed: true });
  f.show({ closed: false });
  f.show({ closed: true });
  assert.deepEqual(f.said, [CODE_LINE, CLOSED_LINE]);
  assert.deepEqual(f.calls, []);
});

test("a relay that cannot be reached, or that refuses the bot, is named once", () => {
  const f = following();
  f.show({ unanswered: true });
  f.show({ unanswered: true });
  f.show({ unanswered: false });
  f.show({ unanswered: true });
  assert.deepEqual(f.said, [UNANSWERED_LINE]);
  assert.deepEqual(f.calls, []);
});

test("nothing is said while the question is open; what still holds is said after the answer", async () => {
  const f = following();
  f.show({ code, asking: true });
  f.show({ unanswered: true });
  f.show({ closed: true });
  assert.deepEqual(f.said, [CODE_LINE]);
  await f.reply(true);
  assert.deepEqual(f.said, [CODE_LINE, UNANSWERED_LINE, CLOSED_LINE]);
  assert.deepEqual(f.asked, [QUESTION]);
});

test("a bot that is still in is said to be, with no question", async () => {
  const f = following();
  f.finish("still-in");
  assert.deepEqual(await f.ended, { name: "mac-mini", stillIn: true });
  assert.deepEqual(f.said, ["This is still mac-mini: nothing to add in the app."]);
  assert.deepEqual(f.asked, []);
});

test("an entry that fails, and a question that fails, end it with their error", async () => {
  const entry = following();
  entry.fail(new Error("the disk is full"));
  await assert.rejects(entry.ended, /the disk is full/);
  const question = following();
  question.show({ code, asking: true });
  const rejected = assert.rejects(question.ended, /the folder is a link/);
  await question.reply(new Error("the folder is a link"));
  await rejected;
  assert.deepEqual(question.calls, ["stop"]);
});

test("a text the entry refuses asks for another one", async () => {
  assert.equal(await following({ refused: true }).ended, "again");
});
