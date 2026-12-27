import type { ReactNode } from "react";
import { CodeBlock } from "./code-block.tsx";
import { useTextHost } from "./host.ts";
import { Runs } from "./inline.tsx";
import { type Gap, gaps, isLong, lineCount, SHOWN_LINES } from "./layout.ts";
import { LinkQuestion } from "./link-question.tsx";
import { read } from "./read.ts";
import { styled } from "./spans.ts";
import { Table } from "./table.tsx";
import type { Body, Decision, Piece } from "./tree.ts";
import "./view.css";

/** The name of the code block at `index` of the text named `foldKey`, which keeps its open state. */
const codeKey = (foldKey: string, index: number): string => `${foldKey}#${index}`;

/** The names of `text`'s long code blocks whose folded lines hold one that `wanted` answers for, under `foldKey` as `Markdown` has it. */
export function foldedCode(
  text: string,
  foldKey: string,
  wanted: (line: string) => boolean,
): string[] {
  const decision = read(text);
  if (decision.type !== "read") return [];
  return decision.pieces.flatMap(({ body }, index) =>
    body.type === "code" &&
    isLong(lineCount(body.text)) &&
    body.text.split("\n").slice(SHOWN_LINES).some(wanted)
      ? [codeKey(foldKey, index)]
      : [],
  );
}

/** A piece with the space above it and its place among the pieces, which names its code block. */
interface Entry {
  piece: Piece;
  index: number;
  space: ReturnType<typeof gaps>;
}

/** The pieces of one list: items, each its first piece (the one with the marker) and the pieces that follow it. */
type Items = Entry[][];

/** Whether a lead can stand in `piece`'s first line: a paragraph at the column that holds no link. */
const opens = (piece: Piece): boolean =>
  piece.depth === 0 &&
  piece.marker === null &&
  piece.body.type === "paragraph" &&
  piece.body.inlines.every((inline) => inline.link === undefined);

const gapClass = (gap: Gap | null) => (gap === null ? "" : ` pd-md-gap-${gap}`);
/** How many levels of list a piece is in: what its depth holds beyond its quote bars. */
const listLevels = (piece: Piece) => Math.max(piece.depth - piece.bars, 0);

/**
 * The entries as the page draws them: a piece outside any list on its own, and each run of pieces inside lists as
 * one flat `ul` of `li`s, whatever the levels: a screen reader hears a list and its items, not a nesting. It is
 * flat (never a view nested per level), and the levels are the rows' indents.
 */
function arrange(entries: Entry[]): (Entry | Items)[] {
  const out: (Entry | Items)[] = [];
  let list: Items | undefined;
  for (const entry of entries) {
    if (listLevels(entry.piece) === 0) {
      list = undefined;
      out.push(entry);
      continue;
    }
    if (list === undefined) {
      list = [];
      out.push(list);
    }
    // A marker opens an item; a piece with none is the next paragraph, code block or table of the item before it.
    const item = list[list.length - 1];
    if (item === undefined || entry.piece.marker !== null) list.push([entry]);
    else item.push(entry);
  }
  return out;
}

/** A lead and the space after it, which a copy keeps. */
const Lead = ({ lead }: { lead: ReactNode }) => (lead === undefined ? null : <>{lead} </>);

function BodyView({
  body,
  links,
  foldKey,
  lead,
  openTable,
}: {
  openTable: (() => void) | undefined;
  body: Body;
  links: readonly string[];
  foldKey: string | undefined;
  lead: ReactNode;
}) {
  switch (body.type) {
    case "paragraph":
      return (
        <p>
          <Lead lead={lead} />
          <Runs inlines={body.inlines} links={links} />
        </p>
      );
    case "heading": {
      const Tag = `h${Math.min(Math.max(body.level, 1), 6)}` as "h1";
      return (
        <Tag>
          <Runs inlines={body.inlines} links={links} />
        </Tag>
      );
    }
    case "code":
      return <CodeBlock language={body.language} text={body.text} foldKey={foldKey} />;
    case "table":
      return (
        <Table table={body.table} links={links} {...(openTable && { openWhole: openTable })} />
      );
    case "rule":
      return <hr className="pd-md-rule" />;
  }
}

