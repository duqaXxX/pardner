/** A call's path and title as a row draws them. */

import { relativePath } from "../../../../src/text.ts";

export interface TitleParts {
  readonly verb: string;
  readonly subject?: string;
  /** The subject is the call's own path. */
  readonly isPath: boolean;
}

/**
 * A call's title as its verb and its subject (`Read: <path>`): the subject is written from the bound folder only when it is the call's own path,
 * which the core cuts at 80 code points with `…` (`TITLE_LIMIT`): then the whole path is the one written.
 */
export function titleParts(
  title: string,
  path: string | undefined,
  folder: string | undefined,
): TitleParts {
  const colon = title.indexOf(": ");
  if (colon < 0) return { verb: title, isPath: false };
  const verb = title.slice(0, colon);
  const subject = title.slice(colon + 2);
  const isPath =
    path !== undefined &&
    (subject === path || (subject.endsWith("…") && path.startsWith(subject.slice(0, -1))));
  return { verb, subject: isPath ? relativePath(path, folder) : subject, isPath };
}

/**
 * A preview's title as its verb and its path: the core writes it `Write(src/a.ts)`, the path as the terminal names it, so that it is none
 * to rewrite. None for any other title.
 */
export function previewParts(title: string): TitleParts | undefined {
  const match = /^([^(]+)\((.+)\)$/s.exec(title);
  const [, verb, subject] = match ?? [];
  return verb === undefined || subject === undefined ? undefined : { verb, subject, isPath: true };
}
