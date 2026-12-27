/**
 * The bot's field messages (thread fields design 5 and 10): the title beside the title text, the settings beside each
 * message that carries them when they changed, the session's line and cost beside a turn-end message, and the title
 * alone for a thread titled before the bot wrote fields. Each is queued before the call that writes its message
 * resolves, since a stop waits only on what is queued by then. The outbox is a record.
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { referenceOf } from "../../../src/chat/relay/hex.ts";
import type { Inbound } from "../../../src/chat/relay/inbound.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { Owner } from "../../../src/chat/relay/turn-end.ts";
import { ChatError, type ThreadSettings } from "../../../src/chat/seam.ts";
import { planLost } from "../../../src/core/flows/plan-lost.ts";
import { logger, publishTitles, ThreadTitle } from "../../../src/core/sessions/title.ts";
import { StateStore } from "../../../src/core/state.ts";
import { setWriter } from "../../../src/log.ts";
import { fieldSlot } from "../../../src/protocol/fields.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import { PLAIN_NAMES } from "../../core/flows/messages-world.ts";
import { fill } from "../../protocol/sequence.ts";
import { platform } from "../../relay/support.ts";
import { STATE_MODULES } from "../../support/state-modules.ts";
import { tempDirSync } from "../../support/temp.ts";
import { tick } from "../../support/tick.ts";
import { OWNER_ALONE } from "./inbound-rig.ts";
import { inertOrder } from "./inert-order.ts";
import { turnEnd } from "./turn-end-fields.ts";

const self = new Uint8Array(32).fill(7);
const root = "ab".repeat(32) + "cd".repeat(16);
const other = "ab".repeat(32) + "ef".repeat(16);
const ref = { channel: "01".repeat(32), thread: root };

const PLAN: ThreadSettings = { model: "big", effort: "full", mode: "plan", bypass: false };
const NORMAL: ThreadSettings = { ...PLAN, mode: "normal" };

/** The owner alone in every channel, as the module read them: a turn-end carries the cost. */
const alone: Owner = {
  person: fill(1, 32),
  reading: { channel: () => ({ members: OWNER_ALONE }) as never },
};

/**
 * A provider over an outbox that records its drafts; `answers` says what each queue gives, in turn. `back` is what the inbound
 * read back of the bot's own work fields, and whether the first rest said that read-back is whole.
 */
