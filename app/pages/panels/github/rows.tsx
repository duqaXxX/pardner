/**
 * The rows of the GitHub panel's three lists: the box that ticks the item into the
 * panel's draft, the title with its pills, and the line under it. A title opens a card only where the panel is given one to open: else it is
 * text. Titles, names, labels and addresses are GitHub's text.
 */
import type { ReactNode } from "react";
import { referenceName } from "../../../composer-rules.ts";
import type { TickedItem } from "../../../host-interface.ts";
import { Pill } from "../../shared/components/pill.tsx";
import { Link } from "../../shared/markdown/inline.tsx";
import { showHidden, shown } from "../../shared/markdown/marks.ts";
import { address, type GithubCommit, type GithubPill, shortSha } from "./list.ts";

/** What a row's box reads and writes (`useTicks`). */
export interface Ticks {
  ticked(item: TickedItem): boolean;
  tick(item: TickedItem, on: boolean): void;
}

/** An address as a link: it asks before it opens, and stands in no attribute of the page. */
export const Address = ({ url, children }: { url: string; children: ReactNode }) => (
  <Link address={url}>{children}</Link>
);

/** One row of a list: its checkbox, its title with the pills, and the line under it. */
export function Row({
  item,
  title,
  ticks: { ticked, tick },
  open,
  spoken,
  pills = [],
  children,
}: {
  item: TickedItem;
  title: string;
  ticks: Ticks;
  /** Opens the item's card; none draws the title as text. */
  open: (() => void) | undefined;
  /** What a screen reader says of the title's button, where its text is not enough. */
  spoken?: string;
  pills?: readonly GithubPill[];
  /** The line under the title. */
  children: ReactNode;
}) {
  const on = ticked(item);
  const heading = showHidden(title);
  return (
    <li className="pd-github-row" data-ticked={on || undefined}>
      <input
        type="checkbox"
        aria-label={`Add ${shown(referenceName(item))} to message`}
        checked={on}
        onChange={(event) => tick(item, event.target.checked)}
      />
      <div className="pd-github-text">
        <div className="pd-github-heading">
          {open ? (
            <button type="button" className="pd-github-title" aria-label={spoken} onClick={open}>
              {heading}
            </button>
          ) : (
            <span className="pd-github-title">{heading}</span>
          )}
          {pills.map((pill, at) => (
            <Pill
              // biome-ignore lint/suspicious/noArrayIndexKey: the pills of a row have no state, and two labels may be of one name
              key={at}
              tone={pill.tone}
              {...(pill.spoken && { spoken: pill.spoken })}
              {...(pill.color && { color: pill.color })}
            >
              {pill.text}
            </Pill>
          ))}
        </div>
        {children}
      </div>
    </li>
  );
}

/** The line of a pull request or an issue: its number, which opens its page when its address is one to open, and the rest. */
export function Numbered({ number, line, url }: { number: number; line: string; url: string }) {
  const mark = `#${number}`;
  const page = address(url);
  return (
    <p className="pd-github-line pd-one-line">
      {page === undefined ? (
        line
      ) : (
        <>
          <span title={`Open ${mark} on GitHub`}>
            <Address url={page}>{mark}</Address>
          </span>
          {line.slice(mark.length)}
        </>
      )}
    </p>
  );
}

/** The line of a commit: its short sha, then `line`, its author and day. */
export const Hashed = ({ commit, line }: { commit: GithubCommit; line: string }) => (
  <p className="pd-github-line pd-one-line">
    <span className="pd-github-sha">{shortSha(commit.sha)}</span>
    {line}
  </p>
);
