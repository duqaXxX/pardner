/**
 * The composer window's page (`ComposerWindowContent`): the place's card filling the window, with its title. The draft is the main process's, which
 * the card reads and sets as the small composer does; closing the window loses nothing, and a send ends it (the main process closes it).
 */
import { useEffect, useSyncExternalStore } from "react";
import type { Place } from "../model/place.ts";
import { windowTitle } from "../model/window.ts";
import type { Composers } from "./composers.ts";
import type { Stores } from "./hooks.ts";
import { PlaceComposer } from "./place.tsx";
import "./window.css";

export function ComposerWindowPage({
  composers,
  stores,
  place,
}: {
  composers: Composers;
  stores: Stores;
  place: Place;
}) {
  const { reading } = stores;
  const title = useSyncExternalStore(reading.subscribe, () =>
    windowTitle(place, reading.snapshot().reading),
  );
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <main className="pd-composer-window">
      <PlaceComposer composers={composers} stores={stores} place={place} inWindow />
    </main>
  );
}
