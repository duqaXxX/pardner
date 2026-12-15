/**
 * What a composer decides before a send (composer design 2): where the message goes and of which kind, the checks in their order,
 * the message with its `[Image N]` words and `at` offsets, the size of its body, one send at a time, and what a failure gives back.
 * The five cases, commands and size, and the images' `outgoing`, names and limits.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isSendable, MAX_BODY, restoreAfterFailure } from "../../../desktop/composer-rules.ts";
import {
  availabilityOf,
  disabledLine,
} from "../../../desktop/pages/composer/model/availability.ts";
import { failureLine, SENT_THREW } from "../../../desktop/pages/composer/model/failure.ts";
import { IDLE, press, released } from "../../../desktop/pages/composer/model/gate.ts";
import {
  assemble,
  bodySize,
  type Draft,
  type DraftPiece,
} from "../../../desktop/pages/composer/model/outgoing.ts";
import {
  type Context,
  canSend,
  plan,
  sendCase,
} from "../../../desktop/pages/composer/model/send.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  BOBS,
  CHANNEL_ID,
  CHANNEL_PLACE,
  context,
  conversation,
  devices,
  draft,
  id,
  MINE,
  MINI,
  PEOPLE,
  REMOVED,
  STUDIO,
  threadPlace,
} from "./rig.ts";

const MIB = 1024 * 1024;
const picture = (name: string, marker?: string, size = 10): DraftPiece => ({
  id: `p-${name}-${marker ?? ""}`,
  name,
  type: "image/png",
  size,
  ...(marker && { marker }),
});
const chip = (name: string): DraftPiece => ({ id: `c-${name}`, name, type: "text/plain", size: 4 });

/** What `plan` says to send, with the test's own check that it is one message. */
function sent(ctx: Context, d = draft("")) {
  const made = plan(ctx, d);
  assert.equal(made.is, "send", JSON.stringify(made));
  assert.ok(made.is === "send");
  return made;
}

function refused(ctx: Context, d: ReturnType<typeof draft>) {
  const made = plan(ctx, d);
  assert.equal(made.is, "refused", JSON.stringify(made));
  assert.ok(made.is === "refused");
  return made.notice;
}

// The five cases

test("the channel with a label sends a prompt to the bot, kind 2, and opens a thread", () => {
  const ctx = context();
  const d = draft("fix it", { label: id(MINI) });
  assert.deepEqual(sendCase(ctx, d), { is: "prompt", bot: id(MINI) });
  const made = sent(ctx, d);
  assert.deepEqual(made.message, {
    is: "prompt",
    channel: CHANNEL_ID,
    bot: id(MINI),
    text: "fix it",
  });
  assert.equal("thread" in made.message, false, "no thread: it opens one");
  assert.equal(made.kind, 2);
});

test("the channel with no label sends a text, kind 1", () => {
  const ctx = context();
  const made = sent(ctx, draft("hello all"));
  assert.deepEqual(made.message, { is: "text", channel: CHANNEL_ID, text: "hello all" });
  assert.equal(made.kind, 1);
  assert.deepEqual(sendCase(ctx, draft("hello all")), { is: "text" });
});

test("a thread whose root went to an own active bot sends a prompt to it, in the thread, and the label is not used", () => {
  const ctx = context(threadPlace(MINE));
  for (const label of [undefined, id(STUDIO)]) {
    const made = sent(ctx, draft("and the docs", { ...(label && { label }) }));
    assert.equal(made.kind, 2);
    assert.deepEqual(made.message, {
      is: "prompt",
      channel: CHANNEL_ID,
      bot: id(MINI),
      thread: { device: id(1), name: hexOf(1, 16) },
      text: "and the docs",
    });
  }
});

test("a thread whose root went to a removed bot has no kind: the field is off with its line", () => {
  const ctx = context(threadPlace(REMOVED));
  assert.deepEqual(availabilityOf(ctx), { is: "bot-removed" });
  assert.equal(disabledLine(availabilityOf(ctx)), "This bot was removed from your devices.");
  assert.deepEqual(sendCase(ctx, draft("hi")), { is: "none" });
  assert.deepEqual(plan(ctx, draft("hi")), { is: "nothing" });
});

