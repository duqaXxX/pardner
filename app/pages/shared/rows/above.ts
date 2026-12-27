/**
 * The head at the end of a list, under which what the list's holder draws after it may stand: the composer's rows on their way, which
 * come to it through the list's `pending` slot.
 */
import { createContext } from "react";
import type { Head } from "./grouping.ts";

/** None where anything else is drawn after the last head, or the list has none. */
export const HeadAbove = createContext<Head | undefined>(undefined);
