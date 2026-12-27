/** A repository of github.com as gh is told it, read from the URL of a remote, and what names its items. */
import { remoteOf, repositoryName } from "../../remote-url.ts";
import type { ItemRef, Place } from "../seam.ts";

// What gh's `--repo` takes of a name, once the host is github.com: an owner of letters, digits,
// hyphens and underscores (Enterprise Managed Users logins carry one, `mona_octocorp`), a repository
// of those and dots. Neither begins with a hyphen (the owner with a letter or digit) and the
// repository is no dot path, so no part can be read as an option or climb a path.
export const GITHUB_HOST = "github.com";
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const NAME = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;

/**
 * The `github.com` repository `url` names, or null when it names none: a host other than
 * github.com (gh would take it as another host and answer with a GraphQL error; GitHub Enterprise
 * hosts are refused too), a deeper path (another host's groups), a character outside the sets
 * above, or a credential (`repositoryName`'s own check on the parts).
 */
export function recognise(url: string): Place | null {
  const remote = remoteOf(url);
  if (remote === null || repositoryName(url) === null || remote.parts.length !== 2) return null;
  const host = remote.host.toLowerCase();
  const [owner = "", repository = ""] = remote.parts;
  const fine =
    host === GITHUB_HOST && OWNER.test(owner) && NAME.test(repository) && !/^\.+$/.test(repository);
  return fine ? { host, path: `${owner}/${repository}` } : null;
}

/** Whether `number` can be an item's: GraphQL's `Int`, where a greater one fails a whole query. */
export const isItemNumber = (number: number): boolean =>
  Number.isInteger(number) && number > 0 && number <= 2 ** 31 - 1;

/** A repository's key among those of its host: GitHub reads owners and names in any case. */
export const repositoryKey = (place: Place): string => place.path.toLowerCase();

/** A repository's key among all places. */
export const placeKey = (place: Place): string => `${place.host}/${repositoryKey(place)}`;

/** Whether both name one repository, in whatever case. */
export const samePlace = (one: Place, other: Place): boolean => placeKey(one) === placeKey(other);

/** The repository `url` names, as `ran` spells it when it is that one; null when it names none. */
export function placeOf(url: string, ran: Place | null): Place | null {
  const found = recognise(url);
  return found !== null && ran !== null && samePlace(found, ran) ? ran : found;
}

/** An address of an item. */
export interface Address extends ItemRef {
  /** A comment's or a review's: it holds a fragment. */
  readonly comment: boolean;
}

// The host, the owner, the name, the series and the number of an item's address.
const ITEM = String.raw`([^/\s"]+)/([^/\s"]+)/([^/\s"]+)/(issues|pull)/([1-9]\d*)`;
const PRINTED = new RegExp(`^https://${ITEM}(#[\\w-]+)?$`);
const TYPED = new RegExp(`^https?://${ITEM}\\b`, "i");

/**
 * The item `url` is the address of, its repository as `ran` spells it when it is that one; null for
 * none, or for another host's. One a person `typed` may go on after its number, as gh takes it.
 */
export function addressIn(url: string, ran: Place | null, typed = false): Address | null {
  const found = (typed ? TYPED : PRINTED).exec(url);
  if (found === null) return null;
  const [, host = "", owner = "", name = "", series = "", digits = "", fragment] = found;
  const place = placeOf(`https://${host}/${owner}/${name}`, ran);
  const number = Number(digits);
  if (place === null || !isItemNumber(number)) return null;
  const kind = series.toLowerCase() === "pull" ? "change" : "issue";
  return { place, kind, number, comment: fragment !== undefined };
}

/** The host, owner and name of a place `recognise` made. */
export const partsOf = (place: Place): { host: string; owner: string; name: string } => {
  const [owner = "", name = ""] = place.path.split("/");
  return { host: place.host, owner, name };
};
