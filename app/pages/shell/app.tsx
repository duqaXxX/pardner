/**
 * The main window (P3, unit S5): the pairing's screens until this Mac is paired, then the start cover over the frame with the sidebar and its usage
 * boxes, the other-key bar, the shown channel's conversation under its header, or the empty window, the right column beside it, and the
 * deletion's alerts. The right column draws the open thread's panel, or the Files panel over it (`panels/column/side.ts`); the centre
 * column the conversation or the channel's repository (`centre.tsx`). The Files panel and the repository view (P8) are the shell's own,
 * with what each keeps for each pairing, and so are the repository view's cards.
 * The thread's requests are answered by their cards, on the window's answer store; what a thread's panel needs around it is wired by
 * `thread/wiring.tsx`, which a thread's own window shares. An overview, the sessions board or the `Repositories` page, takes the
 * conversation's place while it is up (the window's, never saved; the board at a launch with no target): the column is then on the
 * chosen thread of any channel. A part that comes later takes one
 * import and one slot here. The composer's parts (P7) stand in the conversation's and
 * the panel's slots, each drawn from the controller of its place, and Stop is the composer's too. The file viewer's card (P8) is the
 * shell's own, over one exchange for each pairing. What the window holds for a pairing, and that pairing's life, is `pairing-scope.ts`,
 * the right column is `right-column.tsx` over its state in `column.ts`, the cards over the window are `overlays.tsx` and the unread marks
 * `unread.ts`.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { PlaceComposer, PlacePending } from "../composer/view/place.tsx";
import { Conversation } from "../conversation/conversation.tsx";
import { ChannelHeader } from "../conversation/header.tsx";
import { hiddenByState, shownStates, toggled } from "../conversation/state-filter.ts";
import { Frame } from "../frame.tsx";
import { PairingScreens } from "../pairing/screens/pairing.tsx";
import { startAgentSweep } from "../panels/agent/sweep.ts";
import type { SideSlots } from "../panels/column/column.tsx";
import { afterButton } from "../panels/column/side.ts";
import { GithubPanel } from "../panels/github/panel.tsx";
import {
  RepositoriesEntry,
  RepositoriesHeader,
  RepositoriesPage,
} from "../panels/github/repositories-page.tsx";
import { PersonsFoot } from "../persons/menu.tsx";
import { boardInputs } from "../requests/board/board.ts";
import { SessionsEntry } from "../requests/board/entry.tsx";
import { BoardHeader, SessionsBoard } from "../requests/board/view.tsx";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { channelAsk } from "../shared/deletion/offer.ts";
import { keptChannels, pairingOver } from "../shared/kept-channels.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { NotDeleted, useNotDeleted } from "../shared/rows/not-deleted.ts";
import { unreadChannelsLine } from "../shared/sentences.ts";
import { stateView } from "../shared/state/state.ts";
import { UsageBoxes } from "../shared/usage/boxes.tsx";
import { EmptyWindow } from "../sidebar/empty.tsx";
import { asksPairAgain } from "../sidebar/model/light.ts";
import { shownChannel } from "../sidebar/model/selection.ts";
import { channelOrder, creatingLine, treeOf } from "../sidebar/model/tree.ts";
import { Sidebar } from "../sidebar/sidebar.tsx";
import type { Away } from "../thread/panel.tsx";
import { ReadsDrawn, useThreadWiring } from "../thread/wiring.tsx";
import type { Subject } from "../thread-window/state.ts";
import { linkWarning } from "../updates/together.ts";
import { anyUpdate } from "../updates/view.ts";
import { Bar } from "./bar/bar.tsx";
import { useSearch } from "./bar/search.ts";
import { CentreTabs, useCentre } from "./centre.tsx";
import { useChannelReveal } from "./channel-reveal.ts";
import { useChoice } from "./choice.ts";
import { useColumn } from "./column.ts";
import { StartCover, useOnce } from "./cover.tsx";
import { createOpenSent } from "./open-sent.ts";
import { useOpening } from "./opening.ts";
import { OtherKeyBar } from "./other-key.tsx";
import { Overlays, useOverlays } from "./overlays.tsx";
import { type Overview, usePairingEnd, usePairingScope, usePanelsLife } from "./pairing-scope.ts";
import { ResultsHeader } from "./results/header.tsx";
import { ResultsList } from "./results/list.tsx";
import { RightColumn } from "./right-column.tsx";
import type { Shell, ThreadChoice } from "./state.ts";
import { useUnread } from "./unread.ts";
import "./shell.css";

/** `slots`, a test page's, stands in for the shell's own panel, and raises a card in GitHub's place. */
export function App({ shell, slots }: { shell: Shell; slots?: SideSlots }) {
  const { host, layout, source, pages, reading, thread } = shell;
  const search = useSearch(host, reading);
  const { results, field } = search;
  const listed = useSyncExternalStore(results.subscribe, results.snapshot);
  const threadSearch = useSyncExternalStore(search.thread.subscribe, search.thread.snapshot);
  const link = useSyncExternalStore(shell.link.subscribe, shell.link.get);
  const refusedDeletions = useNotDeleted(link.channels?.undelivered);
  const persons = useSyncExternalStore(shell.persons.subscribe, shell.persons.get);
  const {
    open: openSections,
    columns,
    lastChannel,
    githubRepositories,
    openUsage,
  } = useSyncExternalStore(layout.subscribe, layout.get);
  // A picked repository and a fold of the sessions board go with their channel once that is deleted, and every one with the pairing.
  const erased = useReadingValue(reading, (state) => state.erased);
  // The line alone, so that a reply that streams draws nothing here.
  const notRead = useSyncExternalStore(reading.subscribe, () =>
    unreadChannelsLine(reading.snapshot().history),
  );
  const phase = link.phase.is;
  const unpaired = pairingOver(phase);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the settings may be read after the pairing is known to be over
  useEffect(() => {
    const keep = keptChannels(phase, erased);
    layout.keepPicks(keep);
    shell.folds.keep(keep);
  }, [layout, shell.folds, githubRepositories, erased, phase]);
  // And a usage box left open goes with the pairing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the settings may be read after the pairing is known to be over
  useEffect(() => {
    if (unpaired) layout.forgetUsage();
  }, [layout, openUsage, unpaired]);
  const side = useSyncExternalStore(source.subscribe, source.get);
  const [choice, choose] = useChoice(side, link.target, {
    stored: lastChannel,
    remember: layout.remember,
    ended: link.phase.is === "paired" && side.startEnded,
  });
  const shown = shownChannel(choice, side.channels);
  const { deletions, panels, paired, overview, setOverview } = usePairingScope(shell, link);
  // Another page than a channel's stands in the centre.
  const onOverview = overview !== undefined;
  const centre = useCentre(reading, shown, onOverview);
  const { leave } = centre;
  /** Brings the channel's conversation up, over an overview and over the repository view. */
  const toConversation = useCallback(() => {
    setOverview(undefined);
    leave();
  }, [setOverview, leave]);

  // What an earlier run left of its agent views' exchanges and its card requests, deleted once per run of the app.
  useEffect(
    () => pages && startAgentSweep({ host, reading, link: shell.link, pages }),
    [host, reading, shell.link, pages],
  );

  const stateFilters = useSyncExternalStore(layout.subscribe, () => layout.get().stateFilters);
  // What the column hides is not read either, so the history follows the filter.
  const showsDone = shown !== undefined && shownStates(stateFilters, shown).includes("done");
  // On an overview no history call follows `shown` (a channel arriving or a deletion moves it): the board's own pages are asked
  // instead, and leaving it shows the channel again, also the one that was left.
  useEffect(() => {
    if (paired && !onOverview) pages?.show(shown, showsDone);
  }, [pages, paired, shown, onOverview, showsDone]);
  useEffect(() => {
    if (!paired || !onOverview || !pages) return;
    pages.setBoard(() => boardInputs(reading.snapshot()));
    pages.showBoard();
    return () => pages.setBoard(undefined);
  }, [pages, paired, onOverview, reading]);

  useEffect(() => (onOverview ? undefined : thread.follow(choice)), [thread, choice, onOverview]);
  // The thread a mention opens comes up by itself, unless the person goes elsewhere first.
  const [openSent] = useState(() => createOpenSent({ reading, thread }));
  useEffect(() => openSent.screen(onOverview ? undefined : shown), [openSent, shown, onOverview]);
  const held = useSyncExternalStore(thread.subscribe, thread.get);
  const { threadWindows } = shell;
  // A thread opened from an overview, from a search result, by `Go to #channel` or by the menu bar panel's `#channel` is shown by its
  // channel: its state is ticked there.
  const unhide = useCallback(
    ({ channel, root }: { channel: Hex; root: string }): boolean => {
      const held = reading.snapshot().reading.channels.get(channel);
      const found = held?.threads.get(root);
      const showing = shownStates(stateFilters, channel);
      const outbox = link.channels?.outboxes[channel];
      if (!held || !found || !hiddenByState(found, held, showing, outbox)) return false;
      layout.filterStates(channel, [...toggled(showing, stateView(found, outbox).state)]);
      return true;
    },
    [reading, layout, stateFilters, link.channels],
  );
  useChannelReveal({
    target: link.target,
    reading,
    toConversation,
    reveal: shell.reveal,
    unhide,
  });
  /** A press on a session's row, of the board or of a thread's label over a repository's lists: the thread takes the column. */
  const openSession = (held: ThreadChoice) => {
    unhide(held);
    thread.choose(held);
  };
  /** The thread head's `Go to #channel` on an overview: the channel at the session's message, one its filter hides shown too. */
  const goToChannel = (held: ThreadChoice) => {
    unhide(held);
    choose(held.channel);
    toConversation();
    shell.reveal.to(held);
  };
  useOpening({
    search,
    opening: listed.opening,
    reading,
    pages,
    reveal: shell.reveal,
    thread,
    shown,
    onOverview,
    choose,
    toConversation,
    unhide,
    filter: (channel) => ({
      shown: shownStates(stateFilters, channel),
      outbox: link.channels?.outboxes[channel],
    }),
  });
  const panel = useSyncExternalStore(thread.subscribe, thread.panel);
  const target = useSyncExternalStore(thread.subscribe, thread.target);
  const opened = useSyncExternalStore(thread.subscribe, thread.opened);
  // What the column's thread gives its replies' place to, an agent or its Git view: they are then not on screen.
  const [away, setAway] = useState<Away>();
  // The channel the column is on: the shown one, or on an overview the chosen thread's own.
  const at = onOverview ? held?.channel : shown;
  const { viewer } = panels;
  const {
    answers,
    stores,
    notes,
    composers,
    files,
    activeBots,
    presence,
    opens,
    openReply,
    menus,
    panelOf,
  } = useThreadWiring({
    host,
    reading,
    link: shell.link,
    viewer,
    deletions,
    marks: shell.marks,
    sending: openSent.sending,
    newThread: true,
    answers: () => panels.exchange,
  });
  const { versions, appWord } = usePanelsLife(host, panels, paired);
  const cards = useOverlays({
    reading,
    threadWindows,
    panels,
    shown,
    at,
    anyChannel: overview === "repositories",
    slots,
  });
  const { beside, covered } = cards;
  const columnState = useColumn({
    shell,
    search,
    threadSearch,
    link,
    slots,
    openSent,
    paired,
    onOverview,
    shown,
    held,
    at,
    panel,
    covered,
    away: away !== undefined,
  });
  const { open, offered, column, show, columnShown, inColumn, onScreen, placed } = columnState;
  // The thread drawn, beside a file or else in the column: the app keeps it in front when saved thread windows open after a full screen.
  const drawnIn = beside?.channel ?? (columnShown ? inColumn?.channel : undefined);
  const drawnThread = beside?.thread ?? (columnShown ? inColumn?.root : undefined);
  useEffect(() => {
    const thread =
      drawnIn === undefined || drawnThread === undefined
        ? undefined
        : { channel: drawnIn, thread: drawnThread };
    void host.showingThread(thread ? { thread } : {}).catch(() => {});
  }, [host, drawnIn, drawnThread]);
  const { unread, unreadInList, detached } = useUnread(shell, shown, onScreen ? placed : undefined);
  const detach = (channel: Hex, root: string) => {
    // The text typed in the frame that has not come is main's before the window asks for the draft.
    composers.of({ channel, thread: root }).flush();
    threadWindows.open({ channel, root });
  };
  // What this window's two panels, in the column and beside the viewer's file, add of their own.
  const mainPanelOf = (place: Subject) => ({
    ...panelOf(place),
    agents: panels.agents,
    opened,
    onDetach: () => detach(place.channel, place.thread),
  });

  const order = useMemo(
    () => channelOrder(treeOf(side.channels, side.arrangement.sections)),
    [side.channels, side.arrangement.sections],
  );
  usePairingEnd({ files, answers, composers, openSent, thread, paired });

  const deleteChannel = useCallback(
    (id: Hex) => {
      const channel = reading.snapshot().reading.channels.get(id);
      if (channel) deletions.request(channelAsk(channel));
    },
    [reading, deletions],
  );

  // An overview opens from the sidebar. The Files panel belongs to a channel: the column turns back to the thread.
  const openOverview = (next: Overview) => {
    thread.show(undefined);
    results.leaveList();
    setOverview(next);
  };
  // An agent stands where the thread's composer is: a tick that went there chooses the thread again, which brings it back (design 6.4).
  // The Git view has its composer under it, and stays.
  const onThreadTick = () => {
    if (away === "agent" && column === "thread" && held) thread.choose(held);
  };

  // The cover does not come back at a reconnection or at another pairing. As it goes, a launch takes the sessions board, in the same
  // render so that no channel is drawn first: not one opened on a target, and not one with no channel.
  const uncovered = useOnce(paired && side.startEnded, () => {
    if (link.target === undefined && shown !== undefined) setOverview("sessions");
  });

  if (!paired)
    return (
      <PairingScreens
        host={host}
        link={shell.link}
        foot={<PersonsFoot rows={persons} host={host} />}
      />
    );

  const rows = link.devices?.rows ?? [];
  const ready = rows.length > 0;
  // The search's list takes the column whole, with no view's button over it.
  const viewed =
    !listed.isListed && shown !== undefined && centre.bot !== undefined
      ? { channel: shown, bot: centre.bot }
      : undefined;
  const unreadable = shown !== undefined && (link.channels?.unreadable.includes(shown) ?? false);
  return (
    <NotDeleted.Provider value={refusedDeletions}>
      <div className="pd-window" inert={!uncovered || covered}>
        {asksPairAgain(link.light, link.reachable) && (
          <OtherKeyBar onPairAgain={() => void host.pairAgain().catch(() => {})} />
        )}
        <Frame
          bar={
            <Bar
              light={link.light}
              warning={linkWarning(link.relay)?.text}
              search={search}
              reading={reading}
            />
          }
          columns={columns}
          onSize={layout.size}
          onSized={layout.settle}
          header={
            listed.isListed ? (
              <ResultsHeader
                search={search.search}
                results={results}
                field={field}
                reading={reading}
              />
            ) : overview === "sessions" ? (
              <BoardHeader store={reading} />
            ) : overview === "repositories" ? (
              <RepositoriesHeader model={panels.github} />
            ) : shown === undefined ? undefined : (
              <ChannelHeader
                channel={shown}
                source={source}
                reading={reading}
                host={host}
                ready={ready}
                onDelete={deleteChannel}
                offered={offered}
                shown={column}
                onPanel={(asked) => show(afterButton(asked, column))}
                onBack={listed.canReturn ? results.back : undefined}
                filter={{
                  shown: shownStates(stateFilters, shown),
                  unread: unreadInList,
                  outbox: link.channels?.outboxes[shown],
                  onToggle: (state) =>
                    layout.filterStates(shown, [
                      ...toggled(shownStates(stateFilters, shown), state),
                    ]),
                }}
              />
            )
          }
          sidebar={
            <Sidebar
              source={source}
              host={host}
              persons={persons}
              ready={ready}
              light={link.light}
              {...(link.channels && { channels: link.channels })}
              open={openSections}
              onOpen={layout.openSections}
              {...(shown !== undefined && !onOverview && { chosen: shown })}
              {...(choice !== undefined && !onOverview && uncovered && { picked: choice })}
              unread={unread}
              board={
                <SessionsEntry
                  store={reading}
                  chosen={overview === "sessions"}
                  onOpen={() => openOverview("sessions")}
                />
              }
              repositories={
                <RepositoriesEntry
                  chosen={overview === "repositories"}
                  onOpen={() => openOverview("repositories")}
                />
              }
              onChoose={(id) => {
                results.leaveList();
                // A channel chosen brings its conversation, also the one already on screen.
                toConversation();
                choose(id);
              }}
              onDelete={deleteChannel}
              version={{
                ...(appWord !== undefined && { app: appWord }),
                update: anyUpdate(
                  { ...versions, ...(link.appUpdate && { appUpdate: link.appUpdate }) },
                  link.relay?.version,
                ),
              }}
              foot={
                <UsageBoxes
                  store={reading}
                  devices={link.devices}
                  folds={{ open: openUsage ?? [], onToggle: layout.foldUsage }}
                  refresh={panels.usageRefresh}
                />
              }
            />
          }
          panel={
            column === undefined || at === undefined ? undefined : (
              <RightColumn
                shell={shell}
                search={search}
                listedInPanel={listed.isListedInPanel}
                column={columnState}
                at={at}
                side={column}
                onOverview={onOverview}
                onGoTo={goToChannel}
                onUse={openSent.cancel}
                target={target}
                onAway={setAway}
                beside={beside}
                mainPanelOf={mainPanelOf}
                panels={panels}
                composers={composers}
                stores={stores}
                slots={slots}
              />
            )
          }
          composer={
            shown !== undefined &&
            !onOverview &&
            !listed.isListed && (
              <PlaceComposer composers={composers} stores={stores} place={{ channel: shown }} />
            )
          }
          tabs={
            viewed && (
              <CentreTabs
                model={panels.github}
                {...viewed}
                hosted={centre.hosted}
                open={centre.open}
                onShow={centre.show}
              />
            )
          }
          view={
            viewed && centre.open ? (
              <GithubPanel
                channel={viewed.channel}
                thread={open}
                filesShown={column === "files"}
                openCommit={panels.github.openCommit}
                openItem={panels.github.openItem}
                model={panels.github}
                reading={reading}
                composers={composers}
                stores={stores}
                host={host}
                picks={layout.picks}
                newIssue={panels.issue.open}
                onThreadTick={onThreadTick}
                onOpenThread={(root) => openSession({ channel: viewed.channel, root })}
              />
            ) : undefined
          }
          // A card over the window takes its own Escape.
          onClosePanel={covered ? undefined : thread.close}
        >
          {listed.isListed ? (
            <ResultsList search={search.search} results={results} reading={reading} />
          ) : overview === "repositories" ? (
            <RepositoriesPage
              channels={order}
              model={panels.github}
              reading={reading}
              composers={composers}
              stores={stores}
              host={host}
              picks={layout.picks}
              presence={presence}
              column={at}
              thread={open}
              filesShown={column === "files"}
              onThreadTick={onThreadTick}
              onOpenThread={(channel, root) => openSession({ channel, root })}
            />
          ) : overview === "sessions" ? (
            <SessionsBoard
              states={notes}
              menu={menus.host}
              store={reading}
              answers={answers}
              stop={composers.stop}
              marks={shell.marks}
              folds={shell.folds}
              chosen={column === undefined ? undefined : placed}
              onScreen={onScreen ? placed : undefined}
              presence={presence}
              online={link.light === "connected"}
              first={order[0]}
              onOpen={(row) => openSession({ channel: row.channel, root: row.thread })}
              onShow={(id) => {
                choose(id);
                setOverview(undefined);
              }}
            />
          ) : shown === undefined ? (
            <EmptyWindow
              ready={ready}
              hasBot={activeBots.size > 0}
              creating={creatingLine(link.channels?.creating, side.channels) !== undefined}
              unread={notRead}
            />
          ) : (
            <Conversation
              reading={reading}
              channel={shown}
              open={open}
              unread={unreadInList}
              detached={detached}
              presence={presence}
              unreadable={unreadable}
              files={files}
              opens={opens}
              onOpenThread={thread.choose}
              onOpenTask={thread.choose}
              onOpenReply={openReply}
              pages={pages}
              reveal={shell.reveal}
              menus={menus}
              states={notes}
              shown={shownStates(stateFilters, shown)}
              pending={
                <PlacePending composers={composers} stores={stores} place={{ channel: shown }} />
              }
            />
          )}
        </Frame>
      </div>
      {onScreen && at !== undefined && open !== undefined && (
        <ReadsDrawn store={reading} marks={shell.marks} channel={at} thread={open} />
      )}
      <Overlays
        cards={cards}
        panels={panels}
        reading={reading}
        host={host}
        composers={composers}
        stores={stores}
        mainPanelOf={mainPanelOf}
        slot={slots?.card}
      />
      <StartCover done={uncovered} />
      <DeletionAlerts deletions={deletions} />
    </NotDeleted.Provider>
  );
}
