/**
 * The deletion model the shell holds: one question at a time, what `Delete` sends, a thread loaded whole
 * first, and why a deletion was not taken. A deletion cannot be undone, so each case says what was sent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type HostApi, REQUESTS, type Sent } from "../../../app/host-interface.ts";
import type { Ask } from "../../../app/pages/shared/deletion/ask.ts";
import {
  createDeletions,
  type Failure,
  failureText,
  failureTitle,
} from "../../../app/pages/shared/deletion/deletions.ts";
import { offerFor } from "../../../app/pages/shared/deletion/offer.ts";
import { type Ref, refKey } from "../../../app/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import { CHANNEL, promptThread, type Rig, ref, rig, settle } from "../reading/history-rig.ts";

const NOTE: Ref = ref(5);
const noteAsk: Ask = { subject: "message", channel: CHANNEL, targets: [NOTE], working: false };
const channelWhole: Ask = { subject: "channel", channel: CHANNEL, targets: [], working: false };
const heldThread: Ask = {
  subject: "thread",
  channel: CHANNEL,
  targets: [ref(120)],
  working: false,
};

type Call = [method: "deleteMessages" | "deleteChannel", argument: unknown];

/** A host that records each deletion and answers with `answer`; it throws when `answer` does. */
function fakeHost(answer: () => Sent = () => ({ is: "queued", name: hexOf(0, 16) })) {
  const calls: Call[] = [];
  const host: Pick<HostApi, "deleteMessages" | "deleteChannel"> = {
    deleteMessages: async (argument) => {
      calls.push(["deleteMessages", argument]);
      return answer();
    },
    deleteChannel: async (argument) => {
      calls.push(["deleteChannel", argument]);
      return answer();
    },
  };
  return { calls, host };
}

const never = async (): Promise<boolean> => {
  throw new Error("no thread is to be loaded");
};

test("a question is held until it is answered, one at a time, and Cancel sends nothing", () => {
  const { calls, host } = fakeHost();
  const deletions = createDeletions({ host, loadThread: never });
  assert.deepEqual(deletions.snapshot(), { ask: undefined, failure: undefined });
  deletions.request(noteAsk);
  assert.equal(deletions.snapshot().ask, noteAsk);
  deletions.request(channelWhole);
  assert.equal(deletions.snapshot().ask, channelWhole, "the newer question takes its place");
  deletions.cancel();
  assert.equal(deletions.snapshot().ask, undefined);
  assert.deepEqual(calls, []);
});

test("a listener is told of each change and of nothing else, until it leaves", () => {
  const deletions = createDeletions({ host: fakeHost().host, loadThread: never });
  let told = 0;
  const { subscribe, snapshot, request, cancel, acknowledge } = deletions;
  const leave = subscribe(() => told++);
  const before = snapshot();
  cancel();
  acknowledge();
  assert.equal(snapshot(), before, "the same object while nothing changed");
  assert.equal(told, 0);
  request(noteAsk);
  cancel();
  assert.equal(told, 2);
  leave();
  request(noteAsk);
  assert.equal(told, 2);
});

test("Delete sends the messages, or the whole channel, as the contract takes them", async () => {
  const { calls, host } = fakeHost();
  const deletions = createDeletions({ host, loadThread: never });
  deletions.request(noteAsk);
  // The question that was shown is what is deleted, though it is no longer the one held.
  deletions.cancel();
  deletions.confirm(noteAsk);
  deletions.confirm(channelWhole);
  const extra: Ask = {
    subject: "exchange",
    channel: CHANNEL,
    targets: [{ ...NOTE, kind: 2 } as Ref],
    working: true,
  };
  deletions.confirm(extra);
  await settle();
  assert.deepEqual(calls, [
    ["deleteMessages", { channel: CHANNEL, targets: [NOTE] }],
    ["deleteChannel", { channel: CHANNEL }],
    ["deleteMessages", { channel: CHANNEL, targets: [NOTE] }],
  ]);
  assert.ok(REQUESTS["channels:delete-messages"].arg.is(calls[0]?.[1]));
  assert.ok(REQUESTS["channels:delete"].arg.is(calls[1]?.[1]));
  assert.equal(deletions.snapshot().failure, undefined);
});

test("Delete takes the question off the screen at once", () => {
  const deletions = createDeletions({ host: fakeHost().host, loadThread: never });
  deletions.request(noteAsk);
  deletions.confirm(noteAsk);
  assert.equal(deletions.snapshot().ask, undefined);
});

test("a failure says whether it can pass, and a not-saved says what happened", async () => {
  const later = ["Could not delete", "Pardner could not delete it. Try again in a moment."];
  const cannot = ["Could not delete", "Pardner cannot delete it."];
  const lost = [
    "Deletion not saved",
    "It is gone from this Mac for now, but may come back after Pardner restarts.",
  ];
  const cases: [Sent | "throws", Failure | undefined, string[]][] = [
    [{ is: "refused", why: "not-ready" }, "later", later],
    [{ is: "ended" }, "later", later],
    ["throws", "later", later],
    [{ is: "refused", why: "bad-input" }, "never", cannot],
    [{ is: "refused", why: "not-member" }, "never", cannot],
    [{ is: "refused", why: "bad-input" }, "never", cannot],
    [{ is: "not-saved" }, "not-saved", lost],
    [{ is: "queued", name: hexOf(0, 16) }, undefined, []],
  ];
  for (const [outcome, failure, words] of cases) {
    for (const ask of [noteAsk, channelWhole]) {
      const { host } = fakeHost(() => {
        if (outcome === "throws") throw new Error("the router refused it");
        return outcome;
      });
      const deletions = createDeletions({ host, loadThread: never });
      deletions.confirm(ask);
      await settle();
      const label = `${JSON.stringify(outcome)} ${ask.subject}`;
      assert.equal(deletions.snapshot().failure, failure, label);
      if (failure) assert.deepEqual([failureTitle(failure), failureText(failure)], words, label);
      if (failure === "not-saved")
        assert.match(failureText(failure, "iPhone"), /^It is gone from this iPhone for now/);
      deletions.acknowledge();
      assert.equal(deletions.snapshot().failure, undefined, "told once, then forgotten");
    }
  }
});

