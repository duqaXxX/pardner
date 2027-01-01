/**
 * The relay chat module: the chat registry's entry for a bot that talks through a relay. `setup`
 * lets the bot in by a pasted text; `build` reads the pairing and wires the store, the connection,
 * the outbox, the reading of the owner's messages and the provider, which dials once it is started.
 */
import { readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute } from "node:path";
import { type ChatContext, type ChatEntry, ConfigError, type Instance } from "../../core/port.ts";
import { getLogger } from "../../log.ts";
import type { ModuleSetup, SetupEnd, SetupTerminal } from "../../module-setup.ts";
import { createNodePlatform } from "../../platform-node/platform.ts";
import { deviceId } from "../../protocol/ids.ts";
import { Run } from "../../protocol/outbox.ts";
import type { Bytes } from "../../protocol/platform.ts";
import { encodeProfile, type Profile } from "../../protocol/profile.ts";
import { MAX_ICON, readableIcon, refusedInName } from "../../protocol/profile-rules.ts";
import { entryCodeText } from "../../protocol/symbols.ts";
import { BAD_ADDRESS, readAddress } from "../../relay-address.ts";
import { sizeText } from "../../text.ts";
import { errorName } from "../../values.ts";
import { installedBuild, installedVersion } from "../../version.ts";
import type { ChatProvider } from "../seam.ts";
import { prepareUploads, sweepEvery } from "./attachments.ts";
import { BotStateWriters } from "./bot-state.ts";
import { CardFile } from "./card.ts";
import { Connection, realClock, UPDATE_WORDS } from "./connection.ts";
import { type BotEntry, enterByText, readBotText } from "./enter.ts";
import { AGAIN } from "./hex.ts";
import { Inbound } from "./inbound.ts";
import { relayOrder } from "./order.ts";
import { Outbox } from "./outbox.ts";
import { botPlatform, loadPairing } from "./pairing.ts";
import { ProfileWriter } from "./profile.ts";
import { RelayProvider } from "./provider.ts";
import { Pushes } from "./push.ts";
import { dialsNoMore, identityOf, Store } from "./store.ts";

const logger = getLogger("pardner.chat.relay.module");
const RECREATE =
  "the relay must be recreated: it was put back from an older copy or is at fault, and the bot dials it no more";

const NAME_RULE =
  "PARDNER_BOT_HANDLE: write 1 to 32 characters, with no @, no control or invisible character and no space at either end.";
const ICON_RULE = `PARDNER_BOT_ICON: the icon is a square PNG or JPEG of 16 to 256 pixels a side, ${sizeText(MAX_ICON)} at most.`;
const folded = (text: string) => text.toLowerCase().replace(/[\s._-]/g, "");
/** The default name: the host's up to its first dot, then `-<instance>`, cut to what a profile takes; `bot` when nothing is left. */
function defaultName(host: string, instance: string | undefined, branded: (n: string) => boolean) {
  const whole = `${host.split(".")[0] ?? ""}${instance ? `-${instance}` : ""}`;
  const kept = [...whole].filter((p) => !refusedInName(p.codePointAt(0) as number));
  const name = kept.slice(0, 32).join("").trim();
  return name && !branded(name) ? name : "bot";
}

/**
 * The bot's handle and icon (bot-profile design 4.1). A configured handle is stricter than what a reader
 * takes: NFC, no character of the categories Cc, Cf, Zl or Zp, and no brand of the agent's
 * (invariant 6). A configured value that fails stops the start, naming the variable and the rule.
 */
export function configuredProfile(
  context: Pick<ChatContext, "variables" | "instance" | "brand">,
  host = hostname(),
): Omit<Profile, "account"> {
  const brand = (context.brand ?? []).filter((b) => folded(b) !== "");
  const branded = (n: string) => brand.find((b) => folded(n).includes(folded(b)));
  const set = context.variables.PARDNER_BOT_HANDLE;
  const name = set ?? defaultName(host, context.instance, (n) => !!branded(n));
  if (set !== undefined) {
    if (set.normalize("NFC") !== set || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(set))
      throw new ConfigError(`${NAME_RULE} The handle must be in NFC and hold no format character.`);
    const held = branded(set);
    if (held) throw new ConfigError(`PARDNER_BOT_HANDLE: a bot's handle may not hold "${held}".`);
  }
  try {
    encodeProfile({ name });
  } catch {
    throw new ConfigError(NAME_RULE);
  }
  const path = context.variables.PARDNER_BOT_ICON;
  return path === undefined ? { name } : { name, icon: configuredIcon(path) };
}

