/**
 * The public keys an update's manifest may be signed by (self-update design, section 6): at most two, the older first, each the
 * base64 of the key's SPKI DER on a line of its own (desktop/build/release-app.ts reads this file out of a tag by those lines,
 * so each stays a plain string literal, and the file holds no backslash and no backtick).
 *
 * The first key signs the manifests of today's releases; the second is the next one, carried ahead so that a release can later
 * be signed with it while apps still on this list accept it. Both came from desktop/build/app-signing-key.ts (`current`, then
 * `next`), whose `show` mode prints a key's line again.
 */
export const UPDATE_KEYS: readonly string[] = [
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEcXxQlngQPhBj8NUFSQQrNPcte/rJ4yO6iWaZxsG7QfmCEiIjpyuYFUX75ZVGqANOdvM0cI6Ki4TsmKjjxD+tQg==",
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEg90ULoYiziXwM/Ui3ENkhJVgBf3w7bCqw2bPUDucnP7tNsVpeEKbS01tF7BSk1bYu8cd80dMmqa9zQPVFgJ53A==",
];
