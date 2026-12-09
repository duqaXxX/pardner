/**
 * The main window (P3, unit S5): nothing until this Mac is paired, then the start cover over the frame with the sidebar and its usage
 * boxes, the other-key bar, the shown channel's conversation under its header, or the empty window, the open thread's panel beside it, and
 * the deletion's alerts. The parts that come later each take one import and one slot here: the sessions board (P6), the composer (P7), the
 * pairing's screens in the gate (P9).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Conversation } from "../conversation/conversation.tsx";
import { ChannelHeader } from "../conversation/header.tsx";
import { Frame } from "../frame.tsx";
import { opensReply } from "../reply/open.ts";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { createDeletions } from "../shared/deletion/deletions.ts";
import { channelAsk, personDevices } from "../shared/deletion/offer.ts";
import { createFileStore } from "../shared/files/files.tsx";
import type { History } from "../shared/reading/history.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { UsageBoxes } from "../shared/usage/boxes.tsx";
import { EmptyWindow } from "../sidebar/empty.tsx";
import { asksPairAgain } from "../sidebar/model/light.ts";
import { shownChannel } from "../sidebar/model/selection.ts";
import { creatingLine } from "../sidebar/model/tree.ts";
import { Sidebar } from "../sidebar/sidebar.tsx";
import { ThreadPanel } from "../thread/panel.tsx";
import { useChoice } from "./choice.ts";
import { StartCover } from "./cover.tsx";
import { OtherKeyBar } from "./other-key.tsx";
import { openThread, type Shell } from "./state.ts";
import "./shell.css";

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
  if (link.phase.is !== "starting" && paired !== (link.phase.is === "paired")) {
    setPaired(!paired);
    if (paired) setDeletions(newDeletions());
  }

  useEffect(() => {
    if (paired) pages?.show(shown);
  }, [pages, paired, shown]);

  useEffect(() => thread.follow(choice), [thread, choice]);
  const held = useSyncExternalStore(thread.subscribe, thread.get);
  // The key alone is read here: a streamed part renders the conversation, not the whole window.
  const open = useSyncExternalStore(reading.subscribe, () =>
    openThread(reading.snapshot().reading, held, shown),
  );
  useEffect(() => {
    if (!paired) return;
    pages?.open(
      shown === undefined || open === undefined ? undefined : { channel: shown, thread: open },
    );
  }, [pages, paired, shown, open]);

  // The fetched images of one pairing: they go with it, once its views are gone.
  const [files] = useState(() => createFileStore(host));
  useEffect(() => {
    // Every end of a pairing takes the frame away (`unpaired`, `removed`, a fault); a link that restarts does not.
    if (!paired) files.drop();
  }, [files, paired]);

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
            shown === undefined ? undefined : (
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
              {...(shown !== undefined && { chosen: shown })}
              onChoose={choose}
              onDelete={deleteChannel}
              foot={<UsageBoxes store={reading} devices={link.devices} />}
            />
          }
          panel={
            shown === undefined || open === undefined ? undefined : (
              // A panel of its own for each thread: it opens at its end, with its task list closed.
              <ThreadPanel
                key={`${shown}${open}`}
                reading={reading}
                channel={shown}
                thread={open}
                presence={presence}
                files={files}
                pages={pages}
                menus={menus}
                onOpenReply={openReply}
                onClose={thread.close}
              />
            )
          }
          onClosePanel={thread.close}
        >
          {shown === undefined ? (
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
            />
          )}
        </Frame>
      </div>
      <StartCover done={uncovered} />
      <DeletionAlerts deletions={deletions} />
    </>
  );
}
