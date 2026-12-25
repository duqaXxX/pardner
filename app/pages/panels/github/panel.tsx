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
import { OpenOut } from "../../shared/icons.tsx";
import { LinkQuestion, useAskToOpen } from "../../shared/markdown/link-question.tsx";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReadingValue } from "../../shared/reading/use-reading.ts";
import type { RepositoryPicks } from "../../shell/state.ts";
import { usePanelBot } from "../column/bot.ts";
import type { PanelAt } from "../column/column.tsx";
import { PanelFacts } from "../column/facts.tsx";
import { PanelHead, RefreshButton } from "../column/head.tsx";
import { headerName, NO_BOT_HERE, NOTHING_READ } from "../column/words.ts";
import { type PanelPlace, panelStatus, stateAt } from "../exchange/exchange.ts";
import { Alert, type GithubOpeners, Listed } from "./content.tsx";
import { repositoryMenu, repositoryPage, sourceFolder } from "./list.ts";
import { type GithubModel, keptAt, openedPlace } from "./model.ts";
import { Address } from "./rows.tsx";
import { UPDATE_THE_BOT } from "./words.ts";
import "./github.css";

export type GithubPanelProps = GithubOpeners & {
  at: PanelAt;
  model: GithubModel;
  reading: ReadingStore;
  composers: Composers;
  stores: Stores;
  /** Pops the menu of the folder's repositories. */
  host: Pick<HostApi, "popMenu" | "openLink">;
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
      <OpenOut size={13} stroke={1.5} />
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
  const { bot, botName, bound } = usePanelBot(reading, channel, thread);
  const pick = useSyncExternalStore(picks.subscribe, () =>
    bot === undefined ? undefined : picks.of(channel, bot),
  );
  // A bot of before the cards lists no `github-item`; one whose profile is not read yet may.
  const itemsServed = useReadingValue(reading, (state) => {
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
  const state = stateAt(snapshot, place);
  const { value, served, refused, sentence } = state;

  // The panel appears: it asks again, over the lists it holds too. A request that still waits is not replaced.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the panel appears
  useLayoutEffect(() => model.follow(place, thread, { reload: true }), []);
  // The channel, the bot or the picked repository changes, another thread opens, or the bot's profile says what it serves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is its parts, which are listed
  useLayoutEffect(() => model.follow(place, thread), [model, channel, thread, bot, pick, served]);

  // A bot's refusal is not the status: it is the alert in place of the lists, which an old bot's line does not take away.
  const said = panelStatus(state, botName ?? "", UPDATE_THE_BOT);
  const status = said?.refused ? undefined : said?.words;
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
    <LinkQuestion host={host}>
      <PanelHead
        selector={at.selector}
        onClose={at.onClose}
        actions={<RefreshButton disabled={place === undefined} onRefresh={model.refresh} />}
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
