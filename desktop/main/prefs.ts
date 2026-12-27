/** A settings file of this Mac, one for each person: the store of `app/main/prefs-store.ts` over `node:fs`. */
import { readFile } from "node:fs/promises";
import { createPrefsStore, type FileStore } from "../../app/main/prefs-store.ts";
import { removeStaged, writeAtomic } from "./files.ts";

export { DEFAULT_PREFS, type PrefsChange, type PrefsStore } from "../../app/main/prefs-store.ts";

export const createPrefs = (file: string): FileStore =>
  createPrefsStore({
    read: () => readFile(file, "utf8"),
    write: (text) => writeAtomic(file, text),
    sweep: () => removeStaged(file),
  });
