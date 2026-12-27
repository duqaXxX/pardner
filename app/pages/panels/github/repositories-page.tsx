/**
 * The `Repositories` page (code host design 6.3), in the centre column in the conversation's place: the change requests and the issues
 * of every channel's repository, grouped by repository, with the sidebar's entry and the header's `Refresh`. Its rows, ticks, labels
 * and cards are the channel view's (`content.tsx`, `panel.tsx`); what it asks and keeps is `repositories.ts`'s.
 */
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { shown } from "../../../../src/notification/marks.ts";
import type { HostApi } from "../../../host-interface.ts";
import { panelTarget } from "../../composer/model/targets.ts";
import { windowTitle } from "../../composer/model/window.ts";
import type { Composers } from "../../composer/view/composers.ts";
import { type Stores, useWorld } from "../../composer/view/hooks.ts";
import { PanelComposer, useHeldDrafts, useViewFoot } from "../../composer/view/panel-composer.tsx";
import { OverviewHeader } from "../../shared/components/overview-header.tsx";
import { GitPanel } from "../../shared/icons.tsx";
import { LinkQuestion } from "../../shared/markdown/link-question.tsx";
import { type BotsPresence, isAway } from "../../shared/presence.ts";
import { boundFolder } from "../../shared/reading/channel.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { botNameOf, channelName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { joined } from "../../shared/store.ts";
import { useHeld } from "../../shared/use-held.ts";
import { useReadingSame } from "../../shared/use-reading-same.ts";
import type { RepositoryPicks } from "../../shell/state.ts";
import { SidebarEntry } from "../../sidebar/entry.tsx";
import { usePanelBot } from "../column/bot.ts";
import { Age } from "../column/facts.tsx";
import { RefreshButton } from "../column/head.tsx";
import { flagsGithub, opensItems, repositoryBot } from "../column/side.ts";
import { headerName } from "../column/words.ts";
import { type PanelPlace, panelServed, stateAt } from "../exchange/exchange.ts";
import { Alert, IssueFilters, offeredBy, TabRows, useRowTicks } from "./content.tsx";
import {
  type GithubList,
  hostOf,
  type IssueFilter,
  issueCount,
  issueFilters,
  offeredOr,
  sourceFolder,
} from "./list.ts";
import { type GithubModel, listPlace, openedPlace } from "./model.ts";
import { useOwners } from "./panel.tsx";
import {
  type AllKept,
  changesTab,
  groupStatus,
  type Listing,
  type RepositoryGroup,
  repositoryGroups,
} from "./repositories.ts";
import { Tabs } from "./tabs.tsx";
import { ALL_UNHOSTED, HINT, HINT_FILES_OPEN, NO_CLOSED_HERE, NO_REPOSITORY } from "./words.ts";
import "./github.css";
import "./repositories.css";

/** The sidebar's entry that shows the page. */
export function RepositoriesEntry({ chosen, onOpen }: { chosen: boolean; onOpen(): void }) {
  return (
    <SidebarEntry
      nav="repositories:"
      name="Repositories"
      Glyph={GitPanel}
      chosen={chosen}
      onOpen={onOpen}
    />
  );
}

/** The page's header, in the place of a channel's. */
export function RepositoriesHeader({ model }: { model: GithubModel }) {
  return (
    <OverviewHeader className="pd-all-header" name="Repositories">
      <RefreshButton disabled={false} onRefresh={model.all.refresh} />
    </OverviewHeader>
  );
}

export interface RepositoriesPageProps {
  /** Every channel, in the sidebar's order. */
  channels: readonly Hex[];
  model: GithubModel;
  reading: ReadingStore;
  composers: Composers;
  stores: Stores;
  host: Pick<HostApi, "openLink">;
  picks: RepositoryPicks;
  presence: BotsPresence;
  /** The channel the right column is on, and the thread open there. */
  column: Hex | undefined;
  thread: string | undefined;
  /** The Files panel is in the right column, with its own composer. */
  filesShown: boolean;
  /** Told of a tick that went into the open thread's composer. */
  onThreadTick(): void;
  onOpenThread(channel: Hex, thread: string): void;
}

/** A channel with a repository view, as that view names its bot. */
interface Member {
  readonly channel: Hex;
  readonly bot: Hex;
  /** `#name` of the channel, and the bot's name and folder, for the group's heading and its words. */
  readonly name: string;
  /** What the channel's composer is called, over its new thread's composer on the page. */
  readonly writes: string;
  readonly botName: string;
  readonly bound: string | undefined;
  /** The bot's repository has a code host: it is asked for lists. */
  readonly hosted: boolean;
  readonly itemsServed: boolean;
  /** Whether the bot's profile lists the panel: its change is a moment to ask. */
  readonly served: boolean | undefined;
}

type Listed = Member & Listing & { readonly place: PanelPlace; readonly pick: string | undefined };

type Shared = Omit<RepositoriesPageProps, "channels" | "model" | "host" | "picks"> & {
  model: GithubModel;
};

