/**
 * The page's controller in front of the real draft store (`app/main/composer-drafts.ts`) behind an ordered fake IPC: the page's
 * calls and main's events cross in the order the two processes hold, one turn each way. What the card's controller must keep under
 * that order: the send and its stale answers (T1 to T3), a refused answer that must not overwrite typing (T4), a set that failed and
 * is sent again by the next flush (T5), and a first read that failed and is made again (T6). Last, a send that fails while the
 * next message is being written: the failed text comes back into main's draft before the page has heard, and what the page holds
 * is the newer one. And what a frame reads during a send is set only when the send ends, never over a message that did not go.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftState, Events, HostApi, Sent } from "../../../app/host-interface.ts";
import { createDrafts } from "../../../app/main/composer-drafts.ts";
import type { Sender } from "../../../app/main/router.ts";
import type { Place } from "../../../app/pages/composer/model/place.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { Controller } from "../../../app/pages/composer/view/controller.ts";
import {
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  STUDIO,
  shows,
  THREAD_PLACE,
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
  const linkCalls: { text: string; answer(s: Sent): void }[] = [];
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
    send: (_from, message) =>
      new Promise<Sent>((resolve) => {
        linkCalls.push({ text: (message as { text: string }).text, answer: resolve });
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
    tickDraft: (a: never) => invoke(() => store.tick(MAIN, a)),
    addressDraft: (a: never) => invoke(() => store.address(MAIN, a)),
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
    // A labelled text of the channel goes straight to the send where it is a command of the agent, as these tests type: any other one is
    // the message window's.
    world: () => ({ reading: conversation(), devices: devices() }),
    changes: () => () => {},
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
  });
  const frame = () => {
    for (const run of frames.splice(0)) run();
  };
  return { store, composers, pump, frame, linkCalls, host, followed, toMain };
}

const say = (text: string) => ({
  read: () => shows({ text, label: id(MINI) }),
});

async function send(
  s: ReturnType<typeof system>,
  text: string,
  place: Place = CHANNEL_PLACE,
  field = say as (text: string) => { read: () => ReturnType<typeof shows> },
) {
  const c = s.composers.of(place);
  void c.load();
  await s.pump();
  c.edit(field(text));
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
  await send(s, "/hello");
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
  await send(word, "/stop");
  const thread = system();
  await send(thread, "go on", threadPlace(MINE));
  const people = system();
  const c = people.composers.of(CHANNEL_PLACE);
  void c.load();
  await people.pump();
  c.edit({ read: () => shows({ text: "hello all", label: undefined }) });
  people.frame();
  await people.pump();
  const said = c.send();
  await people.pump();
  await said;
  const panel = system();
  const place = { channel: CHANNEL_ID, panel: true, bot: id(MINI) };
  // A panel's draft goes to the bot its panel addresses it to.
  panel.store.address(MAIN, { place, label: id(MINI) });
  await send(panel, "/hello", place);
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
  c.edit(say("/hello"));
  s.frame();
  await s.pump();
  assert.equal(s.store.draft(MAIN, { place: CHANNEL_PLACE }).text, "/hello");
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
  c.edit(say("/hello"));
  s.frame();
  await s.pump();
  const sent = c.send();
  await s.pump();
  await sent;
  s.linkCalls[0]?.answer({ is: "refused", why: "offline" } as never);
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(main.text, "/hello");
  assert.equal(c.get().text, main.text, "page shows what main restored");
  assert.equal(c.get().generation, main.generation);
});

test("T3 typing during the send round trip is kept and ends in main", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  c.edit(say("/hello"));
  s.frame();
  await s.pump();
  const sent = c.send();
  await settle(); // send is in the pipe, not answered
  c.edit(say("/next"));
  s.frame(); // read, not set: the send's end sets it
  await s.pump();
  await sent;
  s.frame();
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(c.get().text, "/next");
  assert.equal(main.text, "/next", "main ends with the text typed during the send");
});

test("T4 a refused answer does not overwrite the text typed during the call, in the page or in main", async () => {
  const s = system();
  const c = s.composers.of(CHANNEL_PLACE);
  void c.load();
  await s.pump();
  c.edit(say("/hello"));
  s.frame();
  await s.pump();
  const real = s.host.sendDraft;
  (s.host as { sendDraft: unknown }).sendDraft = async (a: { files: string[] }) =>
    real({ ...a, files: ["nofile"] } as never);
  const sent = c.send();
  await settle();
  c.edit(say("/typed during"));
  s.frame();
  await s.pump();
  await sent;
  s.frame();
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(c.get().text, "/typed during");
  assert.equal(
    main.text,
    "/typed during",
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
  c.edit(say("/important words"));
  s.frame();
  await s.pump();
  c.flush(); // pagehide / blur / hidden document
  await s.pump();
  const main = s.store.draft(MAIN, { place: CHANNEL_PLACE });
  assert.equal(main.text, "/important words", "the flush after one transient failure reaches main");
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
  c.edit(say("/typed"));
  assert.equal(c.get().loaded, true, "the next event makes the field available");
});

// MARK: a send that fails while the next message is being written

const FAIL = { is: "refused", why: "offline" } as never;
/** A field with no bot label, as a thread's and a panel's composer are. */
const plain = (text: string) => ({ read: () => shows({ text }) });
// A thread's panel: files alone go to the send there, where the channel's would ask the message window.
const PANEL_PLACE: Place = { channel: CHANNEL_ID, thread: MINE, panel: true, bot: id(MINI) };