function setup(
  answers: Array<boolean | Error | Promise<boolean>> = [],
  queued: Draft[] = [],
  owner?: Owner,
  back: { readBack: boolean; work?: Record<string, unknown> } = { readBack: true },
) {
  const outbox = {
    queue: async (_: unknown, draft: Draft) => {
      const answer = answers.shift() ?? true;
      queued.push(draft);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    holds: () => true,
  } as unknown as Outbox;
  const inbound = {
    closed: () => false,
    mine: new Set<string>(),
    replyOf: () => ({ name: new Uint8Array(16), text: "" }),
    get readBack() {
      return back.readBack;
    },
    workRead: () => back.work,
    workBefore: () => undefined,
  } as unknown as Inbound;
  const provider = new RelayProvider(
    self,
    outbox,
    inbound,
    platform,
    inertOrder(self),
    undefined,
    undefined,
    undefined,
    owner,
  );
  return { provider, thread: provider.thread(ref), queued, inbound };
}

/** The field messages among `drafts`, as the slot and the content each holds. */
const fields = (drafts: Draft[]) =>
  drafts.flatMap((d) => {
    const slot = fieldSlot(platform, { ...d, sender: self });
    return slot ? [[slot, JSON.parse(d.content)] as const] : [];
  });
const texts = (drafts: Draft[]) =>
  drafts.filter((d) => d.kind === 1).map((d) => JSON.parse(d.content));

test("a title field goes beside the title text, in the thread of its root, and the same title writes neither again", async () => {
  const w = setup();
  await w.provider.titleThread(ref, "Fix the login");
  assert.deepEqual(texts(w.queued), [{ say: "title", markdown: "Fix the login" }]);
  assert.deepEqual(fields(w.queued), [["title", { title: "Fix the login" }]]);
  const field = w.queued.find((d) => d.kind === 11);
  assert.deepEqual(field?.thread, referenceOf(root));
  assert.deepEqual(field?.re?.device, self, "an edit of the bot's own");
  await w.provider.titleThread(ref, "Fix the login");
  assert.equal(w.queued.length, 2, "nothing more for the same words");
  await w.provider.titleThread(ref, "Fix the login page");
  assert.deepEqual(fields(w.queued).at(-1), ["title", { title: "Fix the login page" }]);
});

test("a title whose field was not queued fails the call, and the same title is written whole at the next", async () => {
  const w = setup([true, false]);
  await assert.rejects(w.provider.titleThread(ref, "Fix the login"), ChatError);
  await w.provider.titleThread(ref, "Fix the login");
  assert.equal(fields(w.queued).length, 2, "the field was asked again");
  assert.equal(texts(w.queued).length, 2);
});

test("the title alone: a field and no text, and a field not queued rejects", async () => {
  const w = setup();
  assert.equal(typeof w.provider.publishTitle, "function");
  await w.provider.publishTitle(ref, "Fix the login");
  assert.deepEqual(texts(w.queued), [], "no title text: a live text would fetch the thread whole");
  assert.deepEqual(fields(w.queued), [["title", { title: "Fix the login" }]]);
  const refused = setup([false]);
  await assert.rejects(refused.provider.publishTitle(ref, "Fix the login"), ChatError);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * A start's backfill whose agent read ends while a turn's title field is being queued. The outbox records each draft
 * at the call, as the real one places it at the call, and holds its answer for the turn's field until `end`.
 */
async function backfillBesideATurn(t: TestContext, queued: boolean) {
  t.mock.method(logger, "warning", () => {});
  const dir = tempDirSync("pardner-test-title-race-");
  const state = new StateStore(join(dir, "state.json"), { modules: STATE_MODULES });
  state.bind(ref.channel, dir);
  state.openThread(ref.channel, ref.thread, "session-1");
  const drafts: Draft[] = [];
  const asked = deferred<void>();
  const answer = deferred<boolean>();
  const outbox = {
    queue: (_: unknown, draft: Draft) => {
      drafts.push(draft);
      if (draft.kind !== 11 || !draft.content.includes("New words")) return Promise.resolve(true);
      asked.resolve();
      return answer.promise;
    },
    holds: () => true,
  } as unknown as Outbox;
  const inbound = { closed: () => false, mine: new Set<string>() } as unknown as Inbound;
  const chat = new RelayProvider(self, outbox, inbound, platform, inertOrder(self));
  const read = deferred<string>();
  let reads = 0;
  const agent = {
    capabilities: { sessionTitles: true },
    sessionTitle: () => (++reads === 1 ? read.promise : Promise.resolve("New words")),
  };
  const deps = { agent, chat, state } as never;
  const published = publishTitles(deps, new AbortController().signal);
  const shown = new ThreadTitle(deps, ref.channel, ref.thread, dir).refresh();
  await asked.promise;
  read.resolve("Old words");
  // The backfill goes on to its end while the turn's field still waits for its answer.
  await published;
  answer.resolve(queued);
  await shown;
  return { drafts, flag: state.thread(ref.channel, ref.thread)?.titlePublished };
}

test("a backfill whose read ends while a turn's title field is in flight writes no older title after it", async (t) => {
  const { drafts, flag } = await backfillBesideATurn(t, true);
  assert.deepEqual(fields(drafts), [["title", { title: "New words" }]]);
  assert.deepEqual(texts(drafts), [{ say: "title", markdown: "New words" }]);
  assert.equal(flag, true);
});

test("a backfill that wrote nothing beside a turn leaves the thread for the next start when the turn's field fails", async (t) => {
  const { flag } = await backfillBesideATurn(t, false);
  assert.equal(flag, false);
});

test("a tell with settings writes them as the field beside it before it resolves, and again only when they change", async () => {
  const w = setup();
  await w.thread.tell("Plan mode is on.", { settings: PLAN });
  assert.deepEqual(fields(w.queued), [["settings", { settings: PLAN }]]);
  assert.equal(w.queued[0]?.kind, 1, "the text first");
  await w.thread.tell("Again.", { settings: PLAN });
  await w.thread.tell("No settings.");
  assert.equal(fields(w.queued).length, 1, "the same settings, or none, write no field");
  await w.thread.tell("Plan mode is off.", { settings: NORMAL });
  assert.deepEqual(fields(w.queued).at(-1), ["settings", { settings: NORMAL }]);
  await w.thread.tell("And on.", { settings: { ...PLAN, planStays: true } });
  assert.deepEqual(fields(w.queued).at(-1), [
    "settings",
    { settings: { ...PLAN, planStays: true } },
  ]);
  assert.equal(texts(w.queued).length, 5, "the texts are as before");
});

test("each thread has its own last settings, and a new start writes the first settings whatever the last run wrote", async () => {
  const queued: Draft[] = [];
  const w = setup([], queued);
  await w.thread.tell("One.", { settings: PLAN });
  await w.provider.thread({ ...ref, thread: other }).tell("Two.", { settings: PLAN });
  assert.equal(fields(queued).length, 2);
  const again = setup([], queued);
  await again.thread.tell("Three.", { settings: PLAN });
  assert.equal(fields(queued).length, 3);
});

test("a settings field not queued never fails its tell, is logged without content, and is written by the next tell", async (t) => {
  const lines: string[] = [];
  const writer = setWriter((line) => lines.push(line));
  t.after(() => setWriter(writer));
  for (const answer of [false, new Error("disk")]) {
    const w = setup([true, answer]);
    await assert.doesNotReject(w.thread.tell("Plan mode is on.", { settings: PLAN }));
    await w.thread.tell("Again.", { settings: PLAN });
    assert.equal(fields(w.queued).length, 2, "the field was asked again");
  }
  assert.ok(lines.length >= 2);
  assert.ok(lines.every((line) => !line.includes("big") && !line.includes("Plan mode")));
});

test("the line of a lost plan mode writes the settings field it carries (#514)", async () => {
  const w = setup();
  await w.thread.tell("Plan mode is on.", { settings: PLAN });
  const deps = {
    sessions: { planning: () => false, chatOf: () => w.thread },
    state: { thread: () => ({ sessionId: "session-1", bypass: null }) },
    names: PLAIN_NAMES,
  };
  await planLost(deps as never)(ref, PLAN);
  assert.deepEqual(fields(w.queued).at(-1), ["settings", { settings: NORMAL }]);
  // The name of a mode the lost process ran says nothing of the next one.
  await planLost(deps as never)(ref, { ...PLAN, bypass: true, runs: "planning" });
  assert.deepEqual(fields(w.queued).at(-1), [
    "settings",
    { settings: { ...NORMAL, mode: "bypass", bypass: true } },
  ]);
});

test("settings that changed with no line write the settings field alone, with the name of the mode, and the same again writes nothing", async () => {
  const w = setup();
  await w.thread.tell("Plan mode is on.", { settings: { ...PLAN, runs: "planning" } });
  const before = w.queued.length;
  await w.thread.settingsChanged?.({ ...NORMAL, runs: "asking" });
  assert.equal(texts(w.queued).length, 1, "no line");
  assert.deepEqual(fields(w.queued).at(-1), [
    "settings",
    { settings: { ...NORMAL, runs: "asking" } },
  ]);
  assert.equal(w.queued.length, before + 1);
  await w.thread.settingsChanged?.({ ...NORMAL, runs: "asking" });
  assert.equal(w.queued.length, before + 1, "the same settings write no field");
  const refused = setup([false]);
  await assert.doesNotReject(refused.thread.settingsChanged?.(NORMAL) ?? Promise.resolve());
});

test("a turn-end message writes its settings and its session's line and cost as fields, as it carries them", async () => {
  const w = setup([], [], alone);
  const reply = w.thread.openReply(() => {});
  assert.equal(
    await reply.showTurnEnd(
      turnEnd({ folder: "/work/pardner/app", sessionCost: 1.25, settings: PLAN }),
    ),
    true,
  );
  const [end] = texts(w.queued);
  assert.equal(end.say, "turn-end");
  assert.deepEqual(fields(w.queued), [
    ["settings", { settings: PLAN }],
    ["work", { session: end.session, usage: end.usage }],
  ]);
  assert.deepEqual(end.usage, { at: 1_763_999_820_000, cost: 1.25 });
});

test("a turn-end message with a line and no cost writes the line alone; one in a shared channel writes no cost", async () => {
  const w = setup();
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ folder: "/work/app", sessionCost: 2 }));
  assert.deepEqual(fields(w.queued), [["work", { session: "work/app" }]]);
});

