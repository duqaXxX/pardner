/**
 * What a card of the GitHub panel reads as its arrows move it (the request half
 * of the cards): the detail of the entry shown, asked through one panel of the exchange, the last 8 read while the card is open, and what stands
 * where a detail is missing. No DOM.
 */
import {
  type Exchange,
  isWaiting,
  type PanelFields,
  type PanelPlace,
  type PanelSpec,
  type PanelWords,
  saidOf,
} from "../exchange/exchange.ts";

/** The most details a card holds. */
export const CARD_CACHE = 8;

/** The sentences of a card's request: a card has its own `unreadable` line alone. */
export const requestWords = (unreadable: string): PanelWords => ({
  unreadable,
  notSent: "The request could not be sent. Read again.",
  restarted: (bot) => `${bot} restarted before it answered. Read again.`,
  notRead: (bot) => `${bot} could not read the request. Read again.`,
});

/** What stands where the detail of the entry shown will be: each card says it in its own words. */
export type CardNote =
  /** The bot does not serve the card; `off`: the setting is off. */
  | { readonly is: "update" | "waiting" | "off" }
  /** `again`: whether reading again may help, which it does not after the bot's own refusal. */
  | { readonly is: "sentence"; readonly words: string; readonly again: boolean };

export interface CardRules<V> extends PanelSpec<V> {
  /** The request's own fields for the entry `key`. */
  fields(key: string): PanelFields;
  /** The key an answer is kept under, `asked` being the entry shown; none for an answer of no entry of the card. */
  keyOf(value: V, asked: string | undefined): string | undefined;
  /** Told at each change of what `detail` and `note` read. */
  changed(): void;
  /**
   * The entry shown is asked once the bot comes to serve the card (its profile is read, or it is updated). Without this nothing asks by
   * itself, and an entry shown before the profile is read says the request did not go.
   */
  waitsForProfile?: boolean;
}

export interface CardReader<V> {
  detail(): V | undefined;
  /** What stands in place of the detail; none once it is held. `on` is the `GitHub panel` setting. */
  note(on: boolean): CardNote | undefined;
  /** The card shows the entry `key` of `place`: asked unless held, and the request of the entry left is replaced or given up. */
  show(place: PanelPlace, key: string): void;
  readAgain(): void;
  /** Asks again for the entry shown, whose detail stays until the answer replaces it: nothing while a request waits. */
  recheck(): void;
  /** The details held besides the one shown go. */
  dropOthers(): void;
  /** The card closes: what was read goes, and so does the request that waits, deleted with any answer to it. */
  leave(): void;
}

/** The reader of one card, over a panel of its own in the exchange. */
export function createCardReader<V>(
  exchange: Pick<Exchange, "panel">,
  { word, words, read, fields, keyOf, changed, waitsForProfile = false }: CardRules<V>,
): CardReader<V> {
  const panel = exchange.panel<V>({ word, words, read });
  /** The oldest first. */
  const cache = new Map<string, V>();
  let asked: string | undefined;
  /** `served` as last heard, to tell a change of it. */
  let served: boolean | undefined;

  /** An answer read goes to the cache, and the exchange lets go of it, so that the cache holds the only copies. */
  function take(): void {
    const { value } = panel.snapshot();
    if (value === undefined) return;
    const key = keyOf(value, asked);
    if (key !== undefined) {
      cache.delete(key);
      cache.set(key, value);
      for (const oldest of cache.keys()) {
        if (cache.size <= CARD_CACHE) break;
        cache.delete(oldest);
      }
    }
    panel.forget();
    // The bot answered, and not with the entry shown.
    if (asked !== undefined && !cache.has(asked)) panel.say(words.unreadable);
  }

  // The card is a view that waits for as long as it is open: a blob the link could not give is asked again.
  panel.subscribe(() => {
    take();
    const state = panel.snapshot();
    const came = state.served === true && served !== true;
    served = state.served;
    // The served detail changed: the entry shown was never answered and nothing says why.
    const quiet = !isWaiting(state) && state.sentence === undefined;
    if (came && waitsForProfile && quiet && asked !== undefined && !cache.has(asked)) ask(asked);
    changed();
  });

  function ask(key: string): void {
    // With the setting off no request is made, and the one of the entry left must not stay as the wait for the entry shown.
    panel.cancel();
    panel.refresh(fields(key));
    const state = panel.snapshot();
    if (isWaiting(state) || state.served === false) return;
    // Nothing was queued: an old bot has its own words, a profile not read is a wait, else the card says so and offers to read again.
    if (state.served !== undefined || !waitsForProfile) panel.say(words.notSent);
  }

  return {
    detail: () => (asked === undefined ? undefined : cache.get(asked)),
    note(on) {
      if (asked === undefined || cache.has(asked)) return undefined;
      const said = saidOf(panel.snapshot());
      if (said?.is === "update" || said?.is === "waiting") return said;
      if (!on) return { is: "off" };
      return said && { is: "sentence", words: said.words, again: !said.refused };
    },
    show(place, key) {
      // The exchange tells of a new place before the entry is asked here: nothing is asked from there.
      asked = undefined;
      // A detail is of one place: the key alone does not tell two repositories apart.
      if (panel.use(place)) cache.clear();
      asked = key;
      if (cache.has(key)) panel.cancel();
      else ask(key);
      changed();
    },
    readAgain() {
      if (asked !== undefined) ask(asked);
    },
    recheck() {
      // The exchange asks nothing of a bot that does not serve the card, nor with the setting off.
      if (asked !== undefined && !isWaiting(panel.snapshot())) panel.refresh(fields(asked));
    },
    dropOthers() {
      for (const key of cache.keys()) if (key !== asked) cache.delete(key);
    },
    leave() {
      asked = undefined;
      cache.clear();
      panel.use(undefined);
    },
  };
}