/** The composer of `PANEL_PLACE`, loaded and addressed to its bot as the panel that draws it does. */
async function addressed(s: ReturnType<typeof system>) {
  const c = s.composers.of(PANEL_PLACE);
  void c.load();
  await s.pump();
  c.address(id(MINI));
  await s.pump();
  return c;
}

const draftAt = (s: ReturnType<typeof system>, place: Place) => s.store.draft(MAIN, { place });
const sentTexts = (s: ReturnType<typeof system>) => s.linkCalls.map((call) => call.text);
/** What a failed assertion shows of the field, of main's draft and of what went out. */
const told = (s: ReturnType<typeof system>, place: Place) =>
  JSON.stringify({
    field: s.composers.of(place).get().text,
    main: draftAt(s, place).text,
    sent: sentTexts(s),
    notice: s.composers.of(place).get().notice,
  });
/** Everything still on its way arrives, the frames a send or an answer scheduled included. */
async function arrive(s: ReturnType<typeof system>) {
  s.frame();
  await s.pump();
  s.frame();
  await s.pump();
}
/**
 * "/first" has gone from `place` and its call is open: the field is empty, at the generation the send answered. The
 * channel's composer sends it to a bot; a thread's and a panel's field write none.
 */
async function gone(s: ReturnType<typeof system>, place: Place) {
  if (place.panel) await addressed(s);
  await send(s, "/first", place, place.thread === undefined && !place.panel ? say : plain);
  assert.equal(s.linkCalls.length, 1);
  return s.composers.of(place);
}

/**
 * Holds the answer of the next call of `method` until `release`, main having run it in its turn, and counts the
 * page's sets and reads.
 */
function holding(s: ReturnType<typeof system>, method: "sendDraft" | "draft") {
  const host = s.host as unknown as Record<string, (argument: never) => Promise<unknown>>;
  const counts = { sets: 0, reads: 0 };
  for (const [name, count] of [
    ["setDraft", "sets"],
    ["draft", "reads"],
  ] as const) {
    const call = host[name] as (argument: never) => Promise<unknown>;
    host[name] = (argument) => {
      counts[count] += 1;
      return call(argument);
    };
  }
  const call = host[method] as (argument: never) => Promise<unknown>;
  let release = () => {};
  let held = false;
  host[method] = (argument) => {
    const answer = call(argument);
    if (held) return answer;
    held = true;
    return new Promise((done, fail) => {
      release = () => void answer.then(done, fail);
    });
  };
  return { counts, release: () => release() };
}

