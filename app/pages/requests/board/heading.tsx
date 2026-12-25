/**
 * The words of a channel's heading over its sessions, which the desktop's board and the iPhone's list both draw, each in a line of its own
 * with its chevron: the sections, `#channel`, the bot and the count of its sessions there, and, shut, when the newest moved. And the bot a
 * row says beside its time.
 */
import { Counting } from "../../shared/components/counting.tsx";
import type { Row } from "./rows.ts";
import { type Section, useTimeWords } from "./sessions.ts";
import "./heading.css";

/** The time of a shut heading's newest session. */
function Last({ row }: { row: Row }) {
  return <span className="pd-place-last">last {useTimeWords(row)}</span>;
}

/** What `section`'s heading says; `counting`: a thread is on its way, so that its count may lack it. */
export function HeadingWords({
  section: { name, path, bot, count, fold },
  counting,
}: {
  section: Section;
  counting: boolean;
}) {
  const dot = (
    <span className="pd-place-dot" aria-hidden="true">
      ·
    </span>
  );
  return (
    <>
      <span className="pd-place-words">
        {path.length > 0 && (
          <span className="pd-place-path pd-one-line">
            <bdi>{path.map((section) => `${section} › `).join("")}</bdi>
          </span>
        )}
        <bdi className="pd-place-channel pd-one-line">{name}</bdi>
        {bot !== undefined && (
          <>
            {dot}
            <bdi className="pd-place-bot pd-one-line">{bot}</bdi>
          </>
        )}
      </span>
      {count !== undefined && (
        <>
          {dot}
          <span className="pd-place-count">
            {counting ? <Counting /> : count === 1 ? "1 session" : `${count} sessions`}
          </span>
        </>
      )}
      {fold?.shut && <Last row={fold.newest} />}
    </>
  );
}

/** The bot of a row whose heading names none, beside its time: a long name is cut. */
export const RowBot = ({ bot, className = "" }: { bot: string; className?: string }) => (
  <bdi className={`pd-row-bot pd-one-line ${className}`}>{bot}</bdi>
);
