/**
 * What the main window sends the bots that take a card (bot card design 4): the edits this Mac has
 * that the bot has not stored, and, while a bot holds no card, this Mac's old copy as its seed. Each
 * bot has a panel of its own on the exchange, so a new edit replaces that bot's waiting request and
 * never another's. The answer settles what was sent; a settle that does not save is made again, and
 * what the bot stored is not sent again. A request that was queued and came to nothing stays as it
 * is until its content changes, or until the window is opened again.
 */
import {
  type DevicesState,
  type HostApi,
  MAX_PICTURE,
  type PendingCard,
} from "../../host-interface.ts";
import { defined, sameValue } from "../../same-value.ts";
import { BOT_WORDS, type Exchange, type Panel } from "../panels/exchange/exchange.ts";
import { type PictureTools, personPicture } from "../settings/picture.ts";
import { imageType } from "../shared/files/rules.ts";
import { activeBots } from "../shared/presence.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { takesCard } from "../shared/reading/naming.ts";
import type { ReadingStore } from "../shared/reading/store.ts";

/** This Mac's old copy of what a bot has no card for. */
interface Seed {
  name?: string;
  description?: string;
  picture?: Uint8Array;
}

/** What one request holds, its pictures as bytes. */
interface Content {
  readonly card: PendingCard;
  readonly seed?: Seed;
}

export interface BotCardDeps {
  readonly exchange: Pick<Exchange, "panel">;
  readonly reading: Pick<ReadingStore, "subscribe" | "snapshot">;
  readonly link: {
    get(): { readonly devices?: DevicesState | undefined };
    subscribe(listener: () => void): () => void;
  };
  readonly host: Pick<HostApi, "settleBotCard">;
  /** What makes an old avatar fit a profile's picture. */
  readonly tools: PictureTools;
}

interface Track {
  readonly panel: Panel<object>;
  /** What the newest request holds; none once nothing is left to send. */
  asked: Content | undefined;
  /** Whether that request was queued on the relay: an end after that is not "nothing was sent". */
  queued: boolean;
  /** The last answer taken, so that one is settled once. */
  seen: unknown;
  /** What the bot answered it stored and this Mac has yet to settle; `{}` settles the old copy alone. */
  stored?: PendingCard | undefined;
  /** A settle call is in flight. */
  settling: boolean;
  /** The old avatar that was too large, and what it was made into: `"making"` until it is, none when it cannot be. */
  remade?: { readonly from: Uint8Array; to: Uint8Array | "making" | undefined };
}

const empty = (fields: object) => Object.keys(fields).length === 0;

/** What a bot is to be sent, none when there is nothing: `held` says whether it holds a card, `stored` what it need not get again. */
function contentOf(
  devices: DevicesState,
  bot: Hex,
  held: boolean,
  stored: PendingCard = {},
): Content | undefined {
  const card: PendingCard = Object.fromEntries(
    Object.entries(devices.cards[bot] ?? {}).filter(([field]) => !(field in stored)),
  );
  const note = devices.notes[bot];
  // The request has one file: an old picture goes only when no picture edit is pending.
  const picture = card.picture === undefined ? devices.avatars[bot] : undefined;
  const seed: Seed = held
    ? {}
    : defined({ name: note?.name, description: note?.description, picture });
  if (empty(card) && empty(seed)) return undefined;
  return { card, ...(!empty(seed) && { seed }) };
}

/** Whether `next` asks nothing that `last` did not: a seed that fell away, as the bot came to hold a card, is no news. */
const askedBy = (last: Content, next: Content) =>
  sameValue(last.card, next.card) && (next.seed === undefined || sameValue(last.seed, next.seed));

/** The fields of the request: a picture is named by `true`, and is its one file. */
const named = <T extends { picture?: Uint8Array | null }>(fields: T) => ({
  ...fields,
  ...(fields.picture && { picture: true as const }),
});

const fileOf = (bytes: Uint8Array) => ({
  bytes,
  // The app made the picture, a PNG or a JPEG.
  type: imageType(bytes) ?? "image/png",
  name: "picture",
});

