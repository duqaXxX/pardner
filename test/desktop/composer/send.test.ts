/**
 * What a composer decides before a send (composer design 2): where the message goes and of which kind, the checks in their order,
 * the message with its images listed in the row's order and its text untouched, the size of its body, one send at a time, and what a failure
 * gives back. The five cases, commands and size, and the images' `outgoing`, names and limits.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isSendable, restoreAfterFailure } from "../../../app/composer-rules.ts";
import type { StartChoice } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";
import { availabilityOf, disabledLine } from "../../../app/pages/composer/model/availability.ts";
import { failureLine, SENT_THREW } from "../../../app/pages/composer/model/failure.ts";
import { IDLE, press, released } from "../../../app/pages/composer/model/gate.ts";
import {
  assemble,
  type Draft,
  type DraftPiece,
} from "../../../app/pages/composer/model/outgoing.ts";
import { type Context, canSend, plan, sendCase } from "../../../app/pages/composer/model/send.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  ALICE,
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
const picture = (name: string, size = 10, id = `p-${name}`): DraftPiece => ({
  id,
  name,
  type: "image/png",
  size,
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
  assert.equal(made.message.is, "prompt");
});

test("the channel with no label sends a text, kind 1", () => {
  const ctx = context();
  const made = sent(ctx, draft("hello all"));
  assert.deepEqual(made.message, { is: "text", channel: CHANNEL_ID, text: "hello all" });
  assert.equal(made.message.is, "text");
  assert.deepEqual(sendCase(ctx, draft("hello all")), { is: "text" });
});

test("a thread whose root went to an own active bot sends a prompt to it, in the thread, and the label is not used", () => {
  const ctx = context(threadPlace(MINE));
  for (const label of [undefined, id(STUDIO)]) {
    const made = sent(ctx, draft("and the docs", { ...(label && { label }) }));
    assert.equal(made.message.is, "prompt");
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
    assert.equal(made.message.is, "text");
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
  assert.equal(sent(ctx, draft(" /bind x")).message.is, "text");
  assert.equal(
    refused(context(threadPlace(PEOPLE)), draft("!ls")),
    "Commands go to a bot: use a session's thread.",
  );
  assert.equal(
    sent(context(threadPlace(MINE)), draft("/compact")).message.is,
    "prompt",
    "a bot reads commands",
  );
  assert.equal(sent(ctx, draft("!ls", { label: id(MINI) })).message.is, "prompt");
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

test("a line that is no word of a setting is sent to the bot as a prompt", () => {
  const ctx = context(CHANNEL_PLACE, { opensSettings: true, showsAnswers: true });
  for (const text of ["/bindx", "/binding", "/modelx", "/plans", "/compact", "/clear", "/stop"])
    assert.equal(sent(ctx, draft(text, { label: id(MINI) })).message.is, "prompt", text);
});

test("a bare /bind with no bot to receive it keeps the refusal of a command with no bot", () => {
  const ctx = context(CHANNEL_PLACE, { opensSettings: true });
  assert.match(refused(ctx, draft("/bind")), /^Mention a bot to send it a command\./);
  assert.equal(sent(ctx, draft(" /bind")).message.is, "text", "a leading space sends it as text");
  assert.equal(
    refused(context(CHANNEL_PLACE, { opensSettings: true }), draft("/bind", { label: id(4) })),
    "This bot was removed from your devices.",
    "a bot that is gone is told first",
  );
});

test("a window that cannot open the settings refuses a bare /bind with where to find them", () => {
  const ctx = context(CHANNEL_PLACE, { showsAnswers: true });
  assert.equal(refused(ctx, draft("/bind", { label: id(MINI) })), FROM_SIDEBAR);
  assert.equal(refused(ctx, draft("/bind ``", { label: id(MINI) })), FROM_SIDEBAR);
  assert.equal(plan(ctx, draft("/bind demo", { label: id(MINI) })).is, "set");
});

test("a /bind in a session's thread is refused with the words of the bot, with a folder or not", () => {
  for (const ctx of [
    context(threadPlace(MINE)),
    context(threadPlace(MINE), { opensSettings: true }),
  ])
    for (const text of ["/bind", "/BIND", "/bind demo", " /bind"])
      assert.equal(refused(ctx, draft(text)), IN_THREAD, text);
  const ctx = context(threadPlace(MINE));
  assert.equal(sent(ctx, draft("/bindx")).message.is, "prompt");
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
  assert.equal(refused(context(panel), draft("go")), "There is no bot to send to from this list.");
  assert.equal(
    refused(context(panel, { addressed: id(4) }), draft("go")),
    "The bot of this list is not one of your active bots.",
  );
  const made = sent(context(panel, { addressed: id(STUDIO) }), draft("go", { label: id(MINI) }));
  assert.equal(made.message.is, "prompt");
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

test("a held file or image alone is a message, and the text alone beyond blanks is one", () => {
  const ctx = context();
  assert.ok(canSend(ctx, draft("", { pieces: [chip("n.txt")] })), "a file alone");
  assert.ok(canSend(ctx, draft("", { pieces: [picture("a.png")] })), "an image alone");
  assert.ok(!canSend(ctx, draft("  ", { pieces: [] })));
  // U+FFFC is no longer an image: it is a character, and beyond blanks.
  assert.ok(canSend(ctx, draft("￼")));
});

test("a send that is off is exactly one that plans nothing", () => {
  const ctx = context();
  for (const d of [draft(""), draft(" "), draft("x"), draft("", { pieces: [picture("a.png")] })])
    assert.equal(canSend(ctx, d), plan(ctx, d).is !== "nothing");
});

// The body, its size

test("the body counts its encoded bytes: a text at the limit goes and one byte more does not", () => {
  // `{"markdown":"` and `"}` are 15 bytes, `{"beside":true,"text":"` and `"}` 25.
  const ctx = context();
  const bot = context(CHANNEL_PLACE);
  const one = (n: number, label?: string) => draft("a".repeat(n), { ...(label && { label }) });
  assert.equal(sent(ctx, one(MAX_CONTENT - 15)).message.is, "text");
  assert.equal(refused(ctx, one(MAX_CONTENT - 14)), "This message is too long to send.");
  assert.equal(sent(bot, one(MAX_CONTENT - 25, id(MINI))).message.is, "prompt");
  assert.equal(refused(bot, one(MAX_CONTENT - 24, id(MINI))), "This message is too long to send.");
});

test("an escaped character counts what it takes once written, the multi-byte ones their bytes", () => {
  const ctx = context();
  const control = (n: number) => draft("\u0001".repeat(n)); // six bytes each once escaped
  assert.equal(sent(ctx, control(166_664)).message.is, "text");
  assert.equal(refused(ctx, control(166_665)), "This message is too long to send.");
  assert.equal(refused(ctx, control(170_000)), "This message is too long to send.");
  const emoji = (n: number) => draft("\u{1F600}".repeat(n)); // four bytes each
  assert.equal(sent(ctx, emoji(249_996)).message.is, "text");
  assert.equal(refused(ctx, emoji(249_997)), "This message is too long to send.");
  const quote = (n: number) => draft('"'.repeat(n)); // two bytes each
  assert.equal(sent(ctx, quote(499_992)).message.is, "text");
  assert.equal(refused(ctx, quote(499_993)), "This message is too long to send.");
});

test("the frame is counted on the content the link writes, the image digests included", () => {
  const image = (name: string) => ({ id: name, name, type: "image/png", size: 1 });
  const entry = (name: string) => `{"name":"${name}","sha256":"${"0".repeat(64)}"}`;
  const two = `"images":[${entry("a.png")},${entry("b.png")}]`;
  // The content of each message with no text: what is left of `MAX_CONTENT` is the text's.
  for (const [prompt, names, content] of [
    [true, [], '{"beside":true,"text":""}'],
    [false, [], '{"markdown":""}'],
    [true, ["a.png"], `{"beside":true,"images":[${entry("a.png")}],"text":""}`],
    // A text to people carries its images too: no `at`, a digest and a name.
    [false, ["a.png", "b.png"], `{"markdown":"",${two}}`],
    [true, ["a.png", "b.png"], `{"beside":true,"text":"",${two}}`],
  ] as const) {
    const most = MAX_CONTENT - Buffer.byteLength(content);
    const made = (n: number) => assemble("x".repeat(n), names.map(image), prompt).is;
    assert.deepEqual([made(most), made(most + 1)], ["made", "refused"], content);
  }
});

test("a prompt the page takes is one the link takes, with what is added to it after the page", () => {
  // `beside` (the link, by the arrangement) and a new thread's `start` (`start:send`) are added after the page.
  const platform = { sha256: () => new Uint8Array(32) };
  const start: StartChoice = { model: "m".repeat(128), effort: "high", mode: "normal" };
  for (const chosen of [undefined, start]) {
    const takes = (n: number) => assemble("x".repeat(n), [], true, chosen).is === "made";
    let most = MAX_CONTENT;
    while (!takes(most)) most -= 1;
    const sends = (n: number) =>
      writeDraft(
        platform,
        {
          is: "prompt",
          channel: CHANNEL_ID,
          bot: id(MINI),
          text: "x".repeat(n),
          files: [],
          ...(chosen && { start: chosen }),
        },
        true,
      ).is;
    assert.equal(sends(most), "draft");
    assert.equal(sends(most + 1), "refused");
  }
});

test("the frame is checked on the final content, with its images key", () => {
  const image = picture("a.png");
  const label = id(MINI);
  // The content as the link writes it, built here by hand.
  const content = (filler: number) =>
    `{"beside":true,"images":[{"name":"a.png","sha256":"${"0".repeat(64)}"}],"text":"${"x".repeat(filler)}"}`;
  let most = MAX_CONTENT;
  while (Buffer.byteLength(content(most)) > MAX_CONTENT) most -= 1;
  const withImage = (filler: number) => draft("x".repeat(filler), { label, pieces: [image] });
  assert.equal(sent(context(), withImage(most)).message.is, "prompt");
  assert.equal(refused(context(), withImage(most + 1)), "This message is too long to send.");
  // The same filler with no image fits: it is the images key that passes the limit.
  assert.equal(sent(context(), draft("x".repeat(most + 1), { label })).message.is, "prompt");
});

test("the entries of three pictures with long names are all in the message", () => {
  const pieces = Array.from({ length: 3 }, (_, i) => picture(`${"n".repeat(200)}${i}.png`));
  const d = draft("look", { label: id(MINI), pieces });
  const made = sent(context(), d);
  assert.ok(made.message.is === "prompt" && made.message.images?.length === 3);
});

// outgoing

test("the images are listed in the order of the row, the text untouched, no word of the images in it", () => {
  const pieces = [picture("a.png"), chip("n.txt"), picture("b.png"), picture("c.png")];
  const made = assemble("\u{1F600} then ￼ done", pieces, true);
  assert.ok(made.is === "made");
  assert.equal(made.text, "\u{1F600} then ￼ done", "the text is the field's, as it is");
  assert.deepEqual(made.images, [{ name: "a.png" }, { name: "b.png" }, { name: "c.png" }]);
  assert.deepEqual(
    made.files.map((f) => f.name),
    ["a.png", "n.txt", "b.png", "c.png"],
    "the files keep their order too",
  );
  assert.doesNotMatch(made.text, /\[Image/);
});

test("a file of an image type that goes as a file (TIFF, HEIC, SVG) is no image of the list: the row does not number it either", () => {
  const odd = (name: string, type: string): DraftPiece => ({
    id: `o-${name}`,
    name,
    type,
    size: 4,
  });
  const pieces = [
    picture("a.png"),
    odd("scan.tiff", "image/tiff"),
    odd("photo.heic", "image/heic"),
    odd("logo.svg", "image/svg+xml"),
    picture("b.png"),
  ];
  const made = assemble("x", pieces, true);
  assert.ok(made.is === "made");
  assert.deepEqual(made.images, [{ name: "a.png" }, { name: "b.png" }]);
  assert.deepEqual(
    made.files.map((f) => f.name),
    ["a.png", "scan.tiff", "photo.heic", "logo.svg", "b.png"],
  );
});

test("the order of the row is the order of the images, whatever the order of their names", () => {
  const made = assemble("x", [picture("z.png"), picture("a.png")], true);
  assert.ok(made.is === "made");
  assert.deepEqual(
    made.images.map((i) => i.name),
    ["z.png", "a.png"],
  );
});

test("a file that is no image is not listed, and no image writes no images key", () => {
  const none = assemble("plain", [chip("n.txt")], true);
  assert.ok(none.is === "made" && none.images.length === 0);
  const ctx = context();
  const prompt = sent(ctx, draft("plain", { label: id(MINI), pieces: [chip("n.txt")] }));
  assert.equal("images" in prompt.message, false, "a prompt with no image has no key");
  const text = sent(ctx, draft("plain", { pieces: [chip("n.txt")] }));
  assert.equal("images" in text.message, false, "nor a text to people");
});

test("a text to people carries its images as a prompt does, the text with no word of them", () => {
  const ctx = context();
  const pieces = [picture("b.png"), picture("a.png")];
  const text = sent(ctx, draft("see", { pieces }));
  assert.equal(text.message.is, "text");
  assert.equal(text.message.text, "see");
  assert.deepEqual(text.message.is === "text" && text.message.images, [
    { name: "b.png" },
    { name: "a.png" },
  ]);
  const prompt = sent(ctx, draft("see", { label: id(MINI), pieces }));
  assert.deepEqual(prompt.message.is === "prompt" && prompt.message.images, [
    { name: "b.png" },
    { name: "a.png" },
  ]);
  assert.equal(prompt.message.text, "see");
});

test("an image alone is a message: the text is empty and no word stands in for it", () => {
  const made = sent(context(), draft("", { label: id(MINI), pieces: [picture("a.png")] }));
  assert.equal(made.text, "");
  assert.deepEqual(made.message.is === "prompt" && made.message.images, [{ name: "a.png" }]);
});

test("the names of a message's files are made unique, counting the names given, and the entries carry the names sent", () => {
  const pieces = [
    picture("a.png", 10, "p1"),
    picture("a.png", 10, "p2"),
    chip("a 2.png"),
    picture("a.png", 10, "p3"),
  ];
  const made = assemble("x", pieces, true);
  assert.ok(made.is === "made");
  assert.deepEqual(
    made.files.map((f) => f.name),
    ["a.png", "a 3.png", "a 2.png", "a 4.png"],
    "in the files' order, the chip's name left alone",
  );
  assert.deepEqual(
    made.images.map((i) => i.name),
    ["a.png", "a 3.png", "a 4.png"],
    "the entries carry the names sent",
  );
});

test("more than ten pictures refuse the message with today's line, the draft kept", () => {
  const pieces = Array.from({ length: 11 }, (_, i) => picture(`${i}.png`));
  const made = assemble("x", pieces, true);
  assert.deepEqual(made, { is: "refused", line: "A message can hold 10 images at most." });
  assert.equal(
    refused(context(), draft("x", { label: id(MINI), pieces })),
    "A message can hold 10 images at most.",
  );
});

test("the pictures of a message add up to 15 MiB, and the frame has its own line", () => {
  const big = Array.from({ length: 4 }, (_, i) => picture(`${i}.png`, 4 * MIB));
  assert.deepEqual(assemble("x", big, true), {
    is: "refused",
    line: "The images of a message can add up to 15 MiB at most.",
  });
  assert.deepEqual(assemble("x".repeat(MAX_CONTENT), [], true), {
    is: "refused",
    line: "This message is too long to send.",
  });
});

test("ten images are carried, every one of those held", () => {
  const pieces = Array.from({ length: 10 }, (_, i) => picture(`${i}.png`));
  const made = assemble("x", pieces, true);
  assert.ok(made.is === "made");
  assert.equal(made.files.length, 10);
  assert.equal(made.images.length, 10);
});

test("the images a message carries are the contract's: the assembled message passes its shape check", () => {
  const pieces = [picture("a.png")];
  for (const label of [id(MINI), undefined]) {
    const made = sent(context(), draft("hi", { ...(label && { label }), pieces }));
    const message = {
      ...made.message,
      files: made.pieces.map((p) => ({
        bytes: new Uint8Array(p.size),
        type: p.type,
        name: p.name,
      })),
    };
    assert.ok(isSendable(message), JSON.stringify(message));
    assert.deepEqual("images" in made.message && made.message.images, [{ name: "a.png" }]);
  }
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
      kind?: number;
      appBuilt?: boolean;
      content: { text?: string; markdown?: string; images?: { name?: string; sha256: string }[] };
      files: { name: string; type: string }[];
    }[];
  };
  let rebuilt = 0;
  for (const c of fixture.cases.filter((c) => c.appBuilt)) {
    const entries = c.content.images ?? [];
    const prompt = c.kind !== 1;
    const text = (prompt ? c.content.text : c.content.markdown) as string;
    const pieces: DraftPiece[] = entries.map((entry, index) => ({
      id: `i${index}`,
      name: entry.name ?? "",
      type: c.files.find((f) => f.name === entry.name)?.type ?? "image/png",
      size: 5,
    }));
    const named = new Set(entries.map((e) => e.name));
    for (const f of c.files.filter((f) => !named.has(f.name)))
      pieces.push({ id: `c-${f.name}`, name: f.name, type: f.type, size: 4 });
    const made = assemble(text, pieces, prompt);
    assert.ok(made.is === "made", `${c.name}: ${JSON.stringify(made)}`);
    assert.equal(made.text, text, c.name);
    assert.deepEqual(
      made.images,
      entries.map(({ name }) => ({ name })),
      c.name,
    );
    assert.deepEqual(
      made.files.map((f) => `${f.name} ${f.type}`).sort(),
      c.files.map((f) => `${f.name} ${f.type}`).sort(),
      c.name,
    );
    rebuilt += 1;
  }
  assert.ok(rebuilt >= 3, "the fixture holds cases the app builds");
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

const entry = { text: "a", label: id(MINI) };
const typed = (more: Partial<Draft> = {}) => draft("", more);

test("a failure gives the text and the label back into an empty field", () => {
  const back = restoreAfterFailure(typed(), entry, { thread: false, panel: false });
  assert.equal(back.text, "a");
  assert.equal(back.label, id(MINI));
});

test("a failure leaves the draft's files alone: the store's rule releases the message's files and keeps the draft's own", () => {
  const pieces = [picture("a.png"), chip("n.txt")];
  const back = restoreAfterFailure(typed({ pieces }), entry, { thread: false, panel: false });
  assert.equal(back.text, "a");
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
  assert.equal(back.text, "a");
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
  assert.equal(back.text, "a");
  const other = typed({ label: id(STUDIO) });
  assert.equal(restoreAfterFailure(other, entry, { thread: false, panel: true }), other);
});

test("the rig reads the four threads of the Swift tests", () => {
  assert.equal(conversation().channels.get(CHANNEL_ID)?.threads.size, 4);
});

// What the contract would refuse as bad input is caught before the send, with a notice

test("two long names that the suffix would push past 255 units make a message the contract takes", () => {
  const name = `${"a".repeat(251)}.png`;
  const pieces = [0, 1].map((i) => ({ ...picture(name), id: `p${i}` }));
  const made = sent(context(), draft("hi", { label: id(MINI), pieces }));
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

// A word the bot answers for the owner alone: asked in the Panels channel, never sent to the channel

const CARD_WORDS = [
  "/status",
  "/help",
  "/help stop",
  "/guide",
  "/memory",
  "/skills",
  "/pardner",
  "  /Status  ",
  "\n/guide\n",
  "/usage",
];

/** A composer that draws the card: the main window's, a thread's window's and the phone's. */
const drawing = (place = CHANNEL_PLACE) => context(place, { showsAnswers: true });

