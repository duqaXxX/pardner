/**
 * The logo over the whole window while the app first reads the relay, so that the sidebar does not jump as the device list and the
 * sections arrive (the Swift `StartCover`). It fades once and stays gone: hidden, it takes no pointer and is read by nothing.
 */
import { Logo } from "../shared/logo.tsx";
import "../shared/components/spinner.css";

export const StartCover = ({ done }: { done: boolean }) => (
  <div className="pd-cover" data-done={done || undefined} role="img" aria-label="Loading">
    <Logo size={72} />
    <span className="pd-spinner" />
  </div>
);