for (const [name, place] of [
  ["a thread's composer", THREAD_PLACE],
  ["a panel's composer", PANEL_PLACE],
] as const) {
  test(`${name}: one press of Send as the failure arrives sends the newer message, before any frame`, async () => {
    const s = system();
    const c = await gone(s, place);
    c.edit(plain("/second"));
    s.linkCalls[0]?.answer(FAIL);
    await settle();
    const sent = c.send();
    await s.pump();
    await sent;
    await arrive(s);
    assert.deepEqual(sentTexts(s), ["/first", "/second"], told(s, place));
  });

  test(`${name}: the same press with the frame's set still on its way`, async () => {
    const s = system();
    const c = await gone(s, place);
    c.edit(plain("/second"));
    s.linkCalls[0]?.answer(FAIL);
    await settle();
    s.frame();
    const sent = c.send();
    await s.pump();
    await sent;
    await arrive(s);
    assert.deepEqual(sentTexts(s), ["/first", "/second"], told(s, place));
    // The failed text stays in its row.
    assert.deepEqual(
      draftAt(s, place)
        .entries.filter((entry) => entry.phase === "failed")
        .map((entry) => entry.text),
      ["/first"],
    );
  });
}

test("a channel's composer: one press of Send as the failure arrives sends the newer message to its bot", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  c.edit(say("/second"));
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  const sent = c.send();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(sentTexts(s), ["/first", "/second"], told(s, CHANNEL_PLACE));
});

test("text typed and not yet read as the send fails stays in the field and reaches main", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  c.edit(say("/second"));
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  await arrive(s);
  assert.deepEqual([c.get().text, draftAt(s, CHANNEL_PLACE).text], ["/second", "/second"]);
});

test("a set on its way behind the failure is kept", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  c.edit(say("/second"));
  s.frame();
  await s.pump();
  await arrive(s);
  assert.deepEqual([c.get().text, draftAt(s, CHANNEL_PLACE).text], ["/second", "/second"]);
});

test("text whose set failed stays in the field and reaches main when the send then fails", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  const real = s.host.setDraft;
  let failures = 1;
  (s.host as { setDraft: unknown }).setDraft = async (a: never) => {
    if (failures-- > 0) throw new Error("ipc dropped");
    return real(a);
  };
  c.edit(say("/second, a long text"));
  s.frame();
  await s.pump();
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  await arrive(s);
  assert.deepEqual(
    [c.get().text, draftAt(s, CHANNEL_PLACE).text],
    ["/second, a long text", "/second, a long text"],
  );
});

test("the page types on after the frame's set and goes before it hears the restore: main has the whole text", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  c.edit(plain("s"));
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  s.frame();
  c.edit(plain("/second"));
  c.flush();
  c.close();
  await s.pump();
  assert.equal(draftAt(s, THREAD_PLACE).text, "/second");
});

test("a page that goes before it hears the restore leaves its newer text in main", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  c.edit(say("/second"));
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  c.flush(); // pagehide
  c.close();
  await s.pump();
  assert.equal(draftAt(s, CHANNEL_PLACE).text, "/second");
});

test("text typed after that press, with the frame's set on its way, is the next message's", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  c.edit(plain("/second"));
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  s.frame();
  const sent = c.send();
  await settle();
  c.edit(plain("/third"));
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual([sentTexts(s), c.get().text], [["/first", "/second"], "/third"]);
});

test("a third text typed during the round trip of that press: the message Send was pressed on goes", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  c.edit(say("/second"));
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  const sent = c.send();
  await settle();
  c.edit(say("/third"));
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual([sentTexts(s), c.get().text], [["/first", "/second"], "/third"]);
});

test("a field emptied, then written and sent, as the failure arrives: what is typed after the press stays", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  c.edit(plain("/x"));
  c.edit(plain(""));
  s.frame();
  c.edit(plain("/second"));
  const sent = c.send();
  await settle();
  c.edit(plain("/third"));
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), c.get().text, draftAt(s, THREAD_PLACE).text],
    [["/first", "/second"], "/third", "/third"],
  );
});

