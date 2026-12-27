/**
 * What the main window holds for one pairing, and that pairing's life. `app.tsx` calls each hook where its effects stand among the
 * window's, which keeps their order.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { createBotCards } from "../bot-card/model.ts";
import type { Agents } from "../panels/agent/view.tsx";
import { flagsGithub } from "../panels/column/side.ts";
import { mainExchange } from "../panels/exchange/exchange.ts";
import { createFilesModel } from "../panels/files/model.ts";
import { createGithubModel } from "../panels/github/model.ts";
import { issueOpener } from "../panels/issue/opener.ts";
import { createViewer } from "../panels/viewer/model.ts";
import { webDecoder } from "../settings/picture-web.ts";
import { createDeletions } from "../shared/deletion/deletions.ts";
import type { History } from "../shared/reading/history.ts";
import type { Wiring } from "../thread/wiring.tsx";
import { createUpdates } from "../updates/model.ts";
import { appVersionWord } from "../updates/view.ts";
import { createUsageRefresh } from "../usage/model.ts";
import type { createOpenSent } from "./open-sent.ts";
import type { LinkState, Shell } from "./state.ts";

/** A page of the window that takes the conversation's place: the sessions board, or `Repositories`. */
export type Overview = "sessions" | "repositories";

/** Whether this Mac is paired, the overview up, and the deletion model and panels' parts of the pairing; it runs no effect. */
export function usePairingScope(shell: Shell, link: LinkState) {
  const { host, pages, reading } = shell;
  // The one deletion model of a pairing: a question or a failure of one is never shown in the next.
  const newDeletions = () => createDeletions({ host, loadThread: (pages as History).loadThread });
  const [deletions, setDeletions] = useState(newDeletions);
  // The panels' requests and the file viewer of a pairing: what they hold goes with it.
  const newPanels = () => {
    const exchange = mainExchange({ host, reading, link: shell.link });
    const github = createGithubModel(exchange, ({ channel, bot }) =>
      flagsGithub(reading.snapshot().reading, channel, bot),
    );
    // The bots' versions, asked through the same exchange; what is read is told to the main process, for Settings and the notification.
    const updates = createUpdates({
      exchange,
      reading,
      link: shell.link,
      publish: (state) => void host.tellVersions(state).catch(() => {}),
    });
    // This Mac's edits of the bots' cards, sent through the same exchange.
    const botCards = createBotCards({
      exchange,
      reading,
      link: shell.link,
      host,
      // A bot's picture is a PNG this app made: the window asks no conversion, which runs a decoder on a peer's bytes.
      tools: webDecoder,
    });
    return {
      exchange,
      updates,
      botCards,
      // What the usage boxes ask their bots, and what the bots answered: it goes with the pairing.
      usageRefresh: createUsageRefresh({ exchange, reading, link: shell.link }),
      viewer: createViewer(exchange),
      files: createFilesModel(exchange),
      github,
      issue: issueOpener({ host, reading, link: shell.link, gate: exchange.gate, github }),
      // What a thread's panel shows an agent with: one object, since a shown agent's exchange is made anew when it changes.
      agents: { host, link: shell.link, gate: exchange.gate, marks: shell.marks } satisfies Agents,
    };
  };
  const [panels, setPanels] = useState(newPanels);
  // A link whose process starts again says `starting`: a paired window stays as it is, with its light amber (plan 9).
  const [paired, setPaired] = useState(false);
  const [overview, setOverview] = useState<Overview>();
  if (link.phase.is !== "starting" && paired !== (link.phase.is === "paired")) {
    setPaired(!paired);
    if (paired) {
      setDeletions(newDeletions());
      setPanels(newPanels());
      setOverview(undefined);
    }
  }
  return { deletions, panels, paired, overview, setOverview };
}

/** The panels' parts of one pairing. */
export type Panels = ReturnType<typeof usePairingScope>["panels"];

/** What the panels do while their pairing lasts, and their stop with it; answers the bots' versions and the app's word. */
export function usePanelsLife(host: Shell["host"], panels: Panels, paired: boolean) {
  const { viewer } = panels;
  const versions = useSyncExternalStore(panels.updates.subscribe, panels.updates.get);
  const appWord = appVersionWord(versions);
  // The app's own version, read once a Mac is paired: nothing is read of the Mac before then.
  useEffect(() => {
    if (!paired) return;
    void host
      .appInfo()
      .then(({ version, build }) => panels.updates.setApp(version, build))
      .catch(() => {});
  }, [paired, host, panels]);
  // An Update pressed in Settings is asked here, where the Panels channel is.
  useEffect(
    () => host.onVersionsAsk(({ bot, restart }) => panels.updates.update(bot, restart)),
    [host, panels.updates],
  );
  useEffect(
    () => () => {
      viewer.stop();
      panels.updates.stop();
      panels.botCards.stop();
      panels.usageRefresh.stop();
      panels.exchange.stop();
      panels.issue.stop();
    },
    [panels, viewer],
  );
  return { versions, appWord };
}

/** Drops what a pairing that ended left in the window: its images, cards, drafts, the thread a mention waited for and the panel. */
export function usePairingEnd({
  files,
  answers,
  composers,
  openSent,
  thread,
  paired,
}: Pick<Wiring, "files" | "answers" | "composers"> & {
  openSent: ReturnType<typeof createOpenSent>;
  thread: Shell["thread"];
  paired: boolean;
}): void {
  // The fetched images of one pairing: they go with it, once its views are gone. So do the cards' entries.
  useEffect(() => {
    // Every end of a pairing takes the frame away (`unpaired`, `removed`, a fault); a link that restarts does not.
    if (paired) return;
    files.drop();
    answers.drop();
    composers.drop();
    openSent.cancel();
    // A panel is of a channel of the pairing that ended.
    thread.show(undefined);
  }, [files, answers, composers, openSent, thread, paired]);
}