test("a turn-end message with no line and no cost writes no work field, so a forced end does not clear the line", async () => {
  const w = setup([], [], alone);
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ work: null }));
  assert.equal(texts(w.queued).length, 1, "the turn-end message is written");
  assert.deepEqual(fields(w.queued), []);
});

test("a forced turn-end has a folder, so a line, and writes no work field over the last work's (cost included)", async () => {
  const w = setup([], [], alone);
  await w.thread
    .openReply(() => {})
    .showTurnEnd(turnEnd({ work: null, folder: "/work/pardner/app" }));
  const [end] = texts(w.queued);
  assert.equal(end.say, "turn-end");
  assert.notEqual(end.session, undefined, "the message has its line");
  assert.deepEqual(fields(w.queued), []);
});

test("a turn-end message that was not queued writes no field", async () => {
  const w = setup([false]);
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ folder: "/work/app", settings: PLAN }));
  assert.deepEqual(fields(w.queued), []);
});

/** The modes of the settings fields among `drafts`, in the order queued: the last is what the thread shows. */
const modes = (drafts: Draft[]) =>
  fields(drafts).flatMap(([slot, content]) => (slot === "settings" ? [content.settings.mode] : []));

/** The fields among `drafts` in the order queued, a settings field as its mode: the app holds settings older than the work as behind. */
const order = (drafts: Draft[]) =>
  fields(drafts).map(([slot, content]) => (slot === "settings" ? content.settings.mode : slot));

