/**
 * The store of fetched files (P4 U4; the rules of the Swift `ThumbnailStore` and of `LineImagesViewTests`): one fetch
 * a blob, an image kept while a view holds it and within a budget after, a verdict that a blob cannot be drawn kept,
 * a fetch the connection could not make asked again while a view waits, and every object URL revoked when its image
 * is dropped. The decoder is a stand-in here (`files.window.ts` runs the engine's); the bytes are a signature and a
 * length, which is all the store itself reads.
 */
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import type { Results } from "../../../desktop/host-interface.ts";
import { fileStore, type Made } from "../../../desktop/pages/shared/files/store.ts";
import { waitFor } from "../window/wait.ts";

type Answer = Results["files:fetch"];

const channel = "3f".repeat(32);
const blob = "07".repeat(32);
const other = "08".repeat(32);
const third = "09".repeat(32);

/** `length` bytes that start as a PNG does. */
const png = (length = 8): Answer => {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { is: "file", bytes };
};

let created: string[] = [];
let revoked: string[] = [];
beforeEach(() => {
  mock.restoreAll();
  created = [];
  revoked = [];
  mock.method(URL, "createObjectURL", () => {
    created.push(`blob:${created.length + 1}`);
    return created.at(-1);
  });
  mock.method(URL, "revokeObjectURL", (url: string) => void revoked.push(url));
});

