import { createContext, type ReactNode, type SyntheticEvent, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { shown } from "../../../../src/notification/marks.ts";
import type { HostApi } from "../../../host-interface.ts";
import { Dialog } from "../components/dialog.tsx";
import { openAddress } from "./host.ts";
import { hostOf } from "./links.ts";
import "./link-question.css";

const Ask = createContext<(address: string) => void>(() => {});

/** What a link calls when the owner follows it: it asks the question below and opens nothing itself. */
export const useAskToOpen = () => useContext(Ask);

const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * The confirmation before a link opens (design 2.4): "Open this link?" with the address and,
 * on a line of its own, its host, then Cancel and Open. Open asks the host to open the address of the parse result's
 * list; Cancel and Escape open nothing. The address and the host are text children, so nothing in them is read as
 * markup. The dialog is made only while a question is open, and the platform gives the focus back to the link.
 * It is drawn in the page's body, and its React events stop at it, so that what holds the message (a thread's row
 * with its own click and key handlers) never hears the owner answer the question.
 */
export function LinkQuestion({
  host,
  children,
}: {
  host: Pick<HostApi, "openLink">;
  children: ReactNode;
}) {
  const [asked, setAsked] = useState<string>();
  return (
    <Ask value={setAsked}>
      {children}
      {asked !== undefined &&
        createPortal(
          // biome-ignore lint/a11y/noStaticElementInteractions: it only stops the events, nothing here acts on them
          <div onClick={stop} onKeyDown={stop} onKeyUp={stop}>
            <Dialog
              open
              role="alertdialog"
              title="Open this link?"
              confirmLabel="Open"
              onConfirm={() => {
                openAddress(host, asked);
                setAsked(undefined);
              }}
              onCancel={() => setAsked(undefined)}
            >
              <div className="pd-link-question-address scroll">{shown(asked)}</div>
              <div>Host: {hostOf(asked)}</div>
            </Dialog>
          </div>,
          document.body,
        )}
    </Ask>
  );
}
