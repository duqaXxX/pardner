/**
 * The bot's answer to `/files` and the tree built from its paths (`FilesList` and `FileTree` of the Swift app, `FilesTree.swift`): plain
 * values, no DOM. The paths are another device's text and may hold anything a file name holds.
 */

export interface FileEntry {
  readonly path: string;
  readonly size: number;
  readonly changed: boolean;
}

export interface FilesList {
  /** The folder the files are of: the thread's working folder, or the channel's. */
  readonly folder: string;
  /** `owner/name`; none outside a trusted repository. */
  readonly repository?: string | undefined;
  readonly branch?: string | undefined;
  /** The list or its labels are not whole. */
  readonly partial: boolean;
  /** `thread`: `changed` is what the thread changed; any other word: what is not committed. */
  readonly scope: string;
  readonly entries: readonly FileEntry[];
}

/** A line of the tree as it is drawn. */
export type TreeRow = {
  /** The path from the folder, `/` separated; a folder's ends with one so that it never equals a file's. */
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly depth: number;
} & (
  | { readonly is: "folder"; readonly open: boolean }
  | { readonly is: "file"; readonly size: number; readonly changed: boolean }
);

export interface FileTree {
  /** How many files it holds. */
  readonly count: number;
  /**
   * The lines to draw: the folders in `expanded` open, the others closed. A filter (any case, a substring of the path from the folder,
   * blanks around it ignored) shows the files that match with the folders over them, all open.
   */
  rows(expanded: ReadonlySet<string>, filter: string): TreeRow[];
}

export interface FilesRead {
  readonly list: FilesList;
  readonly tree: FileTree;
}

/** A file's path on the bot's machine, which a tick and a request carry (a thread may work in a worktree outside the channel's folder). */
export const absolutePath = (folder: string, path: string): string =>
  folder.endsWith("/") ? folder + path : `${folder}/${path}`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isName = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === "string";
const isEntry = (value: unknown): value is FileEntry =>
  isObject(value) &&
  typeof value.path === "string" &&
  Number.isInteger(value.size) &&
  typeof value.changed === "boolean";

/** The list and its tree from the blob's bytes; none for bytes that are no list. */
export function readFiles(bytes: Uint8Array): FilesRead | undefined {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (!isObject(value)) return undefined;
  const { folder, repository, branch, partial, scope, entries } = value;
  if (typeof folder !== "string" || typeof scope !== "string" || typeof partial !== "boolean")
    return undefined;
  if (!isName(repository) || !isName(branch)) return undefined;
  if (!Array.isArray(entries) || !entries.every(isEntry)) return undefined;
  const list: FilesList = {
    folder,
    ...(typeof repository === "string" && { repository }),
    ...(typeof branch === "string" && { branch }),
    partial,
    scope,
    entries,
  };
  return { list, tree: fileTree(entries) };
}

interface Node {
  readonly name: string;
  readonly path: string;
  /** What the filter is looked for in. */
  readonly folded: string;
  readonly file?: FileEntry;
  readonly children: Node[];
}

// One form of each accented letter, so that a name the bot's disk holds decomposed matches what is typed.
const folded = (text: string): string => text.normalize("NFC").toLowerCase();

/** The tree of `entries`: an empty path is skipped, the same path twice is one file. */
export function fileTree(entries: readonly FileEntry[]): FileTree {
  const root: Node = { name: "", path: "", folded: "", children: [] };
  const folders = new Map<string, Node>();
  const seen = new Set<string>();
  for (const entry of entries) {
    const parts = entry.path.split("/").filter((part) => part !== "");
    const name = parts.pop();
    if (name === undefined) continue;
    let parent = root;
    let prefix = "";
    for (const part of parts) {
      prefix = prefix === "" ? part : `${prefix}/${part}`;
      let folder = folders.get(prefix);
      if (!folder) {
        folder = { name: part, path: prefix, folded: "", children: [] };
        parent.children.push(folder);
        folders.set(prefix, folder);
      }
      parent = folder;
    }
    const path = prefix === "" ? name : `${prefix}/${name}`;
    if (seen.has(path)) continue;
    seen.add(path);
    parent.children.push({ name, path, folded: folded(path), file: entry, children: [] });
  }
  // Folders first, then files, each in the system's order (any case, numbers by value); names that compare the same keep a fixed order.
  const order = new Intl.Collator(undefined, { numeric: true });
  const sort = (node: Node): void => {
    node.children.sort(
      (a, b) =>
        Number(a.file !== undefined) - Number(b.file !== undefined) ||
        order.compare(a.name, b.name) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    for (const child of node.children) sort(child);
  };
  sort(root);

  return {
    count: seen.size,
    rows(expanded, filter) {
      const needle = folded(filter.trim());
      const rows: TreeRow[] = [];
      const visit = (node: Node, depth: number): void => {
        const { name, path, file } = node;
        if (file) {
          if (needle === "" || node.folded.includes(needle)) {
            const { size, changed } = file;
            rows.push({ is: "file", id: path, path, name, depth, size, changed });
          }
          return;
        }
        const open = needle !== "" || expanded.has(path);
        const at = rows.push({ is: "folder", id: `${path}/`, path, name, depth, open });
        if (open) for (const child of node.children) visit(child, depth + 1);
        // A folder over no match is not drawn.
        if (needle !== "" && rows.length === at) rows.pop();
      };
      for (const child of root.children) visit(child, 0);
      return rows;
    },
  };
}