/** A turn-end message of `settings` whose write is under way, and the end of it. */
async function ending(w: ReturnType<typeof setup>, settings: ThreadSettings = PLAN) {
  const before = w.queued.length;
  const shown = w.thread.openReply(() => {}).showTurnEnd(turnEnd({ settings }));
  await tick();
  assert.equal(w.queued.length, before + 1, "the message is being stored");
  return shown;
}

test("a mode that changes while a turn-end message is stored stays in the settings field (#732)", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise]);
  const shown = ending(w);
  await tick();
  await w.thread.settingsChanged?.(NORMAL);
  store.resolve(true);
  assert.equal(await shown, true);
  assert.deepEqual(modes(w.queued), ["normal"]);
});

test("a mode that changes while a turn-end message or its settings field is stored is written again after the work field (#732)", async () => {
  // What is held, and the fields in the order queued: the settings field of the turn-end message itself is the second write.
  for (const [before, expected] of [
    [[], ["normal", "work", "normal"]],
    [[true], ["plan", "normal", "work", "normal"]],
  ] as const) {
    const store = Promise.withResolvers<boolean>();
    const w = setup([...before, store.promise]);
    const shown = w.thread
      .openReply(() => {})
      .showTurnEnd(turnEnd({ folder: "/work/app", settings: PLAN }));
    await tick();
    await w.thread.settingsChanged?.(NORMAL);
    store.resolve(true);
    assert.equal(await shown, true);
    assert.deepEqual(order(w.queued), expected);
  }
});