test("each word typed to the owner's bot is asked for the card, in the channel and in a session's thread", () => {
  for (const text of CARD_WORDS) {
    assert.deepEqual(
      plan(drawing(), draft(text, { label: id(MINI) })),
      { is: "answer", bot: id(MINI), about: { channel: CHANNEL_ID }, line: text },
      text,
    );
    assert.deepEqual(
      plan(drawing(threadPlace(MINE)), draft(text)),
      { is: "answer", bot: id(MINI), about: { channel: CHANNEL_ID, thread: MINE }, line: text },
      text,
    );
  }
});

test("a panel's composer asks its bot about the channel", () => {
  const ctx = context(
    { channel: CHANNEL_ID, panel: true, bot: id(MINI) },
    { showsAnswers: true, addressed: id(MINI) },
  );
  assert.deepEqual(plan(ctx, draft("/status")), {
    is: "answer",
    bot: id(MINI),
    about: { channel: CHANNEL_ID },
    line: "/status",
  });
});

test("any other line goes where it went: /pardner update and restart, a word with text the bot reads as a prompt, another word", () => {
  // `/pardner update` and `restart` are the channel's words: in a thread they are refused.
  for (const text of ["/pardner update", "/pardner restart"])
    assert.equal(sent(drawing(), draft(text, { label: id(MINI) })).message.is, "prompt", text);
  for (const text of [
    "/status now",
    "/guide me",
    "/memory add this",
    "/context all",
    "/stop",
    "`/status`",
    "say /status",
    "/",
  ]) {
    assert.equal(sent(drawing(), draft(text, { label: id(MINI) })).message.is, "prompt", text);
    assert.equal(sent(drawing(threadPlace(MINE)), draft(text)).message.is, "prompt", text);
  }
  assert.equal(sent(drawing(), draft("/resume", { label: id(MINI) })).message.is, "prompt");
});

