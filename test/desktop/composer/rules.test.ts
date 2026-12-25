/**
 * The rules main and the pages share (`app/composer-rules.ts`): the limits of a message's files with their refusal words
 * (attachments and images), `uniqueNames`, the contract's check of an assembled message,
 * and the join of a put back (hold and put back).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  endsNoWork,
  fitsAsPicture,
  isSendable,
  LIMITS,
  opensThread,
  type Piece,
  putBack,
  refusal,
  startsThread,
  tooLarge,
  uniqueNames,
} from "../../../app/composer-rules.ts";
import { MAX_FILE } from "../../../app/host-interface.ts";
import { parseCommand, SHELL_PREFIX, WORD } from "../../../src/core/commands.ts";
import { SEAL_OVERHEAD } from "../../../src/protocol/files.ts";
import { hexOf } from "../reading/fixtures.ts";

const MIB = 1024 * 1024;
const picture = (name: string, size = 10): Piece => ({ name, type: "image/png", size });
const file = (name: string, size = 10): Piece => ({ name, type: "text/plain", size });

test("the figures are the Swift app's", () => {
  assert.deepEqual(LIMITS, {
    pictures: 10,
    picturesBytes: 15 * MIB,
    pictureBytes: 7_500_000,
    pictureSide: 8000,
    file: 100 * MIB,
    message: 256 * MIB,
  });
  assert.equal(SEAL_OVERHEAD, 16);
  assert.equal(
    LIMITS.file - SEAL_OVERHEAD,
    MAX_FILE,
    "the contract's largest file is the limit less the tag",
  );
});

test("a file is sealed at its bytes plus 16: the limit holds at 100 MiB less 16 and not one byte more", () => {
  assert.equal(refusal(file("a.zip", 100 * MIB - SEAL_OVERHEAD), []), undefined);
  assert.equal(refusal(file("a.zip", 100 * MIB - SEAL_OVERHEAD + 1), []), tooLarge("a.zip"));
  assert.equal(tooLarge("a.zip"), "“a.zip” is over 100 MiB, the most one file can be.");
});

test("a picture is held as a file is: the same size limit, before the count", () => {
  assert.equal(refusal(picture("p.png", 100 * MIB), []), tooLarge("p.png"));
});

test("ten pictures fit, the eleventh does not, and a file is no picture", () => {
  const held = Array.from({ length: 9 }, (_, i) => picture(`${i}.png`));
  assert.equal(refusal(picture("9.png"), held), undefined, "the tenth");
  assert.equal(
    refusal(picture("10.png"), [...held, picture("9.png")]),
    "A message can hold 10 images at most.",
  );
  assert.equal(refusal(file("n.txt"), [...held, picture("9.png")]), undefined);
});

test("the four types are pictures, any other is a file", () => {
  for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
    const held = Array.from({ length: 10 }, (_, i) => ({ name: `${i}`, type, size: 1 }));
    assert.equal(
      refusal({ name: "x", type, size: 1 }, held),
      "A message can hold 10 images at most.",
    );
  }
  const held = Array.from({ length: 10 }, (_, i) => picture(`${i}.png`));
  for (const type of ["image/tiff", "image/svg+xml", "application/pdf", "text/plain"])
    assert.equal(refusal({ name: "x", type, size: 1 }, held), undefined, type);
});

test("the pictures of a message add up to 15 MiB unsealed, at the limit and one past", () => {
  const held = [picture("a.png", 8 * MIB)];
  assert.equal(refusal(picture("b.png", 7 * MIB), held), undefined, "15 MiB exactly");
  assert.equal(
    refusal(picture("b.png", 7 * MIB + 1), held),
    "The images of a message can add up to 15 MiB at most.",
  );
  const four = Array.from({ length: 3 }, (_, i) => picture(`${i}.png`, 4 * MIB));
  assert.equal(
    refusal(picture("3.png", 4 * MIB), four),
    "The images of a message can add up to 15 MiB at most.",
  );
});

test("the files of a message add up to 256 MiB sealed, at the limit and one past", () => {
  const each = 100 * MIB - SEAL_OVERHEAD;
  const held = [file("a", each), file("b", each)];
  // 2 * 100 MiB sealed, 56 MiB left: a file of 56 MiB less its tag fits and one byte more does not.
  assert.equal(refusal(file("c", 56 * MIB - SEAL_OVERHEAD), held), undefined);
  assert.equal(
    refusal(file("c", 56 * MIB - SEAL_OVERHEAD + 1), held),
    "The files of a message can add up to 256 MiB at most.",
  );
});

test("the first refusal is the file's own, then the pictures', then the message's", () => {
  const held = [picture("a.png", 15 * MIB)];
  assert.equal(
    refusal(picture("b.png", 1), held),
    "The images of a message can add up to 15 MiB at most.",
  );
});

test("a picture fits at 7,500,000 bytes and 8,000 pixels a side, not past either", () => {
  assert.ok(fitsAsPicture(7_500_000, 8000));
  assert.ok(!fitsAsPicture(7_500_001, 8000));
  assert.ok(!fitsAsPicture(7_500_000, 8001));
  assert.ok(fitsAsPicture(0, 1));
});

test("uniqueNames gives a repeated name the next free number before its extension", () => {
  assert.deepEqual(uniqueNames(["a.png", "a.png", "a 2.png"]), ["a.png", "a 3.png", "a 2.png"]);
  assert.deepEqual(uniqueNames(["a 2.png", "a.png", "a.png"]), ["a 2.png", "a.png", "a 3.png"]);
  assert.deepEqual(uniqueNames(["a", "a", "a"]), ["a", "a 2", "a 3"], "no extension");
  assert.deepEqual(uniqueNames(["x.tar.gz", "x.tar.gz"]), ["x.tar.gz", "x.tar 2.gz"]);
  assert.deepEqual(uniqueNames([]), []);
});

test("uniqueNames keeps the case and a dot at the start as a name", () => {
  assert.deepEqual(uniqueNames(["A.png", "a.png", "A.png"]), ["A.png", "a.png", "A 2.png"]);
  assert.deepEqual(
    uniqueNames([".env", ".env"]),
    [".env", ".env 2"],
    "no extension, not an empty base",
  );
});

test("an assembled message is the contract's: a good one passes, the shapes the contract refuses do not", () => {
  const channel = hexOf(1, 32);
  const text = { is: "text", channel, text: "hi", files: [] };
  assert.ok(isSendable(text));
  assert.ok(isSendable({ is: "prompt", channel, bot: hexOf(2, 32), text: "hi", files: [] }));
  assert.ok(
    isSendable({
      is: "prompt",
      channel,
      bot: hexOf(2, 32),
      text: "a",
      files: [{ bytes: new Uint8Array(1), type: "image/png", name: "a.png" }],
      images: [{ name: "a.png" }],
    }),
  );
  // The list's order is the images' order: no entry carries an `at`, a text to people included.
  const picture = [{ bytes: new Uint8Array(1), type: "image/png", name: "a.png" }];
  assert.ok(isSendable({ ...text, files: picture, images: [{ name: "a.png" }] }));
  assert.ok(!isSendable({ ...text, files: picture, images: [{ at: 0, name: "a.png" }] }));
  assert.ok(
    !isSendable({
      is: "prompt",
      channel,
      bot: hexOf(2, 32),
      text: "a",
      files: picture,
      images: [{ at: 1, name: "a.png" }],
    }),
  );
  assert.ok(!isSendable({ ...text, is: "other" }));
  assert.ok(!isSendable({ ...text, extra: 1 }), "no field the contract does not name");
  assert.ok(!isSendable({ ...text, channel: "ab" }));
  assert.ok(!isSendable({ ...text, text: "x".repeat(1_048_577) }));
  assert.ok(!isSendable({ ...text, files: [{ bytes: new Uint8Array(1), type: "", name: "a" }] }));
  assert.ok(!isSendable(null));
  assert.ok(!isSendable(undefined));
});

test("a put back into an empty draft gives the held message as it was, its label with it", () => {
  const held = { text: "fix it", label: "bot", files: ["h"] };
  for (const empty of ["", "  ", " \n\t"])
    assert.deepEqual(putBack(held, { text: empty, files: ["d"] }), {
      text: "fix it",
      label: "bot",
      files: ["h", "d"],
    });
});

test("a put back into a draft with text joins the two with a blank line, the held one in front, its files first", () => {
  const held = { text: "fix it", label: "bot", files: ["h"] };
  assert.deepEqual(putBack(held, { text: "new", files: ["d"] }), {
    text: "fix it\n\nnew",
    label: "bot",
    files: ["h", "d"],
  });
});

test("a blank held text adds nothing to the draft's, its files and label still come back", () => {
  const held = { text: "  ", label: "bot", files: ["h"] };
  assert.deepEqual(putBack(held, { text: "typed", files: [] }), {
    text: "typed",
    label: "bot",
    files: ["h"],
  });
});

test("a repeated name stays within the contract's 255 units: the base is trimmed before the suffix, the extension kept", () => {
  const name = `${"a".repeat(251)}.png`;
  const [first, second, third] = uniqueNames([name, name, name]);
  assert.equal(first, name);
  assert.equal(second, `${"a".repeat(249)} 2.png`);
  assert.equal(third, `${"a".repeat(249)} 3.png`);
  for (const given of [first, second, third]) assert.equal((given as string).length, 255);
});

test("a trimmed name is trimmed on whole characters and still skips a name another holds", () => {
  const emoji = "😀"; // two units
  const name = `ab${emoji.repeat(124)}.png`; // 254 units: the suffix leaves room for 249 of the base, an odd cut
  const [, second] = uniqueNames([name, name]);
  assert.ok((second as string).length <= 255);
  assert.doesNotThrow(() => encodeURIComponent(second as string), "no half of a pair");
  assert.ok((second as string).endsWith(" 2.png"));
  const long = `${"b".repeat(255)}`;
  const taken = `${"b".repeat(253)} 2`;
  const got = uniqueNames([long, long, taken]);
  assert.deepEqual(
    got.map((n) => n.length),
    [255, 255, 255],
  );
  assert.equal(new Set(got).size, 3, "the number moves on past a name another file holds");
});

test("the 257th file is refused with the contract's count", () => {
  const held = Array.from({ length: 256 }, (_, i) => file(`f${i}`, 1));
  assert.equal(refusal(file("one more", 1), held.slice(0, 255)), undefined);
  assert.equal(refusal(file("one more", 1), held), "A message can hold 256 files at most.");
});

test("a labelled message opens a thread unless the bot reads it as a word or a shell command, and a message with files always does", () => {
  for (const text of [
    "fix it",
    "`/model x`",
    "a ! b",
    "Fix\n/model",
    "/",
    "/ x",
    " / x",
    "/\n",
    "\ufeff/model",
  ])
    assert.equal(startsThread(text, false), true, JSON.stringify(text));
  for (const text of ["/model x", "!", "!ls", "! ls", "  /status", "\u3000!x", "\n/model\nx"])
    assert.equal(startsThread(text, false), false, JSON.stringify(text));
  for (const text of ["/model x", "!", "fix it", ""])
    assert.equal(startsThread(text, true), true, JSON.stringify(text));
});

test("a prompt ends no work exactly where the bot reads a word of its own in it, a settings word, or an upkeep command", () => {
  const own = Object.values(WORD).filter((word) => word !== SHELL_PREFIX);
  for (const word of [...own, "bypass"])
    for (const text of [
      `/${word}`,
      ` /${word.toUpperCase()}  `,
      `/${word} on`,
      `/${word}\nsome text`,
    ]) {
      const read = parseCommand(text);
      assert.equal(endsNoWork(text, false), read?.kind !== "passthrough", JSON.stringify(text));
    }
  for (const text of ["/model", "/effort high", "/advisor\nopus"])
    assert.equal(endsNoWork(text, false), true, JSON.stringify(text));
  // The agent's commands that report on the session or compact it notify nothing, with or without arguments.
  for (const text of [
    "/context",
    "/context all",
    "/usage",
    "/cost",
    "/stats",
    "/compact",
    "/Compact keep the plan",
  ])
    assert.equal(endsNoWork(text, false), true, JSON.stringify(text));
  // A shell command's output is answered by the agent, as is any other command of its own.
  for (const text of [
    "!ls",
    "status",
    "/review",
    "/usage-credits",
    "/ status",
    "`/status`",
    "/statusline",
  ])
    assert.equal(endsNoWork(text, false), false, JSON.stringify(text));
  assert.equal(endsNoWork("/status", true), false, "with files the bot reads the text literally");
});

test("a mention opens a thread unless the bot answers it as its own word", () => {
  const opens = [
    "fix it",
    "/review",
    "/compact",
    "/context",
    "!ls",
    "/ fix it",
    "/",
    "/status now",
    "/modelx",
  ];
  for (const text of opens) assert.equal(opensThread(text, false), true, JSON.stringify(text));
  const words = ["/status", " /Model opus", "/plan on", "/bind demo", "/status ", "!", " ! "];
  for (const text of words) assert.equal(opensThread(text, false), false, JSON.stringify(text));
  for (const text of words) assert.equal(opensThread(text, true), true, "a file makes it a prompt");
});
