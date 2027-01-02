/**
 * The owner's picture, name and description of this bot (bot card design): the request that sets
 * them, the card a profile carries, and `card.json` beside the store, which keeps them across a
 * restart. The profile writer puts the card held in the bot's profile.
 */
import { join } from "node:path";
import { writeWhole } from "../../platform-node/key-file.ts";
import { jsonObject } from "../../protocol/bytes.ts";
import type { Bytes } from "../../protocol/platform.ts";
import { type Profile, type ProfileCard, readCard } from "../../protocol/profile.ts";
import { readableIcon } from "../../protocol/profile-rules.ts";
import { isRecord } from "../../values.ts";
import { toHex } from "./hex.ts";
import { type Identity, readIfThere } from "./store.ts";

/** What the bot holds: the card's two texts, and the picture's own bytes. */
export interface Card {
  name?: string;
  description?: string;
  picture?: Bytes;
}

/** The fields a request changes: a value sets one, `null` removes it, an absent one stays. */
export type CardEdit = { [K in keyof Card]?: Card[K] | null };

/** A card request: `card`, and `seed`, a Mac's old copy, which counts only while the bot holds no card. */
export interface CardRequest {
  card: CardEdit;
  seed?: Card | undefined;
}

const FIELDS = ["name", "description", "picture"] as const;

/**
 * The request of a `panel: "card"` prompt and its files, or `undefined` when any part of it does not
 * read: each value passes the profile's codec, and the one file is the picture one field names.
 */
export function readCardRequest(
  fields: Record<string, unknown>,
  files: readonly Bytes[],
): CardRequest | undefined {
  let claimed = 0;
  const read = (value: unknown, removes: boolean): CardEdit | undefined => {
    if (!isRecord(value)) return undefined;
    const edit: Record<string, unknown> = {};
    for (const key of FIELDS) {
      const given = value[key];
      if (given === undefined) continue;
      if (given === null) {
        if (!removes) return undefined;
        edit[key] = null;
      } else if (!readCard({ [key]: given })) return undefined;
      else if (key !== "picture") edit[key] = given;
      else {
        const [file] = files;
        if (!file || !readableIcon(file)) return undefined;
        claimed += 1;
        edit[key] = file;
      }
    }
    return edit as CardEdit;
  };
  const card = read(fields.card, true);
  const seed = fields.seed === undefined ? undefined : (read(fields.seed, false) as Card);
  if (!card || (fields.seed !== undefined && !seed)) return undefined;
  if (files.length > 1 || claimed !== files.length) return undefined;
  return { card, ...(seed && { seed }) };
}

/** The card after `request`: its fields over the card held, or over its seed when none is held. */
export function mergeCard(held: Card | undefined, { card, seed }: CardRequest): Card {
  const merged: CardEdit = { ...(held ?? seed), ...card };
  for (const key of FIELDS) if (merged[key] === null) delete merged[key];
  return merged as Card;
}

/** The card as a profile writes it: the picture is the profile's `icon`. */
export const profileCard = ({ name, description, picture }: Card): ProfileCard => ({
  ...(name !== undefined && { name }),
  ...(description !== undefined && { description }),
  ...(picture && { picture: true as const }),
});

/** The card a profile carries, or `undefined` for one that holds none. */
export function cardOf(profile: Profile | undefined): Card | undefined {
  if (!profile || typeof profile.card !== "object") return undefined;
  const { name, description, picture } = profile.card;
  return {
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description }),
    ...(picture && profile.icon && { picture: profile.icon }),
  };
}

const VERSION = 1;

/**
 * `card.json` in the instance's folder, written whole and atomically, with the pairing it belongs
 * to, so that a new pairing starts with no card. A file that does not read is a lost card: the bot
 * then holds its newest profile's. One that cannot be read throws, as the store's does.
 */
export class CardFile {
  #path: string;
  #owner: { device: string; relay: string };
  #held: Card | undefined;

  constructor(directory: string, who: Identity) {
    this.#path = join(directory, "card.json");
    this.#owner = { device: toHex(who.device), relay: toHex(who.relay) };
    this.#held = this.#load();
  }

  /** The card of the file, none without one. */
  get held(): Card | undefined {
    return this.#held;
  }

  /** Writes `card`; a throw leaves the file and the card held as they were. */
  save(card: Card): void {
    const { picture, ...texts } = card;
    const content = JSON.stringify({
      version: VERSION,
      ...this.#owner,
      ...texts,
      ...(picture && { picture: Buffer.from(picture).toString("base64") }),
    });
    writeWhole(this.#path, content);
    this.#held = card;
  }

  #load(): Card | undefined {
    const content = readIfThere(this.#path, "remove it");
    if (content === undefined) return undefined;
    const file = jsonObject(content);
    if (
      file === undefined ||
      file.version !== VERSION ||
      file.device !== this.#owner.device ||
      file.relay !== this.#owner.relay
    )
      return undefined;
    const { name, description, picture } = file;
    const bytes =
      typeof picture === "string" ? new Uint8Array(Buffer.from(picture, "base64")) : undefined;
    const read = readCard({ name, description });
    if (!read || (picture !== undefined && !(bytes && readableIcon(bytes)))) return undefined;
    return { ...(read as Card), ...(bytes && { picture: bytes }) };
  }
}
