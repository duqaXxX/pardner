/**
 * The selection of a page's lists and its copy. One text is selectable at a time, a message's, an answer segment's, a
 * row of a preview's body, a text of an opened step or the command or input of a request's card: the one under the last press, or with Shift the one the selection
 * starts in, when the press is not in another list. The rest of a list is not, so that no drag, Shift-click or Select All leaves it
 * (Chromium has no `user-select: contain`). A copy is the text of what is selected, as plain text.
 */
const UNITS =
  ".pd-msg-body, .pd-diff, .pd-body-text, .pd-detail-text, .pd-detail-prose, .pd-card-mono";
/** The mark of the one selectable text (`column.css`). */
const MARK = "data-selects";
/** What is drawn inside a text and is none of it: a code block's header and button, its footer, a table preview's footer and hint, and a titled prompt's count of files. */
const LEFT_OUT =
  ".pd-md-code-head, .pd-md-copy-corner, .pd-md-fold, .pd-md-table-open, .pd-md-table-hint, .pd-titled-files";

const elementOf = (node: Node | null): Element | null =>
  node instanceof Element ? node : (node?.parentElement ?? null);

/** The text `node` is in, or null. */
export const unitOf = (node: Node | null): Element | null =>
  elementOf(node)?.closest(UNITS) ?? null;

/** The strip of a box's edge its scroll bar is drawn over: the bar takes no room (`base.css`). */
const BAR = 16;
/** Whether a press is on the scroll bar of a box that scrolls. */
function onBar({ target, clientX, clientY }: PointerEvent): boolean {
  const box = target as Element;
  if (!box.matches(".scroll")) return false;
  const { right, bottom } = box.getBoundingClientRect();
  return (
    (box.scrollHeight > box.clientHeight && clientX >= right - BAR) ||
    (box.scrollWidth > box.clientWidth && clientY >= bottom - BAR)
  );
}

/** What `range` holds as it is copied: its pieces as the view spaces them, an item behind its marker and a table as its rows. */
function plainText(range: Range): string {
  if (elementOf(range.commonAncestorContainer)?.closest(LEFT_OUT)) return "";
  let out = "";
  // The line ends before the next words.
  let owed = "";
  const put = (words: string) => {
    if (words === "") return;
    out += (out && owed) + words;
    owed = "";
  };
  const read = (node: Node) => {
    for (const child of node.childNodes) {
      if (child instanceof Text) put(child.data);
      // A rule adds nothing: its neighbours stand one blank line apart.
      if (!(child instanceof Element) || child.matches(LEFT_OUT)) continue;
      if (child.querySelector(":scope > .pd-md-body > hr")) continue;
      if (child.matches(".pd-md-marker")) {
        if (child.textContent) put(`${child.textContent}\t`);
        continue;
      }
      if (child.matches(".pd-md-row")) {
        const gap = child.querySelector(":scope > .pd-md-body")?.className;
        if (gap?.includes("pd-md-gap-")) owed = gap.includes("item-gap") ? "\n" : "\n\n";
      }
      if (
        child.matches("tr") &&
        (child.previousElementSibling ?? child.parentElement?.previousElementSibling)
      )
        owed = "\n";
      // An empty cell keeps its place.
      if (child.matches("th, td") && child.previousElementSibling) {
        out += `${owed}\t`;
        owed = "";
      }
      read(child);
      // A mention with a line of its own.
      if (child.matches(".pd-md-lead")) owed = "\n";
    }
  };
  read(range.cloneContents());
  // A selection that reaches into the next piece takes the line end and nothing of the gap.
  return out && owed ? `${out}\n` : out;
}

/** What a copy of the selection takes when it starts inside `within`; undefined when it does not. */
function copied(within: Element): string | undefined {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !within.contains(selection.anchorNode))
    return undefined;
  return plainText(selection.getRangeAt(0));
}

/** The words selected in `within`, empty when it holds no selection. */
export const selectedText = (within: Element): string => copied(within) ?? "";

/** The lists held: a page has one selection for all of them. */
const lists = new Set<Element>();

/** Holds the selection of `list` to one text and writes its copies. Returns what stops it. */
export function holdSelection(list: Element): () => void {
  lists.add(list);
  const pressed = (event: PointerEvent) => {
    if (onBar(event)) return;
    const target = event.target as Element;
    const selection = getSelection() as Selection;
    const mine = list.contains(selection.anchorNode);
    const anchor = mine ? unitOf(selection.anchorNode) : null;
    const under = list.contains(target) ? unitOf(target) : null;
    // A press in another list takes this one's selection whatever the keys: with both texts selectable, a Shift-click would run from one
    // into the other.
    const away = [...lists].some((other) => other !== list && other.contains(target));
    const extending = event.shiftKey && !away;
    const unit = (extending && anchor) || under;
    // A dismissed selection left in a text that is no longer selectable would be invisible, and still copied.
    if (mine && !extending && (unit === null || unit !== anchor)) selection.removeAllRanges();
    list.querySelector(`[${MARK}]`)?.removeAttribute(MARK);
    unit?.setAttribute(MARK, "");
  };
  const copy = (event: ClipboardEvent) => {
    const text = copied(list);
    if (text === undefined) return;
    event.preventDefault();
    if (text) event.clipboardData?.setData("text/plain", text);
  };
  document.addEventListener("pointerdown", pressed, true);
  document.addEventListener("copy", copy);
  return () => {
    lists.delete(list);
    document.removeEventListener("pointerdown", pressed, true);
    document.removeEventListener("copy", copy);
  };
}

const size = (node: Node): number => (node instanceof Text ? node.length : node.childNodes.length);

/**
 * Reads the selection of `list` before a commit and returns what puts it back after it: React writes a grown string into the node it has,
 * which drops every end in that node to its start.
 */
export function keptSelection(list: Element): (() => void) | undefined {
  const selection = getSelection();
  if (!selection || selection.isCollapsed) return undefined;
  const { anchorNode: a, anchorOffset: from, focusNode: f, focusOffset: to } = selection;
  if (!a || !f || !list.contains(a) || !list.contains(f)) return undefined;
  const words = selection.toString();
  return () => {
    // What went with its message stays gone.
    if (!a.isConnected || !f.isConnected) return;
    const same =
      selection.anchorNode === a &&
      selection.anchorOffset === from &&
      selection.focusNode === f &&
      selection.focusOffset === to;
    if (same) return;
    selection.setBaseAndExtent(a, Math.min(from, size(a)), f, Math.min(to, size(f)));
    // A change of the Markdown can give a node other words, which are not what was selected.
    if (selection.toString() !== words) selection.removeAllRanges();
  };
}
