import type { KeyUse } from "./key-store.ts";

/** A private key as the file holds it: its use and its scalar in hex. */
export interface StoredKey {
  readonly use: KeyUse;
  readonly sk: string;
}

/**
 * The one file a machine without a key store keeps its private keys in (the bot): the composition
 * holds no path and no file of its own.
 */
export interface KeyFiles {
  /** The keys of the file, none when there is no file; throws on one it cannot take. */
  read(): Record<string, StoredKey>;
  /** Replaces the file's keys, all or none; `RenamedOnly` when they are in place and not flushed. */
  write(keys: Record<string, StoredKey>): void;
}

/** The new file is in place; only the flush of its directory failed. */
export class RenamedOnly extends Error {}
