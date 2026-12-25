/** The small composer's place while the place's window is open (`WindowStub`): one line and a link to the window, so that one draft is never in two fields. */
import { Pencil } from "../../shared/icons.tsx";
import { STUB } from "../model/window.ts";
import "./composer.css";

export function WindowStub({ show }: { show: (() => void) | undefined }) {
  return (
    <div className="pd-composer-stub" role="status">
      <Pencil />
      <span>{STUB.text}</span>
      <button type="button" aria-label={STUB.label} onClick={show}>
        {STUB.show}
      </button>
    </div>
  );
}
