/**
 * The main window's side of New issue: it opens the window for a place
 * with the Panels channel it resolved, and reads the GitHub lists again once an issue request of this Mac is answered, or its bot restarted
 * before answering, since the issue may then exist. The window that asked works on its own: the main page reads its answer from its own
 * reading, before that window has fetched the blob and deleted the request. One for a pairing, outside the React tree.
 */
import type { HostApi } from "../../../host-interface.ts";
import type { LinkStore } from "../../composer/view/hooks.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { type PanelPlace, samePlace } from "../exchange/exchange.ts";
import type { PanelsGate } from "../exchange/panels-channel.ts";
import type { GithubModel } from "../github/model.ts";

/** The longest repository name a window's content takes: a longer one leaves the hint's own words. */
const MOST_REPOSITORY = 256;

export interface IssueOpener {
  /** Opens the New issue window for `place`, whose hint names `repository`. Without a Panels channel the panel says why. */
  open(place: PanelPlace, repository: string | undefined): void;
  stop(): void;
}

/** What the main window does for New issue: it opens the window, and reads the lists again when this Mac's issue is answered. */
export function issueOpener({
  host,
  reading,
  link,
  gate,
  github,
}: {
  host: Pick<HostApi, "openWindow">;
  reading: Pick<ReadingStore, "snapshot" | "subscribe">;
  link: LinkStore;
  gate: Pick<PanelsGate, "target">;
  github: Pick<GithubModel, "list" | "refreshed">;
}): IssueOpener {
  /** The places a window was opened for: an answer names its bot, not the channel it was about. */
  const opened: PanelPlace[] = [];
  /** The requests whose answer was seen, so that each is read for once. */
  const seen = new Set<string>();
  let stopped = false;

  function look(): void {
    const mac = link.get().devices?.rows.find((row) => row.isThisMac)?.id;
    if (mac === undefined) return;
    for (const channel of reading.snapshot().reading.channels.values()) {
      for (const [key, { prompt, answer }] of channel.panels) {
        if (seen.has(key) || prompt.panel !== "issue" || prompt.sender !== mac) continue;
        if (answer.is !== "file" && answer.is !== "cut") continue;
        seen.add(key);
        for (const place of opened) if (place.bot === prompt.to) github.refreshed(place);
      }
    }
  }
  const offReading = reading.subscribe(look);
  const offLink = link.subscribe(look);
  look();

  return {
    open(place, repository) {
      void gate.target().then((target) => {
        if (stopped) return;
        if (target.is !== "channel") return github.list.say(target.sentence);
        // A place asked again keeps its one entry.
        if (!opened.some((one) => samePlace(one, place))) opened.push(place);
        const { channel, thread, bot, repository: folder } = place;
        const kept = repository !== undefined && repository.length <= MOST_REPOSITORY;
        const content = {
          kind: "issue" as const,
          channel: target.channel,
          bot,
          about: {
            channel,
            ...(thread !== undefined && { thread }),
            ...(folder !== undefined && { repository: folder }),
          },
          ...(kept && { repository }),
        };
        // A window the system could not make leaves nothing to say.
        host.openWindow({ content }).catch(() => {});
      });
    },
    stop() {
      stopped = true;
      offReading();
      offLink();
    },
  };
}
