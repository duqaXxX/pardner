/**
 * The phone page's `window.host` (iPhone app design, M4): one method per request and per event of the
 * window kind `phone`, over the shell's one handler, to the main half as the shell gives it a request.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "../../app/codec.ts";
import { EVENT_METHODS, type HostApi, REQUESTS, WINDOWS } from "../../app/host-interface.ts";
import { installHost, type Piece, type Posted } from "../../app/pages/phone/host.ts";
import { phoneShell } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";
import { OTHER } from "./good-arguments.ts";

type Page = { host: HostApi; hostEvent(event: string, text: string): void };

function installed(post: (message: Posted) => Promise<string> = async () => encode(undefined)) {
  const target = {} as Page;
  const posted: Posted[] = [];
  installHost(target, (message) => {
    assert.ok("channel" in message, "a piece: this page sends no large bytes");
    posted.push(message);
    return post(message);
  });
  return { target, posted };
}

test("window.host has a method for each request and event of the kind phone, and nothing else", () => {
  const { target } = installed();
  const names = [
    ...WINDOWS.phone.may.map((channel) => REQUESTS[channel].as),
    ...WINDOWS.phone.hears.map((event) => EVENT_METHODS[event]),
  ];
  assert.deepEqual(Object.keys(target.host).sort(), names.sort());
  assert.ok(Object.isFrozen(target.host));
  for (const name of ["host", "hostEvent"] as const) {
    const property = Object.getOwnPropertyDescriptor(target, name);
    assert.equal(property?.writable, false, name);
    assert.equal(property?.configurable, false, name);
  }
});

test("a request posts its channel and its arguments as the codec's text, and answers the decoded value", async () => {
  const bytes = new Uint8Array([0, 255]);
  const { target, posted } = installed(async () => encode({ is: "file", bytes }));
  assert.deepEqual(await target.host.fetchFile({ channel: OTHER, blob: OTHER }), {
    is: "file",
    bytes,
  });
  await target.host.appInfo();
  assert.deepEqual(
    posted.map(({ channel, args }) => [channel, decode(args)]),
    [
      ["files:fetch", [{ channel: OTHER, blob: OTHER }]],
      ["app:info", []],
    ],
  );
});

test("a refusal rejects the request, and so does an argument the codec does not carry", async () => {
  const { target, posted } = installed(async () => {
    throw new Error("refused: app:info (wrong sender)");
  });
  await assert.rejects(target.host.appInfo(), /wrong sender/);
  const cyclic: Record<string, unknown> = {};
  cyclic.url = cyclic;
  await assert.rejects(target.host.openLink(cyclic as never), Error);
  assert.equal(posted.length, 1, "nothing is posted for it");
});

test("an event reaches each listener of it, decoded, until the listener is removed", () => {
  const { target } = installed();
  const heard: unknown[] = [];
  const listener = (payload: unknown) => heard.push(payload);
  const off = target.host.onLight(listener);
  const again = target.host.onLight(listener);
  target.host.onPhase((phase) => heard.push(phase));
  target.hostEvent("link:light", encode("connected"));
  assert.deepEqual(heard, ["connected", "connected"]);
  off();
  off();
  heard.length = 0;
  target.hostEvent("link:light", encode("off"));
  assert.deepEqual(heard, ["off"], "one of the two is left");
  again();
  heard.length = 0;
  target.hostEvent("link:light", encode("off"));
  target.hostEvent("link:gate", encode({}));
  target.hostEvent("constructor", encode({}));
  assert.deepEqual(heard, []);
});

test("the page's requests reach the main half, and its events come back to the page", async () => {
  const phone = phoneShell();
  const view = phone.open();
  const { target } = installed(async ({ channel, args }) => {
    const answer = await new Promise<{ is: string; text?: string; message?: string }>((reply) =>
      phone.page().request({ view, origin: "app://phone" }, channel, args, reply, []),
    );
    if (answer.is !== "ok") throw new Error(answer.message);
    return answer.text ?? "";
  });
  const heard: unknown[] = [];
  target.host.onPrefs((prefs) => heard.push(prefs.lastChannel));
  await target.host.setPrefs({ lastChannel: OTHER });
  assert.equal((await target.host.prefs()).lastChannel, OTHER);
  for (const { event, payload } of phone.sent) target.hostEvent(event, encode(payload));
  assert.deepEqual(heard, [OTHER]);
});

const PIECE = 3 * 1_048_576;

/** A page whose posts are held until the test answers each, so that it sets what happens between two. */
function held() {
  const target = {} as Page;
  const posted: (Posted | Piece)[] = [];
  const answers: { resolve(text: string): void; reject(error: Error): void }[] = [];
  installHost(target, (message) => {
    posted.push(message);
    return new Promise((resolve, reject) => answers.push({ resolve, reject }));
  });
  /** What was posted so far, one word each. */
  const said = () =>
    posted.map((m) => ("channel" in m ? m.channel : `piece ${m.hand}.${m.index}@${m.offset}`));
  /** Answers the post at `at`, and lets what waited on it run. */
  const answer = async (at: number, refusal?: string) => {
    const one = answers[at];
    assert.ok(one, `nothing was posted at ${at}`);
    if (refusal === undefined) one.resolve(encode(undefined));
    else one.reject(new Error(refusal));
    await tick();
  };
  return { target, posted, said, answer };
}