test("a deletion that is queued leaves another one's failure on screen", async () => {
  let answers = 0;
  const { calls, host } = fakeHost(() =>
    ++answers === 1 ? { is: "refused", why: "not-ready" } : { is: "queued", name: hexOf(0, 16) },
  );
  const deletions = createDeletions({ host, loadThread: never });
  deletions.confirm(noteAsk);
  await settle();
  assert.equal(deletions.snapshot().failure, "later");
  deletions.confirm(noteAsk);
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(deletions.snapshot().failure, "later");
});

test("a thread is loaded whole before its deletion is sent", async () => {
  const { calls, host } = fakeHost();
  const loading: [string, Ref][] = [];
  let end: (loaded: boolean) => void = () => {};
  const deletions = createDeletions({
    host,
    loadThread: (channel, root) => {
      loading.push([channel, root]);
      return new Promise((resolve) => {
        end = resolve;
      });
    },
  });
  deletions.confirm(heldThread);
  await settle();
  assert.deepEqual(loading, [[CHANNEL, ref(120)]]);
  assert.deepEqual(calls, [], "nothing is sent while it loads");
  end(true);
  await settle();
  assert.deepEqual(calls, [["deleteMessages", { channel: CHANNEL, targets: [ref(120)] }]]);
  assert.equal(deletions.snapshot().failure, undefined);
});

test("a thread that does not load sends nothing", async () => {
  for (const loadThread of [async () => false, never]) {
    const { calls, host } = fakeHost();
    const deletions = createDeletions({ host, loadThread });
    deletions.confirm(heldThread);
    await settle();
    assert.deepEqual(calls, []);
    assert.equal(deletions.snapshot().failure, "later");
  }
});

test("only a thread is loaded first", async () => {
  const loading: string[] = [];
  const { calls, host } = fakeHost();
  const deletions = createDeletions({
    host,
    loadThread: async (channel) => {
      loading.push(channel);
      return true;
    },
  });
  for (const subject of ["message", "prompt", "exchange"] as const)
    deletions.confirm({ ...noteAsk, subject });
  deletions.confirm(channelWhole);
  await settle();
  assert.deepEqual(loading, []);
  assert.equal(calls.length, 4);
});

// Over the real store and its paged history, whose `loadThread` the shell passes.

/** A rig that holds an opening prompt, and the question about its thread. */
async function threadRig(): Promise<{ r: Rig; ask: Ask }> {
  const r = rig();
  const root = await promptThread(r, false);
  const channel = r.store.snapshot().reading.channels.get(CHANNEL);
  const message = channel?.messages.find((m) => m.key === refKey(root));
  assert.ok(channel && message);
  const ask = offerFor(channel, message, new Set([root.device]))?.ask;
  assert.ok(ask?.subject === "thread");
  return { r, ask };
}

/** `Delete` on that question, with the rig's history to load the thread. */
const confirmOn = (r: Rig, ask: Ask) => {
  const { calls, host } = fakeHost();
  const deletions = createDeletions({ host, loadThread: r.history.loadThread });
  deletions.confirm(ask);
  return { calls, failure: () => deletions.snapshot().failure };
};

test("over the history, the deletion goes once the thread's root is held", async () => {
  const { r, ask } = await threadRig();
  r.source.script = () => [1, true];
  r.source.holdBack = true;
  const { calls, failure } = confirmOn(r, ask);
  await settle();
  assert.deepEqual(r.source.asked, [CHANNEL + refKey(ref(120))]);
  assert.deepEqual(calls, []);
  r.source.release();
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(failure(), undefined);
});

test("over the history, a page the link refuses sends nothing", async () => {
  for (const outcome of ["refused", "ended", "rejects"] as const) {
    const { r, ask } = await threadRig();
    r.source.outcome = outcome;
    const { calls, failure } = confirmOn(r, ask);
    await settle();
    assert.deepEqual(calls, [], outcome);
    assert.equal(failure(), "later", outcome);
  }
});

test("a reset while the thread loads ends in Could not delete with nothing sent", async () => {
  const { r, ask } = await threadRig();
  r.source.script = () => [1, true];
  r.source.holdBack = true;
  const { calls, failure } = confirmOn(r, ask);
  await settle();
  assert.equal(failure(), undefined, "it is still loading");
  r.link.reading({ is: "reset" });
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(failure(), "later");
  // The answer of the connection that ended changes nothing.
  r.source.release();
  await settle();
  assert.deepEqual(calls, []);
});

test("a reset right after the last page, before the load went on, sends nothing", async () => {
  const { r, ask } = await threadRig();
  r.source.script = () => [1, true];
  r.source.holdBack = true;
  const { calls, failure } = confirmOn(r, ask);
  await settle();
  r.source.release();
  r.link.reading({ is: "reset" });
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(failure(), "later");
});

test("a reset before Delete, with nothing replayed yet, sends nothing", async () => {
  const { r, ask } = await threadRig();
  r.link.reading({ is: "reset" });
  const { calls, failure } = confirmOn(r, ask);
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(failure(), "later");
});