test("/usage goes to the card anywhere, and /context from a session's thread", () => {
  for (const text of ["/usage", "/context"])
    assert.equal(plan(drawing(threadPlace(MINE)), draft(text)).is, "answer", text);
  assert.equal(plan(drawing(), draft("/usage", { label: id(MINI) })).is, "answer");
});

/** The `set` a typed line of the channel's or the thread's composer asks of `mini`. */
const setOf = (line: string, fields: object, thread = false) => ({
  is: "set",
  line,
  message: {
    is: "control",
    channel: CHANNEL_ID,
    bot: id(MINI),
    ...(thread && { thread: { device: id(ALICE), name: hexOf(1, 16) } }),
    do: "set",
    ...fields,
    files: [],
  },
});

test("a typed setting is sent as a set, its answer for the card, in the channel and in a session's thread", () => {
  const cases: [string, object][] = [
    ["/model opus", { model: "opus" }],
    ["/MODEL `opus[1m]`", { model: "opus[1m]" }],
    ["/effort high", { effort: "high" }],
    // A word alone sets nothing: its answer says what is in force.
    ["/model", {}],
    ["/effort", {}],
    ["/plan", { plan: true }],
    ["/plan ON ", { plan: true }],
    ["/plan off", { plan: false }],
    ["/bypass-permissions on", { bypass: true }],
    ["/bypass off", { bypass: false }],
  ];
  for (const [line, fields] of cases) {
    const channel = plan(drawing(), draft(line, { label: id(MINI) }));
    assert.deepEqual(channel, setOf(line, fields), line);
    assert.deepEqual(
      plan(drawing(threadPlace(MINE)), draft(line)),
      setOf(line, fields, true),
      line,
    );
    assert.ok(channel.is === "set" && isSendable(channel.message), line);
  }
});

