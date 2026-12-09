/**
 * What the composer's formatting tools do (plan 12.6, U6; Swift's `ComposerFormat`, `FormattingRow` and the field's
 * `performKeyEquivalent`): the row's tools in Swift's order and words, the operation each one runs on the field's state, which
 * ones the field reports as on, when the row is off, and which keys are shortcuts. Pure: no DOM. Swift has no per-selection rule
 * beyond these (a mark is allowed in a code block, where the Markdown has no sign for it), and binds Command-B and Command-I only.
 */
import type { BlockType, FieldState } from "./model.ts";
import * as ops from "./ops.ts";

/** A tool as the card names it. `code` is the inline mark and `codeblock` the block: the field's `Editor.tool` takes this word. */
export type ToolId =
  | "strong"
  | "em"
  | "strike"
  | "code"
  | "link"
  | Exclude<BlockType, "code">
  | "codeblock";

/** The row, left to right: the paragraph menu takes the fourth place, and a tool's words are its label and its help. */
export const ROW: readonly { id: ToolId | "paragraph"; label: string }[] = [
  { id: "strong", label: "Bold (⌘B)" },
  { id: "em", label: "Italic (⌘I)" },
  { id: "strike", label: "Strikethrough" },
  { id: "paragraph", label: "Paragraph style" },
  { id: "link", label: "Link" },
  { id: "number", label: "Numbered list" },
  { id: "bullet", label: "Bulleted list" },
  { id: "quote", label: "Quote" },
  { id: "code", label: "Code" },
  { id: "codeblock", label: "Code block" },
];

/** The paragraph menu's items: Normal and the three headings; the one the caret's paragraph is shows a check. */
export const PARAGRAPH_STYLES: readonly { id: "p" | "h1" | "h2" | "h3"; label: string }[] = [
  { id: "p", label: "Normal" },
  { id: "h1", label: "Heading 1" },
  { id: "h2", label: "Heading 2" },
  { id: "h3", label: "Heading 3" },
];

/**
 * The state `id` makes of `st`, or null when `address` of the link tool is refused (a web address with a host is the only link; no
 * address, or null, takes the link away). The field commits the answer as one step of its own.
 */
export function applyTool(st: FieldState, id: ToolId, address?: string | null): FieldState | null {
  switch (id) {
    case "strong":
    case "em":
    case "strike":
    case "code":
      return ops.toggleMark(st, id);
    case "link": {
      if (address === undefined || address === null) return ops.setLink(st, null);
      const url = ops.linkAddress(address);
      return url === null ? null : ops.setLink(st, url);
    }
    case "codeblock":
      return ops.setBlock(st, "code");
    default:
      return ops.setBlock(st, id);
  }
}

/** Whether the tool is on in what the field reports (`FieldInfo.active`): a mark or the link at the caret or all through the selection, or the caret's block. */
export function isOn(active: readonly string[], id: ToolId): boolean {
  return active.includes(flagOf(id));
}

/** The flag `ops.active` raises for a tool: its own name for a mark and the link, `block:<type>` for a block. */
function flagOf(id: ToolId): string {
  switch (id) {
    case "strong":
    case "em":
    case "strike":
    case "code":
    case "link":
      return id;
    case "codeblock":
      return "block:code";
    default:
      return `block:${id}`;
  }
}

/**
 * The reason the row is off, in `Tool`'s terms: undefined while the composer takes edits, and an empty one (disabled, the arrow, no
 * words) otherwise. Swift turns the whole row off together and no tool alone.
 */
export const toolOff = (ready: boolean): "" | undefined => (ready ? undefined : "");

/** The part of a key event a shortcut reads. */
export interface ShortcutKey {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * The tool a key is, if any: Command-B and Command-I with no other modifier (Swift's `flags == .command`: Shift, Control or Option
 * make it another key), whatever the case of the letter. Command-K is not bound in Swift and is not here.
 */
export function formatShortcut(e: ShortcutKey): "strong" | "em" | undefined {
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return undefined;
  const key = e.key.toLowerCase();
  return key === "b" ? "strong" : key === "i" ? "em" : undefined;
}
