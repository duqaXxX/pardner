/**
 * What the app shows of a restart (#686), on a real relay: the messages the bot wrote before and after it are
 * folded with the pages' own reading, which the Mac app and the iPhone app share. A cut reply is not `Writing…`,
 * and the line the restart left in the channel says when the bot came back.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { messageAt } from "../../../app/pages/shared/reading/derived.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { shownText } from "../../../app/pages/shared/reading/naming.ts";
import { emptyReading, setOwn, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import type { AnswerGroup } from "../../../app/pages/shared/reading/thread.ts";
import { toHex } from "../../../src/chat/relay/hex.ts";
import { answerNamesOf } from "../../desktop/reading/parity/reading-fold.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, incarnation, provider, rig } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;

/** The rig's channel as a page of the person who owns the bot reads it, from every message the relay holds. */
async function shown(r: Rig) {
  const views = (await r.held()).messages.map((m, index) => {
    const { signed: _, ...header } = m;
    const { thread: __, ...content } = r.body(m);
    return {
      ...header,
      do: "message",
      position: index + 1,
      again: false,
      blobs: [],
      text: JSON.stringify(content),
    };
  });
  const own = setOwn(emptyReading(), new Set([toHex(r.alice.first.id)]), new Set([toHex(r.botId)]));
  const channel = takeViews(own, views, answerNamesOf(views)).channels.get(toHex(r.channel));
  assert.ok(channel, "the channel is read");
  return channel;
}

test(
  "a reply a restart cut is closed under its own name, and is no longer being written",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r);
    try {
      first.connection.start();
      await first.rested();
      await r.send({ to: r.botId, incarnation: incarnation(first) }, { text: "hi" });
      await first.until(() => first.messages.length === 1);
    } catch (error) {
      await first.stop();
      await r.stop();
      throw error;
    }
    const [{ ref, id }] = first.messages as [(typeof first.messages)[number]];
    const answers = async () =>
      ((await shown(r)).threads.get(ref.thread)?.items ?? []).filter(
        (item): item is AnswerGroup => item.item === "answer",
      );
    try {
      const reply = provider(r, first)
        .thread(ref)
        .openReply(() => {}, id);
      await reply.text("pardner restarted: the work goes on below.", { ending: true });
      assert.equal(await reply.waitLanded(), true);
      assert.deepEqual(
        (await answers()).map((a) => a.done),
        [false],
        "it is being written",
      );
    } finally {
      await first.stop();
    }
    const second = botOn(r);
    try {
      second.connection.start();
      await second.rested();
      const kinds = async (kind: number) =>
        (await r.held()).messages.filter((m) => m.kind === kind);
      await second.until(async () => (await kinds(6)).length === 1);
      assert.deepEqual(
        (await answers()).map((a) => a.done),
        [true],
        "nothing more is written once cut",
      );
      const taken = provider(r, second).resume(ref, [id], [toHex(r.alice.first.id)]);
      assert.ok("handled" in taken, JSON.stringify(taken));
      taken.handled(true);
      await second.until(async () => (await kinds(5)).length === 1);
      const [part] = await kinds(4);
      const [answer] = await kinds(5);
      assert.equal(toHex(answer?.name as Uint8Array), toHex(part?.re?.name as Uint8Array));
      const [closed, ...more] = await answers();
      assert.deepEqual(more, []);
      assert.equal(closed?.done, true);
      assert.equal(closed?.markdown, "pardner restarted: the work goes on below.");
    } finally {
      await second.stop();
      await r.stop();
    }
  },
);

for (const { how, under } of [
  { how: "asked on the card stands in the channel", under: false },
  { how: "asked with nothing running stands under the word", under: true },
])
  test(
    `the line of a restart ${how}, and is rewritten in place by the next process`,
    DARWIN,
    async () => {
      const r = await rig();
      const first = botOn(r);
      let line: string | null = null;
      let asked = "";
      try {
        first.connection.start();
        await first.rested();
        await r.send(
          { to: r.botId, incarnation: incarnation(first) },
          { text: "/pardner restart" },
        );
        await first.until(() => first.messages.length === 1);
        asked = first.messages[0]?.id as string;
        line = await provider(r, first)
          .channel(toHex(r.channel))
          .notice("Restarting pardner now.", under ? asked : undefined);
        assert.ok(line !== null, "the chat says which message it posted");
        await first.until(async () => (await r.held()).messages.some((m) => m.kind === 1));
      } finally {
        await first.stop();
      }
      const second = botOn(r);
      try {
        second.connection.start();
        await second.rested();
        const place = async () => {
          const channel = await shown(r);
          const items = channel.threads.get(asked)?.items ?? [];
          return {
            channel: channel.timeline.map((position) =>
              shownText(messageAt(channel, position) as Message),
            ),
            thread: items.map((item) => shownText(item as Message)),
          };
        };
        const placed = (text: string) => ({
          channel: ["/pardner restart", ...(under ? [] : [text])],
          thread: under ? [text] : [],
        });
        assert.deepEqual(await place(), placed("Restarting pardner now."));
        await provider(r, second)
          .channel(toHex(r.channel))
          .rewrite(line, "pardner restarted at 14:50.");
        await second.until(async () => (await r.held()).messages.some((m) => m.kind === 11));
        assert.deepEqual(await place(), placed("pardner restarted at 14:50."));
      } finally {
        await second.stop();
        await r.stop();
      }
    },
  );
