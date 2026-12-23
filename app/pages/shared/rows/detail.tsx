/**
 * What an opened step shows under its row (#608): what the call was given, what it said, and a message's words. Every text is another
 * device's: it reaches the page as React children, invisible code points written as their numbers.
 */
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { openBlocks, toggle, useOpen } from "../markdown/fold.ts";
import { foldedCode, Markdown } from "../markdown/view.tsx";
import { says } from "../match.ts";
import type { WorkLine } from "../reading/thread.ts";
import { type Found, foundWhere, useOpening } from "./found.ts";
import { callKey, lineMark, outputCutHolds, outputShown, type StepPart } from "./line.ts";
import "./detail.css";

/** The drawn lines of a message's words that show before `Show more`. */
const PROSE_LINES = 6;

/** The names of a step's cut blocks among those the owner has opened: its input's words, its output, a message's. */
const inputKey = (key: string) => `input ${key}`;
const outputKey = (key: string) => `output ${key}`;
const wordsKey = (key: string) => `words ${key}`;

const More = ({ open, blockKey }: { open: boolean; blockKey: string }) => (
  <button
    type="button"
    className="pd-detail-more"
    aria-expanded={open}
    // What it opens stands under the row, which the list leaves where it is.
    data-opens
    onClick={() => toggle(blockKey)}
  >
    {open ? "Show less" : "Show more"}
  </button>
);

/**
 * The height of `node` that holds its first `lines` drawn lines, cut between the last of them and the next; none where it draws no
 * more than that. Lines are counted as drawn, so that wrapped words, headings and blocks count alike.
 */
function heightOfLines(node: Element, lines: number): number | undefined {
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const rects: DOMRect[] = [];
  for (let text = walk.nextNode(); text; text = walk.nextNode()) {
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) if (rect.height > 0) rects.push(rect);
  }
  rects.sort((a, b) => a.top - b.top);
  let count = 0;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    // A piece whose middle is under the line's foot starts the next line; code on a line has a box of its own.
    if (rect.top + rect.height / 2 <= bottom) {
      bottom = Math.max(bottom, rect.bottom);
      continue;
    }
    if (count === lines) return (bottom + rect.top) / 2 - node.getBoundingClientRect().top;
    count++;
    bottom = rect.bottom;
  }
  return undefined;
}

/** `text` as Markdown cut at `lines` drawn lines, with `Show more` when more is there. */
export function Prose({
  text,
  blockKey,
  found,
  lines = PROSE_LINES,
}: {
  text: string;
  blockKey: string;
  found?: Found | undefined;
  lines?: number;
}) {
  const open = useOpen(blockKey);
  const words = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState<number>();
  useLayoutEffect(() => {
    const node = words.current as HTMLDivElement;
    const measure = () => setCut(heightOfLines(node, lines));
    measure();
    // A narrower column and a late font wrap the words again.
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [lines]);
  const foldKey = `${blockKey}:${text.length}`;
  // A search's words past the cut, or in a long code block's folded lines, open what holds them.
  useOpening(found, cut !== undefined, (hit) => {
    const node = words.current as HTMLDivElement;
    const code = foldedCode(text, foldKey, (line) => says(line, hit.words));
    const foot = node.getBoundingClientRect().top + (cut as number);
    if (code.length > 0 || foundWhere(node, hit.words, (drawn) => drawn.bottom > foot + 0.5))
      openBlocks([blockKey, ...code]);
  });
  return (
    <>
      <div className="pd-detail-prose" style={open ? undefined : { height: cut }}>
        <div ref={words}>
          <Markdown text={text} foldKey={foldKey} />
        </div>
      </div>
      {cut !== undefined && <More open={open} blockKey={blockKey} />}
    </>
  );
}

/** A call's output: its first lines, one each, or a failed call's first and last ones in the failure's colour; open, all of it, wrapped. */
function Output({
  output,
  failed,
  blockKey,
  found,
}: {
  output: string;
  failed: boolean;
  blockKey: string;
  found: Found | undefined;
}) {
  const open = useOpen(blockKey);
  const { text, more } = outputShown(output, failed, open);
  const box = useRef<HTMLPreElement>(null);
  // Whether the width cuts a line short while closed; open, whether a line wraps, so that the box it was opened from keeps its button.
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const node = box.current as HTMLPreElement;
    const measure = () => {
      if (!open) return setCut(node.scrollWidth > node.clientWidth);
      const lines = text.split("\n").length;
      const tall = node.clientHeight > lines * Number.parseFloat(getComputedStyle(node).lineHeight);
      setCut((was) => was || tall);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [text, open]);
  useOpening(found, true, ({ words }) => {
    const node = box.current as HTMLPreElement;
    const side = node.getBoundingClientRect().right;
    if (
      outputCutHolds(output, failed, words) ||
      foundWhere(node, words, (drawn) => drawn.right > side + 0.5)
    )
      openBlocks([blockKey]);
  });
  return (
    <>
      <pre
        ref={box}
        className="pd-detail-text pd-detail-output"
        data-failed={failed || undefined}
        data-open={open || undefined}
      >
        {text}
      </pre>
      {(more || cut) && <More open={open} blockKey={blockKey} />}
    </>
  );
}

/**
 * The detail of the step `line`, of its `parts` (`stepParts`) the input, a message's words and the output; none for a closed step or
 * one that holds none of them. A preview's body is drawn in rows of its own (`LineBody`).
 */
export function Detail({
  line,
  parts,
  found,
}: {
  line: WorkLine;
  parts: readonly StepPart[];
  found?: Found | undefined;
}) {
  const held = parts.filter(
    (part) => part.is === "input" || part.is === "words" || part.is === "output",
  );
  if (held.length === 0) return null;
  const { fields } = line;
  const key = callKey(line);
  return (
    <div className="pd-detail">
      {held.map((part, at) => {
        if (part.is === "words")
          return <Prose key={part.is} text={part.text} blockKey={wordsKey(key)} found={found} />;
        if (part.is === "output")
          return (
            <Fragment key={part.is}>
              {at > 0 && <hr className="pd-detail-rule" />}
              <Output
                output={part.text}
                failed={lineMark(fields) === "failed"}
                blockKey={outputKey(key)}
                found={found}
              />
            </Fragment>
          );
        if (part.prose)
          return <Prose key={part.is} text={part.text} blockKey={inputKey(key)} found={found} />;
        return (
          <Fragment key={part.is}>
            {fields.kind !== "shell" && <div className="pd-detail-label">Input</div>}
            <pre className="pd-detail-text pd-detail-input">{part.text}</pre>
          </Fragment>
        );
      })}
    </div>
  );
}
