/**
 * A deletion read by the bot while the core works, over a real relay (deletion design 3.7, D4): the core's
 * close ends what the deletion touches, silently, and nothing else. A request withdrawn or a line ended that
 * is not covered still reaches the relay; a prompt of the thread the close cuts is said cut, and no text of the
 * relay quotes what was deleted.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { fromHex } from "../../../../src/chat/relay/hex.ts";
import { encodeDeletion } from "../../../../src/protocol/deletion.ts";
import type { Reference } from "../../../../src/protocol/messages.ts";
import { DARWIN } from "../../../relay/process-support.ts";
import { fill, signedBy } from "../../../relay/world.ts";
import { canUseToolCall, harnessFor, type Script } from "../../../support/sessions.ts";
import { FIRST, type RelayWorld, relayWorld, turnSaying } from "./relay-session.ts";

/** The relay, the harness over it with `scripts`, and the bot connected. */
async function started(t: TestContext, scripts: Script[]) {
  const w = await relayWorld(t);
  const h = harnessFor(t, {}, w.setup)(...scripts);
  await w.attach(h);
  await w.connect();
  return { w, h };
}

/** alice's deletion of `targets`, placed by the relay. */
async function erase(w: RelayWorld, n: number, targets: Reference[]) {
  const { r } = w;
  const e = signedBy(
    r.alice.first,
    encodeDeletion({
      channel: r.channel,
      signerPerson: r.alice.id,
      signer: r.alice.first.id,
      name: fill(n, 16),
      scope: "messages",
      targets,
    }),
  );
  const answer = await r.as((link) => link.submit(6, e));
  assert.equal((answer as { code: number }).code, 0);
}

test(
  "a prompt sent during a turn that waits on an approval is deleted: the approval is withdrawn and the first prompt, cut with the session, shows cut",
  DARWIN,
  async (t) => {
    const ask = canUseToolCall("Bash", { command: "ls" });
    const { w, h } = await started(t, [
      { turns: [[ask, ...turnSaying("first reply")], turnSaying("second reply")] },
    ]);
    await w.begin("first");
    await w.until((read) => read.requests.length >= 1);
    const asked = (await w.read()).requests[0] as { name: string };
    const second = await w.prompt("second", w.thread);
    await w.b.until(() => h.clients[0]?.queries.length === 2);
    await erase(w, 9, [{ device: w.r.alice.first.id, name: fromHex(second) }]);
    await w.until((read) => read.cuts.includes(FIRST));
    await w.b.until(() => w.b.queued().length === 0);
    const read = await w.read();
    assert.ok(
      read.edits.some((e) => e.re === asked.name),
      "the approval card, not deleted, is withdrawn",
    );
  },
);

test(
  "the approval card is deleted while its turn waits: the turn ends, and the prompt, not deleted, shows cut",
  DARWIN,
  async (t) => {
    const ask = canUseToolCall("Bash", { command: "ls" });
    const { w, h } = await started(t, [{ turns: [[ask, ...turnSaying("first reply")]] }]);
    await w.begin("first");
    await w.until((read) => read.requests.length >= 1);
    const asked = (await w.read()).requests[0] as { name: string };
    await erase(w, 9, [{ device: w.r.botId, name: fromHex(asked.name) }]);
    await w.until((read) => read.cuts.includes(FIRST));
    await w.b.until(() => h.clients[0]?.connected === false);
    assert.equal(h.clients[0]?.connected, false, "the session of the thread is closed");
    assert.equal(w.b.inbound.waiting.size, 0, "nothing waits on a request that is erased");
  },
);

test(
  "a prompt sent during a reply that waits on an approval is deleted: nothing the relay holds quotes it, and the earlier prompt shows cut [unit 3 row 14]",
  DARWIN,
  async (t) => {
    const ask = canUseToolCall("Bash", { command: "ls" });
    // The reply has text when the approval is asked: the close ends it.
    const items = turnSaying("first reply");
    const at = items.findIndex(
      (i) =>
        "record" in i &&
        (i.record as { type?: string; event?: { delta?: { type?: string } } }).type ===
          "stream_event" &&
        (i.record as { event?: { delta?: { type?: string } } }).event?.delta?.type === "text_delta",
    );
    const turn = [...items.slice(0, at + 1), ask, ...items.slice(at + 1)];
    const { w, h } = await started(t, [{ turns: [turn, turnSaying("second reply")] }]);
    await w.begin("first");
    await w.until((read) => read.requests.length >= 1);
    const second = await w.prompt("second", w.thread);
    await w.b.until(() => h.clients[0]?.queries.length === 2);
    await erase(w, 9, [{ device: w.r.alice.first.id, name: fromHex(second) }]);
    await w.until((read) => read.cuts.includes(FIRST));
    await w.b.until(() => w.b.queued().length === 0);
    const read = await w.read();
    const all = JSON.stringify([...read.parts, ...read.answers, ...read.texts].map((x) => x.body));
    assert.ok(!all.includes("second"), "no part, answer or text holds the deleted prompt");
    assert.ok(!all.includes("deleted"), "and none says why the reply ended");
    assert.deepEqual(
      read.answers.filter((a) => a.re === FIRST),
      [],
      "the earlier prompt is cut, not answered",
    );
  },
);

test(
  "a prompt sent into the thread while its close is slow opens a new session and runs [unit 3 row 15]",
  DARWIN,
  async (t) => {
    const ask = canUseToolCall("Bash", { command: "ls" });
    const { w, h } = await started(t, [
      { turns: [[ask, ...turnSaying("first reply")], turnSaying("second reply")] },
      { turns: [turnSaying("third reply")] },
    ]);
    const closeHeld = h.manager.closeHeld.bind(h.manager);
    h.manager.closeHeld = async (...args: Parameters<typeof closeHeld>) => {
      await new Promise((resolve) => setTimeout(resolve, 1500)); // a process slow to exit
      return closeHeld(...args);
    };
    await w.begin("first");
    await w.until((read) => read.requests.length >= 1);
    const second = await w.prompt("second", w.thread);
    await w.b.until(() => h.clients[0]?.queries.length === 2);
    await erase(w, 9, [{ device: w.r.alice.first.id, name: fromHex(second) }]);
    await w.b.until(() => w.b.outs.some((o) => o.do === "deletion"));
    const third = await w.prompt("third", w.thread);
    // The thread's first turn never ended, so its new session starts as a first one does: it asks for its setup.
    const isSetup = (q: { body: { request?: unknown } }) =>
      (q.body.request as { type?: string } | undefined)?.type === "setup";
    await w.until((read) => read.requests.some(isSetup));
    const setup = (await w.read()).requests.find(isSetup) as {
      name: string;
      body: { request: { selection: unknown } };
    };
    await w.answer(setup.name, { type: "setup", selection: setup.body.request.selection });
    await w.until((read) => read.answers.some((a) => a.re === third));
    assert.ok(
      h.clients.some((c) => c.queries.includes("third")),
      "the third prompt reached the agent",
    );
    const answer = (await w.read()).answers.find((a) => a.re === third);
    assert.match(String(answer?.body.markdown), /third reply/);
  },
);