/** The bytes of the icon file at `path`, which must be absolute and one a profile takes; a refusal stops the start or the setup, naming the variable. */
export function configuredIcon(path: string): Bytes {
  if (!isAbsolute(path))
    throw new ConfigError("PARDNER_BOT_ICON: write the icon file's absolute path.");
  let icon: Bytes;
  try {
    // Its size before its bytes: a file past what a profile takes, or no file at all, is never read.
    const file = statSync(path);
    if (!file.isFile() || file.size > MAX_ICON) throw new ConfigError(ICON_RULE);
    icon = new Uint8Array(readFileSync(path));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError("PARDNER_BOT_ICON: the icon file cannot be read.");
  }
  // The protocol's own check: a file grown between the size and the read is refused here.
  if (!readableIcon(icon)) throw new ConfigError(ICON_RULE);
  return icon;
}

/** What a pasted text that no bot enters by is answered. */
const TEXT_REFUSALS = {
  "not-a-text": "This is not a text of Pardner: copy it in the app.",
  damaged: "This text was cut or changed: copy it again.",
  "first-device": "This text is for your first Mac: paste it in Pardner.",
};

/** Says how a bot's entry goes until the bot is in, another text is needed or the owner says no. `open` starts the entry. */
export function followEntry(
  open: (changed: () => void) => BotEntry | { refused: keyof typeof TEXT_REFUSALS },
  terminal: SetupTerminal,
): Promise<SetupEnd> {
  return new Promise((resolve, reject) => {
    const said = new Set<string>();
    const sayOnce = (line: string) => {
      if (!said.has(line)) terminal.say(line);
      said.add(line);
    };
    let asked = false; // the question is on the screen
    const entry = open(() => look());
    if ("refused" in entry) return resolve("again");
    const end = (how: "again" | null) => {
      entry.stop();
      resolve(how);
    };
    const look = () => {
      if (asked) return; // a line printed under the open question would break its redraw
      const { code, asking, reading, closed, unanswered, unlisted, update } = entry.view();
      if (update) {
        entry.stop();
        return reject(new Error(`${UPDATE_WORDS[update]}, then run setup again.`));
      }
      if (closed && !code && !asking) {
        sayOnce(
          "This text is closed or was already used: make a new one in the app, and paste it here.",
        );
        return end("again");
      }
      if (unanswered) {
        sayOnce(
          `Setup cannot reach the relay at ${entry.address}, or the relay refuses this bot. It goes on trying; Ctrl-C stops it.`,
        );
      }
      if (code) sayOnce(`\nType this code in the app:   ${entryCodeText(code)}\n`);
      if (code && closed) {
        sayOnce("If the app no longer asks for this code, press Ctrl-C and run setup again.");
      }
      if (unlisted) {
        sayOnce(
          "The relay's list of devices cannot be read, or does not hold this bot. Answer Yes to read it again; Ctrl-C stops setup.",
        );
      }
      // A log read after `Yes` that does not hold the bot leaves `asking` on: the same question again.
      if (!asking || reading) return;
      asked = true;
      terminal
        .confirm(`Does the app say that "${entry.name}" is added?`)
        .then((yes) => {
          asked = false;
          if (yes) return entry.yes();
          terminal.say("Nothing was kept. If the app lists this bot, remove it there.");
          end(null);
        })
        .catch((error: unknown) => {
          entry.stop();
          reject(error);
        });
    };
    entry.done.then((how) => {
      if (how === "still-in")
        terminal.say(`This is still ${entry.name}: nothing to add in the app.`);
      resolve({ name: entry.name, stillIn: how === "still-in" });
    }, reject);
  });
}

/** Setup of the bot: one pasted text, and the entry it starts once the wizard has asked the rest. */
export function relaySetup(
  instance: Instance,
  brand: readonly string[] = [],
  host = hostname(),
): ModuleSetup {
  let text = "";
  return {
    intro: ["In the app, open Settings, Bots, Add a bot, and copy the text."],
    questions: [
      {
        // Only the relay's address of the text is written; the rest goes into the pairing file.
        variable: "RELAY_ADDRESS",
        message: "Paste the text:",
        secret: true,
        async check(answer) {
          const read = readBotText(createNodePlatform(), answer);
          if (!read.text) return { refusal: TEXT_REFUSALS[read.refused] };
          text = answer;
          return { value: read.text.address };
        },
      },
    ],
    async finish(configDir, terminal) {
      const { name } = configuredProfile(
        { variables: {}, brand, ...(instance.name !== null && { instance: instance.name }) },
        host,
      );
      return followEntry(
        (changed) => enterByText({ directory: configDir, text, name, changed, warn: terminal.say }),
        terminal,
      );
    },
  };
}

