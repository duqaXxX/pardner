/**
 * The composer's parts of one place, as the shell and a thread's window mount them: the card under the conversation or the thread, and the rows on their way in
 * the list's own slot. Both are drawn from the place's controller, which the window's registry makes once.
 */
import { useEffect } from "react";
import type { Place } from "../model/place.ts";
import { Composer, type ComposerTool } from "./card.tsx";
import type { Composers } from "./composers.ts";
import { type Stores, useComposer } from "./hooks.ts";
import { PendingRows } from "./pending.tsx";
import { WindowStub } from "./stub.tsx";

interface PlaceProps {
  composers: Composers;
  stores: Stores;
  place: Place;
}

/**
 * The card of a place, or in the small composer the stub while the place's window has the draft. In the window itself (`inWindow`) the card
 * fills the window, whatever the store says of the window being open: it is the one that is.
 */
export function PlaceComposer({
  composers,
  stores,
  place,
  inWindow = false,
  tools,
  phone = false,
}: PlaceProps & {
  inWindow?: boolean;
  tools?: ReadonlySet<ComposerTool> | undefined;
  phone?: boolean;
}) {
  const controller = composers.of(place);
  const field = composers.part(place);
  const open = composers.expand && (() => composers.expand?.(place));
  // The first read, and its second chance when it failed: once for a mount and for each controller (a loaded or loading place asks nothing).
  useEffect(() => void controller.load(), [controller]);
  const { window } = useComposer(controller);
  if (window && !inWindow) return <WindowStub show={open} />;
  return (
    <Composer
      controller={controller}
      stores={stores}
      field={field}
      inWindow={inWindow}
      tools={tools}
      phone={phone}
      {...(!inWindow && open && { expand: open })}
    />
  );
}

export function PlacePending({
  composers,
  stores,
  place,
  phone = false,
}: PlaceProps & { phone?: boolean }) {
  const controller = composers.of(place);
  useEffect(() => void controller.load(), [controller]);
  return (
    <PendingRows
      controller={controller}
      stores={stores}
      thread={place.thread !== undefined}
      phone={phone}
    />
  );
}
