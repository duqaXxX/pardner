/**
 * The centre column's views of a channel (design 6.2): `Messages`, the conversation, and its repository under the name of the code
 * host. Which one is up is the window's, never saved.
 */
import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { flagsGithub, repositoryBot } from "../panels/column/side.ts";
import { hostBeforeAnswer } from "../panels/github/list.ts";
import type { GithubModel } from "../panels/github/model.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { unheard } from "../shared/store.ts";
import "./centre.css";

/**
 * The repository view of the channel on screen: the bot it asks, none where the channel has no view, and whether it is up. It is
 * left with the channel and for an overview, with the view itself, and by `leave`, for whoever brings the conversation up.
 */
export function useCentre(reading: ReadingStore, shown: Hex | undefined, onOverview: boolean) {
  const bot = useReadingValue(reading, (state) =>
    shown === undefined || onOverview ? undefined : repositoryBot(state, shown),
  );
  // Whether that bot's folder has a code host, for the view's name until the lists give it.
  const hosted = useReadingValue(
    reading,
    (state) => shown !== undefined && bot !== undefined && flagsGithub(state, shown, bot),
  );
  const [asked, setAsked] = useState<Hex>();
  const leave = useCallback(() => setAsked(undefined), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when the column's subject changes
  useLayoutEffect(leave, [shown, onOverview]);
  // A view that went never comes back by itself over a half-typed message.
  if (asked !== undefined && bot === undefined) leave();
  return {
    bot,
    hosted,
    open: bot !== undefined && asked === shown,
    show: (repository: boolean) => setAsked(repository ? shown : undefined),
    leave,
  };
}

/** The two views' buttons, over the column. */
export function CentreTabs({
  model,
  channel,
  bot,
  hosted,
  open,
  onShow,
}: {
  model: GithubModel;
  channel: Hex;
  bot: Hex;
  hosted: boolean;
  open: boolean;
  onShow(repository: boolean): void;
}) {
  // The host's name comes with the lists, which the view and the `Repositories` page ask for. These buttons listen to them only while the
  // view is up: a listener of them holds their retries up.
  const name = useSyncExternalStore(open ? model.all.of(channel).subscribe : unheard, () => {
    const host = model.hostName({ channel, bot });
    // A repository no module knows has its commits alone, whatever else the bot's folder holds.
    return (host === undefined ? hostBeforeAnswer(hosted) : host) ?? "Git";
  });
  return (
    <nav className="pd-centre-tabs" aria-label="Channel views">
      <button type="button" aria-pressed={!open} onClick={() => onShow(false)}>
        Messages
      </button>
      <button type="button" data-tab="repository" aria-pressed={open} onClick={() => onShow(true)}>
        {name}
      </button>
    </nav>
  );
}
