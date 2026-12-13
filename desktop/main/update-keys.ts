/**
 * The public keys an update's manifest may be signed by (self-update design, section 6): at most two, the older first, each the
 * base64 of the key's SPKI DER on a line of its own (desktop/build/release-app.ts reads this file out of a tag by those lines,
 * so each stays a plain string literal, and the file holds no backslash and no backtick).
 *
 * The list is empty on purpose: no real key exists until the maintainer runs desktop/build/app-signing-key.ts twice (current,
 * then next) and pastes the two lines here. An app with no key verifies nothing and installs nothing.
 */
export const UPDATE_KEYS: readonly string[] = [];