/** The channels' views and what each one's request came to, the page asking as it appears and as a place joins it. */
function useListings({ channels, model, reading, picks }: RepositoriesPageProps): {
  members: readonly Member[];
  listings: readonly Listed[];
} {
  const members = useReadingSame(reading, (state) =>
    channels.flatMap((channel): Member[] => {
      const bot = repositoryBot(state, channel);
      if (bot === undefined) return [];
      return [
        {
          channel,
          bot,
          name: shown(channelName(channel, state)),
          writes: shown(windowTitle({ channel }, state)),
          botName: botNameOf(state, bot),
          bound: boundFolder(state.channels.get(channel), bot),
          hosted: flagsGithub(state, channel, bot),
          itemsServed: opensItems(state, bot),
          served: panelServed(state.profiles, bot, "github"),
        },
      ];
    }),
  );
  const picked = useSyncExternalStore(picks.subscribe, () =>
    JSON.stringify(members.map(({ channel, bot }) => picks.of(channel, bot) ?? null)),
  );
  const { asked, key } = useMemo(() => {
    const chosen = JSON.parse(picked) as (string | null)[];
    const asked = members.flatMap((member, at) => {
      const pick = chosen[at] ?? undefined;
      return member.hosted
        ? [{ ...member, pick, place: listPlace(member.channel, member.bot, pick) }]
        : [];
    });
    const key = JSON.stringify(asked.map(({ place, served }) => [place, served]));
    return { asked, key };
  }, [members, picked]);
  const places = asked.map(({ place }) => place);
  // The page appears: each bot is asked again, over the lists it holds too. A request that still waits is not replaced.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the page appears
  useLayoutEffect(() => model.all.appear(places), []);
  // A channel, its bot or its picked repository changes, or a bot's profile says what it serves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `places` is what `key` holds
  useLayoutEffect(() => model.all.follow(places), [model, key]);
  const panels = asked.map(({ channel }) => model.all.of(channel));
  // biome-ignore lint/correctness/useExhaustiveDependencies: the panels are those of `key`'s channels
  const subscribe = useMemo(() => joined(...panels), [model, key]);
  const last = useRef<ReturnType<(typeof panels)[number]["snapshot"]>[]>([]);
  const states = useSyncExternalStore(subscribe, () => {
    const next = panels.map((panel) => panel.snapshot());
    if (next.length !== last.current.length || next.some((one, at) => one !== last.current[at]))
      last.current = next;
    return last.current;
  });
  // Until the effect above has followed a place, what is held of its channel may be of another one.
  const listings = asked.map((one, at) => ({
    ...one,
    state: stateAt(states[at] ?? { step: "idle", refused: false }, one.place),
  }));
  return { members, listings };
}

type GroupProps = Shared & {
  group: RepositoryGroup<Listed>;
  tab: AllKept["tab"];
  filter: IssueFilter;
};

/**
 * Where the ticks of `member` go (`useViewFoot`): the column's open thread and its Files panel count for the column's own channel
 * alone.
 */
function useMemberFoot(
  { channel, bot }: Member,
  { reading, composers, stores, column, thread, filesShown }: Shared,
) {
  const own = channel === column ? thread : undefined;
  const { bot: filesBot } = usePanelBot(reading, channel, own);
  const foot = useViewFoot(
    { composers, stores, channel, bot, thread: own },
    filesShown && channel === column ? filesBot : undefined,
  );
  return { own, foot };
}

/**
 * The new thread's composer of one channel of a group, under the group from the moment its draft holds something (a tick, or what the
 * channel's view left there), with the channel it writes to. None while the Files panel draws it.
 */
function GroupComposer({ member, holds, ...shared }: Shared & { member: Member; holds: boolean }) {
  const { composers, stores } = shared;
  const { foot } = useMemberFoot(member, shared);
  // Once drawn it stays: a field whose text is deleted must not go from under the caret.
  const [drawn, setDrawn] = useState(false);
  if (holds && !drawn) setDrawn(true);
  if (!drawn || foot === "files") return null;
  return (
    <>
      <p className="pd-github-hint pd-all-to">
        <bdi>{member.writes}</bdi>
      </p>
      <PanelComposer
        composers={composers}
        stores={stores}
        channel={member.channel}
        bot={member.bot}
        thread={undefined}
      />
    </>
  );
}