test("any other thread sends a text in the thread, kind 1", () => {
  for (const key of [BOBS, PEOPLE]) {
    const ctx = context(threadPlace(key));
    const made = sent(ctx, draft("me too"));
    assert.equal(made.kind, 1);
    assert.deepEqual(made.message, {
      is: "text",
      channel: CHANNEL_ID,
      thread: { device: key.slice(0, 64), name: key.slice(64) },
      text: "me too",
    });
  }
});

test("the root of a bot that is in no devices row at all is another thread's: a text", () => {
  const ctx = context(threadPlace(MINE), {
    devices: { ...devices(), rows: devices().rows.slice(0, 1) },
  });
  assert.deepEqual(sendCase(ctx, draft("x")), { is: "text" });
});

test("every composer waits for the device list, and a thread for its root", () => {
  const waiting = context(CHANNEL_PLACE, { devices: undefined });
  assert.deepEqual(availabilityOf(waiting), { is: "reading-devices" });
  assert.equal(disabledLine(availabilityOf(waiting)), "Reading your devices…");
  assert.deepEqual(plan(waiting, draft("hi")), { is: "nothing" });
  const empty = context(CHANNEL_PLACE, { devices: { ...devices(), rows: [] } });
  assert.deepEqual(
    availabilityOf(empty),
    { is: "reading-devices" },
    "a list with no row is not read",
  );
  const unknown = context(threadPlace("ab"));
  assert.deepEqual(availabilityOf(unknown), { is: "reading-thread" });
  assert.equal(disabledLine(availabilityOf(unknown)), "Reading this thread…");
  assert.equal(disabledLine({ is: "ready" }), undefined);
  assert.deepEqual(plan(unknown, draft("hi")), { is: "nothing" });
});

// The checks, in their order

test("a command with no bot is refused, and a leading space sends it as text", () => {
  const ctx = context();
  assert.equal(
    refused(ctx, draft("/bind x")),
    "Mention a bot to send it a command. To send people text that starts with / or !, begin it with a space.",
  );
  assert.equal(sent(ctx, draft(" /bind x")).kind, 1);
  assert.equal(
    refused(context(threadPlace(PEOPLE)), draft("!ls")),
    "Commands go to a bot: use a session's thread.",
  );
  assert.equal(sent(context(threadPlace(MINE)), draft("/compact")).kind, 2, "a bot reads commands");
  assert.equal(sent(ctx, draft("!ls", { label: id(MINI) })).kind, 2);
});

const IN_THREAD = "/bind works in the channel, not inside a thread.";
const FROM_SIDEBAR = "Open Channel Settings from the sidebar to choose a folder.";

test("a bare /bind to a bot of the channel opens the channel's settings and sends nothing", () => {
  const ctx = context(CHANNEL_PLACE, { opensSettings: true });
  // The command word is read as the bot's parser reads it: any case, blanks around it, nothing after it but blanks or empty code marks.
  for (const text of ["/bind", "/BIND", " /bind", "/bind  ", "/bind\n", "/bind ``"])
    assert.deepEqual(
      plan(ctx, draft(text, { label: id(MINI) })),
      { is: "settings", channel: CHANNEL_ID },
      JSON.stringify(text),
    );
  const panel = context(
    { channel: CHANNEL_ID, panel: true },
    { addressed: id(MINI), opensSettings: true },
  );
  assert.deepEqual(plan(panel, draft("/bind")), { is: "settings", channel: CHANNEL_ID });
});

test("a /bind with a folder, and every other word, is sent to the bot as before", () => {
  const ctx = context(CHANNEL_PLACE, { opensSettings: true });
  for (const text of [
    "/bind demo",
    "/bind `demo`",
    "/bind\ndemo",
    "/bindx",
    "/binding",
    "/unbind",
    "/model x",
  ])
    assert.equal(sent(ctx, draft(text, { label: id(MINI) })).kind, 2, text);
});

