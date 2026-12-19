/**
 * A prompt the channel draws as its session's title: the title, the button of a popover with the message as it was written, and how many
 * files it holds. The popover draws its content when it is first opened, so that a channel of titles draws no prompt twice, and keeps it:
 * the question a link asks is a modal, which closes the popover and must not go with it.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "../shared/components/button.tsx";
import { showsFiles } from "../shared/files/rules.ts";
import { copyText } from "../shared/markdown/host.ts";
import type { Message } from "../shared/reading/message.ts";
import { shownText } from "../shared/reading/naming.ts";

const LABEL = "Original message";

export function TitledPrompt({
  title,
  message,
  bot,
  tinted,
  children,
}: {
  /** The session's title as `shownSessionTitle` marks it. */
  title: string;
  message: Message;
  bot: boolean;
  /** As `MessageRowProps.tinted`. */
  tinted: boolean;
  /** The message as it was written; `close` hides the popover, for what opens something else over the channel. */
  children(close: () => void): ReactNode;
}) {
  const id = useId();
  const anchor = `--pd-original-${id.replace(/[^a-zA-Z0-9]/g, "")}`;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const close = () => box.current?.hidePopover();
  const words = shownText(message);
  const files = showsFiles(message.body, message.files, bot) ? message.files.length : 0;
  // The popover's own Escape: one that went on would close the thread's panel too (`frame.tsx`). On the document, since a selection or a
  // Tab past `Copy` leaves the keyboard outside the popover.
  useEffect(() => {
    if (!open) return;
    const keyed = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (!box.current?.matches(":popover-open")) return;
      event.preventDefault();
      box.current.hidePopover();
    };
    document.addEventListener("keydown", keyed);
    return () => document.removeEventListener("keydown", keyed);
  }, [open]);
  return (
    <>
      <div className={tinted ? "pd-msg-body pd-msg-tinted pd-titled" : "pd-msg-body pd-titled"}>
        <bdi className="pd-titled-title">{title}</bdi>
        <Button
          kind="icon"
          popoverTarget={id}
          aria-label={LABEL}
          title={LABEL}
          style={{ anchorName: anchor }}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M2.5 4h11M2.5 8h11M2.5 12h7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </Button>
        {files > 0 && (
          <span className="pd-titled-files">{files === 1 ? "1 file" : `${files} files`}</span>
        )}
      </div>
      <div
        ref={box}
        id={id}
        popover="auto"
        className="pd-original scroll"
        tabIndex={-1}
        style={{ positionAnchor: anchor }}
        onToggle={(event) => {
          setOpen(event.newState === "open");
          if (event.newState === "open") setDrawn(true);
        }}
      >
        {drawn && (
          <>
            {children(close)}
            {words !== "" && (
              <div className="pd-original-actions">
                <Button onClick={() => copyText(words)}>Copy</Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
