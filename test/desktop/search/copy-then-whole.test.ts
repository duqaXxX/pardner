/**
 * A search's hit in a thread that the screens draw from the device's copy first, and then whole from the relay (local copy design 7): the copy
 * keeps no piece of a closed turn and no `fold` of a step, so the whole thread gives the hit another row. The app's own reading store, wait,
 * opening and rows; the list, which finds the row again in each draw, is `thread/list.tsx`'s, in the window tests. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RevealRequest } from "../../../app/pages/shared/column/reveal.ts";
import { type History, threadHeld } from "../../../app/pages/shared/reading/history.ts";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { threadPlace } from "../../../app/pages/shared/rows/thread-place.ts";
import { buildRows } from "../../../app/pages/shared/rows/thread-rows.ts";
import { createOpening } from "../../../app/pages/shell/search/opening.ts";
import type { Opening } from "../../../app/pages/shell/search/results.ts";
import { threadWay } from "../../../app/pages/shell/search/thread-way.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { fakeLink } from "../reading/fake-link.ts";
import { CHANNEL, hexOf, ofCopy } from "../reading/fixtures.ts";
import { BOT, keyOf, type Ref, Session } from "../rows/session.ts";

const channel = hexOf(CHANNEL, 32);

const opening = (s: Session, [sender, name]: Ref, row: RowName, query: string): Opening => ({
  serial: 1,
  query,
  result: {
    position: name,
    key: keyOf([sender, name]),
    sender: hexOf(sender, 32),
    name: hexOf(name, 16),
    channel,
    thread: keyOf(s.prompt),
    row,
    time: 1_700_000_000_000 + name,
    snippet: query,
  },
});

/** Opens `hit` on the copy's drawing of the session, its page still on its way, and gives where the list finds it then and once the whole thread came. */
async function drawnTwice(s: Session, hit: Opening) {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true });
  // The link's page of a thread the copy holds: its drawing at once, and the page ends when the relay has answered (`app-history.ts`, `page`).
  const pages = {
    loadThread: () => {
      link.reading({ is: "delivered", views: ofCopy(s.views) as never });
      return new Promise<boolean>(() => {});
    },
  } as unknown as History;
  const held = () => store.snapshot().reading.channels.get(channel);
  let request: RevealRequest | undefined;
  const controller = createOpening({
    loadChannel: async () => true,
    column: () => [],
    rows: () => [],
    floor: () => undefined,
    shown: () => channel,
    isLatest: () => true,
    isOpen: () => true,
    isListed: () => false,
    onInput: () => () => {},
    reveal: { to: () => {}, cancel: () => {} },
    thread: {
      load: (id, root) => threadHeld({ ...store, pages }, id, root),
      way: (asked) => threadWay(held(), asked),
      open: (_channel, _key, asked) => {
        request = asked;
        return undefined;
      },
      cancel: () => {},
    },
    clock: { after: () => () => {} },
  });
  await controller.run(hit);
  const key = keyOf(s.prompt);
  assert.ok(refOfKey(key));
  /** The row the list finds for the request, and whether it draws it once the fold that hides it is open. */
  const found = () => {
    const now = held();
    const thread = now?.threads.get(key);
    assert.ok(now && thread && request?.message !== undefined, "the thread opened at a message");
    const rows = (open?: ReadonlySet<string>) =>
      buildRows(
        thread,
        () => false,
        () => false,
        true,
        open,
      );
    const place = threadPlace(now, thread, rows(), request.message, request.words);
    assert.ok(place);
    const row = place.unfold ?? place.row;
    const drawn = rows(new Set(place.unfold === undefined ? [] : [place.unfold]));
    assert.ok(
      drawn.some(({ id }) => id === row),
      `${row} is drawn`,
    );
    return { row, exact: place.exact, folded: place.unfold !== undefined };
  };
  const copy = found();
  link.reading({
    is: "delivered",
    views: s.views.map((view) => ({ ...view, again: true })) as never,
  });
  const whole = found();
  store.stop();
  return { copy, whole };
}

test("an answer's hit is found in the whole thread, where its segment has another row", async () => {
  const s = new Session();
  const own = { re: s.turn, inThread: true };
  s.put("piece", BOT, { at: 0, markdown: "first text" }, own);
  const piece = s.put("piece", BOT, { at: 1, markdown: "the needle answer" }, own);
  const closing = s.put("closing", BOT, { texts: ["first text", "the needle answer"] }, own);
  const { copy, whole } = await drawnTwice(s, opening(s, closing, "closing", "needle"));
  assert.deepEqual(copy, { row: `a${closing[1]}.1`, exact: true, folded: false });
  assert.deepEqual(whole, { row: `a${piece[1]}`, exact: true, folded: false });
});

test("a step's hit is found in the whole thread, where a closed fold holds it", async () => {
  const s = new Session();
  s.call("Bash: ls");
  const step = s.call("Bash: grep needle src");
  s.call("Bash: pwd");
  const { copy, whole } = await drawnTwice(s, opening(s, step, "line", "needle"));
  assert.deepEqual(copy, { row: `l${step[1]}`, exact: true, folded: false });
  assert.deepEqual(whole, { row: `l${step[1]}`, exact: true, folded: true });
});

test("a person's message keeps its row", async () => {
  const s = new Session();
  s.call("Bash: ls");
  const reply = s.typed("the needle question");
  const { copy, whole } = await drawnTwice(s, opening(s, reply, "prompt", "needle"));
  assert.deepEqual(copy, { row: `m${reply[1]}`, exact: true, folded: false });
  assert.deepEqual(whole, copy);
});
