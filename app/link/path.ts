/** The one path join of the link, which has no `node:path`: `name` is fixed or a checked id. */
export const join = (folder: string, name: string): string =>
  `${folder.replace(/\/+$/, "")}/${name}`;

/** The folders of a person's stores under their data folder: the link makes them, and the app knows a person by them. */
export const KEYS_FOLDER = "keys";
export const PAIRING_FOLDER = "pairing";