test("a bare /bind with no bot to receive it keeps the refusal of a command with no bot", () => {
  const ctx = context(CHANNEL_PLACE, { opensSettings: true });
  assert.match(refused(ctx, draft("/bind")), /^Mention a bot to send it a command\./);
  assert.equal(sent(ctx, draft(" /bind")).kind, 1, "a leading space sends it as text");
  assert.equal(
    refused(context(CHANNEL_PLACE, { opensSettings: true }), draft("/bind", { label: id(4) })),
    "This bot was removed from your devices.",
    "a bot that is gone is told first",
  );
});

test("a window that cannot open the settings refuses a bare /bind with where to find them, and still sends /bind with a folder", () => {
  const ctx = context();
  assert.equal(refused(ctx, draft("/bind", { label: id(MINI) })), FROM_SIDEBAR);
  assert.equal(refused(ctx, draft("/bind ``", { label: id(MINI) })), FROM_SIDEBAR);
  assert.equal(sent(ctx, draft("/bind demo", { label: id(MINI) })).kind, 2);
});

test("a /bind in a session's thread is refused with the words of the bot, with a folder or not", () => {
  for (const ctx of [
    context(threadPlace(MINE)),
    context(threadPlace(MINE), { opensSettings: true }),
  ])
    for (const text of ["/bind", "/BIND", "/bind demo", " /bind"])
      assert.equal(refused(ctx, draft(text)), IN_THREAD, text);
  const ctx = context(threadPlace(MINE));
  assert.equal(sent(ctx, draft("/unbind")).kind, 2, "another word is the bot's to answer");
  assert.equal(sent(ctx, draft("/bindx")).kind, 2);
  // A thread that holds no bot's session keeps its own refusal of every command.
  assert.equal(
    refused(context(threadPlace(PEOPLE)), draft("/bind")),
    "Commands go to a bot: use a session's thread.",
  );
  assert.deepEqual(
    plan(context(threadPlace(REMOVED)), draft("/bind")),
    { is: "nothing" },
    "a removed bot's thread is off",
  );
});

test("a label whose bot is gone is refused with the removed line, and so is one that is no bot of the list", () => {
  const ctx = context();
  assert.equal(
    refused(ctx, draft("hi", { label: id(4) })),
    "This bot was removed from your devices.",
  );
  assert.equal(
    refused(ctx, draft("hi", { label: id(77) })),
    "This bot was removed from your devices.",
  );
});

test("the label check comes before the command check", () => {
  assert.equal(
    refused(context(), draft("/stop", { label: id(4) })),
    "This bot was removed from your devices.",
  );
});

test("the panel's composer sends to the bot it was addressed to, never text to the channel's people", () => {
  const panel = { channel: CHANNEL_ID, panel: true };
  assert.equal(refused(context(panel), draft("go")), "This panel has no bot to send to.");
  assert.equal(
    refused(context(panel, { addressed: id(4) }), draft("go")),
    "The panel's bot is not one of your active bots.",
  );
  const made = sent(context(panel, { addressed: id(STUDIO) }), draft("go", { label: id(MINI) }));
  assert.equal(made.kind, 2);
  assert.ok(made.message.is === "prompt" && made.message.bot === id(STUDIO), "its own bot wins");
});

test("Send is off while a file is read, while the list is open, and for a draft that holds nothing", () => {
  const ctx = context();
  assert.ok(canSend(ctx, draft("hi")));
  assert.ok(!canSend({ ...ctx, busy: { reading: true } }, draft("hi")), "a file is being read");
  assert.ok(!canSend({ ...ctx, busy: { picking: true } }, draft("hi")), "Return picks in the list");
  assert.ok(!canSend(ctx, draft("")));
  assert.ok(!canSend(ctx, draft("  \n ")), "only white space");
  assert.ok(!canSend(ctx, draft("", { label: id(MINI) })), "a label alone has no text");
  assert.ok(!canSend(context(threadPlace(REMOVED)), draft("hi")));
});

