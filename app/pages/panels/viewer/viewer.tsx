/**
 * The viewer (P8 plan 4, "The viewer card"): the header, the file on its ground and the bar, with Save (also
 * Cmd+S) and Quick Look. The card over the main window or a thread's draws it, and a file's own window. Names, paths and a file's text are another
 * device's: they reach the page as React children and attribute values.
 */
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { HostApi } from "../../../host-interface.ts";
import { viewerName } from "../../../viewer-name.ts";
import { Avatar } from "../../shared/avatar.tsx";
import { Button } from "../../shared/components/button.tsx";
import { Dialog } from "../../shared/components/dialog.tsx";
import { byteSize } from "../../shared/files/rules.ts";
import { Runs } from "../../shared/markdown/inline.tsx";
import { inlines } from "../../shared/markdown/inline-parser.ts";
import { exceedsCharacters, shown, shownInProse } from "../../shared/markdown/marks.ts";
import { type Inline, MOST_CHARACTERS } from "../../shared/markdown/tree.ts";
import { Markdown } from "../../shared/markdown/view.tsx";
import { contentOf, textChunks, typeWords } from "./content.ts";
import type { ViewerView } from "./model.ts";
import { clampZoom, Picture } from "./picture.tsx";
import "./viewer.css";

export type ViewerHost = Pick<HostApi, "savePanel" | "previewFile" | "closePreview">;

type Held = NonNullable<ViewerView["file"]>;

const Cross = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
    <path d="M3 3l10 10M13 3 3 13" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

/** A bot's sentence as inline Markdown with its links removed; over the Markdown view's bound, as written. */
const refusal = (words: string): Inline[] =>
  exceedsCharacters(words, MOST_CHARACTERS)
    ? [{ text: shownInProse(words) }]
    : inlines(words, new Map(), [], false, true, false, () => false);

/** The system's Quick Look panel over the app, at a press; it is closed as this goes, with its file. */
function QuickLook({ host, file, onFail }: { host: ViewerHost; file: Held; onFail(): void }) {
  const asked = useRef(false);
  const { bytes, name } = file;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a preview is of its file's bytes and name
  useEffect(
    () => () => {
      if (asked.current) void host.closePreview().catch(() => {});
      asked.current = false;
    },
    [host, bytes, name],
  );
  return (
    <Button
      onClick={() => {
        asked.current = true;
        host.previewFile({ name: viewerName(name), bytes }).catch(onFail);
      }}
    >
      Quick Look
    </Button>
  );
}

/** A file's Markdown, drawn again for another file alone: the card is drawn again as the relay's messages arrive. */
const FileMarkdown = memo(Markdown);

function Text({ text }: { text: string }) {
  // Marked before it is cut, so that a CR at a piece's end is still the line end it was. Save writes the file's own bytes.
  const chunks = useMemo(() => textChunks(shown(text)), [text]);
  return (
    <div className="pd-viewer-text scroll">
      {chunks.map((chunk, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a text's pieces keep their places
        <div key={at} className="pd-viewer-piece">
          {chunk}
        </div>
      ))}
    </div>
  );
}