test("a bot chosen in the empty field as the failure arrives stays chosen", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  c.edit({ read: () => shows({ text: "", label: id(STUDIO) }) });
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  await arrive(s);
  const main = draftAt(s, CHANNEL_PLACE);
  assert.deepEqual(
    [c.get().text, c.get().label, main.text, main.label],
    ["", id(STUDIO), "", id(STUDIO)],
  );
});

test("a repeat of the send made at the replaced generation reaches the link once", async () => {
  const s = system();
  await gone(s, THREAD_PLACE);
  const { generation } = draftAt(s, THREAD_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  const argument = {
    place: THREAD_PLACE,
    generation,
    files: [],
    message: {
      is: "text" as const,
      channel: CHANNEL_ID,
      thread: { device: MINE.slice(0, 64), name: MINE.slice(64) },
      text: "/second",
    },
  };
  const first = s.store.send(MAIN, argument) as { is: string };
  const again = s.store.send(MAIN, argument) as { is: string };
  assert.deepEqual([first.is, again.is, sentTexts(s)], ["sent", "stale", ["/first", "/second"]]);
});

test("a text whose set is on its way, deleted before the restore is heard: the field and main hold the same text", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  c.edit(plain("/x"));
  s.frame();
  c.edit(plain(""));
  s.toMain.shift()?.();
  await settle();
  await s.pump();
  await arrive(s);
  assert.equal(c.get().text, draftAt(s, THREAD_PLACE).text, told(s, THREAD_PLACE));
});

test("a character typed and deleted as the send fails: the failed text comes back to the empty field", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  c.edit(say("/x"));
  c.edit(say(""));
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  await arrive(s);
  assert.deepEqual([c.get().text, draftAt(s, CHANNEL_PLACE).text], ["/first", "/first"]);
});

test("the text of the composer's own window, set after the restore, is taken when the window closes", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  await arrive(s);
  const { generation } = draftAt(s, CHANNEL_PLACE);
  // The card holds an edit whose set failed; then the window opens, sets its text and closes.
  const real = s.host.setDraft;
  let failures = 1;
  (s.host as { setDraft: unknown }).setDraft = async (a: never) => {
    if (failures-- > 0) throw new Error("ipc dropped");
    return real(a);
  };
  c.edit(say("/card"));
  s.frame();
  await s.pump();
  c.changed({ ...draftAt(s, CHANNEL_PLACE), window: true });
  s.store.set(
    { id: 2, kind: "composer", binding: null },
    { place: CHANNEL_PLACE, generation, text: "/from the window" },
  );
  s.store.refresh(CHANNEL_PLACE);
  await s.pump();
  await arrive(s);
  assert.deepEqual(
    [c.get().text, draftAt(s, CHANNEL_PLACE).text],
    ["/from the window", "/from the window"],
  );
});

test("a move after the restore is taken over what the card typed and main never had", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  c.edit(say("/card"));
  s.store.rewritten(CHANNEL_PLACE);
  await s.pump();
  await arrive(s);
  assert.deepEqual([c.get().text, draftAt(s, CHANNEL_PLACE).text], ["/first", "/first"]);
});

test("a send whose answer waits, with typing main refuses meanwhile, sets and reads nothing again and again", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  const held = holding(s, "sendDraft");
  c.edit(plain("/second"));
  const sent = c.send();
  await settle();
  s.linkCalls[0]?.answer(FAIL);
  c.edit(plain("/third"));
  // A blur sets while the send is in flight, at the generation it is about to leave behind.
  c.flush();
  await s.pump();
  await s.pump();
  assert.ok(held.counts.sets <= 3, `${held.counts.sets} sets while the answer waits`);
  assert.ok(held.counts.reads <= 1, `${held.counts.reads} reads while the answer waits`);
  held.release();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), c.get().text, draftAt(s, THREAD_PLACE).text],
    [["/first", "/second"], "/third", "/third"],
  );
});