test("a marker no image holds counts nowhere, a held file or a real marker does", () => {
  const ctx = context();
  assert.ok(!canSend(ctx, draft("￼", { markers: [undefined] })), "an orphan");
  assert.ok(!canSend(ctx, draft("￼ \n", { markers: ["m"] })), "a marker with no image");
  assert.ok(canSend(ctx, draft("￼ hi", { markers: [undefined] })));
  assert.ok(canSend(ctx, draft("", { pieces: [chip("n.txt")] })), "a file alone");
  const image = picture("a.png", "m");
  assert.ok(canSend(ctx, draft("￼", { markers: ["m"], pieces: [image] })));
  assert.ok(
    !canSend(ctx, draft("", { pieces: [image] })),
    "an image no marker names counts nowhere",
  );
});

test("a send that is off is exactly one that plans nothing", () => {
  const ctx = context();
  for (const d of [draft(""), draft(" "), draft("x"), draft("￼", { markers: [undefined] })])
    assert.equal(canSend(ctx, d), plan(ctx, d).is !== "nothing");
});

// The body, its size

test("the body counts its encoded bytes: a text at the limit goes and one byte more does not", () => {
  // `{"markdown":"` and `"}` are 15 bytes, `{"text":"` and `"}` 11.
  const ctx = context();
  const bot = context(CHANNEL_PLACE);
  const one = (n: number, label?: string) => draft("a".repeat(n), { ...(label && { label }) });
  assert.equal(sent(ctx, one(MAX_BODY - 15)).kind, 1);
  assert.equal(refused(ctx, one(MAX_BODY - 14)), "This message is too long to send.");
  assert.equal(sent(bot, one(MAX_BODY - 11, id(MINI))).kind, 2);
  assert.equal(refused(bot, one(MAX_BODY - 10, id(MINI))), "This message is too long to send.");
});

test("an escaped character counts what it takes once written, the multi-byte ones their bytes", () => {
  const ctx = context();
  const control = (n: number) => draft("\u0001".repeat(n)); // six bytes each once escaped
  assert.equal(sent(ctx, control(166_664)).kind, 1);
  assert.equal(refused(ctx, control(166_665)), "This message is too long to send.");
  assert.equal(refused(ctx, control(170_000)), "This message is too long to send.");
  const emoji = (n: number) => draft("\u{1F600}".repeat(n)); // four bytes each
  assert.equal(sent(ctx, emoji(249_996)).kind, 1);
  assert.equal(refused(ctx, emoji(249_997)), "This message is too long to send.");
  const quote = (n: number) => draft('"'.repeat(n)); // two bytes each
  assert.equal(sent(ctx, quote(499_992)).kind, 1);
  assert.equal(refused(ctx, quote(499_993)), "This message is too long to send.");
});

test("bodySize is the length of the content the link writes, the image digests included", () => {
  const images = [{ at: 11, name: "a.png" }];
  const content = `{"images":[{"at":11,"name":"a.png","sha256":"${"0".repeat(64)}"}],"text":"a [Image 1]"}`;
  assert.equal(bodySize(true, "a [Image 1]", images), Buffer.byteLength(content));
  assert.equal(bodySize(false, "x", []), Buffer.byteLength('{"markdown":"x"}'));
  assert.equal(bodySize(true, "x", []), Buffer.byteLength('{"text":"x"}'));
  assert.equal(
    bodySize(false, "x", images),
    Buffer.byteLength('{"markdown":"x"}'),
    "a text to people has no images",
  );
});

