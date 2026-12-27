/**
 * The relay's APNs keys (push design 7): one file per environment in the relay's folder, mode 0600,
 * with the key id, the team id, the topic and the key. `push-key` writes them; a ring reads them, so
 * a key stored while the relay serves is used at once.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { p256PrivateKey } from "../platform-node/es256.ts";
import { writeWhole } from "../platform-node/key-file.ts";
import { holdsRelay } from "../platform-node/relay-folder.ts";
import { jsonObject } from "../protocol/bytes.ts";
import { isPushTopic, PUSH_ENVIRONMENTS, type PushEnvironment } from "../protocol/push.ts";
import { pushKeyFile } from "./directory.ts";
import { errorFields } from "./log.ts";

export interface PushKey {
  keyId: string;
  teamId: string;
  topic: string;
  /** The private P-256 key, PKCS#8 PEM. */
  pem: string;
}

/** A stored key, with the file's text, which tells one stored key from another. */
export interface StoredKey {
  text: string;
  key: PushKey;
}

/** `push-key` stored nothing; the message says why, and never what a key file holds. */
export class PushKeyRefused extends Error {}

// Apple gives a key id and a team id as 10 characters (establishing-a-token-based-connection-to-apns).
const APPLE_ID = /^[A-Za-z0-9]{10}$/;

/**
 * The key of `environment` in the folder `dir`: undefined for none, a throw for a file that cannot be
 * used. `held` itself, its key not parsed again, while the file has its text.
 */
export function readPushKey(
  dir: string,
  environment: PushEnvironment,
  held?: StoredKey,
): StoredKey | undefined {
  let text: string;
  try {
    text = readFileSync(join(dir, pushKeyFile(environment)), "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  }
  if (held?.text === text) return held;
  const { keyId, teamId, topic, pem } = jsonObject(text) ?? {};
  const usable = typeof pem === "string" && p256PrivateKey(pem) !== undefined;
  if (!usable || typeof keyId !== "string" || typeof teamId !== "string" || !isPushTopic(topic))
    throw new Error("not a key file of push-key");
  return { text, key: { keyId, teamId, topic, pem } };
}

/** What `push-key` is given: its flags' values, unchecked. */
export interface GivenPushKey {
  environment: string;
  /** The file Apple gave, read once. */
  keyFile: string;
  keyId: string;
  teamId: string;
  topic: string;
}

/**
 * Stores the key of one environment in the relay's folder `dir`, over the one it held, and returns
 * the sentence that says so. Throws `PushKeyRefused` with nothing written.
 */
export function storePushKey(dir: string, given: GivenPushKey): string {
  const environment = PUSH_ENVIRONMENTS.find((known) => known === given.environment);
  if (!environment) throw new PushKeyRefused("--environment is sandbox or production");
  const { keyId, teamId, topic } = given;
  if (!APPLE_ID.test(keyId)) throw new PushKeyRefused("--key-id is 10 letters or digits");
  if (!APPLE_ID.test(teamId)) throw new PushKeyRefused("--team-id is 10 letters or digits");
  if (!isPushTopic(topic))
    throw new PushKeyRefused("--topic is a bundle identifier: letters, digits, dots and hyphens");
  if (!holdsRelay(dir))
    throw new PushKeyRefused("the folder holds no relay: `relay init` makes it");
  let text: string;
  try {
    text = readFileSync(given.keyFile, "utf8");
  } catch (error) {
    throw new PushKeyRefused(`the key file cannot be read (${errorFields(error)})`);
  }
  // APNs takes no other kind of key (ES256).
  const signer = p256PrivateKey(text);
  if (!signer) throw new PushKeyRefused("the key file is not a private P-256 key in PEM form");
  const pem = signer.export({ type: "pkcs8", format: "pem" }) as string;
  // Whole under its name or not there: a ring may read it meanwhile.
  writeWhole(join(dir, pushKeyFile(environment)), JSON.stringify({ keyId, teamId, topic, pem }));
  return `the ${environment} APNs key is stored for ${topic}`;
}