test("typing main refuses while a send's answer waits is set once the send ends", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  const held = holding(s, "sendDraft");
  c.edit(plain("/second"));
  const sent = c.send();
  await settle();
  // A blur sets at the generation the send is about to leave behind.
  c.edit(plain("/third"));
  c.flush();
  await s.pump();
  held.release();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), draftAt(s, THREAD_PLACE).text],
    [["/first", "/second"], "/third"],
    told(s, THREAD_PLACE),
  );
});

test("another window's text that main moved in during a send is not overwritten by the page's older typing", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  c.edit(plain("/second"));
  s.frame();
  c.edit(plain("/second!"));
  s.frame();
  const sent = c.send();
  await settle();
  c.edit(plain("/third"));
  s.store.set(
    { id: 2, kind: "composer", binding: null },
    {
      place: THREAD_PLACE,
      generation: draftAt(s, THREAD_PLACE).generation,
      text: "/from the window",
    },
  );
  s.store.rewritten(THREAD_PLACE);
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [draftAt(s, THREAD_PLACE).text, c.get().text],
    ["/from the window", "/from the window"],
  );
});

test("a restore told during a press that sends nothing is shown once the press ends", async () => {
  const s = system();
  const c = await gone(s, PANEL_PLACE);
  const held = holding(s, "draft");
  const sent = c.send();
  await settle();
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  held.release();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual([draftAt(s, PANEL_PLACE).text, c.get().text], ["/first", "/first"]);
});

test("the same press, with an emptied field's set refused meanwhile: the restored text is not emptied", async () => {
  const s = system();
  const c = await gone(s, PANEL_PLACE);
  c.edit(plain("/x"));
  c.edit(plain(""));
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  s.frame();
  const held = holding(s, "draft");
  const sent = c.send();
  await settle();
  await s.pump();
  held.release();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual([draftAt(s, PANEL_PLACE).text, c.get().text], ["/first", "/first"]);
});

test("a send that fails before its own answer is heard: the restored text is shown", async () => {
  const s = system();
  const c = s.composers.of(THREAD_PLACE);
  void c.load();
  await s.pump();
  const held = holding(s, "sendDraft");
  c.edit(plain("/first"));
  const sent = c.send();
  await s.pump();
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  held.release();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual([draftAt(s, THREAD_PLACE).text, c.get().text], ["/first", "/first"]);
});

for (const [name, place] of [
  ["a thread's composer", THREAD_PLACE],
  ["a panel whose two sends go to one bot", PANEL_PLACE],
] as const) {
  test(`${name}: files alone and a text fail in turn before the page hears: one press sends what was typed`, async () => {
    const s = system();
    const c = s.composers.of(place);
    void c.load();
    await s.pump();
    // Nothing for the thread: a panel's message goes to the bot its panel addresses it to.
    c.address(id(MINI));
    await s.pump();
    const added = s.store.attach(MAIN, {
      place,
      name: "log.txt",
      type: "text/plain",
      bytes: new Uint8Array([1]),
    });
    assert.ok(added.is === "attached");
    c.took(added.file);
    const files = c.send();
    await s.pump();
    await files;
    c.edit(plain("/second"));
    s.frame();
    await s.pump();
    const second = c.send();
    await s.pump();
    await second;
    c.edit(plain("/third"));
    for (const call of s.linkCalls.slice()) {
      call.answer(FAIL);
      await settle();
    }
    const third = c.send();
    await s.pump();
    await third;
    await arrive(s);
    assert.deepEqual(sentTexts(s), ["", "/second", "/third"], told(s, place));
  });
}

test("typed, deleted, the page closed before it hears of the restore: main holds no text the owner deleted", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  c.edit(plain("/x"));
  s.frame();
  c.edit(plain(""));
  c.flush(); // pagehide
  c.close();
  await s.pump();
  assert.equal(draftAt(s, THREAD_PLACE).text, "");
});

