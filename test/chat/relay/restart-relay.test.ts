/**
 * A restart's take-up (#632) on a real relay: the module's provider takes a prompt up with the owner's
 * device log, and a prompt deleted meanwhile gets no answer at the end of the resumed turn.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fromHex, toHex } from "../../../src/chat/relay/hex.ts";
import { relayChat } from "../../../src/chat/relay/module.ts";
import type { ChatInbound, InboundMessage } from "../../../src/chat/seam.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { fill, signedDeletion } from "../../relay/world.ts";
import { botOn, incarnation, rig } from "./relay-rig.ts";

for (const deletes of [false, true])
  test(
    deletes
      ? "a prompt deleted after the resume gets no answer at the end of the turn"
      : "a prompt the resume took up is answered at the end of the turn",
    DARWIN,
    async () => {
      const r = await rig();
      const first = botOn(r);
      let sent: string;
      try {
        first.connection.start();
        await first.rested();
        sent = (await r.send({ to: r.botId, incarnation: incarnation(first) }, { text: "hi" }))
          .name;
        await first.until(() => first.messages.length === 1);
      } finally {
        await first.stop();
      }
      const [{ ref, id }] = first.messages as [(typeof first.messages)[number]];
      let resumed: ReturnType<typeof first.inbound.resume> | undefined;
      // As the core does: the cut prompt is taken up while the bot is told it is caught up, before anything closes it.
      const second = botOn(r, {
        caughtUp: () => {
          resumed = second.inbound.resume(ref, [id], [toHex(r.alice.first.id)]);
        },
      });
      try {
        second.connection.start();
        await second.until(() => resumed !== undefined);
        const taken = resumed as NonNullable<typeof resumed>;
        assert.ok("handled" in taken, JSON.stringify(taken));
        if (deletes) {
          const erasure = signedDeletion(r.alice.first, {
            channel: r.channel,
            signerPerson: r.alice.id,
            name: fill(9, 16),
            targets: [{ device: r.alice.first.id, name: fromHex(sent) }],
          });
          const answer = await r.as((link) => link.submit(6, erasure));
          assert.equal((answer as { code: number }).code, 0);
          await second.until(() => second.gone.length === 1);
        }
        taken.handled(true);
        // The answer's write is queued before this one, so its absence is read once this one landed.
        const after = {
          ...head("text"),
          name: fill(70, 16),
          content: JSON.stringify({ markdown: "after" }),
        };
        assert.equal(await second.outbox.queue(r.channel, after), true);
        const held = async () => (await r.held()).messages;
        await second.until(async () =>
          (await held()).some((m) => toHex(m.name) === toHex(after.name)),
        );
        // The one turn of this test: its start, which a deletion of the prompt covers, and what closes it.
        const answered = (await held()).filter((m) =>
          ["closing", "ended"].includes(rowOf(m) ?? ""),
        );
        assert.equal(answered.length, deletes ? 0 : 1);
      } finally {
        await second.stop();
        await r.stop();
      }
    },
  );

test(
  "the module's provider takes a prompt of the run before up again, for the owner's device",
  DARWIN,
  async () => {
    const r = await rig();
    const context = {
      variables: {
        RELAY_ADDRESS: `127.0.0.1:${r.port}`,
        PARDNER_BOT_HANDLE: "wired",
      },
      configDir: r.dir,
      scratchDir: join(r.dir, "uploads"),
    } as unknown as ChatContext;
    const messages: InboundMessage[] = [];
    let told = 0;
    const core = {
      message: async (m: InboundMessage) => {
        messages.push(m);
      },
      // The prompt of the run before is left open, for `resume` to take up after this returns.
      caughtUp: async () => {
        told++;
        return messages.map((m) => m.id as string);
      },
    } as unknown as ChatInbound;
    const until = async (done: () => boolean) => {
      for (const end = Date.now() + 20_000; !done(); await new Promise((s) => setTimeout(s, 25)))
        assert.ok(Date.now() < end, "waited for what never came");
    };
    const run = async (
      work: (provider: Awaited<ReturnType<ReturnType<typeof relayChat>["build"]>>) => Promise<void>,
    ) => {
      const provider = await relayChat().build(context);
      try {
        await provider.start(core);
        await work(provider);
      } finally {
        await provider.stop();
        await provider.close();
      }
    };
    try {
      let origins: readonly string[] = [];
      await run(async (provider) => {
        await until(() => told === 1);
        await r.send({ to: r.botId, incarnation: await r.incarnation() }, { text: "hi" });
        await until(() => messages.length === 1);
        origins = [provider.originOf?.((messages[0] as InboundMessage).id as string) ?? ""];
      });
      assert.deepEqual(origins, [toHex(r.alice.first.id)]);
      const [{ ref, id }] = messages as [InboundMessage];
      await run(async (provider) => {
        await until(() => told === 2);
        const taken = provider.resume?.(ref, [id as string], origins);
        assert.ok(taken !== undefined && "handled" in taken, JSON.stringify(taken));
        taken.handled(true);
      });
    } finally {
      await r.stop();
    }
  },
);
