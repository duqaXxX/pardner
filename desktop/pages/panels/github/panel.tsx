/**
 * The GitHub panel: the repository's header, the bot's lists of pull requests,
 * issues and commits, and the panel's composer at its foot, whose draft a row's box ticks into. What the panel keeps while it is not drawn
 * is `model.ts`'s. Titles, names and a bot's sentences are another device's text; a link asks before it opens.
 */
import { useLayoutEffect, useSyncExternalStore } from "react";
import type { HostApi } from "../../../host-interface.ts";
import type { Composers } from "../../composer/view/composers.ts";
import type { Stores } from "../../composer/view/hooks.ts";
import { PanelComposer, useTicks } from "../../composer/view/panel-composer.tsx";
import { Button } from "../../shared/components/button.tsx";
import { LinkQuestion, useAskToOpen } from "../../shared/markdown/link-question.tsx";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { RepositoryPicks } from "../../shell/state.ts";
import type { PanelAt } from "../column/column.tsx";
import { PanelHead } from "../column/head.tsx";
import { panelBot } from "../column/side.ts";
import {
  isWaiting,
  type PanelPlace,
  type PanelState,
  samePlace,
  waitingWords,
} from "../exchange/exchange.ts";
import { PanelFacts, useHeard } from "../files/panel.tsx";
import { headerName, NOTHING_READ } from "../files/words.ts";
import { Alert, type GithubOpeners, Listed } from "./content.tsx";
import { type GithubList, repositoryMenu, repositoryPage, sourceFolder } from "./list.ts";
import { type GithubModel, keptAt, openedPlace } from "./model.ts";
import { Address } from "./rows.tsx";
import { NO_BOT_HERE, UPDATE_THE_BOT } from "./words.ts";
import "./github.css";

/** The state before anything is asked, which another place's state reads as. */
const UNREAD: PanelState<GithubList> = { step: "idle", refused: false };

export type GithubPanelProps = GithubOpeners & {
  at: PanelAt;
  model: GithubModel;
  reading: ReadingStore;
  composers: Composers;
  stores: Stores;
  /** Pops the menu of the folder's repositories. */
  host: Pick<HostApi, "popMenu">;
  /** The repository picked for a channel and a bot, in a folder that holds its repositories in subfolders. */
  picks: RepositoryPicks;
  /** Opens the New issue window for `place`, whose repository its hint names. With none, the button is disabled. */
  newIssue?(place: PanelPlace, repository: string | undefined): void;
};

/** The way to the repository's page where its name is taken by the menu: it asks before it opens, as a link does. */
function PageButton({ url }: { url: string }) {
  const ask = useAskToOpen();
  return (
    <Button kind="icon" aria-label="Open on GitHub" title="Open on GitHub" onClick={() => ask(url)}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <path
          d="M9.5 2.5h4v4M13.5 2.5 7.75 8.25M12 9.75v2.75a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.75"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Button>
  );
}

/** The ticks of the list held, which its boxes read and write, and the tabs over it. */
function Held({
  model,
  composers,
  stores,
  target,
  ...listed
}: Omit<Parameters<typeof Listed>[0], "ticks" | "onTab" | "onFilter"> &
  Pick<GithubPanelProps, "model" | "composers" | "stores"> & { target: string | undefined }) {
  const ticks = useTicks({
    composers,
    stores,
    channel: listed.place.channel,
    bot: listed.place.bot,
    target,
    folder: sourceFolder(listed.list),
  });
  return <Listed {...listed} ticks={ticks} onTab={model.setTab} onFilter={model.setFilter} />;
}