test("a bot chosen then removed, the page closed before it hears of the restore: main holds no removed bot", async () => {
  const s = system();
  const c = await gone(s, CHANNEL_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  c.edit({ read: () => shows({ text: "", label: id(STUDIO) }) });
  s.frame();
  c.backspaceAtStart();
  c.flush();
  c.close();
  await s.pump();
  const main = draftAt(s, CHANNEL_PLACE);
  assert.deepEqual([main.text, main.label], ["", undefined]);
});

/** The two calls of the host that the next tests wrap. */
const wrapped = (s: ReturnType<typeof system>) =>
  s.host as unknown as Record<"sendDraft" | "draft", (argument: never) => Promise<unknown>>;

/** "/third" is typed as the page reads main's draft after a press that sent nothing; `framed` lets a frame set it. */
function typedAsItReads(s: ReturnType<typeof system>, c: Controller, framed = false) {
  const host = wrapped(s);
  const { sendDraft, draft } = host;
  let answered = false;
  host.sendDraft = (argument) =>
    sendDraft(argument).then((answer) => {
      answered = true;
      return answer;
    });
  host.draft = (argument) => {
    const read = draft(argument);
    if (answered) {
      answered = false;
      c.edit(plain("/third"));
      if (framed) s.frame();
    }
    return read;
  };
}

/** Another window ticks as the next press leaves the panel: its items are not main's, so nothing goes. */
function tickedAsItSends(s: ReturnType<typeof system>) {
  const host = wrapped(s);
  const { sendDraft } = host;
  host.sendDraft = (argument) => {
    s.store.tick(MAIN, {
      place: PANEL_PLACE,
      source: { bot: id(MINI), folder: "/w" },
      item: { is: "path", path: "/w/a.ts" },
      on: true,
    });
    return sendDraft(argument);
  };
}

for (const [when, framed] of [
  ["before any frame", false],
  ["and a frame sets it", true],
] as const) {
  test(`a press that sends nothing keeps its message over what is typed as main's draft is read, ${when}`, async () => {
    const s = system();
    const c = await gone(s, PANEL_PLACE);
    c.edit(plain("/second"));
    s.linkCalls[0]?.answer(FAIL);
    await settle();
    s.frame();
    await s.pump();
    assert.equal(draftAt(s, PANEL_PLACE).restored, true);
    tickedAsItSends(s);
    typedAsItReads(s, c, framed);
    const sent = c.send();
    await s.pump();
    await sent;
    await arrive(s);
    assert.deepEqual(
      [sentTexts(s), c.get().text, draftAt(s, PANEL_PLACE).text],
      [["/first"], "/second", "/second"],
    );
  });
}

test("a press that sends nothing keeps what is typed as main's draft is read over a restored text of another message", async () => {
  const s = system();
  const c = await gone(s, THREAD_PLACE);
  c.edit(plain("/second"));
  // A move this page has not heard of, then the failure: main holds "/first", and the press is of a draft two moves old.
  s.store.rewritten(THREAD_PLACE);
  s.linkCalls[0]?.answer(FAIL);
  await settle();
  typedAsItReads(s, c);
  const sent = c.send();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), c.get().text, draftAt(s, THREAD_PLACE).text],
    [["/first"], "/third", "/third"],
  );
});

test("a press of files alone that sends nothing keeps what is typed as main's emptied draft is read", async () => {
  const s = system();
  const c = await addressed(s);
  const attach = () => {
    const added = s.store.attach(MAIN, {
      place: PANEL_PLACE,
      name: "log.txt",
      type: "text/plain",
      bytes: new Uint8Array([1]),
    });
    assert.ok(added.is === "attached");
    c.took(added.file);
  };
  attach();
  const files = c.send();
  await s.pump();
  await files;
  s.linkCalls[0]?.answer(FAIL);
  await s.pump();
  await arrive(s);
  attach();
  assert.deepEqual([draftAt(s, PANEL_PLACE).text, draftAt(s, PANEL_PLACE).restored], ["", true]);
  tickedAsItSends(s);
  typedAsItReads(s, c);
  const sent = c.send();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), c.get().text, draftAt(s, PANEL_PLACE).text],
    [[""], "/third", "/third"],
  );
});

