import type { HostApi } from "../../../host-interface.ts";
import { thisDevice } from "../../shared/presence.ts";
import type { History } from "../../shared/reading/history.ts";
import { type Hex, type Ref, refKey } from "../../shared/reading/ids.ts";
import { type Message, refOf } from "../../shared/reading/message.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { LinkState } from "../../shell/state.ts";
import { MOST_TARGETS } from "../exchange/exchange.ts";

interface SweepDeps {
  readonly host: Pick<HostApi, "agentSweep" | "agentSwept" | "deleteMessages">;
  readonly reading: Pick<ReadingStore, "snapshot" | "subscribe">;
  readonly link: {
    get(): Pick<LinkState, "light" | "devices">;
    subscribe(listener: () => void): () => void;
  };
  readonly pages: Pick<History, "loadChannel">;
}

/** The requests a run that ends before their answer leaves: an agent's view's, a card's and a word's. */
const AT_CLOSE: ReadonlySet<string> = new Set(["agent", "card", "word"]);

/**
 * What an earlier run of this device's left in a Panels channel read in full: each `agent`, `card` and `word` request older than
 * `before` with what its bot said to it, and each message of a bot that came after a deletion: a start, a not-run or an answer of a
 * request of this device's no longer held, and an answer whose start is no longer held. They are taken whatever they say: none
 * names a panel.
 */
function leftovers(messages: readonly Message[], mac: Hex, before: number): Ref[] {
  const held = new Set(messages.map((message) => message.key));
  const panelOf = ({ body }: Message) => (body.is === "control" ? (body.panel ?? "") : "");
  const old = new Set(
    messages
      .filter((m) => AT_CLOSE.has(panelOf(m)) && m.sender === mac && m.time < before)
      .map((m) => m.key),
  );
  // The request each start names, which is the one its answer is of.
  const starts = new Map(
    messages.flatMap((m) => (m.row === "started" && m.re ? [[m.key, m.re] as const] : [])),
  );
  /** Whether `asked` is a request that goes: one of `old`, or one of this device's no longer held. */
  const goes = (asked: Ref) => {
    const key = refKey(asked);
    return old.has(key) || (asked.device === mac && !held.has(key));
  };
  return messages
    .filter((m) => {
      if (old.has(m.key)) return true;
      if (m.re === undefined) return false;
      if (m.row === "started" || m.row === "not-run") return goes(m.re);
      if (m.row !== "control-answer") return false;
      // With its start gone, nobody waits for the answer, whichever device asked.
      const asked = starts.get(refKey(m.re));
      return asked ? goes(asked) : !held.has(refKey(m.re));
    })
    .map(refOf);
}

/**
 * Deletes what an earlier run of the app left of its agent views, its bot cards and its words' answers, once per run (on the phone, once per load of its
 * page), when the host asks: a crash, a pairing's end, a late answer or a bot that was off leaves it. A card's request can be deleted
 * unread: the app holds the edit (`cards.json`), and the
 * old copy it seeds from, until the bot's answer, and asks again. It reads the Panels channel's history first, a light start holding no answered request, and is
 * done only once that is read and the deletions are queued; what the link could not do is tried again at its next connection or
 * load. Returns the stop.
 */
export function startAgentSweep({ host, reading, link, pages }: SweepDeps): () => void {
  let before: number | undefined;
  let running = false;
  let stopped = false;
  /** One stretch of a connected link with the start set answered: a failure holds for the stretch it happened in. */
  let stretch = {};
  let failedIn: object | undefined;
  const offs: (() => void)[] = [];
  const stop = () => {
    stopped = true;
    for (const off of offs.splice(0)) off();
  };

  /** False when the link could not do it. */
  async function sweep(channel: Hex, mac: Hex, age: number): Promise<boolean> {
    if (!(await pages.loadChannel(channel, () => false))) return false;
    if (stopped) return true;
    const messages = reading.snapshot().reading.channels.get(channel)?.messages ?? [];
    const targets = leftovers(messages, mac, age);
    for (let at = 0; at < targets.length; at += MOST_TARGETS) {
      const part = targets.slice(at, at + MOST_TARGETS);
      if ((await host.deleteMessages({ channel, targets: part })).is !== "queued") return false;
    }
    stop();
    await host.agentSwept();
    return true;
  }

  function look(): void {
    const { light, devices } = link.get();
    const { reading: read, history } = reading.snapshot();
    // Not `loaded`, which the device's copy also tells before the relay is there: a run started then can fail and wait for the next connection.
    if (light !== "connected" || !history.settled) {
      stretch = {};
      return;
    }
    const channel = read.arrangement.panels;
    const mac = thisDevice(devices);
    if (stopped || running || failedIn === stretch || before === undefined || !channel || !mac)
      return;
    running = true;
    const mine = stretch;
    sweep(channel, mac, before)
      .catch(() => false)
      .then((done) => {
        running = false;
        if (!done) failedIn = mine;
        // The next stretch may have begun while this one's sweep ran, with nothing left to tell it.
        look();
      });
  }

  host.agentSweep().then(
    (asked) => {
      if (asked === null || stopped) return;
      before = asked.before;
      offs.push(link.subscribe(look), reading.subscribe(look));
      look();
    },
    () => {},
  );
  return stop;
}
