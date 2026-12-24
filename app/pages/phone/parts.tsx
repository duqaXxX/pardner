/** What the phone's screens share: a screen's Back, the bar at its top, and a sheet from the bottom. */
import { type MouseEvent, type ReactNode, useEffect, useRef } from "react";
import { Dot } from "../shared/components/dot.tsx";
import { Markdown } from "../shared/markdown/view.tsx";
import type { Reply } from "../shared/rows/line.ts";

const BACK = "M10 3 5 8l5 5";
const CLOSE = "M4 4l8 8M12 4l-8 8";

/** A 16 by 16 glyph drawn by the path `d`. */
export const Glyph = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} className="phone-glyph" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** A screen's Back. */
export function BackButton({
  className,
  unread,
  onBack,
}: {
  /** Added to the button's own class. */
  className?: string;
  /** The dot of a reply not read in what Back returns to. */
  unread?: boolean;
  onBack(): void;
}) {
  return (
    <button
      type="button"
      className={className === undefined ? "phone-round" : `phone-round ${className}`}
      aria-label="Back"
      onClick={onBack}
    >
      <Glyph d={BACK} />
      {unread && <Dot />}
    </button>
  );
}

/** A click handler for the ground around a sheet, the element's own box: a tap inside the sheet is not one. */
export const onGround = (close: () => void) => (event: MouseEvent) => {
  if (event.target === event.currentTarget) close();
};

/** The bar at a screen's top: its Back, its title and a line under it. */
export function NavBar({
  title,
  sub,
  unread,
  onBack,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  /** As `BackButton`'s. */
  unread?: boolean;
  onBack(): void;
  children?: ReactNode;
}) {
  return (
    <header className="phone-nav">
      <BackButton onBack={onBack} {...(unread && { unread })} />
      <div className="phone-nav-titles">
        <h1>{title}</h1>
        {sub && <span className="phone-nav-sub">{sub}</span>}
      </div>
      {children}
    </header>
  );
}

/** A panel from the bottom over the screen, closed by its cross, the ground around it or Escape. */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: ReactNode;
  onClose(): void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a modal dialog on its own
    <dialog
      ref={dialog}
      className="phone-sheet"
      onClose={onClose}
      // The dialog's own box is the ground around the sheet.
      onClick={onGround(() => dialog.current?.close())}
    >
      <div className="phone-sheet-box">
        <div className="phone-sheet-head">
          <button
            type="button"
            className="phone-round"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <Glyph d={CLOSE} />
          </button>
          {/* A long title wraps, and one very long scrolls. */}
          <h2 className="scroll">{title}</h2>
        </div>
        <div className="phone-sheet-body scroll">{children}</div>
      </div>
    </dialog>
  );
}

/** All a failed hook printed, as the desktop's reply window draws it. */
export function ReplySheet({ reply, onClose }: { reply: Reply; onClose(): void }) {
  return (
    <Sheet title={<bdi>{reply.title}</bdi>} onClose={onClose}>
      <Markdown text={reply.output} />
    </Sheet>
  );
}
