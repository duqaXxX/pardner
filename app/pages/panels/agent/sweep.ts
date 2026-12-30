import type { HostApi } from "../../../host-interface.ts";
import { thisDevice } from "../../shared/presence.ts";
import { isAnswerKind } from "../../shared/reading/channel.ts";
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
 * `before` with its answers, and each message of a bot to a request of this device's no longer held, which came after its deletion. The latter is taken
 * whatever it says: a start, a cut or a refusal names no panel.
 */
function leftovers(messages: readonly Message[], mac: Hex, before: number): Ref[] {
  const held = new Set(messages.map((message) => message.key));
  const old = new Set(
    messages
      .filter((m) => AT_CLOSE.has(m.panel ?? "") && m.sender === mac && m.time < before)
      .map((m) => m.key),
  );
  return messages
    .filter((m) => {
      if (old.has(m.key)) return true;
      if (m.re === undefined) return false;
      const asked = refKey(m.re);
      return old.has(asked) || (isAnswerKind(m.kind) && m.re.device === mac && !held.has(asked));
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
    // Before `loaded` the link refuses every page.
    if (light !== "connected" || !history.loaded) {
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
