/** The one path join of the link, which has no `node:path`: `name` is fixed or a checked id. */
export const join = (folder: string, name: string): string =>
  `${folder.replace(/\/+$/, "")}/${name}`;
