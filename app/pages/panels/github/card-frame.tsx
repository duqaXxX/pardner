/**
 * The card of the repository view over the main window, a commit's or an
 * item's: the viewer's scrim, card, arrows and bar, with a title row, a body that starts at its top for each entry, and the card's keys.
 * The window under it is `inert`. A click on the scrim does nothing.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "../../shared/components/button.tsx";
import { CloseButton } from "../../shared/components/close-button.tsx";
import { useTextHost } from "../../shared/markdown/host.ts";
import { LinkQuestion, useAskToOpen } from "../../shared/markdown/link-question.tsx";
import { CardArrows, useCardKeys } from "../viewer/card-keys.tsx";
import "../viewer/viewer.css";
import "./card-frame.css";

/** The button to the entry's page, which asks before it opens; the address is in no attribute of the page. */
function OpenPage({ url, words }: { url: string; words: string }) {
  const ask = useAskToOpen();
  return <Button onClick={() => ask(url)}>{words}</Button>;
}

/** A card over the window: its scrim, header, close button, arrows, keys and the content it is given. */
export function CardFrame({
  noun,
  title,
  line,
  entry,
  link,
  linkWords,
  read,
  position,
  onClose,
  previous,
  next,
  children,
}: {
  /** What the entry is: `commit`, `issue` or the host's word for a change request. */
  noun: string;
  title: ReactNode;
  /** What stands under the title. */
  line: ReactNode;
  /** The entry shown: another one's title and body are drawn from the top. */
  entry: string;
  /** The entry's page, an `https` address; none draws no button. */
  link: string | undefined;
  /** The words of that button; a commit's page is built on github.com alone. */
  linkWords: string;
  /** When the list the entry was copied from was read, in words. */
  read?: string | undefined;
  /** `3 of 30`; none for an entry of no list. */
  position: string | undefined;
  onClose(): void;
  /** The move to the neighbour, none past an end. */
  previous: (() => void) | undefined;
  next: (() => void) | undefined;
  children: ReactNode;
}) {
  const card = useRef<HTMLElement>(null);
  const heading = useId();
  useCardKeys(onClose, (step) => (step === -1 ? previous : next));
  // The card takes the keys as it appears, and again when what had them goes: an arrow at an end, or a button of the entry left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again as the entry changes
  useEffect(() => {
    if (!card.current?.contains(document.activeElement)) card.current?.focus();
  }, [entry]);
  // What had the focus as the card was opened takes it back as it closes: the window under the card was inert, which dropped it.
  // Read as the card is first drawn, before the window is.
  const [opener] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus();
    },
    [opener],
  );
  const close = `Close the ${noun}`;
  const host = useTextHost();
  return (
    <LinkQuestion host={host}>
      <div className="pd-viewer">
        <section
          ref={card}
          className="pd-viewer-card pd-github-card"
          aria-labelledby={heading}
          tabIndex={-1}
        >
          <header className="pd-github-card-head">
            <h2 key={entry} id={heading} className="scroll">
              {title}
            </h2>
            {line}
            <CloseButton label={close} onClose={onClose} />
          </header>
          <div className="pd-github-card-middle">
            <div key={entry} className="pd-github-card-body scroll">
              {children}
            </div>
            <CardArrows noun={noun} previous={previous} next={next} />
          </div>
          <footer className="pd-viewer-bar">
            {link !== undefined && <OpenPage url={link} words={linkWords} />}
            {read !== undefined && <span className="pd-github-card-read pd-one-line">{read}</span>}
            {position !== undefined && <span className="pd-github-card-position">{position}</span>}
          </footer>
        </section>
      </div>
    </LinkQuestion>
  );
}
