/**
 * What an agent's view holds of its run (#617): it asks the bot's `agent` panel about it, and after each answer again with the
 * answer's `have`, which the bot holds until the record has something new, after the run's end too: a record is written after it,
 * and a run can start again. No timer: the bot's answer is the clock. A request the bot's restart cut is asked again; any other
 * failure ends the follow, and is said unless the run had ended, whose transcript stays as it is. A view off screen takes what
 * comes and asks nothing until it is back.
 */
import type { LinkStore } from "../../composer/view/hooks.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { Exchange, PanelWords } from "../exchange/exchange.ts";
import { type AgentAnswer, type AgentEntry, type AgentFacts, readAgentAnswer } from "./answer.ts";
import type { AgentContent } from "./content.ts";

export interface AgentState {
  readonly entries: readonly AgentEntry[];
  /** Absent until an answer is read. */
  readonly facts?: AgentFacts;
  /** Said where the transcript would be, or under what was read when asking came to nothing. */
  readonly sentence?: string;
  /** False once the view will hear no more of its run, never asking or asking to no end: a run not ended stays as it was read. */
  readonly following: boolean;
}

const UNREADABLE = "The transcript could not be read.";
const WORDS: PanelWords = {
  unreadable: UNREADABLE,
  notSent: "The request could not be sent. Open the agent again.",
  restarted: (bot) => `${bot} restarted before sending the transcript. Open the agent again.`,
  notRead: (bot) => `${bot} could not read the request. Open the agent again.`,
};

/** For a bot whose profile does not name the panel, and a line that names no run. */
const OLD_BOT = "This bot does not send transcripts. Update it to see this agent's steps.";
const NO_RUN = "This bot has no transcript for this agent.";

export interface AgentModel {
  snapshot(): AgentState;
  subscribe(listener: () => void): () => void;
  /** Whether the view is on screen: off it, nothing is asked, and what is owed is asked once it is back. */
  live(on: boolean): void;
  /** Lets go of everything it listens to, before its exchange is stopped. */
  stop(): void;
}

export function createAgentModel({
  content,
  exchange,
  reading,
  link,
}: {
  content: AgentContent;
  exchange: Pick<Exchange, "panel">;
  reading: Pick<ReadingStore, "subscribe">;
  link: LinkStore;
}): AgentModel {
  const { bot, about, run } = content;
  const panel = exchange.panel({ word: "agent", words: WORDS, read: readAgentAnswer });
  panel.use({ channel: about.channel, thread: about.thread, bot });

  const listeners = new Set<() => void>();
  let state: AgentState = { entries: [], following: true };
  let entries: readonly AgentEntry[] = [];
  let facts: AgentFacts | undefined;
  /** The last answer taken into `entries`, and what the next request says it holds. */
  let taken: AgentAnswer | undefined;
  let asked = false;
  /** An answer this view cannot add to what it holds. */
  let lost = false;
  let onScreen = true;
  /** A request a view off screen did not make. */
  let owed = false;

  const ask = (to: string) => {
    if (!onScreen) {
      owed = true;
      return;
    }
    owed = false;
    asked = true;
    panel.refresh({ run: to, ...(taken && { have: taken.have }) });
  };

  /** Why the view hears of its run no more, as the sentence it says; none while it follows. */
  const over = (): { readonly sentence: string | undefined } | undefined => {
    const { served, step, sentence, cut } = panel.snapshot();
    if (!facts) {
      if (served === false) return { sentence: OLD_BOT };
      if (served && run === undefined) return { sentence: NO_RUN };
    }
    const failed = step === "failed" && !cut;
    if (!lost && !failed) return undefined;
    if (facts?.ended) return { sentence: undefined };
    return { sentence: lost ? UNREADABLE : sentence };
  };

  function update(): void {
    const { served, value, step, cut } = panel.snapshot();
    if (value && value !== taken && !lost) {
      // A newer answer than the one taken: the bot's entries replace the view's from `base`.
      if (value.base > entries.length) lost = true;
      else {
        taken = value;
        // The bot keeps a run's outcome in memory: an ended answer after its restart has none.
        facts =
          value.facts.ended && facts?.ended && facts.status !== undefined
            ? { status: facts.status, ...value.facts }
            : value.facts;
        entries = [...entries.slice(0, value.base), ...value.entries];
        // Set first: `refresh` tells the listeners, this one among them.
        if (run !== undefined) ask(run);
      }
    } else if (step === "failed" && cut && run !== undefined) ask(run);
    else if (
      !asked &&
      served === true &&
      run !== undefined &&
      // The request is written by this device, whose row the link may not have told yet.
      link.get().devices?.rows.some((row) => row.isThisMac)
    )
      ask(run);

    const end = over();
    const sentence = end?.sentence;
    const following = end === undefined;
    if (
      state.entries === entries &&
      state.facts === facts &&
      state.sentence === sentence &&
      state.following === following
    )
      return;
    state = {
      entries,
      following,
      ...(facts && { facts }),
      ...(sentence !== undefined && { sentence }),
    };
    for (const listener of [...listeners]) listener();
  }

  // A subscribed panel also asks again for a blob the link could not give.
  const off = [panel.subscribe(update), reading.subscribe(update), link.subscribe(update)];
  update();

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    live(on) {
      onScreen = on;
      if (on && owed && run !== undefined) ask(run);
    },
    stop() {
      for (const unsubscribe of off) unsubscribe();
    },
  };
}
