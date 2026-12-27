/**
 * The cards over the main window: the file viewer's, with the file's own thread beside it, and the repository view's commit and item
 * cards, or a test page's card in their place. `useOverlays` answers which is up and closes them with their channel; `Overlays`
 * draws it.
 */
import { type ComponentProps, type ReactNode, useLayoutEffect, useSyncExternalStore } from "react";
import { PlaceComposer } from "../composer/view/place.tsx";
import type { SideSlots } from "../panels/column/column.tsx";
import { CommitCard } from "../panels/github/commit-card.tsx";
import { ItemCard } from "../panels/github/item-card.tsx";
import { useCardHoldsThread, ViewerCard } from "../panels/viewer/card.tsx";
import { homeOf } from "../panels/viewer/model.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { ThreadPanel } from "../thread/panel.tsx";
import type { Wiring } from "../thread/wiring.tsx";
import type { Subject } from "../thread-window/state.ts";
import type { Panels } from "./pairing-scope.ts";
import { openThread, type Shell } from "./state.ts";

/** The props of the main window's panel of the thread at a place. */
export type MainPanelOf = (
  place: Subject,
) => ReturnType<Wiring["panelOf"]> &
  Pick<ComponentProps<typeof ThreadPanel>, "agents" | "opened" | "onDetach">;

/**
 * Which card is over the window, the thread beside the viewer's file, and whether the window is `covered`; a card goes with its
 * channel, or with the `Repositories` page, whose cards are of any channel.
 */
export function useOverlays({
  reading,
  threadWindows,
  panels,
  shown,
  at,
  anyChannel,
  slots,
}: {
  reading: Shell["reading"];
  threadWindows: Shell["threadWindows"];
  panels: Panels;
  /** The channel on screen, which the viewer's card is of. */
  shown: Hex | undefined;
  /** The channel the column is on, which the repository view's cards are of. */
  at: Hex | undefined;
  /** The `Repositories` page is up: a card opened over it is of whichever channel's group. */
  anyChannel: boolean;
  slots: SideSlots | undefined;
}) {
  const { viewer } = panels;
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
  // The repository view's card open, of the channel on the column from the render itself: the close below runs after it.
  const { commit, item } = panels.github;
  // With no card and no channel both sides would be `undefined`.
  const ofColumn = (card: { place: { channel: Hex } } | undefined): boolean =>
    card !== undefined && (anyChannel || card.place.channel === at);
  const committing = useSyncExternalStore(commit.subscribe, () => ofColumn(commit.get()));
  const itemShown = useSyncExternalStore(item.subscribe, () => ofColumn(item.get()));
  const cardsOf = anyChannel ? "every channel" : at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the column's channel changes, or the page is left
  useLayoutEffect(
    () => () => {
      commit.close();
      item.close();
    },
    [commit, item, cardsOf],
  );
  // A slot written as `shown && <Card />` is no card while `shown` is false.
  const covered = viewed !== undefined || committing || itemShown || Boolean(slots?.card);
  return { viewed, viewedThread, beside, committing, itemShown, covered };
}

/** The card that is up, if any. */
export function Overlays({
  cards: { viewed, viewedThread, beside, committing, itemShown },
  panels,
  reading,
  host,
  composers,
  stores,
  mainPanelOf,
  slot,
}: {
  cards: ReturnType<typeof useOverlays>;
  panels: Panels;
  reading: Shell["reading"];
  host: Shell["host"];
  composers: Wiring["composers"];
  stores: Wiring["stores"];
  mainPanelOf: MainPanelOf;
  /** A test page's card, in the repository view's place. */
  slot: ReactNode;
}) {
  const { viewer } = panels;
  const { commit, item } = panels.github;
  return viewed ? (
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
            {...mainPanelOf(beside)}
            composer={<PlaceComposer composers={composers} stores={stores} place={beside} />}
            onClose={viewer.close}
            closeLabel="Close the viewer"
          />
        )
      }
    />
  ) : committing ? (
    <CommitCard card={commit} reading={reading} />
  ) : itemShown ? (
    <ItemCard card={item} reading={reading} />
  ) : (
    slot
  );
}