test("the frame is checked on the final content, with its images key and the words of the markers", () => {
  const image = picture("a.png", "m");
  const label = id(MINI);
  // The content as the link writes it, built here by hand: the offset after the words is the filler plus nine units.
  const content = (filler: number) =>
    `{"images":[{"at":${filler + 9},"name":"a.png","sha256":"${"0".repeat(64)}"}],"text":"${"x".repeat(filler)}[Image 1]"}`;
  let most = MAX_BODY;
  while (Buffer.byteLength(content(most)) > MAX_BODY) most -= 1;
  const withImage = (filler: number) =>
    draft(`${"x".repeat(filler)}\uFFFC`, { label, markers: ["m"], pieces: [image] });
  assert.equal(sent(context(), withImage(most)).kind, 2);
  assert.equal(refused(context(), withImage(most + 1)), "This message is too long to send.");
  // The same filler with no image fits: it is the images key and the words that pass the limit.
  assert.equal(sent(context(), draft("x".repeat(most + 1), { label })).kind, 2);
});

test("the entries of three pictures with long names are all in the message", () => {
  const pieces = Array.from({ length: 3 }, (_, i) =>
    picture(`${"n".repeat(200)}${i}.png`, `m${i}`),
  );
  const d = draft("￼￼￼", { label: id(MINI), markers: ["m0", "m1", "m2"], pieces });
  const made = sent(context(), d);
  assert.ok(made.message.is === "prompt" && made.message.images?.length === 3);
});

// outgoing

test("each marker becomes its words and the entries say where each ends, in UTF-16 units", () => {
  const pieces = [picture("a.png", "a"), picture("b.png", "b")];
  const made = assemble("\u{1F600} ￼ then ￼ done", ["a", "b"], pieces, true);
  assert.ok(made.is === "made");
  assert.equal(made.text, "\u{1F600} [Image 1] then [Image 2] done");
  assert.deepEqual(made.images, [
    { at: 12, name: "a.png" },
    { at: 27, name: "b.png" },
  ]);
  assert.equal(made.text.slice(0, 12), "\u{1F600} [Image 1]", "the offset is just after the words");
});

test("`at` after an emoji outside the basic plane counts it as two units", () => {
  const made = assemble("\u{1F600}\u{1F600}￼", ["a"], [picture("a.png", "a")], true);
  assert.ok(made.is === "made");
  assert.deepEqual(made.images, [{ at: 4 + 9, name: "a.png" }]);
  assert.equal(
    [...made.text.slice(0, 13)].length,
    2 + 9,
    "two code points then the nine of the words",
  );
});

test("a combining mark typed after a marker stays after its words", () => {
  const made = assemble("x￼́y", ["a"], [picture("a.png", "a")], true);
  assert.ok(made.is === "made");
  assert.equal(made.text, "x[Image 1]́y");
});

test("an orphan and an image no marker names are left out, a chip is kept", () => {
  const pieces = [picture("a.png", "a"), picture("gone.png", "gone"), chip("n.txt")];
  const made = assemble("p￼q￼r￼s", [undefined, "a", "other"], pieces, true);
  assert.ok(made.is === "made");
  assert.equal(made.text, "pq[Image 1]rs");
  assert.deepEqual(made.files.map((f) => f.name).sort(), ["a.png", "n.txt"]);
  assert.equal(made.images.length, 1);
});

test("a marker list shorter than the text takes the missing ones for orphans", () => {
  const made = assemble("￼￼", ["a"], [picture("a.png", "a")], true);
  assert.ok(made.is === "made");
  assert.equal(made.text, "[Image 1]");
});

test("the same marker twice sends its image once", () => {
  const made = assemble("￼￼", ["a", "a"], [picture("a.png", "a")], true);
  assert.ok(made.is === "made");
  assert.equal(made.text, "[Image 1]");
  assert.equal(made.images.length, 1);
});

test("no marker left writes no images, and a text to people carries none in its message", () => {
  const none = assemble("plain", [], [chip("n.txt")], true);
  assert.ok(none.is === "made" && none.images.length === 0);
  const ctx = context();
  const text = sent(ctx, draft("see ￼", { markers: ["a"], pieces: [picture("a.png", "a")] }));
  assert.equal(text.kind, 1);
  assert.equal(text.message.text, "see [Image 1]");
  assert.equal("images" in text.message, false, "only a prompt carries the positions");
  const prompt = sent(ctx, draft("plain", { label: id(MINI) }));
  assert.equal("images" in prompt.message, false, "a prompt with no image has no key either");
});

