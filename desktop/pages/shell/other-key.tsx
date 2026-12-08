/**
 * The bar over the main window while a relay answers with another key and no dial has reached the relay, and the question its button
 * asks (the Swift `OtherKeyBar` and `pairAgainAlert`): Cancel is the default. The question goes with the bar.
 */
import { useState } from "react";
import { Button } from "../shared/components/button.tsx";
import { Dialog } from "../shared/components/dialog.tsx";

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
      <Dialog
        open={asking}
        role="alertdialog"
        destructive
        title="Pair this Mac again?"
        confirmLabel="Pair Again"
        onConfirm={() => {
          setAsking(false);
          onPairAgain();
        }}
        onCancel={() => setAsking(false)}
      >
        <p>
          Do this only if you made your relay again. If you did not, this network may be answering
          in its place: change network or check the relay's address in Settings, Relay, and keep
          this pairing.
        </p>
        <p>Pairing again erases this Mac's keys, its pairing and the messages it has not sent.</p>
      </Dialog>
    </>
  );
}