test("a mode that changed before a turn-end message, or after it, is written in that order", async () => {
  const end = turnEnd({ folder: "/work/app", settings: PLAN });
  const before = setup();
  await before.thread.settingsChanged?.(NORMAL);
  await before.thread.openReply(() => {}).showTurnEnd(end);
  assert.deepEqual(order(before.queued), ["normal", "plan", "work"]);
  const after = setup();
  await after.thread.openReply(() => {}).showTurnEnd(end);
  await after.thread.settingsChanged?.(NORMAL);
  assert.deepEqual(order(after.queued), ["plan", "work", "normal"]);
});

test("a mode that changes while the reply writes what it held is not undone by the turn-end message, which carries no older settings", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise]);
  const reply = w.thread.openReply(() => {});
  await reply.text("The last words.");
  const shown = reply.showTurnEnd(turnEnd({ settings: PLAN }));
  await tick();
  await w.thread.settingsChanged?.(NORMAL);
  store.resolve(true);
  assert.equal(await shown, true);
  assert.deepEqual(modes(w.queued), ["normal"]);
  const end = texts(w.queued).find((text) => text.say === "turn-end");
  // A start reads the newest settings the bot wrote, a text's too: it comes after the field here.
  assert.equal(end.settings, undefined);
});

test("the same settings told again while a turn-end message is stored still count as newer", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([true, true, store.promise]);
  await w.thread.tell("Plan mode is off.", { settings: NORMAL });
  const shown = ending(w);
  await tick();
  await w.thread.settingsChanged?.(NORMAL);
  store.resolve(true);
  await shown;
  assert.deepEqual(modes(w.queued), ["normal"]);
});

test("a mode that changes while a text is stored stays in the settings field", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise]);
  const told = w.thread.tell("Plan mode is on.", { settings: PLAN });
  await tick();
  await w.thread.settingsChanged?.(NORMAL);
  store.resolve(true);
  await told;
  assert.deepEqual(modes(w.queued), ["normal"]);
});

test("a line built after newer settings were queued carries those, so a start reads none older than the field (#732)", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise]);
  // The reply holds these words, which the line's call writes first: the mode changes while they are stored.
  await w.thread.openReply(() => {}).text("Some words.");
  const told = w.thread.tell("Plan mode is on.", { settings: PLAN, answers: root });
  await tick();
  await w.thread.settingsChanged?.(NORMAL);
  store.resolve(true);
  await told;
  const line = texts(w.queued).find((text) => text.say === "tell");
  assert.deepEqual(line, {
    say: "tell",
    markdown: "Plan mode is on.",
    settings: NORMAL,
    answers: root,
  });
  assert.deepEqual(modes(w.queued), ["normal"]);
});

test("a line whose settings were queued again while it waited still carries them, so the app can hide it (#732)", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise]);
  // The reply holds these words, which the line's call writes first: the agent reports the same mode while they are stored.
  await w.thread.openReply(() => {}).text("Some words.");
  const told = w.thread.tell("Plan mode is on.", { settings: PLAN, answers: root });
  await tick();
  await w.thread.settingsChanged?.(PLAN);
  store.resolve(true);
  await told;
  const line = texts(w.queued).find((text) => text.say === "tell");
  assert.deepEqual(line, {
    say: "tell",
    markdown: "Plan mode is on.",
    settings: PLAN,
    answers: root,
  });
  assert.deepEqual(modes(w.queued), ["plan"]);
});

