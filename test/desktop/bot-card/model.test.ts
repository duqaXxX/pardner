/**
 * What the main window sends the bots that take a card (bot card design 4): the pending edits and,
 * while a bot holds no card, this Mac's old copy as a seed, over the panels' exchange. The bytes of
 * a picture are stand-ins: what the bot accepts is the bot's tests'. Synthetic content.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type DevicesState, MAX_PICTURE } from "../../../app/host-interface.ts";
import { createBotCards } from "../../../app/pages/bot-card/model.ts";
import type { PictureTools } from "../../../app/pages/settings/picture.ts";
import { sameValue } from "../../../app/same-value.ts";
import {
  answerFile,
  BOT,
  type ExchangeRig,
  exchangeRig,
  fileBytes,
  MAC,
  PANELS,
  until,
} from "../panels/rig.ts";
import { hexOf } from "../reading/fixtures.ts";

const OTHER = hexOf(4, 32);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
const OLD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2]);
const BIG = new Uint8Array(MAX_PICTURE + 1).fill(0x89);
const SMALL = new Uint8Array([0xff, 0xd8, 0xff, 3]);

/** Tools whose decoder gives a square that encodes as `made`, or one that reads no file. */
const tools = (made: Uint8Array | undefined): PictureTools => ({
  decode: async () =>
    made && {
      width: 300,
      height: 300,
      square: (side) => ({
        side,
        transparent: () => false,
        png: async () => made,
        jpeg: async () => made,
      }),
    },
  convert: async () => ({ is: "refused", why: "unreadable" }),
});

type Told = Partial<Pick<DevicesState, "notes" | "avatars" | "cards">>;

const rows = (bots: string[]): DevicesState["rows"] =>
  [MAC, ...bots].map((id) => ({
    id,
    kind: id === MAC ? "app" : "bot",
    shortForm: "aaaa",
    adder: { is: "none" },
    position: 1,
    active: true,
    isThisMac: id === MAC,
    onlyHolderEpochs: 0,
    addedWhileRemoving: false,
    isEarlierKeys: false,
  }));

function rig(t: TestContext, made: Uint8Array | null = SMALL) {
  const r = exchangeRig(t);
  const model = createBotCards({
    exchange: r.exchange,
    reading: r.reading,
    link: r.link,
    host: r.host,
    tools: tools(made ?? undefined),
  });
  t.after(() => model.stop());
  let bots = [BOT];
  const tell = (told: Told = {}, list = bots) => {
    bots = list;
    r.devices(true, { rows: rows(bots), ...told });
  };
  const card = (value: unknown, bot = BOT) => r.profile([], value, bot);
  return { r, model, tell, card, settled: () => r.calls("settleBotCard") };
}

/** A few turns of the loop, for what would have been sent by now. */
const quiet = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
};

/** The request `n` as the bot reads it. */
const request = (r: ExchangeRig, n = 0) => {
  const { text, panel, open, card, seed, files, about, bot } = r.sent[n] ?? assert.fail(`${n}`);
  return {
    bot,
    text,
    panel,
    open,
    about,
    card,
    ...(seed && { seed }),
    files: files.map(({ bytes, type }) => ({ bytes, type })),
  };
};
const CARD = { bot: BOT, text: "/card", panel: "card", open: true, about: undefined };

/** The bot's answer to request `n`: the card it holds. */
async function answer(r: ExchangeRig, n = 0) {
  r.answers.fetch = [fileBytes("{}")];
  await r.echo(n);
  r.reply(n, {
    content: { markdown: "", panel: "card" },
    files: [answerFile(0xc0 + n, "card.json")],
  });
}

test("a pending edit is sent once, with no seed to a bot that holds a card, and its answer settles what was sent", async (t) => {
  const { r, tell, card, settled } = rig(t);
  card({ name: "Card" });
  tell({
    notes: { [BOT]: { name: "Old" } },
    cards: { [BOT]: { name: "Rosie", description: null } },
  });
  await r.requests(1);
  assert.deepEqual(request(r), {
    ...CARD,
    card: { name: "Rosie", description: null },
    files: [],
  });
  tell({
    notes: { [BOT]: { name: "Old" } },
    cards: { [BOT]: { name: "Rosie", description: null } },
  });
  await quiet();
  assert.equal(r.sent.length, 1);
  assert.deepEqual(settled(), []);
  await answer(r);
  await until(() => settled().length === 1, "settled");
  assert.deepEqual(settled(), [{ bot: BOT, name: "Rosie", description: null }]);
});

test("a bot that holds no card gets this Mac's old copy as its seed, the picture as the one file; the answer settles with nothing pending", async (t) => {
  const { r, tell, card, settled } = rig(t);
  const old = { notes: { [BOT]: { name: "Old", description: "d" } }, avatars: { [BOT]: OLD } };
  card(true);
  tell(old);
  await r.requests(1);
  assert.deepEqual(request(r), {
    ...CARD,
    card: {},
    seed: { name: "Old", description: "d", picture: true },
    files: [{ bytes: OLD, type: "image/png" }],
  });
  await answer(r);
  await until(() => settled().length === 1, "settled");
  assert.deepEqual(settled(), [{ bot: BOT }]);
});