/** One repository: its heading, the rows of the tab, and the composers of its channels' new threads. */
function Group({ group, tab, filter, ...shared }: GroupProps) {
  const { model, reading, composers, stores, presence, column, thread } = shared;
  const { members, source } = group;
  const world = useWorld(stores);
  const holding = useHeldDrafts(
    composers,
    members.map(({ channel, bot, state }) => ({
      channel,
      bot,
      folder: state.value && sourceFolder(state.value),
    })),
  );
  // The open thread's own channel and bot take the ticks; else the first channel of the sidebar whose draft ticks rows of its list, so
  // that they show ticked, else the first whose draft holds something, else the first whose bot did not refuse: what was written stays
  // where it is as answers and bots come and go.
  const member =
    members.find(
      (one) =>
        one.channel === column &&
        panelTarget(world.reading, world.devices, one.channel, one.bot, thread) !== undefined,
    ) ??
    members.find((_, at) => holding[at] === "rows") ??
    members.find((_, at) => holding[at] !== undefined) ??
    members.find((one) => !one.state.refused) ??
    members[0];
  const { own, foot } = useMemberFoot(member, shared);
  const ticks = useRowTicks(
    {
      composers,
      stores,
      channel: member.channel,
      bot: member.bot,
      thread: own,
      folder: member.state.value && sourceFolder(member.state.value),
    },
    foot === "files",
    foot === "thread" ? shared.onThreadTick : undefined,
  );
  const { state, botName } = source;
  const { value, refused, sentence } = state;
  const owners = useOwners(
    reading,
    members.map((one) => one.channel),
    value ?? {},
  );
  const status = groupStatus(state, botName, isAway(source.bot, presence));
  const name = headerName(value?.repository ?? value?.selected ?? source.pick, source.bound);
  return (
    <section className="pd-all-group" data-list={tab}>
      <div className="pd-all-head">
        <h2>
          {name !== undefined && <bdi>{shown(name)}</bdi>}
          {members.map((one) => (
            <span key={one.channel}>
              {" · "}
              <bdi>{one.name}</bdi>
            </span>
          ))}
        </h2>
        {value && <Age readAt={value.readAt} />}
      </div>
      {refused && sentence !== undefined ? (
        <Alert words={sentence} bot={botName} />
      ) : value && tab === "issues" && !issueFilters(value).includes(filter) ? (
        <p className="pd-github-status">{status ?? NO_CLOSED_HERE}</p>
      ) : value ? (
        <TabRows
          list={value}
          place={openedPlace(source.place, value)}
          tab={tab}
          filter={filter}
          status={status}
          bot={botName}
          ticks={ticks}
          openItem={model.openItem}
          itemsServed={source.itemsServed}
          owners={owners}
          onThread={(root, of) => shared.onOpenThread(of, root)}
        />
      ) : (
        <p className="pd-github-status">{status}</p>
      )}
      {value && foot === "files" && <p className="pd-github-hint">{HINT_FILES_OPEN}</p>}
      {members.map((one, at) => (
        <GroupComposer
          key={`${one.channel} ${one.bot}`}
          {...shared}
          member={one}
          holds={holding[at] !== undefined}
        />
      ))}
    </section>
  );
}

/**
 * The page: the tabs and the issues' filter over every group of `channels`, counting what the groups draw, and the groups in the order
 * of the channels. A card of a channel or a bot it no longer has closes.
 */
export function RepositoriesPage(props: RepositoriesPageProps) {
  const { channels, model, host } = props;
  const { members, listings } = useListings(props);
  useLayoutEffect(() => model.keepCards(channels, members), [model, channels, members]);
  const kept = useHeld(model.all);
  const groups = repositoryGroups(listings);
  // A refused group draws no row, so that it counts for nothing above them.
  const lists = groups.flatMap(({ source: { state } }) =>
    state.value && !state.refused ? [state.value] : [],
  );
  const hosts = lists.flatMap((list) => hostOf(list) ?? []);
  // The tab of the issues is there where some repository has them.
  const offered = (["pulls", "issues"] as const).filter(
    (one) => one === "pulls" || hosts.some((host) => offeredBy(host).includes(one)),
  );
  const tab = offeredOr(offered, kept.tab);
  const filters = issueFilters(...lists);
  const filter = offeredOr(filters, kept.filter);
  const total = (count: (list: GithubList) => number) =>
    lists.reduce((sum, list) => sum + count(list), 0);
  // A repository on a host with no issues has none to list under their tab.
  const drawn = groups.filter(
    ({ source: { state } }) => tab === "pulls" || !state.value || hostOf(state.value)?.issues,
  );
  return (
    <LinkQuestion host={host}>
      <div className="pd-all pd-github">
        {lists.length > 0 && (
          <>
            <Tabs
              tab={tab}
              offered={offered}
              changes={changesTab(hosts)}
              onChange={(next) => model.all.setTab(next === "issues" ? "issues" : "pulls")}
              counts={{
                pulls: total((list) => list.prs.length),
                issues: total((list) => (hostOf(list)?.issues ? issueCount(list) : 0)),
                commits: 0,
              }}
            />
            <p className="pd-github-hint">{HINT}</p>
            {tab === "issues" && (
              <div className="pd-github-new">
                <IssueFilters filters={filters} value={filter} onChange={model.all.setFilter} />
              </div>
            )}
          </>
        )}
        <div className="pd-all-list scroll">
          {groups.length === 0 && (
            <p className="pd-github-empty">{members.length === 0 ? NO_REPOSITORY : ALL_UNHOSTED}</p>
          )}
          {drawn.map((group) => (
            // A group keeps its place in the page by its first channel, also as another channel joins it.
            <Group
              key={group.members[0].channel}
              {...props}
              group={group}
              tab={tab}
              filter={filter}
            />
          ))}
        </div>
      </div>
    </LinkQuestion>
  );
}
