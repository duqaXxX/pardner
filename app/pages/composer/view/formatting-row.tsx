/**
 * The formatting row: bold to code block, as the reference composer orders them (`ROW`). A tool runs on the field
 * through the part; the ones on at its caret are drawn chosen. Paragraph style is a menu, and a link asks its address in a popover that is a
 * sibling of the field, so that its keys never reach the field's listener. The row is off together while the composer cannot take text
 * and while an input method composes.
 */
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Bold,
  BulletList,
  Code,
  CodeBlock,
  Italic,
  LinkGlyph,
  NumberList,
  Paragraph,
  Quote,
  Strike,
} from "../../shared/icons.tsx";
import { isOn, PARAGRAPH_STYLES, ROW, type ToolId } from "../field/tools.ts";
import type { FieldPart, FieldView } from "./field-part.ts";
import { LinkPopover } from "./link-popover.tsx";
import { Tool } from "./tool.tsx";
import "./composer.css";

/** What the row asks of the field under or over it. */
type RowPart = Pick<FieldPart, "tool" | "focus">;

const ICONS: Partial<Record<ToolId, ReactNode>> = {
  strong: <Bold />,
  em: <Italic />,
  strike: <Strike />,
  code: <Code />,
  link: <LinkGlyph />,
  number: <NumberList />,
  bullet: <BulletList />,
  quote: <Quote />,
  codeblock: <CodeBlock />,
};

/** The link popover, open at once over its button: the browser closes it for a press outside, its own keys close it for Escape. */
function LinkPop({ part, on, onClose }: { part: RowPart; on: boolean; onClose(): void }) {
  const pop = useRef<HTMLDivElement>(null);
  // In a layout effect: the address field of the child focuses itself in a passive effect, which runs after this one and finds the popover shown.
  useLayoutEffect(() => pop.current?.showPopover(), []);
  return (
    <div
      ref={pop}
      popover="auto"
      className="pd-link-pop"
      onToggle={(event) => event.newState === "closed" && onClose()}
    >
      <LinkPopover
        onApply={(address) => part.tool("link", address)}
        onRemove={on ? () => part.tool("link", null) : undefined}
        onClose={() => {
          onClose();
          part.focus();
        }}
      />
    </div>
  );
}

export function FormattingRow({
  part,
  view,
  off,
}: {
  part: RowPart;
  view: Pick<FieldView, "active" | "composing">;
  /** `""` while the composer takes no text. */
  off: "" | undefined;
}) {
  const [linking, setLinking] = useState(false);
  const menu = useId();
  const dim = view.composing ? "" : off;
  return (
    <div className="pd-formatting" role="toolbar" aria-label="Formatting">
      {ROW.map(({ id, label }) => {
        if (id === "paragraph")
          return (
            <span key={id} className="pd-paragraph-anchor">
              <Tool label={label} off={dim} popoverTarget={menu}>
                <Paragraph />
              </Tool>
              <div id={menu} popover="auto" className="pd-paragraph-menu">
                {PARAGRAPH_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    aria-pressed={isOn(view.active, style.id)}
                    popoverTarget={menu}
                    popoverTargetAction="hide"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => part.tool(style.id)}
                  >
                    {style.label}
                  </button>
                ))}
              </div>
            </span>
          );
        const chosen = isOn(view.active, id);
        if (id === "link")
          return (
            <span key={id} className="pd-link-anchor">
              <Tool label={label} off={dim} chosen={chosen} onClick={() => setLinking(true)}>
                {ICONS.link}
              </Tool>
              {linking && <LinkPop part={part} on={chosen} onClose={() => setLinking(false)} />}
            </span>
          );
        return (
          <Tool key={id} label={label} off={dim} chosen={chosen} onClick={() => part.tool(id)}>
            {ICONS[id]}
          </Tool>
        );
      })}
    </div>
  );
}
