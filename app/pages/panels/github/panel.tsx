/**
 * The channel's repository view, in the centre column beside the conversation (design 6.2): the repository's header and the bot's lists
 * of change requests, issues and commits, in the host's words. A row's box ticks into the open thread's composer, or into a new
 * thread's at the view's foot. What the view keeps while it is not drawn is `model.ts`'s. Titles, names and a bot's sentences are
 * another device's text; a link asks before it opens.
 */
import { useLayoutEffect, useSyncExternalStore } from "react";
import type { HostApi } from "../../../host-interface.ts";
import type { Composers } from "../../composer/view/composers.ts";
import type { Stores } from "../../composer/view/hooks.ts";
import { PanelComposer, useViewFoot } from "../../composer/view/panel-composer.tsx";
import { Button } from "../../shared/components/button.tsx";
import { OpenOut } from "../../shared/icons.tsx";
import { LinkQuestion, useAskToOpen } from "../../shared/markdown/link-question.tsx";
import type { Hex } from "../../shared/reading/ids.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReadingValue } from "../../shared/reading/use-reading.ts";
import { useReadingSame } from "../../shared/use-reading-same.ts";
import type { RepositoryPicks } from "../../shell/state.ts";
import { usePanelBot, useRepositoryBot } from "../column/bot.ts";
import { PanelFacts } from "../column/facts.tsx";
import { PanelHead, RefreshButton } from "../column/head.tsx";
import { opensItems } from "../column/side.ts";
import { headerName, NO_BOT_HERE, NOTHING_READ } from "../column/words.ts";
import { type PanelPlace, panelStatus, stateAt } from "../exchange/exchange.ts";
import { Alert, type GithubOpeners, Listed, useRowTicks } from "./content.tsx";
import {
  hostOf,
  type ListRepository,
  repositoryMenu,
  repositoryPage,
  sourceFolder,
  webRepository,
} from "./list.ts";
import { type GithubModel, keptAt, listPlace, openedPlace } from "./model.ts";
import { type Owners, threadOwners } from "./owners.ts";
import { Address } from "./rows.tsx";
import { UPDATE_THE_BOT } from "./words.ts";
import "./github.css";

export type GithubPanelProps = GithubOpeners & {
  channel: Hex;
  /** The open thread of the channel; none with no thread open. */
  thread: string | undefined;
  /** The Files panel is in the right column, with its own composer. */
  filesShown?: boolean;
  model: GithubModel;
  reading: ReadingStore;
  composers: Composers;
  stores: Stores;
  /** Pops the menu of the folder's repositories. */
  host: Pick<HostApi, "popMenu" | "openLink">;
  /** The repository picked for a channel and a bot, in a folder that holds its repositories in subfolders. */
  picks: RepositoryPicks;
  /**
   * Opens the New issue window for `place`; `repository`, one on GitHub, and `code`, the code host's name, are what its hint names.
   * With no way to open it, the button is disabled.
   */
  newIssue?(place: PanelPlace, repository: string | undefined, code: string | undefined): void;
  /** Told of a tick that went into the open thread's composer, which the right column draws: the column may be on something else. */
  onThreadTick?(): void;
  /** Opens a thread of the channel; with none, the rows carry no thread labels. */
  onOpenThread?(thread: string): void;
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

/** The threads of `channels` by what they worked on in the list's repository: the same value until a label changes. */
export const useOwners = (
  reading: ReadingStore,
  channels: readonly Hex[],
  list: ListRepository,
): Owners =>
  useReadingSame(reading, (state) =>
    threadOwners(
      channels.map((channel) => state.channels.get(channel)),
      list,
    ),
  );

/** The ticks of the list held, which its boxes read and write, the labels of its threads, and the tabs over it. */
function Held({
  reading,
  model,
  composers,
  stores,
  thread,
  off,
  onTicked,
  ...listed
}: Omit<Parameters<typeof Listed>[0], "ticks" | "onTab" | "onFilter" | "owners"> &
  Pick<GithubPanelProps, "reading" | "model" | "composers" | "stores" | "thread"> & {
    off: boolean;
    onTicked: (() => void) | undefined;
  }) {
  const ticks = useRowTicks(
    {
      composers,
      stores,
      channel: listed.place.channel,
      bot: listed.place.bot,
      thread,
      folder: sourceFolder(listed.list),
    },
    off,
    onTicked,
  );
  const owners = useOwners(reading, [listed.place.channel], listed.list);
  return (
    <Listed
      {...listed}
      owners={owners}
      ticks={ticks}
      onTab={model.setTab}
      onFilter={model.setFilter}
    />
  );
}

/** The repository view of a channel: its header, the lists of the bot's folder, and a new thread's composer when its ticks go there. */
export function GithubPanel({
  channel,
  thread,
  filesShown = false,
  openCommit,
  openItem,
  model,
  reading,
  composers,
  stores,
  host,
  picks,
  newIssue,
  onThreadTick,
  onOpenThread,
}: GithubPanelProps) {
  const { bot, botName, bound } = useRepositoryBot(reading, channel);
  const { bot: filesBot } = usePanelBot(reading, channel, thread);
  const foot = useViewFoot(
    { composers, stores, channel, bot, thread },
    filesShown ? filesBot : undefined,
  );
  const pick = useSyncExternalStore(picks.subscribe, () =>
    bot === undefined ? undefined : picks.of(channel, bot),
  );
  const itemsServed = useReadingValue(
    reading,
    (state) => bot === undefined || opensItems(state, bot),
  );
  // What the lists are asked for. The repository they turn out to be of is the answer's, and never changes this.
  const place: PanelPlace | undefined =
    bot === undefined ? undefined : listPlace(channel, bot, pick);
  const lists = model.all.of(channel);
  const snapshot = useSyncExternalStore(lists.subscribe, lists.snapshot);
  const kept = keptAt(useSyncExternalStore(model.subscribe, model.get), place);
  // Until the effect below has followed the place, what is held may be of another one.
  const state = stateAt(snapshot, place);
  const { value, served, refused, sentence, cut } = state;

  // The view appears: it asks again, over the lists it holds too. A request that still waits is not replaced.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the view appears
  useLayoutEffect(() => model.follow(place, { reload: true }), []);
  // The channel, the bot or the picked repository changes, the bot's profile says what it serves, or a restart cut the request.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is its parts, which are listed
  useLayoutEffect(() => model.follow(place), [model, channel, bot, pick, served, cut]);

  // A bot's refusal is not the status: it is the alert in place of the lists, which an old bot's line does not take away.
  const said = panelStatus(state, botName ?? "", UPDATE_THE_BOT);
  const status = said?.refused ? undefined : said?.words;
  const page = value && repositoryPage(webRepository(value));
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
            reading={reading}
            onThread={onOpenThread}
            model={model}
            composers={composers}
            stores={stores}
            thread={thread}
            off={foot === "files"}
            onTicked={foot === "thread" ? onThreadTick : undefined}
            itemsServed={itemsServed}
            {...(openCommit && { openCommit })}
            {...(openItem && { openItem })}
            onNewIssue={
              newIssue && served === true
                ? () =>
                    newIssue(openedPlace(place, value), webRepository(value), hostOf(value)?.name)
                : undefined
            }
          />
        ) : (
          <p className="pd-files-note">{status ?? NOTHING_READ}</p>
        )}
      </div>
      {bot !== undefined && foot === "new" && (
        <PanelComposer
          composers={composers}
          stores={stores}
          channel={channel}
          bot={bot}
          thread={thread}
        />
      )}
    </LinkQuestion>
  );
}