/** A message with files of `sizes` bytes, each array's content its own. */
const withFiles = (...sizes: number[]) => ({
  message: {
    is: "text" as const,
    channel: OTHER,
    text: "files",
    files: sizes.map((size, n) => ({
      name: `${n}.bin`,
      type: "application/octet-stream",
      bytes: new Uint8Array(size).map((_, i) => (i + n) % 251),
    })),
  },
});

test("a large array is handed over in pieces of 3 MiB, one at a time, and then the request names it", async () => {
  const { target, posted, said, answer } = held();
  const sent = withFiles(PIECE + 1, 100, 65_536);
  const done = target.host.send(sent);
  await tick();
  assert.deepEqual(said(), ["piece 1.0@0"], "one piece is on its way at a time");
  await answer(0);
  await answer(1);
  await answer(2);
  assert.deepEqual(said(), ["piece 1.0@0", `piece 1.0@${PIECE}`, "piece 1.1@0", "channels:send"]);
  const pieces = posted.slice(0, 3) as Piece[];
  assert.deepEqual(
    pieces.map((one) => one.size),
    [PIECE + 1, PIECE + 1, 65_536],
  );
  const joined = pieces.map((one) => Buffer.from(one.data, "base64"));
  const [first, small, last] = sent.message.files.map((file) => file.bytes);
  assert.deepEqual(Buffer.concat(joined.slice(0, 2)), Buffer.from(first as Uint8Array));
  assert.deepEqual(joined[2], Buffer.from(last as Uint8Array));
  const request = posted[3] as Posted;
  assert.equal(request.hand, 1);
  const beside = [first as Uint8Array, last as Uint8Array];
  assert.deepStrictEqual(decode(request.args, beside), [sent]);
  assert.equal(
    (decode(request.args, beside) as [typeof sent])[0].message.files[1]?.bytes.length,
    small?.length,
  );
  await answer(3);
  assert.equal(await done, undefined);
});

test("the composer's requests wait behind a hand-over, and every other goes at once", async () => {
  const { target, said, answer } = held();
  const place = { channel: OTHER };
  void target.host.send(withFiles(65_536));
  const set = target.host.setDraft({ place, generation: 1, text: "a" });
  void target.host.appInfo();
  void target.host.sendStart({});
  void target.host.acknowledgeUndelivered({ channel: OTHER, names: [] });
  await tick();
  assert.deepEqual(said(), ["app:info", "channels:acknowledge", "piece 1.0@0"]);
  await answer(2);
  // The request that was handed over is on its way, not answered, and what waited follows it.
  assert.deepEqual(said().slice(3), ["channels:send", "composer:set", "start:send"]);
  await answer(4);
  assert.equal(await set, undefined);
  void target.host.draft({ place });
  assert.equal(said().at(-1), "composer:draft", "nothing is under way: it goes in the call");
});

test("a second request with large arrays is handed over after the first, and what waits follows both", async () => {
  const { target, said, answer } = held();
  void target.host.send(withFiles(65_536));
  await tick();
  void target.host.send(withFiles(65_536));
  void target.host.draft({ place: { channel: OTHER } });
  await tick();
  assert.deepEqual(said(), ["piece 1.0@0"], "the shell holds one hand-over at a time");
  await answer(0);
  assert.deepEqual(said().slice(1), ["channels:send", "piece 2.0@0"]);
  await answer(2);
  assert.deepEqual(said().slice(3), ["channels:send", "composer:draft"]);
});

test("a refused piece rejects its request, which is never posted, and what waited still goes", async () => {
  const { target, said, answer } = held();
  const done = target.host.send(withFiles(PIECE + 1));
  const refused = assert.rejects(done, /refused: wrong shape/);
  void target.host.draft({ place: { channel: OTHER } });
  await tick();
  await answer(0, "refused: wrong shape");
  await refused;
  assert.deepEqual(said(), ["piece 1.0@0", "composer:draft"]);
});
