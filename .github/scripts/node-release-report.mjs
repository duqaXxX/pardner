/**
 * The text of the Node release watch's issue, from nodejs.org's release index and the pinned version.
 *
 * pardner runs one Node, the version in `.node-version` (CI, the bot, the relay and development).
 * This reads the index (the text of `https://nodejs.org/dist/index.json`) and the pinned version,
 * finds the latest release of the pinned major, and names the releases in between, a security
 * release first.
 *
 *     curl -fsS https://nodejs.org/dist/index.json | PINNED=26.14.0 \
 *     node .github/scripts/node-release-report.mjs
 *
 * prints `{"title": ..., "body": ..., "security": true or false}` as JSON, or nothing when the
 * latest release of the major is the pinned version (or older, as a stale index would say).
 *
 * The index is text from another host and reaches an issue beside a token that writes it, in a job
 * that never installs the project: every version string this uses is checked against
 * `^v?[0-9]+\.[0-9]+\.[0-9]+$` and every date against a calendar form, and anything else is
 * refused. The index also lists the prereleases of the next major (`v27.0.0-alpha.0.0.0`): an
 * entry of another major is never read, so it is never refused. It runs on the runner's own
 * `node`: plain JavaScript importing Node's standard library only.
 */
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VERSION = /^v?[0-9]+\.[0-9]+\.[0-9]+$/;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/**
 * @typedef {object} Release
 * @property {string} version  Without the leading `v`.
 * @property {string} date
 * @property {boolean} security
 */

/**
 * @typedef {object} ReleaseReport
 * @property {string} title
 * @property {string} body
 * @property {boolean} security  A release between the pin and the latest is a security release.
 */

/**
 * @param {unknown} version
 * @returns {string}  The version without its leading `v`.
 */
function checked(version) {
  // Versions reach an issue title, its body and a shell command: anything else is refused.
  if (typeof version !== "string" || !VERSION.test(version)) {
    throw new Error(`not a version: ${JSON.stringify(version)}`);
  }
  return version.replace(/^v/, "");
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}  Negative when `a` is the older version.
 */
function compare(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let at = 0; at < 3; at++) {
    const difference = (left[at] ?? 0) - (right[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The releases of `major` the index lists, each checked, newest first.
 *
 * @param {string} indexText
 * @param {string} major
 * @returns {Release[]}
 */
function releasesOf(indexText, major) {
  const index = JSON.parse(indexText);
  if (!Array.isArray(index)) throw new Error("the release index is not a list");
  /** @type {Release[]} */
  const found = [];
  for (const entry of index) {
    const raw = entry?.version;
    // Only an entry that claims the pinned major is read; a malformed one among them is refused.
    if (typeof raw !== "string" || !raw.startsWith(`v${major}.`)) continue;
    const version = checked(raw);
    if (typeof entry.date !== "string" || !DATE.test(entry.date)) {
      throw new Error(`not a date: ${JSON.stringify(entry.date)}`);
    }
    found.push({ version, date: entry.date, security: entry.security === true });
  }
  return found.sort((a, b) => compare(b.version, a.version));
}

/**
 * The issue for the latest release of the pinned major, or null when the pin is the latest.
 *
 * @param {object} run
 * @param {string} run.indexText
 * @param {string} run.pinned
 * @returns {ReleaseReport | null}
 */
export function report({ indexText, pinned }) {
  const pin = checked(pinned);
  const major = pin.split(".")[0];
  const releases = releasesOf(indexText, /** @type {string} */ (major));
  const latest = releases[0];
  if (latest === undefined || compare(latest.version, pin) <= 0) return null;
  const between = releases.filter((release) => compare(release.version, pin) > 0);
  const security = between.filter((release) => release.security);
  const title =
    `Node ${latest.version} is out: .node-version pins ${pin}` +
    (security.length > 0 ? " (a security release is in between)" : "");
  const body = [
    `Node ${latest.version} is the latest release of the ${major} line; \`.node-version\` pins ${pin}.`,
    "",
    security.length > 0
      ? `A security release is among them: ${security.map((release) => release.version).join(", ")}.`
      : "None of the releases in between is a security release.",
    "",
    "| Release | Date | Security |",
    "|---|---|---|",
    ...between.map(
      (release) => `| ${release.version} | ${release.date} | ${release.security ? "yes" : "no"} |`,
    ),
    "",
    "Node follows the rule for libraries: a security release is taken at once, any other release " +
      "weekly, once it is at least 3 days old.",
    "",
    `- [ ] A pull request sets \`.node-version\` to ${latest.version}; CI runs every job on it.`,
    "",
    "This body is rewritten by the Node release watch workflow. The issue closes itself once " +
      "`.node-version` holds the latest release; a closed issue with this title is not opened again.",
  ].join("\n");
  return { title, body, security: security.length > 0 };
}

// Run only as the entry point, so a test can import `report`.
const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const pinned = process.env.PINNED;
  if (pinned === undefined) throw new Error("PINNED is required");
  const out = report({ indexText: readFileSync(0, "utf8"), pinned });
  if (out !== null) console.log(JSON.stringify(out));
}
