/**
 * The top of the list while older messages may exist (`OlderRow.swift`): a spinner while a page is unanswered, and the history is told
 * while the row shows, which asks the next pages.
 */
import { useEffect, useRef } from "react";
import type { History } from "../reading/history.ts";
import type { Hex } from "../reading/ids.ts";
import "../components/spinner.css";

export function OlderRow({
  pages,
  channel,
  thread,
  rows,
  asking,
}: {
  pages: History;
  channel: Hex;
  /** The key of the thread whose replies the list holds; none for the channel's own list. */
  thread?: string;
  /** The messages the list holds. */
  rows: number;
  asking: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  // Watched anew when the list grew, as Swift makes its row anew: one still on screen is then told again, and its first report
  // comes after the list has been put back under the reader. The history counts the two calls, so each `scrolledToTop` has its
  // `leftTop`, the one of the cleanup too: a disconnected observer says nothing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rows` is when to watch anew
  useEffect(() => {
    const key = thread === undefined ? { channel } : { channel, thread };
    let shows = false;
    const seen = new IntersectionObserver((entries) => {
      const now = entries.at(-1)?.isIntersecting ?? false;
      if (now === shows) return;
      shows = now;
      if (now) pages.scrolledToTop(key);
      else pages.leftTop(key);
    });
    seen.observe(row.current as HTMLDivElement);
    return () => {
      seen.disconnect();
      if (shows) pages.leftTop(key);
    };
  }, [pages, channel, thread, rows]);
  return (
    <div ref={row} className="pd-older">
      {asking && <span className="pd-spinner" role="img" aria-label="Loading older messages" />}
    </div>
  );
}