/** The GitHub panel of the column: its header, the three lists of the bot's folder, and the composer its ticks go into. */
export function GithubPanel({
  at,
  openCommit,
  openItem,
  model,
  reading,
  composers,
  stores,
  host,
  picks,
  newIssue,
}: GithubPanelProps) {
  const { channel, thread } = at;
  const bot = useHeard(reading, (state) => panelBot(state, channel, thread));
  const pick = useSyncExternalStore(picks.subscribe, () =>
    bot === undefined ? undefined : picks.of(channel, bot),
  );
  const botName = useHeard(reading, (state) =>
    bot === undefined ? undefined : shownInProse(senderName(bot, state)),
  );
  const bound = useHeard(reading, (state) =>
    bot === undefined ? undefined : state.channels.get(channel)?.bound.get(bot)?.bind.folder,
  );
  // A bot of before the cards lists no `github-item`; one whose profile is not read yet may.
  const itemsServed = useHeard(reading, (state) => {
    const profile = bot === undefined ? undefined : state.profiles.get(bot);
    return profile === undefined || profile.panels?.includes("github-item") === true;
  });
  // What the lists are asked for. The repository they turn out to be of is the answer's, and never changes this.
  const place: PanelPlace | undefined =
    bot === undefined
      ? undefined
      : { channel, bot, ...(pick !== undefined && { repository: pick }) };
  const snapshot = useSyncExternalStore(model.list.subscribe, model.list.snapshot);
  // Of this place and thread from the first draw: the composer under the lists addresses its draft before the effect below runs.
  const kept = keptAt(useSyncExternalStore(model.subscribe, model.get), place, thread);
  // Until the effect below has followed the place, what is held may be of another one.
  const state = samePlace(snapshot.place, place) ? snapshot : UNREAD;
  const { value, served, refused, sentence } = state;

  // The panel appears: it asks again, over the lists it holds too. A request that still waits is not replaced.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the panel appears
  useLayoutEffect(() => model.follow(place, thread, { reload: true }), []);
  // The channel, the bot or the picked repository changes, another thread opens, or the bot's profile says what it serves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is its parts, which are listed
  useLayoutEffect(() => model.follow(place, thread), [model, channel, thread, bot, pick, served]);

  const status =
    served === false && state.place
      ? UPDATE_THE_BOT
      : isWaiting(state)
        ? waitingWords(botName ?? "")
        : refused
          ? undefined
          : sentence;
  const page = repositoryPage(value?.repository);
  // Not from the answer of this place alone: a pick whose lists wait or never come must leave the way to another.
  const listing = place && model.repositories(place);
  const menu =
    listing &&
    repositoryMenu({ ...listing, selected: value?.selected ?? pick ?? listing.selected });
  const choose =
    listing && menu && bot !== undefined
      ? (below: { x: number; y: number }) =>
          void host
            .popMenu({ items: menu, at: below })
            .then((id) => {
              const name = id === null ? undefined : listing.repositories[Number(id)];
              // The entry already checked is a choice too: with no pick kept, or a stale one, it pins what is shown.
              if (name !== undefined && name !== picks.of(channel, bot))
                picks.pick(channel, bot, name);
            })
            // A menu the system could not show chooses nothing.
            .catch(() => {})
      : undefined;
  return (
    <LinkQuestion>
      <PanelHead
        selector={at.selector}
        onClose={at.onClose}
        actions={
          <Button
            kind="icon"
            aria-label="Refresh"
            title="Refresh"
            disabled={place === undefined}
            onClick={model.refresh}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path
                d="M13 8a5 5 0 1 1-1.8-3.8M11.5 1.5v3h-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
          </Button>
        }
      >
        <PanelFacts
          name={headerName(value?.repository ?? value?.selected, bound)}
          onName={choose}
          fact={bot === undefined ? NO_BOT_HERE : undefined}
          branch={value?.defaultBranch}
          {...(page !== undefined &&
            (choose
              ? { beside: <PageButton url={page} /> }
              : { wrapName: (name) => <Address url={page}>{name}</Address> }))}
          readAt={value?.readAt}
        />
      </PanelHead>
      <div className="pd-panel-body pd-github">
        {refused && sentence !== undefined ? (
          <Alert words={sentence} bot={botName ?? ""} />
        ) : value && place ? (
          <Held
            list={value}
            place={openedPlace(place, value)}
            tab={kept.tab}
            filter={kept.filter}
            status={status}
            bot={botName ?? ""}
            model={model}
            composers={composers}
            stores={stores}
            target={kept.target}
            itemsServed={itemsServed}
            {...(openCommit && { openCommit })}
            {...(openItem && { openItem })}
            onNewIssue={
              newIssue && served === true
                ? () => newIssue(openedPlace(place, value), value.repository)
                : undefined
            }
          />
        ) : (
          <p className="pd-files-note">{status ?? NOTHING_READ}</p>
        )}
      </div>
      {bot !== undefined && (
        <PanelComposer
          composers={composers}
          stores={stores}
          channel={channel}
          bot={bot}
          target={kept.target}
          folder={value && sourceFolder(value)}
          onTarget={model.pick}
        />
      )}
    </LinkQuestion>
  );
}
