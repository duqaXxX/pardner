import type { HostApi, Unheld, WindowKind } from "../../host-interface.ts";

/**
 * A refusal for each of `names`, calls that shared parts name and a page of kind `K` does not hold; `who` names that page. A name
 * the kind is granted fails `tsc`: a refusal in its place would hide the right from `window-rights.test.ts`.
 */
export function refusals<K extends WindowKind, N extends Unheld<K>>(
  _kind: K,
  who: string,
  names: readonly N[],
): Pick<HostApi, N> {
  const refused = () => Promise.reject(new Error(`${who} may not ask this`));
  return Object.fromEntries(names.map((name) => [name, refused])) as unknown as Pick<HostApi, N>;
}