export function FileViewer({
  view: { header, file, status },
  host,
  onClose,
  actions,
  children,
}: {
  view: ViewerView;
  host: ViewerHost;
  /** The head's close button, where no thread panel draws one. */
  onClose?: (() => void) | undefined;
  /** The bar's right side. */
  actions?: ReactNode;
  /** Over the file's ground: the arrows. */
  children?: ReactNode;
}) {
  const [broken, setBroken] = useState<Uint8Array>();
  const [alert, setAlert] = useState<string>();
  const [zoom, setZoom] = useState<number>();
  const [fit, setFit] = useState(1);
  const fitted = useRef(fit);
  fitted.current = fit;
  const scale = zoom ?? fit;
  const zoomBy = (factor: number) => setZoom((now) => clampZoom((now ?? fitted.current) * factor));
  const bytes = file?.bytes;
  const name = file?.name;
  // Another copy of the file, which its window takes when opened again, is drawn as a new one: fitted, and from its top.
  const [copy, setCopy] = useState({ bytes, count: 0 });
  if (copy.bytes !== bytes) {
    setCopy({ bytes, count: copy.count + 1 });
    setZoom(undefined);
  }
  const content = useMemo(
    () =>
      bytes === undefined || name === undefined
        ? undefined
        : contentOf(bytes, name, broken !== bytes),
    [bytes, name, broken],
  );

  const saving = useRef(false);
  const save = async () => {
    if (!file || saving.current) return;
    saving.current = true;
    try {
      await host.savePanel({ name: viewerName(file.name), bytes: file.bytes });
    } catch {
      setAlert("The file could not be saved.");
    }
    saving.current = false;
  };
  useEffect(() => {
    const keyed = (event: KeyboardEvent) => {
      const { metaKey, ctrlKey, altKey, shiftKey } = event;
      if (event.defaultPrevented || !metaKey || ctrlKey || altKey || shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (!event.repeat && document.querySelector("dialog[open]") === null) void save();
    };
    window.addEventListener("keydown", keyed);
    return () => window.removeEventListener("keydown", keyed);
  });

  return (
    <div className="pd-viewer-file">
      <div className="pd-viewer-head" data-closes={onClose !== undefined || undefined}>
        <Avatar name={header.sender} bot={header.isBot} pictures={header.pictures} />
        <div className="pd-viewer-who">
          <bdi className="pd-viewer-sender">{header.sender}</bdi>
          <div className="pd-viewer-line" data-mono={header.mono || undefined} title={header.when}>
            {header.line}
          </div>
          {header.read !== undefined && <div className="pd-viewer-read">{header.read}</div>}
          {header.note !== undefined && <div className="pd-viewer-note">{header.note}</div>}
        </div>
        {onClose && (
          <Button
            kind="icon"
            aria-label="Close the viewer"
            title="Close the viewer"
            onClick={onClose}
          >
            <Cross />
          </Button>
        )}
      </div>
      <div className="pd-viewer-body" data-picture={content?.is === "image" || undefined}>
        {status && (
          <p className="pd-viewer-status">
            {status.refused ? <Runs inlines={refusal(status.words)} links={[]} /> : status.words}
          </p>
        )}
        {file && content?.is === "image" && (
          <Picture
            key={copy.count}
            bytes={file.bytes}
            type={content.type}
            name={file.name}
            scale={scale}
            onFit={setFit}
            onPinch={zoomBy}
            onBroken={() => setBroken(file.bytes)}
          />
        )}
        {content?.is === "markdown" && (
          <div key={copy.count} className="pd-viewer-markdown scroll">
            <FileMarkdown text={content.text} decision={content.read} />
          </div>
        )}
        {content?.is === "text" && <Text key={copy.count} text={content.text} />}
        {file && content?.is === "other" && (
          <div className="pd-viewer-other">
            <strong>{shown(file.name)}</strong>
            <p>
              {shownInProse(typeWords(file.name, file.type))} · {byteSize(file.bytes.length)}
            </p>
            {content.quickLook && (
              <QuickLook
                host={host}
                file={file}
                onFail={() => setAlert("The file could not be previewed.")}
              />
            )}
          </div>
        )}
        {children}
      </div>
      <div className="pd-viewer-bar">
        {content?.is === "image" && (
          <>
            <Button
              kind="icon"
              aria-label="Zoom out"
              title="Zoom out"
              onClick={() => zoomBy(1 / 1.25)}
            >
              −
            </Button>
            <input
              type="range"
              aria-label="Zoom"
              min={0.1}
              max={8}
              step="any"
              value={scale}
              onChange={(event) => setZoom(Number(event.target.value))}
            />
            <Button kind="icon" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(1.25)}>
              +
            </Button>
          </>
        )}
        {file && <Button onClick={() => void save()}>Save…</Button>}
        <div className="pd-viewer-actions">{actions}</div>
      </div>
      {alert !== undefined && (
        <Dialog
          open
          role="alertdialog"
          title={alert}
          confirmLabel="OK"
          cancelLabel={null}
          onConfirm={() => setAlert(undefined)}
          onCancel={() => setAlert(undefined)}
        >
          {name !== undefined && <bdi>{shown(name)}</bdi>}
        </Dialog>
      )}
    </div>
  );
}
