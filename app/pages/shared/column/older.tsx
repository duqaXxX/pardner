/**
 * The row over the messages the pages reached, while older ones may exist: a spinner while a page is unanswered, and the history is told
 * while the row shows, which asks the next pages.
 */
import { useEffect, useRef } from "react";
import type { History } from "../reading/history.ts";
import type { Hex } from "../reading/ids.ts";
import "../components/spinner.css";

/** Whether what `list` holds under `row` is at least as tall as the list. */
function filled(row: Element, list: Element): boolean {
  const under =
    list.scrollHeight -
    list.scrollTop -
    (row.getBoundingClientRect().bottom - list.getBoundingClientRect().top);
  return under >= list.clientHeight;
}

export function OlderRow({
  pages,
  channel,
  thread,
  rows,
  gap = false,
  asking,
}: {
  pages: History;
  channel: Hex;
  /** The key of the thread whose replies the list holds; none for the channel's own list. */
  thread?: string;
  /** The messages the list holds under this row. */
  rows: number;
  /** Messages stand above the row too, so that it can stay on screen while older ones arrive under it. */
  gap?: boolean;
  asking: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const watched = useRef(false);
  // Watched anew when the list grew, as a new row would be: one still on screen is then told again, and its first report
  // comes after the list has been put back under the reader. The history counts the two calls, so each `scrolledToTop` has its
  // `leftTop`, the one of the cleanup too: a disconnected observer says nothing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rows` is when to watch anew
  useEffect(() => {
    const key = thread === undefined ? { channel } : { channel, thread };
    const element = row.current as HTMLDivElement;
    const list = element.closest(".pd-list") as Element;
    const again = watched.current;
    watched.current = true;
    let reported = false;
    let shows = false;
    let told = false;
    const tell = () => {
      told = true;
      pages.scrolledToTop(key);
    };
    // A row kept quiet on screen is told of after all once the list can no longer scroll it off: a taller window, less under it.
    const sizes = new ResizeObserver(() => {
      if (shows && !told && !filled(element, list)) tell();
    });
    const seen = new IntersectionObserver((entries) => {
      const first = !reported;
      reported = true;
      const now = entries.at(-1)?.isIntersecting ?? false;
      if (now === shows) return;
      shows = now;
      if (!now) {
        if (told) pages.leftTop(key);
        told = false;
        return;
      }
      // A row with messages above it that stayed on screen under a screenful of them (a thread brought to the top, a page that
      // landed under it): it did not come on screen, and telling again would ask page after page with the reader still.
      if (first && again && gap && filled(element, list)) {
        sizes.observe(list);
        sizes.observe(list.firstElementChild as Element);
      } else tell();
    });
    seen.observe(element);
    return () => {
      seen.disconnect();
      sizes.disconnect();
      if (told) pages.leftTop(key);
    };
  }, [pages, channel, thread, rows]);
  return (
    <div ref={row} className="pd-older">
      {asking && <span className="pd-spinner" role="img" aria-label="Loading older messages" />}
    </div>
  );
}