test("/bind with a folder and /unbind set the channel's folder", () => {
  for (const [line, folder] of [
    ["/bind demo", "demo"],
    ["/bind `demo`", "demo"],
    ["/bind\ndemo", "demo"],
    ["/bind  /srv/a b/é ", "/srv/a b/é"],
    ["/unbind", null],
  ] as const)
    assert.deepEqual(
      plan(drawing(), draft(line, { label: id(MINI) })),
      setOf(line, { folder }),
      line,
    );
});

test("a command in the wrong place or with a wrong value is refused with a notice, and nothing is sent", () => {
  const MODEL = "/model takes one value: /model <value>, or /model default.";
  const EFFORT = "/effort takes one value: /effort <value>, or /effort default.";
  const BYPASS = "Say on or off after /bypass-permissions.";
  const PLAN =
    "/plan takes no text: send /plan on its own, then your request as a separate message.";
  const OPEN_IN_CHANNEL = "/open works inside a session's thread, not in the channel.";
  const PARDNER = "Say update or restart after /pardner, or nothing.";
  const PARDNER_THREAD =
    "/pardner update and /pardner restart work in the channel, not inside a thread.";
  const inChannel: [string, string][] = [
    ["/unbind now", "/unbind takes nothing after it."],
    ["/terminal", "/terminal works inside a session's thread, not in the channel."],
    ["/context", "/context works inside a session's thread, not in the channel."],
    ["/plan add a test", PLAN],
    ["/bypass-permissions", BYPASS],
    ["/bypass maybe", BYPASS],
    ["/model a b", MODEL],
    ["/model opus\n/bypass on", MODEL],
    ["/model o\u200bpus", MODEL],
    [`/model ${"m".repeat(129)}`, MODEL],
    ["/effort a b", EFFORT],
    [`/effort ${"e".repeat(33)}`, EFFORT],
    ["/bind /a\nb", "/bind takes a folder's path, on one line."],
  ];
  inChannel.push(
    ["/open", OPEN_IN_CHANNEL],
    ["/open src/app.ts", OPEN_IN_CHANNEL],
    ["/pardner now", PARDNER],
    ["/PARDNER `update` now", PARDNER],
  );
  for (const [line, notice] of inChannel)
    assert.equal(refused(drawing(), draft(line, { label: id(MINI) })), notice, line);
  const inThread: [string, string][] = [
    ["/unbind", "/unbind works in the channel, not inside a thread."],
    ["/resume", "/resume works in the channel, not inside a thread."],
    ["/resume 12", "/resume works in the channel, not inside a thread."],
    ["/plan add a test", PLAN],
    ["/model a b", MODEL],
    ["/unbind now", "/unbind works in the channel, not inside a thread."],
    ["/open", "/open takes the path of a file: /open <path>."],
    ["/open ``", "/open takes the path of a file: /open <path>."],
    ["/pardner update", PARDNER_THREAD],
    ["/pardner RESTART", PARDNER_THREAD],
    ["/pardner now", PARDNER],
  ];
  for (const [line, notice] of inThread)
    assert.equal(refused(drawing(threadPlace(MINE)), draft(line)), notice, line);
  assert.equal(
    sent(drawing(threadPlace(MINE)), draft("/open src/app.ts")).message.is,
    "prompt",
    "with a path, in a thread, it goes to the bot",
  );
});

