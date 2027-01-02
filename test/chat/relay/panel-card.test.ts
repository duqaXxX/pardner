/**
 * The card request (bot card design 2 and 3): a panel request of the bot's own, judged as every one,
 * applied by the relay chat module with the request's file, and answered with what the bot holds.
 * The core is not asked.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CardRequest } from "../../../src/chat/relay/card.ts";
import { texts } from "../../../src/core/port.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { ProfileCard } from "../../../src/protocol/profile.ts";
import { hex } from "../../protocol/bot.ts";
import { icon } from "../../support/icon.ts";
import { OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const PICTURE = icon(1);
const file = { bytes: PICTURE, type: "image/png", name: "picture" };

/** A card request read and handed on, its file's blob given; `held` is what the bot says it stored. */
async function asked(
  content: object,
  files: (typeof file)[] = [],
  held: ProfileCard | undefined = { name: "Rosie" },
  setup: (r: ReturnType<typeof rig>) => void = () => {},
) {
  const r = rig();
  const requests: CardRequest[] = [];
  r.card.store = (request) => {
    requests.push(request);
    return held;
  };
  setup(r);
  const item = r.control({ panel: "card", ...content }, r.bot.id, files);
  await r.feed();
  for (const asked of r.fetching.asked) {
    const blob = (item.files as { id: Uint8Array; blob: Uint8Array }[]).find(
      (f) => hex(f.id) === hex(asked.blob),
    );
    asked.answer(blob?.blob);
    await wait();
  }
  await r.echo();
  await wait();
  const [answer] = r.queued.filter((q) => rowOf(q.draft) === "control-answer");
  return { r, requests, answer, said: JSON.parse(answer?.draft.content ?? "{}") };
}

test("a card request is applied with its file and answered with what the bot holds, as one blob", async () => {
  const held = { name: "Rosie", picture: true as const };
  const { r, requests, answer, said } = await asked(
    { card: { picture: true }, seed: { name: "Rosie" } },
    [file],
    held,
  );
  assert.deepEqual(requests, [{ card: { picture: PICTURE }, seed: { name: "Rosie" } }]);
  assert.deepEqual([said.markdown, said.panel, said.session], ["", "card", false]);
  assert.equal(answer?.draft.name, undefined, "no row, no name");
  assert.deepEqual(
    answer?.draft.files?.map((f) => [f.name, JSON.parse(Buffer.from(f.bytes).toString())]),
    [["card.json", held]],
  );
  assert.deepEqual([r.messages.length, r.panels.asked, r.opening.asked], [0, [], []]);
  assert.equal(r.decisions.size, 1);
});

test("two card requests are applied in the order they are read, each before anything is awaited", async () => {
  const r = rig();
  const seen: unknown[] = [];
  r.card.store = (request) => {
    seen.push(request.card.name);
    return {};
  };
  for (const name of ["first", "second"]) r.control({ panel: "card", card: { name } });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(seen, ["first", "second"]);
});

test("a card request that does not read, or that the bot could not store, changes nothing and says so", async () => {
  // A name over the table's limit makes the whole control unreadable (messages design 11).
  const bad = await asked({ card: { name: "a".repeat(33) } });
  assert.deepEqual(bad.requests, []);
  assert.equal(bad.answer, undefined);
  assert.ok(bad.r.seq.items.some((m) => rowOf(m.header) === "not-run"));
  const noFile = await asked({ card: { picture: true } });
  assert.deepEqual([noFile.requests, noFile.said.markdown], [[], texts.CARD_REFUSED]);
  const unstored = await asked({ card: { name: "Rosie" } }, [], undefined, (r) => {
    r.card.store = () => undefined;
  });
  assert.equal(unstored.said.markdown, texts.CARD_REFUSED);
});

test("a card request in a channel with another person in it is refused as every panel request", async () => {
  const { requests, said } = await asked({ card: { name: "Rosie" } }, [], undefined, (r) => {
    r.members.log = OWNER_AND_ANOTHER;
  });
  assert.deepEqual([requests, said.markdown], [[], texts.PANEL_NOT_ALONE]);
});
