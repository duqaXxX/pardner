/**
 * The bar over the main window while a relay answers with another key and no dial has reached the relay, and the question its button
 * asks (the Swift `OtherKeyBar` and `pairAgainAlert`). The question goes with the bar.
 */
import { useState } from "react";
import { Button } from "../shared/components/button.tsx";
import { Dialog } from "../shared/components/dialog.tsx";

/** The question `Pair again…` asks, on this bar and in Settings' Relay pane: Cancel is the default. */
export function PairAgainQuestion({
  open,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  return (
    <Dialog
      open={open}
      role="alertdialog"
      destructive
      title="Pair this Mac again?"
      confirmLabel="Pair Again"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        Do this only if you made your relay again. If you did not, this network may be answering in
        its place: change network or check the relay's address in Settings, Relay, and keep this
        pairing.
      </p>
      <p>Pairing again erases this Mac's keys, its pairing and the messages it has not sent.</p>
    </Dialog>
  );
}

export function OtherKeyBar({ onPairAgain }: { onPairAgain(): void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <div className="pd-otherkey">
        <p>Your relay answered with another key</p>
        <Button aria-label="Pair this Mac again" onClick={() => setAsking(true)}>
          Pair again…
        </Button>
      </div>
      <PairAgainQuestion
        open={asking}
        onConfirm={() => {
          setAsking(false);
          onPairAgain();
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
