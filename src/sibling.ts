/**
 * A module that another one starts as a program or on a thread of its own, found whether the two
 * run from `src/` or from `dist/`. Any layer imports this.
 */
import { extname } from "node:path";

/**
 * The address of the module `name` beside the one at `url`, `name` with no extension: a build
 * replaces the extension, and no compiler rewrites what `new URL` is given.
 */
export const sibling = (url: string, name: string): URL => new URL(`./${name}${extname(url)}`, url);
