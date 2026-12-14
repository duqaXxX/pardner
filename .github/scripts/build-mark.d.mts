/** Types for `build-mark.mjs`, which `desktop/build/pack.ts` imports. */
export const BUILD_MARK: string;
/** The short commit at HEAD of the checkout `root` is, or null when it is not one. */
export function checkoutCommit(root: string): string | null;