/** One piece, a row: its quote bars, its list indent and marker, then its body, each with the space the piece has above it. */
function Row({
  entry,
  source,
  links,
  foldKey,
  lead,
  file,
}: {
  entry: Entry;
  /** The whole text, which a table's window is opened from. */
  source: string;
  /** The text is read as a Markdown file, and its table's window reads it the same. */
  file: true | undefined;
  links: readonly string[];
  foldKey: string | undefined;
  lead?: ReactNode;
}) {
  const { piece, space } = entry;
  const lists = listLevels(piece);
  const { openTable } = useTextHost();
  return (
    <div className="pd-md-row">
      {space.bars.map((gap, bar) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a row's bars are told apart by their place alone
        <span key={bar} className={`pd-md-bar${gapClass(gap)}`} aria-hidden="true" />
      ))}
      {lists > 0 &&
        Array.from({ length: lists - 1 }, (_, level) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the indent steps are alike
          <span key={level} className="pd-md-indent" />
        ))}
      {lists > 0 && (
        <span className={`pd-md-marker${gapClass(space.content)}`}>{piece.marker}</span>
      )}
      <div className={`pd-md-body${gapClass(space.content)}`}>
        <BodyView
          body={piece.body}
          links={links}
          foldKey={foldKey === undefined ? undefined : codeKey(foldKey, entry.index)}
          lead={lead}
          openTable={openTable && (() => openTable(source, entry.index, file))}
        />
      </div>
    </div>
  );
}

/**
 * A message's text as the thread draws it (design 5.1): the pieces `parse` reads, one row each in a
 * flat column; a text the bounds refuse is drawn as written with its code spans as code. Text reaches the page only
 * as React children, and a link is inline text with the link role that asks first (`LinkQuestion`) and then has the host
 * open the address of the parse result's list. The host is the `TextHost` above it, which every page that draws a text gives.
 * `foldKey` names the message or answer the text is of, so that its long code blocks keep their open state; without
 * it every block is drawn whole.
 * `lead` is a node before the first paragraph, in its line; on a line of its own when the text opens with a block or
 * with a paragraph that holds a link.
 * `decision` is the text already read, by a caller that reads past a message's bounds (a file in the viewer).
 */
export function Markdown({
  text,
  foldKey,
  lead,
  decision: given,
}: {
  text: string;
  foldKey?: string;
  lead?: ReactNode;
  decision?: Decision;
}) {
  const host = useTextHost();
  const decision = given ?? read(text);
  // A text Markdown reads as no piece (a link reference definition) is drawn as typed, not as the lead alone.
  if (decision.type === "refused" || (lead !== undefined && decision.pieces.length === 0))
    return (
      <div className="pd-md pd-md-plain">
        <Lead lead={lead} />
        <Runs inlines={styled(text)} links={[]} />
      </div>
    );
  const entries = decision.pieces.map((piece, index) => ({
    piece,
    index,
    space: gaps(decision.pieces[index - 1], piece),
  }));
  const [first] = decision.pieces;
  const joined = first !== undefined && opens(first);
  return (
    <LinkQuestion host={host}>
      <div className="pd-md">
        {lead !== undefined && !joined && <div className="pd-md-lead">{lead}</div>}
        {arrange(entries).map((one) =>
          Array.isArray(one) ? (
            <ul key={one[0]?.[0]?.index} className="pd-md-list">
              {one.map((item) => (
                <li key={item[0]?.index}>
                  {item.map((entry) => (
                    <Row
                      key={entry.index}
                      entry={entry}
                      source={text}
                      file={decision.file}
                      links={decision.links}
                      foldKey={foldKey}
                    />
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <Row
              key={one.index}
              entry={one}
              source={text}
              file={decision.file}
              links={decision.links}
              foldKey={foldKey}
              lead={joined && one.index === 0 ? lead : undefined}
            />
          ),
        )}
      </div>
    </LinkQuestion>
  );
}
