/**
 * What a page that draws a thread's panel wires around it, for the main window's shell and a thread's own window (#115): the answers on
 * the request cards, the composers, the fetched files, what a click on a file or a path opens, the menus, the note and the reply's
 * window, with the read mark of a thread on screen. Each page brings its own stores, viewer and deletion model.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { HostApi } from "../../host-interface.ts";
import { inFrame } from "../composer/view/animation-frame.ts";
import { type ComposersDeps, createComposers } from "../composer/view/composers.ts";
import { opensComposer } from "../composer/view/expand.ts";
import { webField } from "../composer/view/web-field.ts";
import type { Viewer } from "../panels/viewer/model.ts";
import type { Openers } from "../panels/viewer/openers.ts";
import { opensReply } from "../reply/open.ts";
import type { ReadMarks } from "../requests/board/read-marks.ts";
import { createAnswers } from "../requests/cards/store.ts";
import { RequestCard } from "../requests/cards/view.tsx";
import type { Menus } from "../shared/column/context-menu.ts";
import type { Deletions } from "../shared/deletion/deletions.ts";
import { personDevices } from "../shared/deletion/offer.ts";
import { createFileStore } from "../shared/files/files.tsx";
import { activeBotsOf } from "../shared/presence.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { Message } from "../shared/reading/message.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { threadStatus } from "../shared/state/control.tsx";
import type { ThreadLink } from "../shell/state.ts";

/** The link's state as a page holds it, of which the thread's parts read `ThreadLink`. */
export interface ThreadLinkStore {
  get(): ThreadLink;
  subscribe(listener: () => void): () => void;
}

/** `host`, `reading` and `link` are read once, at the first render: they are one for the page's life. */
export function useThreadWiring({
  host,
  reading,
  link,
  viewer,
  deletions,
  marks,
  sending,
}: {
  host: HostApi;
  reading: ReadingStore;
  link: ThreadLinkStore;
  /** What a click on a file or on a call's path opens in. */
  viewer: Viewer;
  deletions: Deletions;
  marks: ReadMarks;
  /** Hears a send of a channel's own composer that opens a thread, in a window that has one. */
  sending?: ComposersDeps["sending"];
}) {
  const { light, present, devices } = useSyncExternalStore(link.subscribe, link.get);
  // What the owner chose and answered on the cards: above the panel, which unmounts when it is closed.
  const [answers] = useState(() => createAnswers({ host, reading, link }));
  const card = useCallback(
    (request: Message) => <RequestCard answers={answers} request={request} />,
    [answers],
  );

  // One controller for each place the window has shown, and the stores they read their world from.
  const stores = useMemo(() => ({ reading, link }), [reading, link]);
  // What a thread's note and state are written through: the head writes both, a channel's summary and a board's row the state.
  const notes = useMemo(() => ({ host, link, marks }), [host, link, marks]);
  const [composers] = useState(() =>
    createComposers({
      host,
      ...(sending && { sending }),
      frame: inFrame,
      field: webField,
      // Control-G, the window button and the stub's `Show`: the place's window of its own.
      expand: opensComposer(host),
      // A bare `/bind` leads to the channel's settings, as the sidebar's `Channel Settings…` does.
      openSettings: (channel) =>
        void host
          .openWindow({ content: { kind: "form", form: { is: "settings", channel } } })
          .catch(() => {}),
      world: () => {
        const { devices, channels } = link.get();
        return { reading: reading.snapshot().reading, devices, channels };
      },
      changes: (listener) => {
        const offReading = reading.subscribe(listener);
        const offLink = link.subscribe(listener);
        return () => {
          offReading();
          offLink();
        };
      },
    }),
  );

  // The fetched images of one pairing.
  const [files] = useState(() => createFileStore(host));

  const activeBots = useMemo(() => activeBotsOf(devices), [devices]);
  // One object while nothing it holds changes: the board is built again when it is another.
  const presence = useMemo(() => ({ light, present, activeBots }), [light, present, activeBots]);
  // What a click on a file or on a call's path opens, and whose text files show their first lines.
  const opens = useMemo<Openers>(
    () => ({
      open: viewer.open,
      bots: activeBots,
      devices: new Set(devices?.rows.flatMap((row) => (row.active ? [row.id] : []))),
    }),
    [viewer, activeBots, devices],
  );
  const openReply = useMemo(() => opensReply(host), [host]);
  const menus: Menus = {
    host,
    devices: () => {
      const list = link.get().devices;
      return list ? personDevices(list) : new Set<Hex>();
    },
    onDelete: deletions.request,
    status: threadStatus(reading, notes),
  };

  return {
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
  };
}

/** Marks the thread read while a panel draws it and at each new reply of it, whatever else the window shows (nothing is drawn). */
export function ReadsDrawn({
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
