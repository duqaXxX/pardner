/**
 * A deletion the relay answers 12 to drops an outbox item with its chain (tombstone headers, review rows 1 and 7):
 * a stop at any write of that drop leaves a store from which the next start sends no item of the chain.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex, toHex } from "../../../src/chat/relay/hex.ts";
import { bytesEqual } from "../../../src/protocol/bytes.ts";
import { encodeDeletion } from "../../../src/protocol/deletion.ts";
import { answerName, decodeMessage, type Reference } from "../../../src/protocol/messages.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { fill, signedBy } from "../../relay/world.ts";
import { botOn, incarnation, rig } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
const idOf = (m: Reference) => toHex(m.device) + toHex(m.name);

/** alice's deletion of `targets` (a channel's when none), placed by the relay. */
async function erase(r: Rig, n: number, targets: Reference[] = []) {
  const e = signedBy(
    r.alice.first,
    encodeDeletion({
      channel: r.channel,
      signerPerson: r.alice.id,
      signer: r.alice.first.id,
      name: fill(n, 16),
      scope: targets.length ? "messages" : "channel",
      targets,
    }),
  );
  const answer = await r.as((link) => link.submit(6, e));
  assert.equal((answer as { code: number }).code, 0);
}

/** alice's prompt, handed to the core: the thread it opens. */
async function prompted(r: Rig, b: ReturnType<typeof botOn>) {
  const sent = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "hi" });
  await b.until(() => b.messages.length === 1);
  return { device: r.alice.first.id, name: fromHex(sent.name) };
}

for (const stopAfter of [0, 1, 2]) // writes after the answer 12 that go through before the stop
  test(
    `a stop after write ${stopAfter} of the drop of I, J (re I), K (re J) leaves a store the next start cleans`,
    DARWIN,
    async () => {
      const r = await rig();
      const first = botOn(r);
      let root: Reference;
      try {
        first.connection.start();
        await first.rested();
        root = await prompted(r, first);
      } finally {
        await first.stop();
      }
      const reply = await r.send({ kind: 1, re: root }, { text: "again", thread: idOf(root) });
      const last = await r.send(
        { kind: 1, re: { device: r.alice.first.id, name: fromHex(reply.name) } },
        { text: "and again", thread: idOf(root) },
      );
      const nameI = fill(70, 16);
      const nameJ = fill(71, 16);
      const nameK = fill(72, 16);
      const queue = async (b: ReturnType<typeof botOn>) => {
        const i = {
          kind: 4,
          name: nameI,
          re: {
            device: r.botId,
            name: answerName(platform, { device: r.alice.first.id, name: fromHex(last.name) }),
          },
          content: JSON.stringify({ say: "say", markdown: "x" }),
        };
        assert.equal(await b.outbox.queue(r.channel, i), true);
        const j = {
          kind: 4,
          name: nameJ,
          re: { device: r.botId, name: nameI },
          content: i.content,
        };
        assert.equal(await b.outbox.queue(r.channel, j), true);
        const k = {
          kind: 4,
          name: nameK,
          re: { device: r.botId, name: nameJ },
          content: i.content,
        };
        assert.equal(await b.outbox.queue(r.channel, k), true);
      };
      const codes: [number, number | undefined][] = [];
      const sent: string[] = [];
      let armed = false;
      let writes = 0;
      const a = botOn(r, {
        submit: (real) => async (k, s, g) => {
          const m = k === 4 ? decodeMessage(s) : undefined;
          if (m?.ok && !bytesEqual(m.value.header.name, nameI)) return undefined;
          const answer = await real(k, s, g);
          if (m?.ok) codes.push([m.value.header.name[0] as number, answer]);
          if (answer === 12) armed = true;
          return answer;
        },
      });
      const change = a.store.change.bind(a.store);
      a.store.change = (edit) => {
        if (!armed) return change(edit);
        writes++;
        if (writes <= stopAfter) return change(edit);
        return Promise.reject(new Error("stopped"));
      };
      try {
        await erase(r, 9, [root]);
        await queue(a);
        a.connection.start();
        await a.until(() => writes > 0); // the drop is one write: later stops come after it
        await new Promise((s) => setTimeout(s, 300));
        assert.deepEqual(codes, [[70, 12]]);
      } finally {
        await a.stop();
      }
      const b = botOn(r, {
        submit: (real) => async (k, s, g) => {
          const answer = await real(k, s, g);
          const m = k === 4 ? decodeMessage(s) : undefined;
          if (m?.ok) sent.push(`${m.value.header.name[0]}:${answer}`);
          return answer;
        },
      });
      try {
        b.connection.start();
        await b.rested();
        await new Promise((s) => setTimeout(s, 800));
        assert.deepEqual(
          sent.filter((x) => !x.startsWith("70:")),
          [],
          "no item of the chain is sent",
        );
        assert.deepEqual(b.queued(), [], "I, J and K are all gone");
        assert.deepEqual([...b.store.saved.faults], []);
      } finally {
        await b.stop();
        await r.stop();
      }
    },
  );
