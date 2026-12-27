/**
 * How a bot and a channel are named on screen: one rule for the pages and for the link, which writes the names the
 * iPhone's notification extension draws (iPhone push design 5.2). Ids are lowercase hex.
 */

/** The first eight hex digits of an id: enough to tell apart the few devices and channels of one person. */
export const shortId = (id: string): string => id.slice(0, 8);

/** A channel's name, bare: its name when one is read, else its short id. */
export const bareChannel = (id: string, name: string | undefined): string => name ?? shortId(id);

/** A channel as the screens draw it: `bareChannel` after a `#`. */
export const shownChannel = (id: string, name: string | undefined): string =>
  `#${bareChannel(id, name)}`;

/** A bot's card as a profile holds it: `true` for one with nothing of the owner's yet. */
type Card = true | { readonly name?: string; readonly description?: string } | undefined;

/**
 * What the owner gave a bot (bot card design 4): this device's pending edit, a removal being no value; else the card's
 * value once the bot holds one; else `old`, this device's own copy.
 */
export function ownerValue(
  pending: string | null | undefined,
  card: Card,
  field: "name" | "description",
  old: string | undefined,
): string | undefined {
  if (pending !== undefined) return pending ?? undefined;
  return typeof card === "object" ? card[field] : old;
}

/** What a device holds that may name one bot. */
export interface BotNames {
  /** This device's edit of the name that the bot has not stored yet; `null` removes it. */
  readonly pending?: string | null | undefined;
  /** The card of its profile. */
  readonly card?: Card;
  /** This device's own copy of the name the owner gave it, which its note holds. */
  readonly note?: string | undefined;
  /** The name its profile gives, its handle. */
  readonly profile?: string | undefined;
  /** The name its device tells. */
  readonly device?: string | undefined;
  /** The label its pairing string gave. */
  readonly label?: string | undefined;
}

/** The name a bot or its owner chose for it: the display name the owner gave it, else its profile's, else the one the names tell. */
export const chosenName = (of: BotNames): string | undefined =>
  ownerValue(of.pending, of.card, "name", of.note) ?? of.profile ?? of.device;

/** Whether the bot's name comes down to the pairing label, a claim of the pairing string and not a name the owner or the bot chose. */
export const onlyLabelled = (of: BotNames): boolean =>
  chosenName(of) === undefined && of.label !== undefined;

/** A bot's name, bare: the chosen one, else its pairing label, else its short id. */
export const bareBot = (id: string, of: BotNames): string =>
  chosenName(of) ?? of.label ?? shortId(id);

/** `bareBot` as it is drawn: a pairing label in quotes, as the claim it is. */
export const drawnBot = (id: string, of: BotNames): string =>
  onlyLabelled(of) ? `\u201c${bareBot(id, of)}\u201d` : bareBot(id, of);
