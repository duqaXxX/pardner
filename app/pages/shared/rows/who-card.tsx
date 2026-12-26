/**
 * The card of a bot that has a description: its picture, name and description, a popover under its mark. The browser opens and
 * closes it (`popoverTarget` on the mark and on the name, a press outside, Escape).
 */
import { type ReactNode, useState } from "react";
import { Avatar } from "../avatar.tsx";

/** The text of a sender's card: only a bot that has a description has one. */
export const cardText = (bot: boolean, description: string | undefined): string | undefined =>
  bot ? description : undefined;

/** The button of the mark that opens the card `id`: the pointer's way to it alone, the keyboard and a screen reader have another beside it. */
export function WhoMark({ id, children }: { id: string; children?: ReactNode }) {
  return (
    <button
      type="button"
      className="pd-who pd-who-mark"
      popoverTarget={id}
      tabIndex={-1}
      aria-hidden="true"
    >
      {children}
    </button>
  );
}

export function WhoCard({
  id,
  name,
  markName,
  pictures,
  description,
}: {
  id: string;
  name: string;
  markName: string;
  pictures?: readonly Uint8Array[] | undefined;
  description: string;
}) {
  // Drawn only while it is open: a column has many heads, and each picture drawn makes its own `blob:`.
  const [open, setOpen] = useState(false);
  return (
    <div
      id={id}
      popover="auto"
      className="pd-who-card"
      onBeforeToggle={(event) => setOpen(event.newState === "open")}
    >
      {open && (
        <>
          <div className="pd-who-card-head">
            <Avatar name={markName} pictures={pictures} bot size={64} />
            <bdi className="pd-who-card-name">{name}</bdi>
          </div>
          <bdi className="pd-who-card-text">{description}</bdi>
        </>
      )}
    </div>
  );
}