/** A host whose answers are given in order (`gone` past them), and what it was asked. */
function host(...answers: Array<Answer | Promise<Answer> | Error>) {
  const asked: Array<{ channel: string; blob: string }> = [];
  return {
    asked,
    async fetchFile(argument: { channel: string; blob: string }): Promise<Answer> {
      asked.push(argument);
      const next = answers.shift() ?? { is: "gone" };
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const measure = async () => ({ width: 64, height: 32 });

/** A view of a blob: what it was told, and its release. */
function view(store: ReturnType<typeof fileStore>, of = blob) {
  const told: Made[] = [];
  const release = store.hold(channel, of, (made) => void told.push(made));
  const answer = () => waitFor("an answer", async () => told.length > 0).then(() => told[0]);
  return { told, release, answer };
}

const image = (url: string): Made => ({ is: "image", url, width: 64, height: 32 });
/** Lets what is already resolved run, for a check that nothing more happens. */
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a blob is fetched once, whoever asks and however often", async () => {
  const relay = host(png());
  const store = fileStore(relay, measure);
  assert.equal(store.known(channel, blob), false);
  const first = view(store);
  const second = view(store);
  assert.deepEqual(await first.answer(), image("blob:1"));
  assert.deepEqual(second.told, [image("blob:1")]);
  first.release();
  second.release();
  assert.equal(store.known(channel, blob), true);
  const again = view(store);
  assert.deepEqual(again.told, [image("blob:1")], "a view that comes back is told at once");
  assert.deepEqual(relay.asked, [{ channel, blob }]);
  assert.deepEqual(revoked, [], "within the budget nothing is dropped");
});

test("a blob the relay lacks is no image, and is not asked again", async () => {
  const relay = host({ is: "gone" });
  const store = fileStore(relay, measure);
  const first = view(store);
  assert.deepEqual(await first.answer(), { is: "none" });
  first.release();
  assert.deepEqual(view(store).told, [{ is: "none" }]);
  assert.equal(relay.asked.length, 1);
  assert.deepEqual(created, []);
});

test("bytes of no image make no object URL: SVG and HTML are never decoded", async () => {
  const text = (source: string): Answer => ({
    is: "file",
    bytes: new TextEncoder().encode(source),
  });
  const decode = mock.fn(measure);
  const store = fileStore(
    host(text('<svg xmlns="http://www.w3.org/2000/svg"/>'), text("<!doctype html>")),
    decode,
  );
  // They are text, whose lines a card of a text file's name may show: never a picture.
  assert.equal((await view(store).answer())?.is, "text");
  assert.deepEqual(await view(store, other).answer(), { is: "text", lines: ["<!doctype html>"] });
  assert.equal(decode.mock.callCount(), 0);
  assert.deepEqual(created, []);
});

test("bytes that start as an image and do not decode are none, with no object URL", async () => {
  const store = fileStore(host(png()), async () => {
    throw new Error("InvalidStateError");
  });
  assert.deepEqual(await view(store).answer(), { is: "none" });
  assert.deepEqual(created, []);
});

test("a fetch the connection could not make is asked again until it answers, a call that threw included", async () => {
  const relay = host({ is: "ended" }, new Error("the link ended"), png());
  const store = fileStore(relay, measure, { retryMs: 5 });
  assert.deepEqual(await view(store).answer(), image("blob:1"));
  assert.equal(relay.asked.length, 3);
});

test("it is not asked again once no view waits, and a view that comes back starts it again", async () => {
  const relay = host({ is: "ended" }, png());
  const store = fileStore(relay, measure, { retryMs: 5 });
  const gone = view(store);
  gone.release();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(relay.asked.length, 1, "nobody waits");
  assert.equal(store.known(channel, blob), false, "and nothing was learned about the image");
  assert.deepEqual(await view(store).answer(), image("blob:1"));
  assert.deepEqual(gone.told, []);
});

test("a view that left before the answer is told nothing, and the image is kept", async () => {
  let resolve: (answer: Answer) => void = () => {};
  const relay = host(new Promise<Answer>((done) => (resolve = done)));
  const store = fileStore(relay, measure);
  const gone = view(store);
  gone.release();
  resolve(png());
  await waitFor("the image kept", async () => store.known(channel, blob));
  assert.deepEqual(gone.told, []);
  assert.deepEqual(view(store).told, [image("blob:1")]);
  assert.equal(relay.asked.length, 1);
});

test("past the budget the image left longest is dropped: its URL revoked, and it is fetched again", async () => {
  const relay = host(png(40), png(40), png(40), png(40));
  const store = fileStore(relay, measure, { most: 100 });
  const a = view(store);
  const b = view(store, other);
  await a.answer();
  await b.answer();
  a.release();
  b.release();
  assert.deepEqual(revoked, []);
  // `a` is looked at again, so `b` is now the one left longest.
  view(store).release();
  const c = view(store, third);
  await c.answer();
  assert.deepEqual(revoked, ["blob:2"]);
  assert.equal(store.known(channel, blob), true);
  assert.equal(store.known(channel, other), false);
  assert.deepEqual(await view(store, other).answer(), image("blob:4"));
  assert.equal(relay.asked.length, 4);
});

test("an image a view holds is never dropped, and goes when it is let go", async () => {
  const store = fileStore(host(png(60), png(60)), measure, { most: 50 });
  const a = view(store);
  await a.answer();
  const b = view(store, other);
  await b.answer();
  assert.deepEqual(revoked, [], "both are on screen");
  const again = view(store);
  a.release();
  assert.deepEqual(revoked, [], "another view still holds it");
  again.release();
  assert.deepEqual(revoked, ["blob:1"]);
  b.release();
  assert.deepEqual(revoked, ["blob:1", "blob:2"], "and so does the other, alone over the budget");
});

test("an image that arrives with no view left and over the budget is revoked at once", async () => {
  const store = fileStore(host(png(60)), measure, { most: 50 });
  view(store).release();
  await waitFor("the URL revoked", async () => revoked.length === 1);
  assert.deepEqual(revoked, created);
  assert.equal(store.known(channel, blob), false);
});

test("a release called twice lets go of one view only", async () => {
  const store = fileStore(host(png(60)), measure, { most: 50 });
  const a = view(store);
  const b = view(store);
  await a.answer();
  a.release();
  a.release();
  await turn();
  assert.deepEqual(revoked, [], "the second view holds it");
  b.release();
  assert.deepEqual(revoked, ["blob:1"]);
});

test("what one channel was told about a blob says nothing of another channel", async () => {
  const relay = host({ is: "gone" }, png());
  const store = fileStore(relay, measure);
  const hostile: Made[] = [];
  store.hold(other, blob, (made) => void hostile.push(made));
  await waitFor("the first answer", async () => hostile.length === 1);
  assert.equal(store.known(channel, blob), false);
  assert.deepEqual(await view(store).answer(), image("blob:1"));
  assert.deepEqual(
    relay.asked.map((asked) => asked.channel),
    [other, channel],
  );
});

test("a dropped store revokes every URL, held or not, and keeps nothing that arrives later", async () => {
  let arrive: (answer: Answer) => void = () => {};
  const late = new Promise<Answer>((resolve) => {
    arrive = resolve;
  });
  const relay = host(png(), png(), late);
  const store = fileStore(relay, measure);
  const held = view(store);
  await held.answer();
  const left = view(store, other);
  await left.answer();
  left.release();
  const waiting = view(store, third);
  store.drop();
  assert.deepEqual(revoked, ["blob:1", "blob:2"]);
  assert.equal(store.known(channel, blob), false);
  held.release();
  arrive(png());
  await waitFor("the late URL revoked", async () => revoked.length === 3);
  assert.deepEqual(waiting.told, []);
  assert.equal(store.known(channel, third), false);
});

test("a blob that is text is told with its first lines, once, and keeps no URL", async () => {
  const relay = host({ is: "file", bytes: new TextEncoder().encode("one\ntwo\n") });
  const store = fileStore(relay, measure);
  const first = view(store);
  assert.deepEqual(await first.answer(), { is: "text", lines: ["one", "two"] });
  first.release();
  assert.deepEqual(await view(store).answer(), { is: "text", lines: ["one", "two"] });
  assert.equal(relay.asked.length, 1);
  assert.deepEqual(created, []);
});