test("a picture edit is the file, and the old picture does not go: a value's nor a removal's", async (t) => {
  for (const [picture, file, sent] of [
    [PNG, [{ bytes: PNG, type: "image/png" }], true],
    [null, [], null],
  ] as const) {
    const { r, tell, card } = rig(t);
    card(true);
    tell({ avatars: { [BOT]: OLD }, cards: { [BOT]: { picture } } });
    await r.requests(1);
    assert.deepEqual(request(r), { ...CARD, card: { picture: sent }, files: [...file] });
  }
});

test("a bot that holds a card and has no pending edit gets nothing, and its old copy goes", async (t) => {
  const { r, tell, card, settled } = rig(t);
  card({});
  tell({ avatars: { [BOT]: OLD } });
  await until(() => settled().length === 1, "settled");
  assert.deepEqual(settled(), [{ bot: BOT }]);
  tell({});
  await quiet();
  assert.equal(settled().length, 1);
  assert.equal(r.sent.length, 0);
});

test("a bot that takes no card gets nothing, and keeps this Mac's copy", async (t) => {
  const { r, tell, card, settled } = rig(t);
  card(undefined);
  tell({ notes: { [BOT]: { name: "Old" } }, cards: { [BOT]: { name: "Rosie" } } });
  await quiet();
  assert.deepEqual([r.sent.length, settled().length], [0, 0]);
});

test("a new edit replaces the bot's waiting request with every pending field, and never another bot's", async (t) => {
  const { r, tell, card } = rig(t);
  card({});
  card({}, OTHER);
  tell({ cards: { [BOT]: { name: "Rosie" }, [OTHER]: { name: "Den" } } }, [BOT, OTHER]);
  await r.requests(2);
  await r.echo(0);
  await r.echo(1);
  tell({ cards: { [BOT]: { name: "Rosie", description: "d" }, [OTHER]: { name: "Den" } } });
  await r.requests(3);
  assert.deepEqual(request(r, 2).card, { name: "Rosie", description: "d" });
  assert.equal(request(r, 2).bot, BOT);
  await until(() => r.deleted().has(r.ref(0).name), "the replaced request is deleted");
  assert.equal(r.deleted().has(r.ref(1).name), false);
});

test("an ask that queued nothing is made again as the reading changes; one queued and refused only when its content changes", async (t) => {
  const { r, tell, card, settled } = rig(t);
  r.answers.send = "refused";
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(1);
  r.answers.send = "queued";
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  r.arrangement(hexOf(0x50, 32));
  await r.requests(2);
  await r.echo(1);
  r.reply(1, { content: { markdown: "The bot did not save the picture." } });
  await quiet();
  card({ name: "x" });
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await quiet();
  assert.equal(r.sent.length, 2);
  assert.deepEqual(settled(), []);
  tell({ cards: { [BOT]: { name: "Rose" } } });
  await r.requests(3);
  assert.deepEqual(request(r, 2).card, { name: "Rose" });
});

test("at a launch, the bot's profile is read before the channels are: the request goes once they are", async (t) => {
  const { r, tell, card } = rig(t);
  r.fake.emit("link:reading", { is: "reset" });
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await quiet();
  assert.equal(r.sent.length, 0);
  r.arrangement(PANELS);
  await r.requests(1);
  assert.deepEqual(request(r).card, { name: "Rosie" });
});

test("a profile that comes to hold the card while the request waits sends nothing again", async (t) => {
  const { r, tell, card } = rig(t);
  card(true);
  tell({ notes: { [BOT]: { name: "Old" } }, cards: { [BOT]: { description: "d" } } });
  await r.requests(1);
  card({ name: "Old", description: "d" });
  await quiet();
  assert.equal(r.sent.length, 1);
});

