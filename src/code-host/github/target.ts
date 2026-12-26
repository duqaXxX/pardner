/** A repository of github.com as gh is told it, read from the URL of a remote. */
import { remoteOf, repositoryName } from "../../remote-url.ts";
import type { Place } from "../seam.ts";

// What gh's `--repo` takes of a name, once the host is github.com: an owner of letters, digits,
// hyphens and underscores (Enterprise Managed Users logins carry one, `mona_octocorp`), a repository
// of those and dots. Neither begins with a hyphen (the owner with a letter or digit) and the
// repository is no dot path, so no part can be read as an option or climb a path.
const GITHUB_HOST = "github.com";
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

/** The `<host>/<owner>/<name>` of `--repo`. */
export const targetOf = (place: Place): string => `${place.host}/${place.path}`;

/** The host, owner and name of a place `recognise` made. */
export const partsOf = (place: Place): { host: string; owner: string; name: string } => {
  const [owner = "", name = ""] = place.path.split("/");
  return { host: place.host, owner, name };
};