test("a typed setting with a file is a prompt, and a window that draws no conversation refuses one without", () => {
  const made = sent(drawing(), draft("/model opus", { label: id(MINI), pieces: [chip("a.txt")] }));
  assert.equal(made.message.is, "prompt");
  assert.equal(
    refused(context(), draft("/model opus", { label: id(MINI) })),
    "Close this window and send it from the conversation: the answer shows there.",
  );
});

test("a word that is no prompt of the owner's bot asks nothing: text to people, another person's thread", () => {
  assert.equal(
    refused(drawing(), draft("/status")),
    "Mention a bot to send it a command. To send people text that starts with / or !, begin it with a space.",
  );
  assert.equal(
    refused(drawing(threadPlace(BOBS)), draft("/status")),
    "Commands go to a bot: use a session's thread.",
  );
});

test("a word with a file is a prompt, as the bot reads it, and one with ticked items is refused", () => {
  const made = sent(drawing(), draft("/status", { label: id(MINI), pieces: [chip("a.txt")] }));
  assert.equal(made.message.is, "prompt");
  assert.equal(
    refused(
      drawing(threadPlace(MINE)),
      draft("/status", { refs: [{ is: "path", path: "a.txt" }] }),
    ),
    "A command takes no ticked items. Untick them to send it.",
  );
});

test("a window that draws no conversation refuses these words and says where to send them", () => {
  for (const place of [CHANNEL_PLACE, threadPlace(MINE)]) {
    assert.equal(
      refused(context(place), draft("/help", { label: id(MINI) })),
      "Close this window and send it from the conversation: the answer shows there.",
    );
  }
  // Any other word goes from that window as before.
  assert.equal(sent(context(), draft("/stop", { label: id(MINI) })).message.is, "prompt");
});
