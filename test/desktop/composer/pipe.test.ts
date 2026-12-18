/**
 * The page's controller in front of the real draft store (`desktop/main/composer-drafts.ts`) behind an ordered fake IPC: the page's
 * calls and main's events cross in the order the two processes hold, one turn each way. What the card's controller must keep under
 * that order: the send and its stale answers (T1 to T3), a refused answer that must not overwrite typing (T4), a set that failed and
 * is sent again by the next flush (T5), and a first read that failed and is made again (T6). Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftState, Events, HostApi, Sent } from "../../../desktop/host-interface.ts";
import { createDrafts } from "../../../desktop/main/composer-drafts.ts";
import type { Sender } from "../../../desktop/main/router.ts";
import type { Place } from "../../../desktop/pages/composer/model/place.ts";
import { createComposers } from "../../../desktop/pages/composer/view/composers.ts";
import {
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  threadPlace,
} from "./rig.ts";

const MAIN: Sender = { id: 1, kind: "main", binding: null };
const settle = () => new Promise<void>((done) => setImmediate(done));

function system() {
  /** What the registry told of a channel's sends: the channel at the start, then the name the call ended with. */
  const followed: [string, (string | undefined)?][] = [];
  const toPage: (() => void)[] = [];
  const toMain: (() => void)[] = [];
  const heard = new Set<(e: { place: object; state: DraftState }) => void>();
  const linkCalls: { answer(s: Sent): void }[] = [];
  const frames: (() => void)[] = [];
  const store = createDrafts({
    router: {
      deliverTo: (_id, event, payload) => {
        if (event !== "composer:changed") return;
        const p = payload as Events["composer:changed"];
        toPage.push(() => {
          for (const l of [...heard]) l(p);
        });
      },
    },
    send: () =>
      new Promise<Sent>((resolve) => {
        linkCalls.push({ answer: resolve });
      }),
  });
  const invoke = <T>(run: () => T): Promise<T> =>
    new Promise((resolve, reject) => {
      toMain.push(() => {
        try {
          const value = run();
          toPage.push(() => resolve(value));
        } catch (e) {
          toPage.push(() => reject(e));
        }
      });
    });
  const pump = async () => {
    for (let i = 0; i < 60; i++) {
      if (toMain.length) toMain.shift()?.();
      await settle();
      if (toPage.length) toPage.shift()?.();
      await settle();
    }
  };
  const host = {
    draft: (a: never) => invoke(() => store.draft(MAIN, a)),
    setDraft: (a: never) => invoke(() => store.set(MAIN, a)),
    sendDraft: (a: never) => invoke(() => store.send(MAIN, a)),
    removeFile: (a: never) => invoke(() => store.remove(MAIN, a)),
    dismiss: (a: never) => invoke(() => store.dismiss(MAIN, a)),
    settled: (a: never) => invoke(() => store.settled(MAIN, a)),
    send: async () => ({ is: "queued", name: "ab".repeat(16) }),
    askSetup: async () => ({ is: "opened" }),
    askStart: async () => ({ is: "opened" }),
    acknowledgeUndelivered: async () => {},
    showEmoji: async () => {},
    onComposerChanged: (l: never) => {
      heard.add(l);
      return () => void heard.delete(l);
    },
  } as unknown as HostApi;
  const composers = createComposers({
    host,
    sending: (channel) => {
      followed.push([channel]);
      return (name) => followed.push([channel, name]);
    },
    // The channel is faulted: it takes no message window, so a labelled message goes as a send.
    world: () => ({
      reading: conversation(),
      devices: devices(),
      channels: { outboxes: {}, undelivered: {}, faulted: [CHANNEL_ID] },
    }),
    changes: () => () => {},
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
  });
  const frame = () => {
    for (const run of frames.splice(0)) run();
  };
  return { store, composers, pump, frame, linkCalls, host, followed };
}

const say = (text: string) => ({
  read: () => ({ text, markers: [], label: id(MINI) }),
  empty: text === "",
});

async function send(s: ReturnType<typeof system>, text: string, place: Place = CHANNEL_PLACE) {
  const c = s.composers.of(place);
  void c.load();
  await s.pump();
  c.edit(say(text));
  s.frame();
  await s.pump();
  const sent = c.send();
  await s.pump();
  await sent;
}

test("a channel's send is followed from its start to the name it was queued under", async () => {
  const s = system();
  await send(s, "/review the branch");
  assert.deepEqual(s.followed, [[CHANNEL_ID]]);
  s.linkCalls[0]?.answer({ is: "queued", name: "cd".repeat(16) });
  await s.pump();
  assert.deepEqual(s.followed, [[CHANNEL_ID], [CHANNEL_ID, "cd".repeat(16)]]);
});

test("a send that fails is told with no name", async () => {
  const s = system();
  await send(s, "hello");
  s.linkCalls[0]?.answer({ is: "not-saved" });
  await s.pump();
  assert.deepEqual(s.followed, [[CHANNEL_ID], [CHANNEL_ID, undefined]]);
});