test("the names of a message's files are made unique, counting the names given", () => {
  const pieces = [
    picture("a.png", "a"),
    picture("a.png", "b"),
    chip("a 2.png"),
    picture("a.png", "c"),
  ];
  const made = assemble("￼￼￼", ["c", "a", "b"], pieces, true);
  assert.ok(made.is === "made");
  assert.deepEqual(
    made.files.map((f) => f.name),
    ["a.png", "a 3.png", "a 2.png", "a 4.png"],
    "in the files' order, the chip's name left alone",
  );
  assert.deepEqual(
    made.images.map((i) => i.name),
    ["a 4.png", "a.png", "a 3.png"],
    "the entries carry the names sent",
  );
});

test("more than ten pictures refuse the message with today's line, the keys of the draft kept", () => {
  const pieces = Array.from({ length: 11 }, (_, i) => picture(`${i}.png`, `m${i}`));
  const markers = pieces.map((p) => p.marker);
  const made = assemble("￼".repeat(11), markers, pieces, true);
  assert.deepEqual(made, { is: "refused", line: "A message can hold 10 images at most." });
  assert.equal(
    refused(context(), draft("￼".repeat(11), { label: id(MINI), markers, pieces })),
    "A message can hold 10 images at most.",
  );
});

test("the pictures of a message add up to 15 MiB, and the frame has its own line", () => {
  const big = Array.from({ length: 4 }, (_, i) => picture(`${i}.png`, `m${i}`, 4 * MIB));
  assert.deepEqual(assemble("￼".repeat(4), ["m0", "m1", "m2", "m3"], big, true), {
    is: "refused",
    line: "The images of a message can add up to 15 MiB at most.",
  });
  assert.deepEqual(assemble("x".repeat(MAX_BODY), [], [], true), {
    is: "refused",
    line: "This message is too long to send.",
  });
});

test("held images no marker references count nowhere for the limits", () => {
  const pieces = Array.from({ length: 15 }, (_, i) => picture(`${i}.png`, `m${i}`));
  const referenced = pieces.slice(0, 10).map((p) => p.marker);
  const made = assemble("￼".repeat(10), referenced, pieces, true);
  assert.ok(made.is === "made");
  assert.equal(made.files.length, 10);
});

test("the pictures a message carries are the contract's: the assembled message passes its shape check", () => {
  const pieces = [picture("a.png", "a")];
  const made = sent(context(), draft("hi ￼", { label: id(MINI), markers: ["a"], pieces }));
  const message = {
    ...made.message,
    files: made.pieces.map((p) => ({ bytes: new Uint8Array(p.size), type: p.type, name: p.name })),
  };
  assert.ok(isSendable(message), JSON.stringify(message));
  assert.ok(made.message.is === "prompt");
  assert.deepEqual(made.message.images, [{ at: 12, name: "a.png" }]);
});

