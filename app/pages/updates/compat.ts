/**
 * Whether an update works with what the app knows of the other parts (unit 3 of the versions and updates design, "update
 * compatibility block, cut version"). The version an update would install declares the oldest version of each other part it works with
 * (`requires`, read from npm by the bot); this judges it against the versions read now. `too-old` blocks the update and says which part to
 * update first; `unknown` warns and keeps the button, since a version nothing says is no reason to refuse. Nothing here reads a version
 * that is no version as one that passes: `isNewer` is false on it, which would look like "not older". `together.ts` judges the app
 * and the relay as they run by the same rule.
 */
import { isNewer, isVersion } from "../../../src/semver.ts";
import { type Declared, PART_NAMES, type PartName } from "./answer.ts";

/** The version of each part as the app reads it now; null when it is not known. */
export type Known = { readonly [part in PartName]: string | null };

export type Verdict =
  | { readonly kind: "ok" }
  | {
      readonly kind: "too-old";
      readonly part: PartName;
      readonly need: string;
      readonly have: string;
    }
  /** `why`: the declaration cannot be read, or the parts whose version is not known. */
  | { readonly kind: "unknown"; readonly why: "declaration" | readonly PartName[] };

const UNREADABLE: Verdict = { kind: "unknown", why: "declaration" };

/**
 * `part`'s update against the other parts: the minimums `declared` gives for `part`, each judged against `known`. A part is only
 * needed when a minimum names it. An update that is too old for one part is that even when another is not known; `declared` absent
 * (a bot older than the field) asks nothing.
 */
export function checkUpdate(part: PartName, declared: Declared | undefined, known: Known): Verdict {
  if (declared === undefined || declared.kind === "none") return { kind: "ok" };
  if (declared.kind === "unknown") return UNREADABLE;
  const minimums = declared.requires[part] ?? {};
  const unknown: PartName[] = [];
  let unreadable = false;
  for (const other of PART_NAMES) {
    const need = minimums[other];
    if (other === part || need === undefined) continue;
    if (!isVersion(need)) {
      unreadable = true;
      continue;
    }
    const have = known[other];
    if (have === null || !isVersion(have)) unknown.push(other);
    else if (isNewer(need, have)) return { kind: "too-old", part: other, need, have };
  }
  // Too old wins over what cannot be read, in whatever order the parts come.
  if (unreadable) return UNREADABLE;
  return unknown.length === 0 ? { kind: "ok" } : { kind: "unknown", why: unknown };
}

/**
 * `checkUpdate` for the update to `version`: a declaration read for another version is no declaration of this one, so it is unknown. The
 * relay's version is an input of `known`: what the relay reported to the app, null while it has not or when it reports none (an older relay).
 */
export function verdictOf(
  part: PartName,
  version: string,
  declared: Declared | undefined,
  known: Known,
): Verdict {
  if (declared !== undefined && declared.version !== version) return UNREADABLE;
  return checkUpdate(part, declared, known);
}

/** What a part is called in a sentence. */
const THE: { readonly [part in PartName]: string } = {
  app: "the app",
  bot: "the bot",
  relay: "the relay",
};

/** How a relay is brought up to date: no app and no bot does it. A sentence's end, `together.ts`'s too. */
export const RELAY_WAY = "by whoever runs it, by hand: `pardner update` on its machine.";

/** How to bring each part up to date, as the sentence ends: the app is updated here, a bot in a terminal, a relay by hand. */
const WAY_OUT: { readonly [part in PartName]: string } = {
  app: "Update the app first.",
  bot: "Update the bot first: run `pardner update` on the machine that runs it.",
  relay: `Update the relay first, ${RELAY_WAY}`,
};

/** The sentence of a verdict that says something, with whether it blocks; none for `ok`. */
export function wordsOf(
  part: PartName,
  version: string,
  verdict: Verdict,
): { readonly kind: "too-old" | "unknown"; readonly text: string } | undefined {
  const subject = `version ${version} of ${THE[part]}`;
  switch (verdict.kind) {
    case "ok":
      return undefined;
    case "too-old":
      return {
        kind: "too-old",
        text: `Version ${version} of ${THE[part]} needs ${THE[verdict.part]} at ${verdict.need} or later, and ${THE[verdict.part]} is ${verdict.have}. ${WAY_OUT[verdict.part]}`,
      };
    case "unknown": {
      if (verdict.why === "declaration")
        return {
          kind: "unknown",
          text: `Pardner could not read what ${subject} needs of the other parts. The update is not blocked.`,
        };
      const names = verdict.why.map((name) => THE[name]).join(" and ");
      const known = verdict.why.length === 1 ? "its version is" : "their versions are";
      return {
        kind: "unknown",
        text: `Pardner cannot check that ${subject} works with ${names}: ${known} not known here. The update is not blocked.`,
      };
    }
  }
}
