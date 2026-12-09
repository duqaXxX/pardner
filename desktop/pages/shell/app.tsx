/**
 * The main window (P3, unit S5): nothing until this Mac is paired, then the start cover over the frame with the sidebar and its usage
 * boxes, the other-key bar, the shown channel's conversation under its header, or the empty window, the open thread's panel beside it, and
 * the deletion's alerts. The panel's requests are answered by their cards, on the window's answer store. The sessions board takes the
 * conversation's place while it is on (a flag of the window, never saved): the panel then draws the chosen thread of any channel. The parts
 * that come later each take one import and one slot here: the pairing's screens in the gate (P9). The composer's parts (P7) stand in the
 * conversation's and the panel's slots, each drawn from the controller of its place, and Stop is the composer's too.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { inFrame } from "../composer/view/animation-frame.ts";
import { createComposers } from "../composer/view/composers.ts";
import { opensComposer } from "../composer/view/expand.ts";
import { PlaceComposer, PlacePending } from "../composer/view/place.tsx";
import { webField } from "../composer/view/web-field.ts";
import { Conversation } from "../conversation/conversation.tsx";
import { ChannelHeader } from "../conversation/header.tsx";
import { Frame } from "../frame.tsx";
import { opensReply } from "../reply/open.ts";
import { boardInputs } from "../requests/board/board.ts";
import { SessionsEntry } from "../requests/board/entry.tsx";
import type { ReadMarks } from "../requests/board/read-marks.ts";
import { placeKey } from "../requests/board/read-marks.ts";
import { BoardHeader, SessionsBoard } from "../requests/board/view.tsx";
import { createAnswers } from "../requests/cards/store.ts";
import { RequestCard } from "../requests/cards/view.tsx";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { createDeletions } from "../shared/deletion/deletions.ts";
import { channelAsk, personDevices } from "../shared/deletion/offer.ts";
import { createFileStore } from "../shared/files/files.tsx";
import type { History } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { Message } from "../shared/reading/message.ts";
import { channelName } from "../shared/reading/naming.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { UsageBoxes } from "../shared/usage/boxes.tsx";
import { EmptyWindow } from "../sidebar/empty.tsx";
import { asksPairAgain } from "../sidebar/model/light.ts";
import { shownChannel } from "../sidebar/model/selection.ts";
import { channelOrder, creatingLine, treeOf } from "../sidebar/model/tree.ts";
import { Sidebar } from "../sidebar/sidebar.tsx";
import { ThreadPanel } from "../thread/panel.tsx";
import { useChoice } from "./choice.ts";
import { StartCover } from "./cover.tsx";
import { OtherKeyBar } from "./other-key.tsx";
import { openThread, type Shell } from "./state.ts";
import "./shell.css";

/** Marks the thread read while the panel draws it and at each new reply of it, whatever centre the window shows (nothing is drawn). */
function ReadsDrawn({
  store,
  marks,
  channel,
  thread,
}: {
  store: ReadingStore;
  marks: ReadMarks;
  channel: Hex;
  thread: string;
}) {
  const held = useSyncExternalStore(store.subscribe, () =>
    store.snapshot().reading.channels.get(channel)?.threads.get(thread),
  );
  useEffect(() => {
    if (held) marks.markRead(channel, held);
  }, [marks, channel, held]);
  return null;
}

