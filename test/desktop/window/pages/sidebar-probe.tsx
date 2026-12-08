// The probe list of the sidebar contract (plan 2.6): one memoised row for each channel a sidebar source holds, counting each time a row's
// function runs. A source that keeps the objects of what did not change renders no row for a delivery that changes no count. React's
// `Profiler` reports nothing in the production build these pages are built as, so the rows count themselves.
import { memo, useCallback, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Hex } from "../../../../desktop/pages/shared/reading/ids.ts";
import type {
  SidebarChannel,
  SidebarSource,
} from "../../../../desktop/pages/shared/reading/sidebar-types.ts";

export const rendered = new Map<Hex, number>();

const Row = memo(function Row({ channel }: { channel: SidebarChannel }) {
  rendered.set(channel.id, (rendered.get(channel.id) ?? 0) + 1);
  return (
    <li data-id={channel.id}>
      {channel.id.slice(0, 8)} {channel.waiting}
    </li>
  );
});

function List({ source }: { source: SidebarSource }) {
  // Called on the source, never detached: a class source reads `this`.
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source]);
  const snapshot = useSyncExternalStore(subscribe, () => source.get());
  return (
    <ul>
      {snapshot.channels.map((channel) => (
        <Row key={channel.id} channel={channel} />
      ))}
    </ul>
  );
}

/** Draws the probe list of `source` in `container`. */
export function mountProbe(source: SidebarSource, container: HTMLElement): void {
  createRoot(container).render(<List source={source} />);
}