test("every body the fixture of the bot's tests says the app writes is rebuilt field by field", () => {
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../protocol/content-vectors/prompt-images-content.json"),
      "utf8",
    ),
  ) as {
    cases: {
      name: string;
      appBuilt?: boolean;
      content: { text: string; images?: { at: number; name?: string; sha256: string }[] };
      files: { name: string; type: string }[];
    }[];
  };
  let rebuilt = 0;
  for (const c of fixture.cases.filter((c) => c.appBuilt)) {
    const entries = c.content.images ?? [];
    let text = "";
    let from = 0;
    const markers: string[] = [];
    const pieces: DraftPiece[] = [];
    entries.forEach((entry, index) => {
      const words = `[Image ${index + 1}]`.length;
      text += `${c.content.text.slice(from, entry.at - words)}￼`;
      from = entry.at;
      const type = c.files.find((f) => f.name === entry.name)?.type ?? "image/png";
      markers.push(`m${index}`);
      pieces.push({ id: `i${index}`, name: entry.name ?? "", type, size: 5, marker: `m${index}` });
    });
    text += c.content.text.slice(from);
    const named = new Set(entries.map((e) => e.name));
    for (const f of c.files.filter((f) => !named.has(f.name)))
      pieces.push({ id: `c-${f.name}`, name: f.name, type: f.type, size: 4 });
    const made = assemble(text, markers, pieces, true);
    assert.ok(made.is === "made", `${c.name}: ${JSON.stringify(made)}`);
    assert.equal(made.text, c.content.text, c.name);
    assert.deepEqual(
      made.images,
      entries.map(({ at, name }) => ({ at, name })),
      c.name,
    );
    assert.deepEqual(
      made.files.map((f) => `${f.name} ${f.type}`).sort(),
      c.files.map((f) => `${f.name} ${f.type}`).sort(),
      c.name,
    );
    rebuilt += 1;
  }
  assert.ok(rebuilt >= 6, "the fixture holds cases the app builds");
});

// One send at a time

test("one press sends once: a second press, a held Return and a double click do nothing", () => {
  let gate = IDLE;
  const first = press(gate);
  assert.equal(first.go, true);
  gate = first.gate;
  assert.equal(press(gate).go, false, "a second press while the first is on its way");
  assert.equal(press(gate, { repeat: true }).go, false, "a held Return");
  assert.equal(press(gate).gate, gate, "a refused press changes nothing");
  gate = released();
  assert.equal(press(gate).go, true, "free again once the call has answered");
});

test("a held Return is never a first press: its repeats send nothing even when the gate is free", () => {
  assert.equal(press(IDLE, { repeat: true }).go, false);
  assert.equal(press(IDLE, { repeat: false }).go, true);
  assert.equal(press(IDLE, {}).go, true);
});

test("two clicks of one double click mark the gate once and send once", () => {
  let gate = IDLE;
  let sends = 0;
  for (const _ of [1, 2]) {
    const pressed = press(gate);
    gate = pressed.gate;
    if (pressed.go) sends += 1;
  }
  assert.equal(sends, 1);
});

// What a failure gives back

test("each answer that queued nothing has its line, and a call that threw has its own", () => {
  assert.equal(failureLine({ is: "queued", name: hexOf(1, 16) }), undefined);
  assert.equal(failureLine({ is: "not-saved" }), "Pardner could not save the message. Try again.");
  assert.equal(failureLine({ is: "ended" }), "Pardner is not connected. Try again in a moment.");
  const table: [string, string][] = [
    ["not-ready", "Pardner could not save the message. Try again."],
    ["bad-input", "This message cannot be sent."],
    ["fault", "Pardner stopped sending in this channel."],
    ["not-member", "This Mac is not a member of this channel."],
    ["too-long", "The message could not be sent (too-long)."],
  ];
  for (const [why, line] of table) assert.equal(failureLine({ is: "refused", why }), line, why);
  assert.equal(SENT_THREW, "Pardner could not send the message: an unexpected error. Try again.");
});

test("the reason of a refusal is a bot's or a link's text: it is shown as prose, never as markup", () => {
  const line = failureLine({ is: "refused", why: "a‮b" });
  assert.ok(line?.startsWith("The message could not be sent ("));
  assert.ok(!line?.includes("‮"), "the bidi control is marked, not passed on");
});

const entry = { text: "a [Image 1]", label: id(MINI) };
const typed = (more: Partial<Draft> = {}) => draft("", more);

test("a failure gives the text and the label back into an empty field, with no marker", () => {
  const back = restoreAfterFailure(typed(), entry, { thread: false, panel: false });
  assert.equal(back.text, "a [Image 1]");
  assert.deepEqual(back.markers, []);
  assert.equal(back.label, id(MINI));
  const stale = restoreAfterFailure(typed({ markers: ["gone"] }), entry, {
    thread: false,
    panel: false,
  });
  assert.deepEqual(stale.markers, [], "a marker left over in an empty field never meets the words");
  assert.ok(!back.text.includes("￼"), "no U+FFFC comes back without its image");
});