test("the same value set again after it was settled is sent again", async (t) => {
  const { r, tell, card, settled } = rig(t);
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(1);
  await answer(r);
  await until(() => settled().length === 1, "settled");
  tell({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(2);
});

test("an old avatar over a profile's limit is made again before it is sent; one that cannot be is left out", async (t) => {
  const made = rig(t);
  made.card(true);
  made.tell({ avatars: { [BOT]: BIG } });
  await made.r.requests(1);
  assert.deepEqual(request(made.r).files, [{ bytes: SMALL, type: "image/jpeg" }]);
  assert.deepEqual(request(made.r).seed, { picture: true });

  const texts = rig(t, null);
  texts.card(true);
  texts.tell({ notes: { [BOT]: { name: "Old" } }, avatars: { [BOT]: BIG } });
  await texts.r.requests(1);
  assert.deepEqual(request(texts.r).seed, { name: "Old" });
  assert.deepEqual(request(texts.r).files, []);

  const nothing = rig(t, null);
  nothing.card(true);
  nothing.tell({ avatars: { [BOT]: BIG } });
  await quiet();
  assert.equal(nothing.r.sent.length, 0);
});

test("stopped, the model asks nothing more, and the request that waits is not deleted", async (t) => {
  const { r, model, tell, card } = rig(t);
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(1);
  await r.echo(0);
  model.stop();
  r.exchange.stop();
  tell({ cards: { [BOT]: { name: "Rose" } } });
  await quiet();
  assert.equal(r.sent.length, 1);
  assert.equal(r.deleted().size, 0);
});

test("a settle that does not save is made again as things change, and what the bot stored is not sent again over a newer value", async (t) => {
  const { r, tell, card } = rig(t);
  let saves = false;
  const calls: unknown[] = [];
  r.host.settleBotCard = async (argument) => {
    calls.push(argument);
    if (!saves) return "not-saved";
    // As the link: the list without the settled fields is told before the answer.
    tell({ cards: {} });
    return "saved";
  };
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(1);
  await answer(r);
  await until(() => calls.length === 1, "settled");
  await quiet();
  assert.equal(calls.length, 1, "nothing changed: nothing is made again");
  // Another Mac names the bot anew.
  card({ name: "Den" });
  await until(() => calls.length === 2, "settled again");
  assert.deepEqual(calls[1], { bot: BOT, name: "Rosie" });
  await quiet();
  assert.equal(r.sent.length, 1);
  // An edit of another field goes alone: the name here is older than the bot's.
  tell({ cards: { [BOT]: { name: "Rosie", description: "d" } } });
  await r.requests(2);
  assert.deepEqual(request(r, 1).card, { description: "d" });
  await answer(r, 1);
  await until(
    () => sameValue(calls.at(-1), { bot: BOT, name: "Rosie", description: "d" }),
    "both asked to settle",
  );
  await quiet();
  const made = calls.length;
  saves = true;
  card({ name: "Dan" });
  await until(() => calls.length === made + 1, "the settle that saves");
  assert.deepEqual(calls.at(-1), { bot: BOT, name: "Rosie", description: "d" });
  await quiet();
  card({ name: "Den" });
  await quiet();
  assert.deepEqual([calls.length, r.sent.length], [made + 1, 2], "nothing is left to do");
});

test("a field edited again before its settle is saved is sent, the value the bot stored too", async (t) => {
  const { r, tell, card, settled } = rig(t);
  r.fake.set({ settleBotCard: "not-ready" });
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(1);
  await answer(r);
  await until(() => settled().length === 1, "settled");
  tell({ cards: { [BOT]: { name: "Rose" } } });
  await r.requests(2);
  assert.deepEqual(request(r, 1).card, { name: "Rose" });
  await r.echo(1);
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(3);
  assert.deepEqual(request(r, 2).card, { name: "Rosie" });
});

test("a settle that fails of a seed's answer is made again, and the seed is not sent again", async (t) => {
  const { r, tell, card } = rig(t);
  const calls: unknown[] = [];
  r.host.settleBotCard = async (argument) => {
    calls.push(argument);
    if (calls.length === 1) throw new Error("the link is gone");
    return "saved";
  };
  card(true);
  const old = { notes: { [BOT]: { name: "Old" } } };
  tell(old);
  await r.requests(1);
  await answer(r);
  await until(() => calls.length === 1, "settled");
  await quiet();
  tell(old);
  await until(() => calls.length === 2, "settled again");
  assert.deepEqual(calls, [{ bot: BOT }, { bot: BOT }]);
  await quiet();
  assert.equal(r.sent.length, 1);
});

test("what the bot answers while a settle is in flight is settled once that one is saved", async (t) => {
  const { r, tell, card } = rig(t);
  const calls: unknown[] = [];
  let release = () => {};
  r.host.settleBotCard = async (argument) => {
    calls.push(argument);
    if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve));
    return "saved";
  };
  card({});
  tell({ cards: { [BOT]: { name: "Rosie" } } });
  await r.requests(1);
  await answer(r);
  await until(() => calls.length === 1, "settled");
  tell({ cards: { [BOT]: { name: "Rosie", description: "d" } } });
  await r.requests(2);
  assert.deepEqual(request(r, 1).card, { description: "d" });
  await answer(r, 1);
  await quiet();
  assert.equal(calls.length, 1, "one call at a time");
  release();
  await until(() => calls.length === 2, "the second settle");
  assert.deepEqual(calls[1], { bot: BOT, name: "Rosie", description: "d" });
});

test("a bot that answered gets no seed, also while its profile holds no card yet and the settle does not save", async (t) => {
  const { r, tell, card, settled } = rig(t);
  r.fake.set({ settleBotCard: "not-saved" });
  card(true);
  const told = { notes: { [BOT]: { name: "Old" } }, cards: { [BOT]: { name: "Rosie" } } };
  tell(told);
  await r.requests(1);
  await answer(r);
  await until(() => settled().length === 1, "settled");
  tell(told);
  await quiet();
  assert.equal(r.sent.length, 1);
});