/** Starts the sender of a pairing: it listens to the reading and the link until `stop`. */
export function createBotCards({ exchange, reading, link, host, tools }: BotCardDeps) {
  const tracks = new Map<Hex, Track>();
  const offs: (() => void)[] = [];
  let stopped = false;

  /**
   * The bot answered, or holds a card already: what it stored is pending no more, and this Mac's old copy goes. A call that
   * does not save is made again at the next change. The link tells the list without the settled fields before it answers `saved`.
   */
  function settle(bot: Hex, track: Track): void {
    const sent = track.stored;
    if (!sent || track.settling) return;
    track.settling = true;
    void host
      .settleBotCard({ bot, ...sent })
      .catch(() => undefined)
      .then((outcome) => {
        track.settling = false;
        if (outcome !== "saved") return;
        if (track.stored === sent) track.stored = undefined;
        // The bot answered more while the call was in flight.
        else settle(bot, track);
      });
  }

  /** `source` within a profile's picture, or `"making"` until it is, which looks again when it is. */
  function fitted(track: Track, source: Uint8Array): Uint8Array | "making" | undefined {
    if (track.remade && sameValue(track.remade.from, source)) return track.remade.to;
    const made: NonNullable<Track["remade"]> = { from: source, to: "making" };
    track.remade = made;
    const done = (to: Uint8Array | undefined) => {
      made.to = to;
      look();
    };
    void personPicture({ size: source.length, read: async () => source }, tools).then(
      (result) => done("bytes" in result ? result.bytes : undefined),
      () => done(undefined),
    );
    return "making";
  }

  function ask(track: Track, content: Content): void {
    let { seed } = content;
    if (seed?.picture && seed.picture.length > MAX_PICTURE) {
      const fit = fitted(track, seed.picture);
      if (fit === "making") return;
      const { picture: _, ...texts } = seed;
      seed = fit ? { ...texts, picture: fit } : texts;
    }
    if (empty(content.card) && (!seed || empty(seed))) return;
    const picture = content.card.picture || seed?.picture;
    track.asked = content;
    track.queued = false;
    track.panel.refresh(
      { card: named(content.card), ...(seed && !empty(seed) && { seed: named(seed) }) },
      picture ? fileOf(picture) : undefined,
    );
  }

  function heard(bot: Hex, track: Track): void {
    const { step, value } = track.panel.snapshot();
    if (step === "waiting") track.queued = true;
    if (value === undefined || value === track.seen) return;
    track.seen = value;
    track.stored = { ...track.stored, ...track.asked?.card };
    settle(bot, track);
  }

  function make(bot: Hex): Track {
    // The request is about the bot, never a channel: `WORDS.about` is false for `card`.
    // No screen shows the words: a request that fails leaves its fields pending.
    const panel = exchange.panel({ word: "card", words: BOT_WORDS, read: () => ({}) });
    panel.use({ channel: bot, bot });
    const track: Track = {
      panel,
      asked: undefined,
      queued: false,
      seen: undefined,
      settling: false,
    };
    offs.push(panel.subscribe(() => heard(bot, track)));
    return track;
  }

  /** The reading or the link changed: each bot that takes a card is sent what it lacks. */
  function look(): void {
    const { devices } = link.get();
    if (stopped || !devices) return;
    const { profiles } = reading.snapshot().reading;
    for (const { id: bot } of activeBots(devices)) {
      if (!takesCard(profiles, bot)) continue;
      const card = profiles.get(bot)?.card;
      const track = tracks.get(bot) ?? make(bot);
      tracks.set(bot, track);
      // A field this Mac no longer holds as the bot stored it is settled, or was edited again and is to be sent.
      const { stored } = track;
      for (const field of Object.keys(stored ?? {}) as (keyof PendingCard)[])
        if (!sameValue(stored?.[field], devices.cards[bot]?.[field])) delete stored?.[field];
      // A bot that answered holds a card, whether or not its profile says it yet.
      const content = contentOf(devices, bot, card !== true || stored !== undefined, stored);
      if (content) {
        const again = track.asked !== undefined && askedBy(track.asked, content);
        // An ask that queued nothing (the channels not read yet, no link) is not an attempt.
        if (!again || (!track.queued && track.panel.snapshot().step === "failed"))
          ask(track, content);
      } else {
        track.asked = undefined;
        const old = devices.notes[bot] !== undefined || devices.avatars[bot] !== undefined;
        if (card !== true && old) track.stored ??= {};
      }
      settle(bot, track);
    }
  }

  offs.push(reading.subscribe(look), link.subscribe(look));
  look();

  return {
    /** Nothing more is asked. The requests that wait stay: their bots read them all the same. */
    stop(): void {
      stopped = true;
      for (const off of offs) off();
    },
  };
}