test("a failure leaves the draft's files alone: the store's rule keeps the pictures pending and the chips (plan 5.5)", () => {
  const pieces = [picture("a.png", "m"), chip("n.txt")];
  const back = restoreAfterFailure(typed({ pieces }), entry, { thread: false, panel: false });
  assert.equal(back.text, "a [Image 1]");
  assert.deepEqual(back.pieces, pieces, "the shared rule decides text and label only");
});

test("a text typed since is never written over, nor is a label chosen since", () => {
  const second = typed({ text: "second" });
  assert.equal(restoreAfterFailure(second, entry, { thread: false, panel: false }), second);
  const labelled = typed({ label: id(STUDIO) });
  assert.equal(restoreAfterFailure(labelled, entry, { thread: false, panel: false }), labelled);
});

test("a thread's failure gives the text back and no label, a command or a reply gives nothing back", () => {
  const back = restoreAfterFailure(typed(), entry, { thread: true, panel: false });
  assert.equal(back.text, "a [Image 1]");
  assert.equal(back.label, undefined);
  const empty = typed();
  assert.equal(
    restoreAfterFailure(empty, { ...entry, control: true }, { thread: true, panel: false }),
    empty,
  );
});

test("the panel's own label is the entry's, not a later choice: the text comes back over it", () => {
  const d = typed({ label: id(MINI) });
  const back = restoreAfterFailure(d, entry, { thread: false, panel: true });
  assert.equal(back.text, "a [Image 1]");
  const other = typed({ label: id(STUDIO) });
  assert.equal(restoreAfterFailure(other, entry, { thread: false, panel: true }), other);
});

test("the rig reads the four threads of the Swift tests", () => {
  assert.equal(conversation().channels.get(CHANNEL_ID)?.threads.size, 4);
});

// What the contract would refuse as bad input is caught before the send, with a notice

test("two long names that the suffix would push past 255 units make a message the contract takes", () => {
  const name = `${"a".repeat(251)}.png`;
  const pieces = [0, 1].map((i) => ({ ...picture(name, `m${i}`), id: `p${i}` }));
  const made = sent(context(), draft("hi ￼￼", { label: id(MINI), markers: ["m0", "m1"], pieces }));
  assert.deepEqual(
    made.pieces.map((p) => p.name.length),
    [255, 255],
  );
  const message = {
    ...made.message,
    files: made.pieces.map((f) => ({ bytes: new Uint8Array(1), type: f.type, name: f.name })),
  };
  assert.equal(isSendable(message), true);
});

test("a file with no type goes as application/octet-stream, as Swift's Attachment.typed", () => {
  const made = sent(context(), draft("hi", { pieces: [{ ...chip("x"), type: "" }, chip("y")] }));
  assert.deepEqual(
    made.pieces.map((p) => p.type),
    ["application/octet-stream", "text/plain"],
  );
});

test("a message of 256 files goes, one of 257 is refused with its notice", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => chip(`f${i}`));
  assert.equal(sent(context(), draft("hi", { pieces: many(256) })).pieces.length, 256);
  assert.equal(
    refused(context(), draft("hi", { pieces: many(257) })),
    "A message can hold 256 files at most.",
  );
});

test("a thread whose key is no reference sends nothing, not a message to the channel's top level", () => {
  const ctx = context(threadPlace(PEOPLE));
  const threads = ctx.reading.channels.get(CHANNEL_ID)?.threads as Map<string, unknown>;
  threads.set("not-a-key", threads.get(PEOPLE));
  const odd = context(threadPlace("not-a-key"), { reading: ctx.reading });
  assert.deepEqual(availabilityOf(odd), { is: "ready" });
  assert.deepEqual(plan(odd, draft("hi")), { is: "nothing" });
});
