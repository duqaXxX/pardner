/**
 * The report turn of a command's end never comes while the owner wrote below the reply that holds
 * the command's line (#186): the bot says the end itself after `INJECTED_TURN_WAIT`, in the reply
 * it picks, not the line's, with the end text the line says there.
 */
import assert from "node:assert/strict";
import { INJECTED_TURN_WAIT } from "../../../../src/core/sessions/constants.ts";
import { memoryHarnessFor, sdkMessages } from "../../../support/sessions.ts";
import { eachChat, inside, play, send, splitBackground } from "./helpers.ts";

const DONE_TEXT = /✓ Background command "[^"]*" completed \(exit code 0\)/;

eachChat(
  "a report that never comes: the end text is said below the line's reply, not in it",
  async (t, chat) => {
    const [first, notice] = splitBackground();
    const h = memoryHarnessFor(t, {}, chat)({ turns: [first] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    const asked = await send(h, session, "and now this");
    play(h, sdkMessages("tools"));
    await asked.done.wait();
    h.clients[0]?.inject(notice);
    await h.until(
      () => inside(session).reports.ended.length > 0 || inside(session).reports.opening !== null,
    );
    await h.clock.advance(INJECTED_TURN_WAIT);
    await h.idle();
    await h.sleep(3);
    const replies = h.replies();
    assert.ok(!DONE_TEXT.test(replies[0] ?? ""), "not in the reply that holds the line");
    assert.ok(
      replies.slice(1).some((reply) => DONE_TEXT.test(reply)),
      replies.join("\n---\n"),
    );
  },
);

eachChat(
  "a message the owner queued first gets the end text in its reply when no report turn comes (#186)",
  async (t, chat) => {
    // The owner's message is in the CLI's queue when the command ends, and the wait for a report
    // turn runs out before the CLI answers it: the end waits for that message's reply (`endedAhead`).
    const [first, notice] = splitBackground();
    const h = memoryHarnessFor(t, {}, chat)({ turns: [first] });
    const session = h.session();
    await (await session.submit("start it")).done.wait();
    const asked = await send(h, session, "and now this");
    h.clients[0]?.inject(notice);
    await h.sleep(0.05);
    await h.clock.advance(INJECTED_TURN_WAIT);
    await h.idle();
    assert.equal(h.replies().filter((reply) => DONE_TEXT.test(reply)).length, 0, "not before");
    play(h, sdkMessages("tools"));
    await asked.done.wait();
    await h.idle();
    const replies = h.replies();
    assert.equal(replies.length, 2, replies.join("\n---\n"));
    assert.ok(!DONE_TEXT.test(replies[0] ?? ""), "not in the reply that holds the line");
    assert.match(replies[1] ?? "", new RegExp(`^${DONE_TEXT.source}`), replies[1] ?? "");
    assert.equal(replies.join("\n").split("Background command").length - 1, 1);
  },
);
