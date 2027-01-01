/**
 * Why the app and the relay cannot work together (#705): the app judges what its own release declares, and the minimum the relay says
 * its release asks. Its own is the repository's `package.json` these pages are built from, which also gives the version the app is
 * packed with. Imported by pages only: compiled by `tsc` into the main process, the import would copy the root manifest where the app's
 * own is written.
 */
import manifest from "../../../package.json" with { type: "json" };
import { DECLARATION_FIELD, type Declaration, readDeclaration } from "../../../src/requires.ts";
import { checkUpdate, RELAY_WAY } from "./compat.ts";

/** What this build says of itself: its version, and what it declares of the other parts. */
const OWN: { readonly version: string; readonly declaration: Declaration } = {
  version: manifest.version,
  declaration: readDeclaration(manifest[DECLARATION_FIELD], manifest.version),
};

/** What the link says when it stopped until a newer Pardner (messages design 11, rules 5 and 6). */
export const UPDATE_WORDS = {
  required: "Update Pardner.",
  "to-go-on": "Update Pardner to go on.",
} as const;

/**
 * Why this app and the relay cannot work together, and which to update; none when both satisfy each other or a version is not known.
 * A link that stopped until a newer Pardner says that before anything the versions say.
 */
export function linkWarning(
  relay: { version?: string; minApp?: string; update?: keyof typeof UPDATE_WORDS } | undefined,
  own = OWN,
): { readonly update: "app" | "relay"; readonly text: string } | undefined {
  if (relay?.update !== undefined) return { update: "app", text: UPDATE_WORDS[relay.update] };
  if (relay?.version === undefined) return undefined;
  const known = { app: own.version, bot: null, relay: relay.version };
  const ours = checkUpdate("app", { version: own.version, ...own.declaration }, known);
  if (ours.kind === "too-old")
    return {
      update: "relay",
      text: `This app needs the relay at ${ours.need} or later, and the relay is ${ours.have}, so they cannot work together. Update the relay, ${RELAY_WAY}`,
    };
  // The relay's minimum is what the release it runs declares, and is read as one: a minimum above that version asks nothing.
  const asked = relay.minApp && { requires: { relay: { app: relay.minApp } } };
  const declared = { version: relay.version, ...readDeclaration(asked, relay.version) };
  const theirs = checkUpdate("relay", declared, known);
  return theirs.kind === "too-old"
    ? {
        update: "app",
        text: `The relay needs this app at ${theirs.need} or later, and this app is ${theirs.have}, so they cannot work together. Update this app.`,
      }
    : undefined;
}
