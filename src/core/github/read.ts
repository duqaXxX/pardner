/** The readers of a value of what gh printed: each gives the empty value for anything else. */
import { isRecord } from "../../values.ts";

export const text = (value: unknown): string => (typeof value === "string" ? value : "");
export const object = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