/** The chat entry that lets the bot into a relay and builds the provider that talks through it. */
export function relayChat(): ChatEntry {
  return {
    required: ["RELAY_ADDRESS"],
    optional: ["PARDNER_BOT_HANDLE", "PARDNER_BOT_ICON"],
    name: "relay",
    limitsHeading: "Limits of the relay chat",
    words: { names: [], literals: [], patterns: [] },
    setup: relaySetup,
    async build(context: ChatContext): Promise<ChatProvider> {
      if (context.configDir === undefined) {
        throw new ConfigError("the relay chat needs the instance's configuration directory");
      }
      const pairing = loadPairing(context.configDir);
      const configured = configuredProfile(context); // before the store opens: a start it stops changes nothing
      const build = installedBuild();
      // Opens the store: one that does not read stops the start; one of another pairing is reset.
      const platform = botPlatform(context.configDir);
      try {
        const relay = readAddress(context.variables.RELAY_ADDRESS ?? "");
        // Before the store opens: a start that cannot go on must not reset a store of another pairing.
        if (!relay) throw new ConfigError(`RELAY_ADDRESS: ${BAD_ADDRESS}`);
        const identity = identityOf(platform, pairing.device, pairing.relay);
        const store = Store.open(context.configDir, identity, (line) => logger.warning(line));
        const cards = new CardFile(context.configDir, identity);
        const uploads = context.scratchDir; // the instance's own folder, as the earlier product's uploads folder was
        // A folder that cannot be prepared costs the files only: each is refused as unsaved, and the prompts without files run.
        await prepareUploads(uploads).catch((error) =>
          logger.warning(
            `the uploads folder ${uploads} could not be prepared: ${errorName(error)}`,
          ),
        );
        let sweeping: AbortController | undefined;
        const self = deviceId(platform, pairing.device);
        const run = new Run(platform);
        const log = (line: string) => logger.info(line);
        const clock = realClock;
        const connection = new Connection({
          clock,
          address: () => relay,
          pairing,
          platform,
          store,
          log,
          version: installedVersion(),
          on: (out) => {
            if (out.do === "put-back" || out.do === "fault") logger.error(RECREATE);
            outbox.take(out);
            order.take(out);
            inbound.take(out);
            profile.take(out);
            botState.take(out);
            pushes.take(out);
          },
        });
        // A put-back or a fault the store holds is final: the bot never dials, so the start says so (SD 5.8).
        if (dialsNoMore(store.saved)) throw new ConfigError(`${RECREATE}; once it is, ${AGAIN}`);
        const outbox = new Outbox({
          platform,
          pairing,
          store,
          reading: connection.reading,
          run,
          submit: (kind, signed, sig) => connection.submit(kind, signed, sig),
          put: (id, bytes) => connection.putBlob(id, bytes),
          log,
          hosts: context.hosts,
        });
        const order = relayOrder(platform, self, connection.reading, outbox);
        const inbound = new Inbound({
          platform,
          self,
          store,
          outbox,
          order,
          run,
          fetch: (id, size) => connection.getBlob(id, size),
          uploads,
          images: context.images,
          card: (request) => profile.card(request),
          log,
          owner: { person: pairing.person, reading: connection.reading },
          devices: () => connection.reading.devices,
        });
        const profile = new ProfileWriter({
          platform,
          self,
          run,
          reading: connection.reading,
          outbox,
          store,
          cards,
          // The version and the commit this package runs, read at the start; the writer drops one the codec refuses.
          configured: { ...configured, version: installedVersion(), ...(build ? { build } : {}) },
          scansFolders: true,
          clock,
          log,
        });
        const botState = new BotStateWriters({
          platform,
          self,
          run,
          reading: connection.reading,
          outbox,
          store,
          clock,
          log,
        });
        const pushes = new Pushes({
          platform,
          self,
          reading: connection.reading,
          outbox,
          ring: (push) => connection.ring(push),
          folder: (channel) => botState.folder(channel),
          settled: (name) => inbound.settled(name),
          waits: (name) => inbound.waits(name),
          log,
        });
        return new RelayProvider(
          self,
          outbox,
          inbound,
          platform,
          order,
          {
            start: () => {
              connection.start();
              sweeping = new AbortController();
              void sweepEvery({ folder: uploads, clock: context.steady, signal: sweeping.signal });
            },
            stop: () => {
              sweeping?.abort();
              profile.stop();
              botState.stop();
              pushes.stop();
              return connection.stop();
            },
            close: () => platform.erase(),
            account: (account) => profile.account(account),
            login: (state) => profile.login(state),
            loginEnds: (account, at) => profile.loginEnds(account, at),
            models: (models) => profile.models(models),
            folders: (folders, root) => profile.folders(folders, root),
            state: botState,
            pushes,
          },
          context.steady,
          clock,
          { person: pairing.person, reading: connection.reading },
        );
      } catch (error) {
        platform.erase();
        throw error;
      }
    },
  };
}
