/**
 * The refresh of the sidebar's usage boxes (usage refresh button design, "App"). A click asks each bot of the box that lists `usage` and
 * is online, through the exchange, and the usage a bot answers is kept in memory until its kind 18 is as new. The exchange gives a request
 * no timeout, so a request also ends here: when its bot turns offline before it answered, or on a timer.
 */
import {
  type Exchange,
  isWaiting,
  type Panel,
  type PanelWords,
} from "../panels/exchange/exchange.ts";
import { shownInProse } from "../shared/markdown/marks.ts";
import { type BotLight, botLight, type Presence } from "../shared/presence.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { readSessionUsage, type SessionUsage } from "../shared/reading/session-text.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import type { RefreshIcon, UsageRefresh } from "../shared/usage/refresh.ts";

/**
 * How long a request waits, from the click to the usage in hand. The bot's read is capped at 60 seconds. It is also the only bound of the
 * answer's file: the exchange asks again for one the link cannot give, for as long as the request stands.
 */
export const REQUEST_MS = 120_000;

export const NO_ANSWER = "The bot did not answer. Try again.";
const READY = "Refresh usage";
const OFFLINE = "The bot is offline";
const OLD = "Update the bot to refresh usage";

const WORDS: PanelWords = {
  unreadable: "The answer of the bot could not be read.",
  notSent: "The request could not be sent.",
  restarted: (bot) => `${bot} restarted before it answered.`,
  notRead: (bot) => `${bot} did not read the request.`,
};

/** The answer's blob: the content of a kind 18. */
const readAnswer = (bytes: Uint8Array): SessionUsage | undefined =>
  readSessionUsage(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));

export interface UsageRefreshDeps {
  readonly exchange: Pick<Exchange, "panel">;
  readonly reading: Pick<ReadingStore, "snapshot">;
  readonly link: {
    get(): { readonly light: Presence["light"]; readonly present?: Presence["present"] };
    subscribe(listener: () => void): () => void;
  };
  readonly timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
}

export interface UsageRefreshModel extends UsageRefresh {
  stop(): void;
}

interface Track {
  readonly panel: Panel<SessionUsage>;
  readonly off: () => void;
  /** The timer of the request that waits; none when no request does. */
  waiting: { timer: unknown } | undefined;
  /** What the last request came to when it brought no usage, until the box's next click. */
  sentence: string | undefined;
  answer: SessionUsage | undefined;
}

/** Starts the model of a pairing: it listens to the link until `stop`, and makes a bot's panel at the first request to that bot. */
export function createUsageRefresh(deps: UsageRefreshDeps): UsageRefreshModel {
  const { exchange, reading, link } = deps;
  const timers = deps.timers ?? {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const tracks = new Map<Hex, Track>();
  const listeners = new Set<() => void>();
  let stopped = false;
  let snapshot = {};
  let merged:
    | { from: ReadonlyMap<Hex, SessionUsage>; value: ReadonlyMap<Hex, SessionUsage> }
    | undefined;

  function tell(): void {
    snapshot = {};
    for (const listener of [...listeners]) listener();
  }

  const lists = (bot: Hex): boolean =>
    reading.snapshot().reading.profiles.get(bot)?.panels?.includes("usage") === true;
  const lightOf = (bot: Hex): BotLight => {
    const { light, present } = link.get();
    return botLight(bot, { light, present });
  };
  const targetsOf = (bots: readonly Hex[]): Hex[] =>
    bots.filter((bot) => lists(bot) && lightOf(bot) === "online");
  const spins = (bots: readonly Hex[]): boolean => bots.some((bot) => tracks.get(bot)?.waiting);

  /** The request that waits is over, with what it came to when that is no usage. */
  function end(track: Track, sentence: string | undefined): void {
    if (track.waiting) timers.clear(track.waiting.timer);
    track.waiting = undefined;
    track.sentence = sentence;
    tell();
  }

  function giveUp(track: Track): void {
    // Over before the panel is told, so that what the cancel puts back is not taken for an answer.
    end(track, NO_ANSWER);
    track.panel.cancel();
  }

  function heard(track: Track): void {
    if (!track.waiting) return;
    const { step, value, sentence, refused } = track.panel.snapshot();
    if (step === "done") {
      track.answer = value;
      merged = undefined;
      end(track, undefined);
    } else if (step === "failed" && sentence !== undefined) {
      // A refusal is the bot's own text, and a tooltip draws what it is given.
      end(track, refused ? shownInProse(sentence) : sentence);
    }
  }

  function make(bot: Hex): Track {
    const panel = exchange.panel({ word: "usage", words: WORDS, read: readAnswer });
    // The request is about the bot, never a channel: the word sends no `about`.
    panel.use({ channel: bot, bot });
    const track: Track = {
      panel,
      off: panel.subscribe(() => heard(track)),
      waiting: undefined,
      sentence: undefined,
      answer: undefined,
    };
    tracks.set(bot, track);
    return track;
  }

  function request(bot: Hex): void {
    const track = tracks.get(bot) ?? make(bot);
    track.waiting = { timer: timers.set(() => giveUp(track), REQUEST_MS) };
    track.panel.refresh();
    if (!isWaiting(track.panel.snapshot())) end(track, WORDS.notSent);
  }

  const offLink = link.subscribe(() => {
    // Offline alone: `unknown` is the app's own link, whose blip is left to the timer. A bot that has answered owes nothing more: its
    // file comes from the relay, so that request ends with its usage, with the exchange's sentence or on the timer.
    for (const [bot, track] of tracks)
      if (track.waiting && track.panel.snapshot().step !== "fetching" && lightOf(bot) === "offline")
        giveUp(track);
    tell();
  });

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    snapshot: () => snapshot,
    icon(bots): RefreshIcon {
      const spinning = spins(bots);
      if (targetsOf(bots).length === 0)
        return { spinning, able: false, title: bots.some(lists) ? OFFLINE : OLD };
      if (spinning) return { spinning, able: false, title: READY };
      const sentence = bots.map((bot) => tracks.get(bot)?.sentence).find((s) => s !== undefined);
      return { spinning, able: true, title: sentence ?? READY };
    },
    ask(bots) {
      if (stopped || spins(bots)) return;
      const targets = targetsOf(bots);
      if (targets.length === 0) return;
      for (const bot of bots) {
        const track = tracks.get(bot);
        if (track) track.sentence = undefined;
      }
      for (const bot of targets) request(bot);
      tell();
    },
    usages(told) {
      if (merged?.from === told) return merged.value;
      let value = told;
      for (const [bot, { answer }] of tracks) {
        const kept = told.get(bot);
        if (!answer || (kept && kept.at >= answer.at)) continue;
        value = new Map(value).set(bot, answer);
      }
      merged = { from: told, value };
      return value;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      offLink();
      for (const track of tracks.values()) {
        track.off();
        if (track.waiting) timers.clear(track.waiting.timer);
        track.panel.cancel();
      }
      tracks.clear();
      merged = undefined;
    },
  };
}