// MARK: what is typed during a send

/** The page's own tick, made as its press reads main's draft: the send goes without the item, and main refuses it as stale. */
function tickedByThePage(s: ReturnType<typeof system>, c: Controller) {
  const host = wrapped(s);
  const { draft } = host;
  let first = true;
  host.draft = (argument) => {
    const read = draft(argument);
    if (first) c.tick({ bot: id(MINI), folder: "/w" }, { is: "path", path: "/w/a.ts" }, true);
    first = false;
    return read;
  };
}

/** "/third" is typed, and a frame reads it, as the send goes out. */
function typedAsItSends(s: ReturnType<typeof system>, c: Controller) {
  const host = wrapped(s);
  const { sendDraft } = host;
  host.sendDraft = (argument) => {
    const answer = sendDraft(argument);
    queueMicrotask(() => {
      c.edit(plain("/third"));
      s.frame();
    });
    return answer;
  };
}

for (const [when, twice] of [
  ["as the send goes out", false],
  ["as the send goes out and as main's draft is read", true],
] as const) {
  test(`a press the page's own tick refuses keeps its message over what a frame reads ${when}`, async () => {
    const s = system();
    const c = await addressed(s);
    c.edit(plain("/second"));
    s.frame();
    await s.pump();
    tickedByThePage(s, c);
    typedAsItSends(s, c);
    if (twice) typedAsItReads(s, c, true);
    const sent = c.send();
    await s.pump();
    await sent;
    await arrive(s);
    assert.deepEqual(
      [sentTexts(s), c.get().text, draftAt(s, PANEL_PLACE).text],
      [[], "/second", "/second"],
    );
  });
}

test("a press of files alone the page's own tick refuses keeps what was typed during the send", async () => {
  const s = system();
  const c = await addressed(s);
  const added = s.store.attach(MAIN, {
    place: PANEL_PLACE,
    name: "log.txt",
    type: "text/plain",
    bytes: new Uint8Array([1]),
  });
  assert.ok(added.is === "attached");
  c.took(added.file);
  tickedByThePage(s, c);
  typedAsItSends(s, c);
  const sent = c.send();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), c.get().text, draftAt(s, PANEL_PLACE).text],
    [[], "/third", "/third"],
  );
});

test("a press refused for its items, with nothing typed since, shows the text main holds", async () => {
  const s = system();
  const c = await addressed(s);
  c.edit(plain("/second"));
  s.frame();
  await s.pump();
  const host = wrapped(s);
  tickedAsItSends(s);
  const { sendDraft } = host;
  host.sendDraft = (argument) => {
    // Another window's set, between the page's flush and its send: main's draft does not move.
    s.toMain.push(() =>
      s.store.set(
        { id: 2, kind: "composer", binding: null },
        {
          place: PANEL_PLACE,
          generation: draftAt(s, PANEL_PLACE).generation,
          text: "/from the window",
        },
      ),
    );
    return sendDraft(argument);
  };
  const sent = c.send();
  await s.pump();
  await sent;
  await arrive(s);
  assert.deepEqual(
    [sentTexts(s), c.get().text, draftAt(s, PANEL_PLACE).text],
    [[], "/from the window", "/from the window"],
  );
});

test("a page that closes during a send hands main what a frame read and did not set", async () => {
  const s = system();
  const c = s.composers.of(THREAD_PLACE);
  void c.load();
  await s.pump();
  c.edit(plain("/first"));
  s.frame();
  await s.pump();
  // Main refuses this one, so its draft does not move under the page's set.
  const real = s.host.sendDraft;
  (s.host as { sendDraft: unknown }).sendDraft = async (a: { files: string[] }) =>
    real({ ...a, files: ["nofile"] } as never);
  const sent = c.send();
  await settle();
  c.edit(plain("/second"));
  s.frame();
  c.flush(); // pagehide
  c.close();
  await s.pump();
  await sent;
  assert.equal(draftAt(s, THREAD_PLACE).text, "/second");
});
