import { Fragment, type KeyboardEvent, type ReactNode } from "react";
import { chorded } from "../chorded.ts";
import { useAskToOpen } from "./link-question.tsx";
import type { Inline } from "./tree.ts";

/** One run as the elements its styles ask for, the text as the one child. */
function Run({ inline }: { inline: Inline }) {
  let node: ReactNode = inline.text;
  if (inline.code) node = <code className={`pd-md-span pd-md-span-${inline.code}`}>{node}</code>;
  if (inline.strong) node = <strong>{node}</strong>;
  if (inline.emphasis) node = <em>{node}</em>;
  if (inline.strike) node = <del>{node}</del>;
  return node;
}

/**
 * A link as inline text with the link role, so that a label longer than the line breaks across lines as the text
 * around it does (a `button` is an inline block that moves whole to the next line). Click, Enter and Space ask
 * whether to open its address; the address is in no attribute and no text of the page. A key that asked is
 * stopped, so that its own press and release do not reach the Open button the focus moves to, and so are the repeats
 * of a key held down (each would ask again, and the question's focus would hand them to Open). A click that ends a
 * selection made inside the label, and Enter or Space held with Ctrl, Meta or Alt, are the owner's own gestures
 * (copying the label, a shortcut) and ask nothing.
 */
export function Link({ address, children }: { address: string; children: ReactNode }) {
  const ask = useAskToOpen();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (chorded(event)) return;
    event.preventDefault();
    if (!event.repeat) ask(address);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an `a` needs an `href`, and the address stays out of every attribute
    <span
      role="link"
      tabIndex={0}
      className="pd-md-link"
      onClick={() => {
        if (window.getSelection()?.isCollapsed !== false) ask(address);
      }}
      onKeyDown={onKeyDown}
    >
      {children}
    </span>
  );
}

/**
 * The runs of a paragraph, a heading, a cell or a refused text, in order. A link is the runs that follow one another
 * with the same index in `links`, so a label with a styled word is one link, one tab stop. An index that names no
 * address (the parser never makes one) is drawn as text. `inert` (a table's preview, which a click opens) draws a
 * link in its colour with nothing to press or to reach.
 */
export function Runs({
  inlines,
  links,
  inert = false,
}: {
  inlines: readonly Inline[];
  links: readonly string[];
  inert?: boolean;
}) {
  const out: ReactNode[] = [];
  for (let at = 0; at < inlines.length; ) {
    const link = inlines[at]?.link;
    const address = link === undefined ? undefined : links[link];
    let end = at + 1;
    while (address !== undefined && inlines[end]?.link === link) end++;
    // A run has no identity of its own: the list is replaced whole when the text changes.
    const runs = inlines.slice(at, end).map((inline, run) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: runs are never reordered, only replaced with their text
      <Run key={run} inline={inline} />
    ));
    out.push(
      address === undefined ? (
        <Fragment key={at}>{runs}</Fragment>
      ) : inert ? (
        <span key={at} className="pd-md-link">
          {runs}
        </span>
      ) : (
        <Link key={at} address={address}>
          {runs}
        </Link>
      ),
    );
    at = end;
  }
  return out;
}
