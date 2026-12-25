import { useId } from "react";
import { Button } from "../components/button.tsx";
import { Tooltip } from "../components/tooltip.tsx";
import { Copy } from "../icons.tsx";
import { toggle, useOpen } from "./fold.ts";
import { copyText, useTextHost } from "./host.ts";
import { foldedText, foldLabel, lineCount } from "./layout.ts";

/**
 * A fenced block on the code ground with a hairline border (`CodeBlock`): a header with its language and a button
 * that copies the block, over the text wrapping at the box's width. A block with no language has no header, so no
 * empty first line: its copy button sits in the top right corner. The copy is the text as drawn, `[U+XXXX]` for an
 * invisible character, and all of it when the block is closed. With a `foldKey` (the block's name) a block of over
 * 30 lines shows its first 24 and a footer that opens it; without one it is drawn whole.
 */
export function CodeBlock({
  language,
  text,
  foldKey,
}: {
  language: string | null;
  text: string;
  foldKey?: string;
}) {
  const host = useTextHost();
  const named = language !== null && language !== "";
  const block = useId();
  const open = useOpen(foldKey);
  const label = foldKey === undefined ? undefined : foldLabel(lineCount(text), open);
  const copy = (
    <Tooltip text="Copy code">
      <Button kind="icon" aria-label="Copy code" onClick={() => copyText(host, text)}>
        <Copy size={14} />
      </Button>
    </Tooltip>
  );
  return (
    <div className="pd-md-code">
      {named && (
        <div className="pd-md-code-head">
          <span className="pd-md-code-lang pd-one-line">{language}</span>
          {copy}
        </div>
      )}
      <pre
        id={block}
        className={`${named ? "pd-md-pre-named" : ""} ${label ? "pd-md-pre-footed" : ""}`.trim()}
      >
        {label !== undefined && !open ? foldedText(text) : text}
      </pre>
      {foldKey !== undefined && label !== undefined && (
        <button
          type="button"
          className="pd-md-fold"
          data-opens
          aria-expanded={open}
          aria-controls={block}
          onClick={() => toggle(foldKey)}
        >
          {label}
        </button>
      )}
      {!named && <span className="pd-md-copy-corner">{copy}</span>}
    </div>
  );
}
