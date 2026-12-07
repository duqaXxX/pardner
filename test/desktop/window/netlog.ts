/**
 * Chromium's network log (`--log-net-log`), read for what a test must find absent. The log is a
 * JSON file: `constants` maps the numbers of event and source types to their names, `events` holds
 * each event with its type, its source and its parameters.
 */
import { readFileSync } from "node:fs";

interface NetLog {
  constants: {
    logEventTypes: Record<string, number>;
    logSourceType: Record<string, number>;
    logEventPhase: Record<string, number>;
    netError: Record<string, number>;
  };
  events: {
    type: number;
    phase: number;
    source: { id: number; type: number };
    params?: Record<string, unknown>;
  }[];
}

export interface NetLogReport {
  events: number;
  /** Event types that mean bytes or a name left: a socket's bytes sent, a DNS transaction. */
  sent: Record<string, number>;
  /** The markers of `markers` that appear anywhere in the log. */
  markers: string[];
  /**
   * The URL requests of a scheme other than `app` that reached the network stack, each with the
   * name of the error it ended in (`ERR_PROXY_CONNECTION_FAILED`), or undefined when it ended with
   * none. A request the app's filter cancels never gets there, so it is not in this list.
   */
  foreignRequests: { url: string; error: string | undefined }[];
}

/** What counts as something sent: any `*_BYTES_SENT` and any DNS transaction. */
const SENT = /BYTES_SENT|^DNS_TRANSACTION/;

export function readNetLog(text: string, markers: readonly string[]): NetLogReport {
  const log = JSON.parse(text) as NetLog;
  const names = new Map(
    Object.entries(log.constants.logEventTypes).map(([name, id]) => [id, name]),
  );
  const sent: Record<string, number> = {};
  const errors = new Map(Object.entries(log.constants.netError).map(([name, id]) => [id, name]));
  const end = log.constants.logEventPhase.PHASE_END;
  // By the source's id: one request is one source, whatever its type number.
  const requests = new Map<number, { url: string; error: string | undefined }>();
  for (const event of log.events) {
    const name = names.get(event.type) ?? "";
    if (SENT.test(name)) sent[name] = (sent[name] ?? 0) + 1;
    const url = event.params?.url;
    if (name === "URL_REQUEST_START_JOB" && typeof url === "string" && !url.startsWith("app:")) {
      // A request starts its job more than once (measured: twice) under the one source.
      if (!requests.has(event.source.id)) requests.set(event.source.id, { url, error: undefined });
    }
    // The request's last event carries the error it ended in.
    const code = event.params?.net_error;
    const request = requests.get(event.source.id);
    if (name === "REQUEST_ALIVE" && event.phase === end && typeof code === "number" && request) {
      request.error = errors.get(code) ?? String(code);
    }
  }
  return {
    events: log.events.length,
    sent,
    markers: markers.filter((marker) => text.includes(marker)),
    foreignRequests: [...requests.values()],
  };
}

export function readNetLogFile(path: string, markers: readonly string[]): NetLogReport {
  return readNetLog(readFileSync(path, "utf8"), markers);
}
