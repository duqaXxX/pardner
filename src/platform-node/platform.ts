import { createHpke } from "../platform-js/hpke.ts";
import type { KeyStore } from "../platform-js/key-store.ts";
import {
  type ComposedPlatform,
  createPlatform,
  type RecoveryPerson,
} from "../platform-js/platform.ts";
import { keyFileAt } from "./key-file.ts";
import { nodePrimitives } from "./primitives.ts";

export type { RecoveryPerson };
export const nodeHpke = createHpke(nodePrimitives); // the relay derives its keys' secrets with it
/** The platform on Node. */
export type NodePlatform = ComposedPlatform;

/**
 * The composition (`src/platform-js/platform.ts`) over Node's primitives. A `keyFile` (mode 0600)
 * holds the keys made or imported, and they are held again at the start; a `keyStore` is the app's,
 * with keys the machine never shows. The two are not given together.
 */
export function createNodePlatform(
  person?: RecoveryPerson,
  options: { readonly keyFile?: string; readonly keyStore?: KeyStore } = {},
): NodePlatform {
  const { keyFile, keyStore } = options;
  const keyFiles = keyFile === undefined ? undefined : keyFileAt(keyFile);
  return createPlatform(nodePrimitives, keyStore, keyFiles, person);
}
