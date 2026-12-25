/**
 * The main window (P3, unit S5): the pairing's screens until this Mac is paired, then the start cover over the frame with the sidebar and its usage
 * boxes, the other-key bar, the shown channel's conversation under its header, or the empty window, the right column beside it, and the
 * deletion's alerts. The right column draws the open thread's panel, or the Files or the GitHub panel over it (`panels/column/side.ts`);
 * the Files and GitHub panels (P8) are the shell's own, with what each keeps for each pairing, and so are the GitHub panel's cards.
 * The thread's requests are answered by their cards, on the window's answer store; what a thread's panel needs around it is wired by
 * `thread/wiring.tsx`, which a thread's own window shares. The sessions board takes the conversation's place while
 * it is on (a flag of the window, never saved, on at a launch with no target): the column is then on the chosen thread of any channel. A part that comes later takes one
 * import and one slot here. The composer's parts (P7) stand in the conversation's and
 * the panel's slots, each drawn from the controller of its place, and Stop is the composer's too. The file viewer's card (P8) is the
 * shell's own, over one exchange for each pairing.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { createBotCards } from "../bot-card/model.ts";
import { PlaceComposer, PlacePending } from "../composer/view/place.tsx";
import { Conversation } from "../conversation/conversation.tsx";
import { ChannelHeader } from "../conversation/header.tsx";
import { hiddenByState, shownStates, toggled } from "../conversation/state-filter.ts";
import { Frame } from "../frame.tsx";
import { PairingScreens } from "../pairing/screens/pairing.tsx";
import { startAgentSweep } from "../panels/agent/sweep.ts";
import type { Agents } from "../panels/agent/view.tsx";
import { SideColumn, type SideSlots } from "../panels/column/column.tsx";
import { PanelSelector } from "../panels/column/head.tsx";
import {
  afterButton,
  closesOnChange,
  drawnSide,
  drawsThread,
  githubOffered,
  type Offered,
  type Side,
  sideOptions,
} from "../panels/column/side.ts";
import { mainExchange } from "../panels/exchange/exchange.ts";
import { createFilesModel } from "../panels/files/model.ts";
import { FilesPanel } from "../panels/files/panel.tsx";
import { CommitCard } from "../panels/github/commit-card.tsx";
import { ItemCard } from "../panels/github/item-card.tsx";
import { createGithubModel } from "../panels/github/model.ts";
import { GithubPanel } from "../panels/github/panel.tsx";
import { issueOpener } from "../panels/issue/opener.ts";
import { useCardHoldsThread, ViewerCard } from "../panels/viewer/card.tsx";
import { createViewer, homeOf } from "../panels/viewer/model.ts";
import { boardInputs, unreadChannels, unreadThreads } from "../requests/board/board.ts";
import { SessionsEntry } from "../requests/board/entry.tsx";
import { placeKey } from "../requests/board/read-marks.ts";
import { BoardHeader, SessionsBoard } from "../requests/board/view.tsx";
import { webDecoder } from "../settings/picture-web.ts";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { createDeletions } from "../shared/deletion/deletions.ts";
import { channelAsk } from "../shared/deletion/offer.ts";
import type { History } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { channelName } from "../shared/reading/naming.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { stateView } from "../shared/state/state.ts";
import { joined } from "../shared/store.ts";
import { UsageBoxes } from "../shared/usage/boxes.tsx";
import { EmptyWindow } from "../sidebar/empty.tsx";
import { asksPairAgain } from "../sidebar/model/light.ts";
import { shownChannel } from "../sidebar/model/selection.ts";
import { channelOrder, creatingLine, treeOf } from "../sidebar/model/tree.ts";
import { Sidebar } from "../sidebar/sidebar.tsx";
import { ThreadPanel } from "../thread/panel.tsx";
import { ReadsDrawn, useThreadWiring } from "../thread/wiring.tsx";
import { createUpdates } from "../updates/model.ts";
import { anyUpdate, appVersionWord, updateBlock } from "../updates/view.ts";
import { createUsageRefresh } from "../usage/model.ts";
import { Bar } from "./bar/bar.tsx";
import { useSearch } from "./bar/search.ts";
import { ThreadSearchRow } from "./bar/thread-row.tsx";
import { useChannelReveal } from "./channel-reveal.ts";
import { useChoice } from "./choice.ts";
import { StartCover, useOnce } from "./cover.tsx";
import { createOpenSent } from "./open-sent.ts";
import { useOpening } from "./opening.ts";
import { OtherKeyBar } from "./other-key.tsx";
import { ResultsHeader } from "./results/header.tsx";
import { ResultsList } from "./results/list.tsx";
import { placeOf, sameScope } from "./search/scope.ts";
import { openThread, type Shell } from "./state.ts";
import "./shell.css";

/** `slots`, a test page's, stands in for the shell's own panels, and raises a card in GitHub's place. */
export function App({ shell, slots }: { shell: Shell; slots?: SideSlots }) {
  const { host, layout, source, pages, reading, thread } = shell;
  const search = useSearch(host, reading);
  const { results } = search;
  const listed = useSyncExternalStore(results.subscribe, results.snapshot);
  const threadSearch = useSyncExternalStore(search.thread.subscribe, search.thread.snapshot);
  const link = useSyncExternalStore(shell.link.subscribe, shell.link.get);
  const {
    open: openSections,
    columns,
    githubPanel,
    lastChannel,
    githubRepositories,
    openUsage,
  } = useSyncExternalStore(layout.subscribe, layout.get);
  // A picked repository goes with its channel once that is deleted, and every one with the pairing.
  const erased = useReadingValue(reading, (state) => state.erased);
  const unpaired = link.phase.is === "unpaired" || link.phase.is === "removed";
  // biome-ignore lint/correctness/useExhaustiveDependencies: the settings may be read after the pairing is known to be over
  useEffect(
    () => layout.keepPicks((channel) => !unpaired && !erased.has(channel)),
    [layout, githubRepositories, erased, unpaired],
  );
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
  // The one deletion model of a pairing: a question or a failure of one is never shown in the next.
  const newDeletions = () => createDeletions({ host, loadThread: (pages as History).loadThread });
  const [deletions, setDeletions] = useState(newDeletions);
  // The panels' requests and the file viewer of a pairing: what they hold goes with it.
  const newPanels = () => {
    const githubPanel = () => layout.get().githubPanel;
    const exchange = mainExchange({ host, reading, link: shell.link, githubPanel });
    const github = createGithubModel(exchange);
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
  const [onBoard, setOnBoard] = useState(false);
  if (link.phase.is !== "starting" && paired !== (link.phase.is === "paired")) {
    setPaired(!paired);
    if (paired) {
      setDeletions(newDeletions());
      setPanels(newPanels());
      setOnBoard(false);
    }
  }

  // What an earlier run left of its agent views' exchanges and its card requests, deleted once per run of the app.
  useEffect(
    () => pages && startAgentSweep({ host, reading, link: shell.link, pages }),
    [host, reading, shell.link, pages],
  );

  const stateFilters = useSyncExternalStore(layout.subscribe, () => layout.get().stateFilters);
  // What the column hides is not read either, so the history follows the filter.
  const showsDone = shown !== undefined && shownStates(stateFilters, shown).includes("done");
  // On the board no history call follows `shown` (a channel arriving or a deletion moves it): the board's own pages are asked instead,
  // and leaving it shows the channel again, also the one that was left.
  useEffect(() => {
    if (paired && !onBoard) pages?.show(shown, showsDone);
  }, [pages, paired, shown, onBoard, showsDone]);
  useEffect(() => {
    if (!paired || !onBoard || !pages) return;
    pages.setBoard(() => boardInputs(reading.snapshot()));
    pages.showBoard();
    return () => pages.setBoard(undefined);
  }, [pages, paired, onBoard, reading]);

  useEffect(() => (onBoard ? undefined : thread.follow(choice)), [thread, choice, onBoard]);
  // The thread a mention opens comes up by itself, unless the person goes elsewhere first.
  const [openSent] = useState(() => createOpenSent({ reading, thread }));
  useEffect(() => openSent.screen(onBoard ? undefined : shown), [openSent, shown, onBoard]);
  const held = useSyncExternalStore(thread.subscribe, thread.get);
  const { threadWindows } = shell;
  // A thread opened from the board, from a search result or by `#channel` is shown by its channel: its state is ticked there.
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
  useChannelReveal({ target: link.target, reading, setOnBoard, reveal: shell.reveal, unhide });
  useOpening({
    search,
    opening: listed.opening,
    reading,
    pages,
    reveal: shell.reveal,
    thread,
    shown,
    onBoard,
    choose,
    setOnBoard,
    unhide,
    filter: (channel) => ({
      shown: shownStates(stateFilters, channel),
      outbox: link.channels?.outboxes[channel],
    }),
  });
  const panel = useSyncExternalStore(thread.subscribe, thread.panel);
  const target = useSyncExternalStore(thread.subscribe, thread.target);
  const opened = useSyncExternalStore(thread.subscribe, thread.opened);
  // Whether the column's thread gives its place to an agent: its replies are then not on screen.
  const [agentShown, setAgentShown] = useState(false);
  // The channel the column is on: the shown one, or on the board the chosen thread's own.
  const at = onBoard ? held?.channel : shown;
  const { viewer } = panels;
  const {
    answers,
    card,
    stores,
    notes,
    composers,
    files,
    activeBots,
    presence,
    opens,
    openReply,
    menus,
  } = useThreadWiring({
    host,
    reading,
    link: shell.link,
    viewer,
    deletions,
    marks: shell.marks,
    sending: openSent.sending,
    move: host.moveDraft,
  });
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
  // A card is of the channel it was opened over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the channel on screen changes
  useLayoutEffect(() => () => viewer.close(), [viewer, shown]);
  const viewed = useSyncExternalStore(viewer.subscribe, viewer.get);
  const holdsThread = useCardHoldsThread();
  const home = viewed && homeOf(viewed.target);
  const homeDetached = useSyncExternalStore(
    threadWindows.subscribe,
    () =>
      home?.thread !== undefined && threadWindows.has({ channel: home.channel, root: home.thread }),
  );
  // The thread beside the viewer's file: its own, while the reading holds it, the card has the room and it has no window of its own.
  const viewedThread = useSyncExternalStore(reading.subscribe, () =>
    home?.thread === undefined || !holdsThread || homeDetached
      ? undefined
      : openThread(
          reading.snapshot().reading,
          { channel: home.channel, root: home.thread },
          home.channel,
        ),
  );
  const beside =
    home && viewedThread !== undefined && !viewed?.threadHidden
      ? { channel: home.channel, thread: viewedThread }
      : undefined;
  // The GitHub panel's card open, of the channel on the column from the render itself: the close below runs after it.
  const { commit, item } = panels.github;
  const committing = useSyncExternalStore(commit.subscribe, () => {
    const card = commit.get();
    // With no card and no channel both sides would be `undefined`.
    return card !== undefined && card.place.channel === at;
  });
  const itemShown = useSyncExternalStore(item.subscribe, () => {
    const card = item.get();
    return card !== undefined && card.place.channel === at;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the column's channel changes
  useLayoutEffect(
    () => () => {
      commit.close();
      item.close();
    },
    [commit, item, at],
  );
  // The key alone is read here: a streamed part renders the conversation, not the whole window.
  const open = useSyncExternalStore(reading.subscribe, () =>
    openThread(reading.snapshot().reading, held, at),
  );
  useEffect(() => {
    if (!paired) return;
    pages?.open(at === undefined || open === undefined ? undefined : { channel: at, thread: open });
  }, [pages, paired, at, open]);

  // The centre column shows something else (a channel of the sidebar, the board, the window opened again on a channel or a thread, which may be the one under the
  // list): the list waits behind `← Results`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect runs when the column's subject changes
  useEffect(() => results.leaveList(), [results, shown, onBoard, link.target]);

  const offersGithub = useSyncExternalStore(
    reading.subscribe,
    () =>
      (slots === undefined || slots.github !== undefined) &&
      githubOffered(reading.snapshot().reading, githubPanel, at, open),
  );
  const offered: Offered = {
    files: (slots === undefined || slots.files !== undefined) && at !== undefined,
    github: offersGithub,
  };
  // A panel asked in another channel is gone at once, so that nothing is drawn or asked of the new one; the store follows.
  const left =
    panel !== undefined && at !== undefined && closesOnChange(panel.channel, at, held?.channel);
  useLayoutEffect(() => {
    if (panel === undefined || at === undefined || panel.channel === at) return;
    // The panel alone: the open thread goes with the person's choice (`follow`), never with the channel on
    // screen, which falls back to another one while the chosen one is missing from the list.
    thread.show(left ? undefined : { is: panel.is, channel: at });
  }, [thread, panel, at, left]);
  const column = left ? undefined : drawnSide(panel?.is ?? "thread", open !== undefined, offered);
  useEffect(() => openSent.panel(column !== undefined && column !== "thread"), [openSent, column]);
  // Files and GitHub cover the thread: a thread nobody sees is no scope to search.
  const inColumn =
    column === "thread" && at !== undefined && open !== undefined
      ? { channel: at, root: open }
      : undefined;
  // The row of the thread's search is drawn for the thread it was opened for: a panel mounted for another one, before the effect below ends the search, takes no keyboard from the page.
  const ownScope = inColumn && placeOf(undefined, inColumn)[0];
  const rowDrawn =
    threadSearch.isOpen &&
    ownScope !== undefined &&
    threadSearch.scope !== undefined &&
    sameScope(threadSearch.scope, ownScope);
  // The scopes the dropdown offers beside everywhere: the channel the window shows (none on the board) and the thread open in its column.
  const placeChannel = onBoard ? undefined : shown;
  const { field } = search;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `inColumn` is made of `at`, `open` and the column
  useEffect(
    () => field.setPlace(placeOf(placeChannel, inColumn)),
    [field, placeChannel, at, open, column],
  );
  // The thread's own search ends with its thread (another one opens, the column closes) and under Files or GitHub (design 8, U5); the window's end is the store's own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the thread on the column changes
  useEffect(() => () => search.thread.close(), [search, at, open]);
  useEffect(() => {
    if (column !== "thread") search.thread.close();
  }, [search, column]);

  const detach = (channel: Hex, root: string) => {
    // The text typed in the frame that has not come is main's before the window asks for the draft.
    composers.of({ channel, thread: root }).flush();
    threadWindows.open({ channel, root });
  };
  const show = (side: Side) =>
    thread.show(side === "thread" || at === undefined ? undefined : { is: side, channel: at });
  const options = sideOptions(open !== undefined, offered);
  const selector =
    column === undefined || options.length === 0 ? undefined : (
      <PanelSelector options={options} value={column} onChange={show} />
    );
  // A slot written as `shown && <Card />` is no card while `shown` is false.
  const covered = viewed !== undefined || committing || itemShown || Boolean(slots?.card);
  const columnShown = drawsThread(column, covered);
  const onScreen = columnShown && !agentShown;
  const placed = at === undefined || open === undefined ? undefined : placeKey(at, open);
  // The channels the sidebar marks unread and the threads the shown channel's list marks, by the same reading of the marks as the
  // board's rows. Each is read as one string, so that a delivery that changes neither renders nothing.
  const readOrDelivered = useMemo(() => joined(reading, shell.marks), [reading, shell.marks]);
  const drawnPlace = onScreen ? placed : undefined;
  const unreadIds = useSyncExternalStore(readOrDelivered, () =>
    unreadChannels(reading.snapshot().reading, shell.marks, drawnPlace),
  );
  const unreadKeys = useSyncExternalStore(readOrDelivered, () =>
    shown === undefined
      ? ""
      : unreadThreads(reading.snapshot().reading, shown, shell.marks, drawnPlace),
  );
  const unread = useMemo(() => new Set(unreadIds.split(",") as Hex[]), [unreadIds]);
  const unreadInList = useMemo(() => new Set(unreadKeys.split(",")), [unreadKeys]);
  const windowKeys = useSyncExternalStore(threadWindows.subscribe, () =>
    shown === undefined ? "" : threadWindows.rootsIn(shown).join(),
  );
  const detached = useMemo(() => new Set(windowKeys.split(",")), [windowKeys]);

  const first = useMemo(
    () => channelOrder(treeOf(side.channels, side.arrangement.sections))[0],
    [side.channels, side.arrangement.sections],
  );
  const drawn: SideSlots = slots ?? {
    files: (side) => (
      <FilesPanel
        at={side}
        model={panels.files}
        reading={reading}
        composers={composers}
        stores={stores}
      />
    ),
    github: (side) => (
      <GithubPanel
        at={side}
        openCommit={panels.github.openCommit}
        openItem={panels.github.openItem}
        model={panels.github}
        reading={reading}
        composers={composers}
        stores={stores}
        host={host}
        picks={layout.picks}
        newIssue={panels.issue.open}
      />
    ),
  };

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

  const deleteChannel = useCallback(
    (id: Hex) => {
      const channel = reading.snapshot().reading.channels.get(id);
      if (channel) deletions.request(channelAsk(channel));
    },
    [reading, deletions],
  );

  // The cover does not come back at a reconnection or at another pairing. As it goes, a launch takes the sessions board, in the same
  // render so that no channel is drawn first: not one opened on a target, and not one with no channel.
  const uncovered = useOnce(paired && side.startEnded, () => {
    if (link.target === undefined && shown !== undefined) setOnBoard(true);
  });

  if (!paired) return <PairingScreens host={host} link={shell.link} />;

  const rows = link.devices?.rows ?? [];
  const ready = rows.length > 0;
  const faulted = shown !== undefined && (link.channels?.faulted.includes(shown) ?? false);
  const unreadable = shown !== undefined && (link.channels?.unreadable.includes(shown) ?? false);
  // Null: the app and the relay are not judged against each other yet.
  const linkBlock = updateBlock({ is: "link" });
  return (
    <>
      <div className="pd-window" inert={!uncovered || covered}>
        {asksPairAgain(link.light, link.reachable) && (
          <OtherKeyBar onPairAgain={() => void host.pairAgain().catch(() => {})} />
        )}
        <Frame
          bar={
            <Bar
              light={link.light}
              {...(linkBlock !== null && { warning: linkBlock })}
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
            ) : onBoard ? (
              <BoardHeader store={reading} />
            ) : shown === undefined ? undefined : (
              <ChannelHeader
                channel={shown}
                source={source}
                reading={reading}
                host={host}
                ready={ready}
                faulted={faulted}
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
              ready={ready}
              {...(link.channels && { channels: link.channels })}
              open={openSections}
              onOpen={layout.openSections}
              {...(shown !== undefined && !onBoard && { chosen: shown })}
              {...(choice !== undefined && !onBoard && uncovered && { picked: choice })}
              unread={unread}
              board={
                <SessionsEntry
                  store={reading}
                  chosen={onBoard}
                  onOpen={() => {
                    // The Files and GitHub panels belong to a channel: the board turns back to the thread.
                    thread.show(undefined);
                    results.leaveList();
                    setOnBoard(true);
                  }}
                />
              }
              onChoose={(id) => {
                results.leaveList();
                setOnBoard(false);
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
              <SideColumn
                onUse={openSent.cancel}
                shown={column}
                channel={at}
                thread={
                  open === undefined ? undefined : (
                    // A panel of its own for each thread: it opens at its end, with its task list closed.
                    <ThreadPanel
                      key={`${at}${open}`}
                      reading={reading}
                      channel={at}
                      thread={open}
                      presence={presence}
                      files={files}
                      opens={opens}
                      menus={menus}
                      notes={notes}
                      onOpenReply={openReply}
                      agents={panels.agents}
                      live={columnShown}
                      opened={opened}
                      onAgent={setAgentShown}
                      card={card}
                      stop={composers.stop}
                      onDetach={() => detach(at, open)}
                      selector={selector}
                      target={target}
                      onTaken={thread.take}
                      search={{
                        open: rowDrawn,
                        onSearch: () => {
                          const [scope] = placeOf(undefined, { channel: at, root: open });
                          if (scope) search.thread.open(scope);
                        },
                        onClose: () => search.thread.close(),
                        row: <ThreadSearchRow search={search} reading={reading} />,
                        list: listed.isListedInPanel ? (
                          <ResultsList
                            search={search.search}
                            results={results}
                            reading={reading}
                            inThread
                          />
                        ) : undefined,
                      }}
                      pending={
                        <PlacePending
                          composers={composers}
                          stores={stores}
                          place={{ channel: at, thread: open }}
                        />
                      }
                      composer={
                        // A composer's place has one field, which the viewer's card draws while it shows this thread.
                        (beside?.channel !== at || beside.thread !== open) && (
                          <PlaceComposer
                            composers={composers}
                            stores={stores}
                            place={{ channel: at, thread: open }}
                          />
                        )
                      }
                      onClose={thread.close}
                      {...(onBoard && {
                        goTo: {
                          name: channelName(at, reading.snapshot().reading),
                          onGo: () => {
                            choose(at);
                            setOnBoard(false);
                          },
                        },
                      })}
                    />
                  )
                }
                panel={
                  column === "thread"
                    ? undefined
                    : drawn[column]?.({
                        channel: at,
                        thread: open,
                        selector,
                        onClose: thread.close,
                        exchange: panels.exchange,
                        openFile: viewer.open,
                      })
                }
              />
            )
          }
          composer={
            shown !== undefined &&
            !onBoard &&
            !listed.isListed && (
              <PlaceComposer composers={composers} stores={stores} place={{ channel: shown }} />
            )
          }
          // A card over the window takes its own Escape.
          onClosePanel={covered ? undefined : thread.close}
        >
          {listed.isListed ? (
            <ResultsList search={search.search} results={results} reading={reading} />
          ) : onBoard ? (
            <SessionsBoard
              states={notes}
              menu={menus.host}
              store={reading}
              answers={answers}
              stop={composers.stop}
              marks={shell.marks}
              chosen={column === undefined ? undefined : placed}
              onScreen={onScreen ? placed : undefined}
              presence={presence}
              online={link.light === "connected"}
              first={first}
              onOpen={(row) => {
                unhide({ channel: row.channel, root: row.thread });
                thread.choose({ channel: row.channel, root: row.thread });
              }}
              onChannel={(row) => {
                unhide({ channel: row.channel, root: row.thread });
                thread.chooseInChannel({ channel: row.channel, root: row.thread });
                choose(row.channel);
                setOnBoard(false);
                shell.reveal.to({ channel: row.channel, root: row.thread });
              }}
              onShow={(id) => {
                choose(id);
                setOnBoard(false);
              }}
            />
          ) : shown === undefined ? (
            <EmptyWindow
              ready={ready}
              hasBot={activeBots.size > 0}
              creating={creatingLine(link.channels?.creating, side.channels) !== undefined}
            />
          ) : (
            <Conversation
              reading={reading}
              channel={shown}
              open={open}
              unread={unreadInList}
              detached={detached}
              presence={presence}
              faulted={faulted}
              unreadable={unreadable}
              files={files}
              opens={opens}
              onOpenThread={thread.choose}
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
      {viewed ? (
        <ViewerCard
          viewer={viewer}
          shot={viewed}
          reading={reading}
          host={host}
          toggles={viewedThread !== undefined}
          thread={
            beside && (
              <ThreadPanel
                key={`${beside.channel}${beside.thread}`}
                reading={reading}
                channel={beside.channel}
                thread={beside.thread}
                presence={presence}
                files={files}
                opens={opens}
                menus={menus}
                notes={notes}
                onOpenReply={openReply}
                agents={panels.agents}
                opened={opened}
                card={card}
                stop={composers.stop}
                onDetach={() => detach(beside.channel, beside.thread)}
                pending={<PlacePending composers={composers} stores={stores} place={beside} />}
                composer={<PlaceComposer composers={composers} stores={stores} place={beside} />}
                onClose={viewer.close}
                closeLabel="Close the viewer"
              />
            )
          }
        />
      ) : committing ? (
        <CommitCard card={commit} reading={reading} on={githubPanel} />
      ) : itemShown ? (
        <ItemCard card={item} reading={reading} on={githubPanel} />
      ) : (
        slots?.card
      )}
      <StartCover done={uncovered} />
      <DeletionAlerts deletions={deletions} />
    </>
  );
}
