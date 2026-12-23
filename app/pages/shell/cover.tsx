/**
 * The logo over the whole window while the app first reads the relay, so that the sidebar does not jump as the device list and the
 * sections arrive. It fades once and stays gone: hidden, it takes no pointer and is read by nothing.
 */
import { useState } from "react";
import { Logo } from "../shared/logo.tsx";
import "../shared/components/spinner.css";
import "./cover.css";

/**
 * Whether `ready` has been true once in this page's life, as the cover goes and does not come back. `onFirst` runs in the render that
 * first finds it so.
 */
export function useOnce(ready: boolean, onFirst?: () => void): boolean {
  const [been, setBeen] = useState(false);
  if (ready && !been) {
    setBeen(true);
    onFirst?.();
  }
  return been;
}

export const StartCover = ({ done }: { done: boolean }) => (
  <div className="pd-cover" data-done={done || undefined} role="img" aria-label="Loading">
    <Logo size={72} />
    <span className="pd-spinner" />
  </div>
);