test("of two replies of a thread, the turn-end message handed over first writes no settings over the second's", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise]);
  const first = ending(w, PLAN);
  await tick();
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ settings: NORMAL }));
  store.resolve(true);
  await first;
  assert.deepEqual(modes(w.queued), ["normal"]);
});

test("of two replies of a thread stored in turn, each writes its settings; the second refused leaves the first's", async () => {
  for (const [second, expected] of [
    [true, ["plan", "normal"]],
    [false, ["plan"]],
  ] as const) {
    const one = Promise.withResolvers<boolean>();
    const two = Promise.withResolvers<boolean>();
    const w = setup([one.promise, two.promise]);
    const first = ending(w, PLAN);
    await tick();
    const next = ending(w, NORMAL);
    await tick();
    one.resolve(true);
    await first;
    two.resolve(second);
    await next;
    assert.deepEqual(modes(w.queued), expected);
  }
});

test("a turn-end message the store refuses or drops writes no settings over a mode that changed", async () => {
  for (const end of ["refused", "dropped"]) {
    const store = Promise.withResolvers<boolean>();
    const w = setup([store.promise]);
    const shown = ending(w);
    await tick();
    await w.thread.settingsChanged?.(NORMAL);
    if (end === "refused") store.resolve(false);
    else store.reject(new Error("the store"));
    assert.equal(await shown, false, end);
    assert.deepEqual(modes(w.queued), ["normal"], end);
  }
});

test("a changed mode the store refuses leaves the turn-end message's settings to be written", async () => {
  const store = Promise.withResolvers<boolean>();
  const w = setup([store.promise, false]);
  const shown = ending(w);
  await tick();
  await w.thread.settingsChanged?.(NORMAL);
  store.resolve(true);
  await shown;
  assert.deepEqual(modes(w.queued), ["normal", "plan"], "the refused one, then the message's");
});

/** What a thread did, with `commits` commits and nothing listed. */
const did = (commits: number) => ({ commits, items: 0, issues: 0, repositories: [] });
const tell = (w: ReturnType<typeof setup>, commits: number, opened = false) =>
  w.provider.threadWork.tell(ref, did(commits), opened);
/** The work fields among `drafts`, by their content. */
const works = (drafts: Draft[]) =>
  fields(drafts)
    .filter(([slot]) => slot === "work")
    .map(([, content]) => content);

test("what a thread did goes into its work field beside the session's line and cost, written only when it changed", async () => {
  const w = setup([], [], alone);
  const end = turnEnd({ folder: "/work/app", sessionCost: 1.25 });
  await w.thread.openReply(() => {}).showTurnEnd(end);
  const [first] = works(w.queued);
  await tell(w, 1);
  await tell(w, 1);
  await tell(w, 2);
  assert.deepEqual(works(w.queued), [
    first,
    { ...first, done: did(1) },
    { ...first, done: did(2) },
  ]);
  assert.deepEqual(w.provider.threadWork.told(ref), did(2));
  // The next work's end carries what was last told.
  await w.thread.openReply(() => {}).showTurnEnd(end);
  assert.deepEqual(works(w.queued).at(-1), { ...first, done: did(2) });
});

test("a thread older than the start with no field read back has its work written at its next turn end", async () => {
  const w = setup();
  await tell(w, 1);
  assert.deepEqual(works(w.queued), []);
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ folder: "/work/app" }));
  assert.deepEqual(works(w.queued), [{ session: "work/app", done: did(1) }]);
});

test("a thread this run opened has its work written before its first turn ends, one that did nothing none", async () => {
  const w = setup();
  await tell(w, 0, true);
  assert.deepEqual(works(w.queued), []);
  await tell(w, 1, true);
  assert.deepEqual(works(w.queued), [{ done: did(1) }]);
});

