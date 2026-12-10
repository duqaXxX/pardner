/**
 * The viewer over the main window (`FileOverlay` and `MainWindow.viewer` of the Swift app): a card over a scrim that covers the window, the
 * file with its thread on the right, the arrows through the thread's files and the card's keys. The window under it is `inert`. No `<dialog>`:
 * the card holds a thread with menus. A click on the scrim does nothing.
 */
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { HostApi } from "../../../host-interface.ts";
import { Button } from "../../shared/components/button.tsx";
import { Dialog } from "../../shared/components/dialog.tsx";
import { shown } from "../../shared/markdown/marks.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { CardArrows, useCardKeys } from "./card-keys.tsx";
import {
  neighbourOf,
  type Viewer,
  type ViewerShot,
  type ViewerTarget,
  type ViewerView,
  viewOf,
} from "./model.ts";
import { FileViewer, type ViewerHost } from "./viewer.tsx";
import { openInWindow } from "./window-content.ts";

/** The least a card is wide to hold the thread beside the file: 400 for the file, the divider and 380 for the thread. */
const HOLDS_THREAD = 781;
/** The card's inset from the window's sides, each. */
const INSET = 8;

const resized = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

/** Whether the card is wide enough for the thread, which the shell asks to draw the thread's composer once. */
export const useCardHoldsThread = (): boolean =>
  useSyncExternalStore(resized, () => window.innerWidth - 2 * INSET >= HOLDS_THREAD);

/** The bar's `Open in a window`, which waits for the file: the window is given what the card holds. */
function OpenInWindow({
  viewer,
  host,
  target,
  view,
}: {
  viewer: Viewer;
  host: Pick<HostApi, "openWindow">;
  target: ViewerTarget;
  view: ViewerView;
}) {
  const [failed, setFailed] = useState(false);
  const { file } = view;
  return (
    <>
      <Button
        disabled={!file}
        onClick={async () => setFailed(!(await openInWindow(viewer, host, target, view)))}
      >
        Open in a window
      </Button>
      {failed && file && (
        <Dialog
          open
          role="alertdialog"
          title="The window could not be opened."
          confirmLabel="OK"
          cancelLabel={null}
          onConfirm={() => setFailed(false)}
          onCancel={() => setFailed(false)}
        >
          <bdi>{shown(file.name)}</bdi>
        </Dialog>
      )}
    </>
  );
}

export function ViewerCard({
  viewer,
  shot: { target, state, threadHidden },
  reading: store,
  host,
  thread,
  toggles,
}: {
  viewer: Viewer;
  shot: ViewerShot;
  reading: ReadingStore;
  host: ViewerHost & Pick<HostApi, "openWindow">;
  /** The thread's panel beside the file, when it is drawn. */
  thread?: ReactNode;
  /** Whether the bar offers to hide or show the thread: the card holds one. */
  toggles: boolean;
}) {
  const reading = useSyncExternalStore(store.subscribe, () => store.snapshot().reading);
  const card = useRef<HTMLElement>(null);
  const previous = neighbourOf(reading, target, -1);
  const next = neighbourOf(reading, target, 1);

  useCardKeys(viewer.close, (step) => {
    const to = neighbourOf(store.snapshot().reading, target, step);
    return to && (() => viewer.open(to));
  });

  // The card takes the keys as it appears, and again when what had them goes: the thread's panel, or an arrow or a button of the file before.
  const beside = thread !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again as the panel comes and goes and as the file changes
  useEffect(() => {
    if (!card.current?.contains(document.activeElement)) card.current?.focus();
  }, [beside, target]);

  const toggle = threadHidden ? "Show thread" : "Hide thread";
  const view = viewOf(target, state, reading);
  return (
    <div className="pd-viewer">
      <section ref={card} className="pd-viewer-card" aria-label="File viewer" tabIndex={-1}>
        <FileViewer
          // A new one for each file: its zoom and its preview are its own.
          key={JSON.stringify(target)}
          view={view}
          host={host}
          onClose={beside ? undefined : viewer.close}
          actions={
            <>
              {toggles && (
                <Button
                  kind="icon"
                  aria-label={toggle}
                  title={toggle}
                  onClick={() => viewer.toggleThread()}
                >
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                    <path d="M1.5 2.5h13v11h-13z M10 2.5v11" fill="none" stroke="currentColor" />
                  </svg>
                </Button>
              )}
              <OpenInWindow viewer={viewer} host={host} target={target} view={view} />
            </>
          }
        >
          <CardArrows
            noun="file"
            previous={previous && (() => viewer.open(previous))}
            next={next && (() => viewer.open(next))}
          />
        </FileViewer>
        {beside && <div className="pd-viewer-thread">{thread}</div>}
      </section>
    </div>
  );
}
