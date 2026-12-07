/** The network log's reader, on a log of the test's own: it must find what the network suites need absent. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readNetLog } from "./netlog.ts";

const constants = {
  logEventTypes: {
    UDP_BYTES_SENT: 1,
    DNS_TRANSACTION_ATTEMPT: 2,
    URL_REQUEST_START_JOB: 3,
    SOCKET_BYTES_SENT: 4,
    UDP_CONNECT: 5,
    HOST_RESOLVER_MANAGER_REQUEST: 6,
    REQUEST_ALIVE: 7,
  },
  logSourceType: {},
  // The values Chromium's own log holds (read from a log of Electron 45.6.1, 2026-12-07).
  logEventPhase: { PHASE_NONE: 0, PHASE_BEGIN: 1, PHASE_END: 2 },
  netError: { ERR_BLOCKED_BY_CLIENT: -20, ERR_PROXY_CONNECTION_FAILED: -130 },
};

const BEGIN = 1;
const END = 2;
const log = (events: object[]) => JSON.stringify({ constants, events });

test("bytes sent, DNS transactions, markers and foreign requests are found", () => {
  const report = readNetLog(
    log([
      { type: 1, source: { id: 1, type: 1 }, params: { byte_count: 10 } },
      { type: 1, source: { id: 1, type: 1 }, params: { byte_count: 10 } },
      { type: 2, source: { id: 2, type: 2 }, params: {} },
      { type: 4, source: { id: 3, type: 3 } },
      { type: 6, source: { id: 4, type: 4 }, params: { host: "mkdnsprefetch.invalid" } },
      { type: 3, source: { id: 5, type: 5 }, params: { url: "https://leak.invalid/x" } },
      { type: 3, source: { id: 6, type: 5 }, params: { url: "app://main/index.html" } },
    ]),
    ["mkdnsprefetch", "mkturns"],
  );
  assert.deepEqual(report.sent, {
    UDP_BYTES_SENT: 2,
    DNS_TRANSACTION_ATTEMPT: 1,
    SOCKET_BYTES_SENT: 1,
  });
  assert.deepEqual(report.markers, ["mkdnsprefetch"]);
  assert.deepEqual(report.foreignRequests, [{ url: "https://leak.invalid/x", error: undefined }]);
  assert.equal(report.events, 7);
});

test("a log with only a connect that sent nothing reports nothing sent", () => {
  const report = readNetLog(
    log([{ type: 5, source: { id: 1, type: 1 }, params: { address: "[::1]:443" } }]),
    ["mk"],
  );
  assert.deepEqual(report, { events: 1, sent: {}, markers: [], foreignRequests: [] });
});

test("each request is its own source, and the error is the one of its end event", () => {
  // Three requests of one source type, as in a real log: two share a URL, one ends in no error.
  const request = (id: number, url: string, end?: object) => [
    { type: 7, phase: BEGIN, source: { id, type: 1 }, params: { url } },
    { type: 3, phase: BEGIN, source: { id, type: 1 }, params: { url } },
    { type: 3, phase: BEGIN, source: { id, type: 1 }, params: { url } },
    ...(end ? [{ type: 7, phase: END, source: { id, type: 1 }, params: end }] : []),
  ];
  const report = readNetLog(
    log([
      ...request(10, "http://a.invalid/x", { net_error: -130 }),
      ...request(11, "http://a.invalid/x", { net_error: -20 }),
      ...request(12, "http://b.invalid/y", {}),
      ...request(13, "http://c.invalid/z", { net_error: -999 }),
      ...request(14, "http://d.invalid/w"),
      // A phase that is not the end carries no error of the request.
      { type: 7, phase: BEGIN, source: { id: 14, type: 1 }, params: { net_error: -20 } },
    ]),
    [],
  );
  assert.deepEqual(report.foreignRequests, [
    { url: "http://a.invalid/x", error: "ERR_PROXY_CONNECTION_FAILED" },
    { url: "http://a.invalid/x", error: "ERR_BLOCKED_BY_CLIENT" },
    { url: "http://b.invalid/y", error: undefined },
    { url: "http://c.invalid/z", error: "-999" },
    { url: "http://d.invalid/w", error: undefined },
  ]);
});
