/**
 * The main window's side of New issue: it opens the window for a place
 * with the Panels channel it resolved, and reads the GitHub lists again once an issue request of this Mac is answered or is cut by its bot's
 * restart, since the issue may then exist. The window that asked works on its own: the main page reads its answer from its own
 * reading, before that window has fetched the blob and deleted the request. One for a pairing, outside the React tree.
 */
import type { HostApi } from "../../../host-interface.ts";
import type { LinkStore } from "../../composer/view/hooks.ts";
import { thisDevice } from "../../shared/presence.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { joined } from "../../shared/store.ts";
import { type PanelPlace, samePlace } from "../exchange/exchange.ts";
import type { PanelsGate } from "../exchange/panels-channel.ts";
import type { GithubModel } from "../github/model.ts";

/** The longest name, of a repository or of its code host, a window's content takes: a longer one leaves the hint's own words. */
const MOST_NAME = 256;

export interface IssueOpener {
  /**
   * Opens the New issue window for `place`; its hint names `repository`, one on GitHub, and `code`, the name of the repository's code
   * host. Without a Panels channel the lists of the place's channel say why.
   */
  open(place: PanelPlace, repository: string | undefined, code: string | undefined): void;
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
  github: Pick<GithubModel, "say" | "refreshed">;
}): IssueOpener {
  /** The places a window was opened for: an answer names its bot, its request the channel, and neither the repository. */
  const opened: PanelPlace[] = [];
  /** The requests whose answer was seen, so that each is read for once. */
  const seen = new Set<string>();
  let stopped = false;

  function look(): void {
    const mac = thisDevice(link.get().devices);
    if (mac === undefined) return;
    for (const channel of reading.snapshot().reading.channels.values()) {
      for (const [key, { control, answer }] of channel.panels) {
        const { body, sender } = control;
        if (seen.has(key) || sender !== mac || body.is !== "control" || body.panel !== "issue")
          continue;
        // A refusal too, and a request a restart cut: the issue may exist.
        if (answer.is !== "file" && answer.is !== "refused" && answer.is !== "cut") continue;
        seen.add(key);
        for (const place of opened)
          if (place.bot === control.to && place.channel === control.panelChannel)
            github.refreshed(place);
      }
    }
  }
  const off = joined(reading, link)(look);
  look();

  return {
    open(place, repository, code) {
      void gate.target().then((target) => {
        if (stopped) return;
        if (target.is !== "channel") return github.say(place, target.sentence);
        // A place asked again keeps its one entry.
        if (!opened.some((one) => samePlace(one, place))) opened.push(place);
        const { channel, thread, bot, repository: folder } = place;
        const kept = (name: string | undefined): name is string =>
          name !== undefined && name.length <= MOST_NAME;
        const content = {
          kind: "issue" as const,
          channel: target.channel,
          bot,
          about: {
            channel,
            ...(thread !== undefined && { thread }),
            ...(folder !== undefined && { repository: folder }),
          },
          ...(kept(repository) && { repository }),
          ...(kept(code) && { host: code }),
        };
        // A window the system could not make leaves nothing to say.
        host.openWindow({ content }).catch(() => {});
      });
    },
    stop() {
      stopped = true;
      off();
    },
  };
}