test("after a restart the field read back is compared, and its line and cost stay", async () => {
  const work = { slot: "work", session: "opus", usage: { at: 5, cost: 1 }, done: did(1) };
  const w = setup([], [], undefined, { readBack: true, work });
  assert.deepEqual(w.provider.threadWork.told(ref), did(1));
  await tell(w, 1);
  assert.deepEqual(works(w.queued), []);
  await tell(w, 2);
  assert.deepEqual(works(w.queued), [{ session: "opus", usage: { at: 5, cost: 1 }, done: did(2) }]);
  assert.deepEqual(w.provider.threadWork.told(ref), did(2));
});

test("nothing is written before the read-back is whole: the newest field may still be unread", async () => {
  const back = { readBack: false, work: { slot: "work", session: "old", done: did(1) } };
  const w = setup([], [], undefined, back);
  await tell(w, 2, true);
  assert.deepEqual(works(w.queued), []);
  back.readBack = true;
  back.work = { slot: "work", session: "new", done: did(1) };
  await tell(w, 2);
  assert.deepEqual(works(w.queued), [{ session: "new", done: did(2) }]);
});

test("what was held before the first rest is dropped there when the core tells it again: a work's end carries the field read back", async () => {
  const work = { slot: "work", session: "opus", done: did(1) };
  const back = { readBack: false, work };
  const w = setup([], [], undefined, back);
  await tell(w, 2, true);
  back.readBack = true;
  w.inbound.onReadBack(true);
  await tick();
  assert.deepEqual(works(w.queued), []);
  // A turn that ends before the core's telling: what was composed without the field is not its account.
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ folder: "/work/app" }));
  assert.deepEqual(works(w.queued), [{ session: "work/app", done: did(1) }]);
});

test("a work's end with no line and no cost writes a changed account over the last line, and an unchanged one nothing", async () => {
  const work = { slot: "work", session: "opus", done: did(1) };
  const back = { readBack: false, work };
  const w = setup([], [], undefined, back);
  const end = turnEnd({});
  await w.thread.openReply(() => {}).showTurnEnd(end);
  await tell(w, 2);
  await w.thread.openReply(() => {}).showTurnEnd(end);
  // Read again from the start, the line read may be an older one: nothing is written over it.
  assert.deepEqual(works(w.queued), []);
  back.readBack = true;
  await w.thread.openReply(() => {}).showTurnEnd(end);
  assert.deepEqual(works(w.queued), [{ session: "opus", done: did(2) }]);
  // A forced end writes no work field, whatever the thread did.
  back.readBack = false;
  await tell(w, 3);
  back.readBack = true;
  await w.thread.openReply(() => {}).showTurnEnd(turnEnd({ work: null }));
  assert.equal(works(w.queued).length, 1);
});

test("an account whose field was not queued is written at the next telling", async (t) => {
  t.mock.method(logger, "warning", () => {});
  const w = setup([false]);
  await tell(w, 1, true);
  await tell(w, 1, true);
  assert.deepEqual(works(w.queued), [{ done: did(1) }, { done: did(1) }]);
});

test("an account of which no field was ever queued is written at the next telling", async (t) => {
  t.mock.method(logger, "warning", () => {});
  const refused = () => tick().then(() => false);
  const w = setup([refused(), refused()]);
  await Promise.all([tell(w, 1, true), tell(w, 2, true)]);
  assert.equal(w.provider.threadWork.told(ref)?.commits, 2);
  await tell(w, 1, true);
  assert.equal(works(w.queued).length, 3, "nothing written though nothing was ever queued");
});

test("of two fields in flight, the one queued is what the next telling is compared with", async (t) => {
  t.mock.method(logger, "warning", () => {});
  const w = setup([true, false]);
  await Promise.all([tell(w, 1, true), tell(w, 2, true)]);
  await tell(w, 1, true);
  assert.equal(works(w.queued).length, 2, "the first was queued");
  await tell(w, 2, true);
  assert.equal(works(w.queued).length, 3, "the second was not");
});