export function App({ shell }: { shell: Shell }) {
  const { host, layout, source, pages, reading, thread } = shell;
  const link = useSyncExternalStore(shell.link.subscribe, shell.link.get);
  const { folded, columns } = useSyncExternalStore(layout.subscribe, layout.get);
  const side = useSyncExternalStore(source.subscribe, source.get);
  const [choice, choose] = useChoice(side, link.target);
  const shown = shownChannel(choice, side.channels);
  // The one deletion model of a pairing: a question or a failure of one is never shown in the next.
  const newDeletions = () => createDeletions({ host, loadThread: (pages as History).loadThread });
  const [deletions, setDeletions] = useState(newDeletions);
  // A link whose process starts again says `starting`: a paired window stays as it is, with its light amber (plan 9).
  const [paired, setPaired] = useState(false);
  const [onBoard, setOnBoard] = useState(false);
  if (link.phase.is !== "starting" && paired !== (link.phase.is === "paired")) {
    setPaired(!paired);
    if (paired) {
      setDeletions(newDeletions());
      setOnBoard(false);
    }
  }

  // On the board no history call follows `shown` (a channel arriving or a deletion moves it): the board's own pages are asked instead,
  // and leaving it shows the channel again, also the one that was left, whose pages the board's go had cleared.
  useEffect(() => {
    if (paired && !onBoard) pages?.show(shown);
  }, [pages, paired, shown, onBoard]);
  useEffect(() => {
    if (!paired || !onBoard || !pages) return;
    pages.setBoard(() => boardInputs({ ...reading.snapshot(), now: Date.now() }));
    pages.showBoard();
    return () => pages.setBoard(undefined);
  }, [pages, paired, onBoard, reading]);

  useEffect(() => (onBoard ? undefined : thread.follow(choice)), [thread, choice, onBoard]);
  const held = useSyncExternalStore(thread.subscribe, thread.get);
  // The channel the panel draws: the shown one, or on the board the chosen thread's own.
  const at = onBoard ? held?.channel : shown;
  // The key alone is read here: a streamed part renders the conversation, not the whole window.
  const open = useSyncExternalStore(reading.subscribe, () =>
    openThread(reading.snapshot().reading, held, at),
  );
  useEffect(() => {
    if (!paired) return;
    pages?.open(at === undefined || open === undefined ? undefined : { channel: at, thread: open });
  }, [pages, paired, at, open]);

  // What the owner chose and answered on the cards: above the panel, which unmounts when it is closed.
  const [answers] = useState(() => createAnswers({ host, reading, link: shell.link }));
  const first = useMemo(
    () => channelOrder(treeOf(side.channels, side.arrangement.sections))[0],
    [side.channels, side.arrangement.sections],
  );
  const card = useCallback(
    (request: Message) => <RequestCard answers={answers} request={request} />,
    [answers],
  );

  // One controller for each place the window has shown, and the stores they read their world from.
  const stores = useMemo(() => ({ reading, link: shell.link }), [reading, shell.link]);
  const [composers] = useState(() =>
    createComposers({
      host,
      frame: inFrame,
      field: webField,
      // Control-G, the window button and the stub's `Show`: the place's window of its own.
      expand: opensComposer(host),
      world: () => {
        const { devices, channels } = shell.link.get();
        return { reading: reading.snapshot().reading, devices, channels };
      },
      changes: (listener) => {
        const offReading = reading.subscribe(listener);
        const offLink = shell.link.subscribe(listener);
        return () => {
          offReading();
          offLink();
        };
      },
    }),
  );

  // The fetched images of one pairing: they go with it, once its views are gone. So do the cards' entries.
  const [files] = useState(() => createFileStore(host));
  useEffect(() => {
    // Every end of a pairing takes the frame away (`unpaired`, `removed`, a fault); a link that restarts does not.
    if (paired) return;
    files.drop();
    answers.drop();
    composers.drop();
  }, [files, answers, composers, paired]);

  const activeBots = useMemo(
    () =>
      new Set(
        link.devices?.rows.flatMap((row) => (row.kind === "bot" && row.active ? [row.id] : [])),
      ),
    [link.devices],
  );
  const deleteChannel = useCallback(
    (id: Hex) => {
      const channel = reading.snapshot().reading.channels.get(id);
      if (channel) deletions.request(channelAsk(channel));
    },
    [reading, deletions],
  );
  const openReply = useMemo(() => opensReply(host), [host]);
  const menus = {
    host,
    devices: () => {
      const list = shell.link.get().devices;
      return list ? personDevices(list) : new Set<Hex>();
    },
    onDelete: deletions.request,
  };

  // The cover goes once, and never comes back in this page's life: not at a reconnection, not at another pairing.
  const [uncovered, setUncovered] = useState(false);
  if (paired && side.startEnded && !uncovered) setUncovered(true);

  // The pairing's screens are P9's: until then a Mac that is not paired shows its window empty.
  if (!paired) return <div className="pd-gate" data-phase={link.phase.is} />;

  const rows = link.devices?.rows ?? [];
  const ready = rows.length > 0;
  const faulted = shown !== undefined && (link.channels?.faulted.includes(shown) ?? false);
  const presence = { light: link.light, present: link.present, activeBots };
  return (
    <>
      <div className="pd-window" inert={!uncovered}>
        {asksPairAgain(link.light, link.reachable) && (
          <OtherKeyBar onPairAgain={() => void host.pairAgain().catch(() => {})} />
        )}
        <Frame
          columns={columns}
          onSize={layout.size}
          onSized={layout.settle}
          header={
            onBoard ? (
              <BoardHeader store={reading} />
            ) : shown === undefined ? undefined : (
              <ChannelHeader
                channel={shown}
                source={source}
                host={host}
                ready={ready}
                faulted={faulted}
                onDelete={deleteChannel}
              />
            )
          }
          sidebar={
            <Sidebar
              source={source}
              host={host}
              light={link.light}
              ready={ready}
              {...(link.channels && { channels: link.channels })}
              folded={folded}
              onFold={layout.fold}
              {...(shown !== undefined && !onBoard && { chosen: shown })}
              board={
                <SessionsEntry store={reading} chosen={onBoard} onOpen={() => setOnBoard(true)} />
              }
              onChoose={(id) => {
                setOnBoard(false);
                choose(id);
              }}
              onDelete={deleteChannel}
              foot={<UsageBoxes store={reading} devices={link.devices} />}
            />
          }
          panel={
            at === undefined || open === undefined ? undefined : (
              // A panel of its own for each thread: it opens at its end, with its task list closed.
              <ThreadPanel
                key={`${at}${open}`}
                reading={reading}
                channel={at}
                thread={open}
                presence={presence}
                files={files}
                pages={pages}
                menus={menus}
                onOpenReply={openReply}
                card={card}
                stop={composers.stop}
                pending={
                  <PlacePending
                    composers={composers}
                    stores={stores}
                    place={{ channel: at, thread: open }}
                  />
                }
                composer={
                  <PlaceComposer
                    composers={composers}
                    stores={stores}
                    place={{ channel: at, thread: open }}
                  />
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
          composer={
            shown !== undefined &&
            !onBoard && (
              <PlaceComposer composers={composers} stores={stores} place={{ channel: shown }} />
            )
          }
          onClosePanel={thread.close}
        >
          {onBoard ? (
            <SessionsBoard
              store={reading}
              answers={answers}
              stop={composers.stop}
              marks={shell.marks}
              chosen={open === undefined || at === undefined ? undefined : placeKey(at, open)}
              first={first}
              onOpen={(row) => thread.choose({ channel: row.channel, root: row.thread })}
              onChannel={(row) => {
                thread.choose({ channel: row.channel, root: row.thread });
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
              presence={presence}
              faulted={faulted}
              files={files}
              onOpenThread={thread.choose}
              onOpenReply={openReply}
              pages={pages}
              reveal={shell.reveal}
              menus={menus}
              pending={
                <PlacePending composers={composers} stores={stores} place={{ channel: shown }} />
              }
            />
          )}
        </Frame>
      </div>
      {at !== undefined && open !== undefined && (
        <ReadsDrawn store={reading} marks={shell.marks} channel={at} thread={open} />
      )}
      <StartCover done={uncovered} />
      <DeletionAlerts deletions={deletions} />
    </>
  );
}