test("a message with a file is followed, also one that starts like a word", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  const added = s.store.attach(MAIN, {
    place: CHANNEL_PLACE,
    name: "log.txt",
    type: "text/plain",
    bytes: new Uint8Array([1]),
  });
  assert.equal(added.is, "attached");
  await send(s, "/status is in this log");
  s.linkCalls[0]?.answer({ is: "queued", name: "cd".repeat(16) });
  await s.pump();
  assert.deepEqual(s.followed, [[CHANNEL_ID], [CHANNEL_ID, "cd".repeat(16)]]);
});

test("a word of the bot, a text for people, a thread's send and a panel's send are not followed", async () => {
  const word = system();
  await send(word, "/status");
  const thread = system();
  await send(thread, "go on", threadPlace(MINE));
  const people = system();
  const c = people.composers.of(CHANNEL_PLACE);
  void c.load();
  await people.pump();
  c.edit({ read: () => ({ text: "hello all", markers: [], label: undefined }), empty: false });
  people.frame();
  await people.pump();
  const said = c.send();
  await people.pump();
  await said;
  const panel = system();
  const place = { channel: CHANNEL_ID, panel: true };
  // A panel's draft goes to the bot its panel addresses it to.
  panel.store.address(MAIN, { place, source: { bot: id(MINI), folder: "/w" }, label: id(MINI) });
  await send(panel, "hello", place);
  for (const s of [word, people, thread, panel]) {
    assert.equal(s.linkCalls.length, 1, "the message was sent");
    assert.deepEqual(s.followed, []);
  }
});

test("a send this page did not see start is not followed", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  c.changed({
    ...s.store.draft(MAIN, { place: CHANNEL_PLACE }),
    entries: [{ id: "e9", text: "hi", label: id(MINI), phase: "queued", name: "cd".repeat(16) }],
  });
  assert.deepEqual(s.followed, []);
});

test("T1 normal: type, send, link queued", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  c.edit(say("hello"));
  s.frame();
  await s.pump();
  assert.equal(s.store.draft(MAIN, { place: CHANNEL_PLACE }).text, "hello");
  const sent = c.send();
  await s.pump();
  await sent;
  assert.equal(c.get().text, "");
  assert.equal(s.store.draft(MAIN, { place: CHANNEL_PLACE }).text, "");
  assert.equal(c.get().generation, s.store.draft(MAIN, { place: CHANNEL_PLACE }).generation);
});

test("T2 failure restore reaches the field and matches main", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  c.edit(say("hello"));
  s.frame();
  await s.pump();
  const sent = c.send();
  await s.pump();
  await sent;
  s.linkCalls[0]?.answer({ is: "refused", why: "offline" } as never);
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(main.text, "hello");
  assert.equal(c.get().text, main.text, "page shows what main restored");
  assert.equal(c.get().generation, main.generation);
});

test("T3 typing during the send round trip is kept and ends in main", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  c.edit(say("hello"));
  s.frame();
  await s.pump();
  const sent = c.send();
  await settle(); // send is in the pipe, not answered
  c.edit(say("next"));
  s.frame(); // set goes with the old generation, behind the send
  await s.pump();
  await sent;
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(c.get().text, "next");
  assert.equal(main.text, "next", "main ends with the text typed during the send");
});

test("T4 a refused answer does not overwrite the text typed during the call, in the page or in main", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  c.edit(say("hello"));
  s.frame();
  await s.pump();
  const real = s.host.sendDraft;
  (s.host as { sendDraft: unknown }).sendDraft = async (a: { files: string[] }) =>
    real({ ...a, files: ["nofile"] } as never);
  const sent = c.send();
  await settle();
  c.edit(say("typed during"));
  s.frame();
  await s.pump();
  await sent;
  s.frame();
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(c.get().text, "typed during");
  assert.equal(
    main.text,
    "typed during",
    "text typed during a refused call must not be overwritten (U1b row 5 rule)",
  );
});

test("T5 a failed composer:set is sent again by the pagehide flush", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  const real = s.host.setDraft;
  let failures = 1;
  (s.host as { setDraft: unknown }).setDraft = async (a: never) => {
    if (failures-- > 0) throw new Error("ipc dropped");
    return real(a);
  };
  c.edit(say("important words"));
  s.frame();
  await s.pump();
  c.flush(); // pagehide / blur / hidden document
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(main.text, "important words", "the flush after one transient failure reaches main");
});

test("T6 a draft that failed to load is read again at the next event", async () => {
  const s = system();
  const real = s.host.draft;
  let failures = 1;
  (s.host as { draft: unknown }).draft = async (a: never) => {
    if (failures-- > 0) throw new Error("ipc dropped");
    return real(a);
  };
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  s.store.draft(MAIN, { place: CHANNEL_PLACE });
  s.store.refresh({ channel: CHANNEL_PLACE.channel });
  await s.pump();
  c.edit(say("typed"));
  assert.equal(c.get().loaded, true, "the next event makes the field available");
});
