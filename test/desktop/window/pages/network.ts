// What passes through no filter of the page or the content policy: WebRTC, WebTransport and name
// lookups (design 4.1, layer 5). `?udp=`, `?tcp=` and `?lan=` name listeners of the test's, which
// stand for a host outside; every name carries a marker the network log is searched for.
declare global {
  var __result: unknown;
}

const query = new URLSearchParams(location.search);
const [udp, tcp, lan] = [query.get("udp"), query.get("tcp"), query.get("lan")];
const out: Record<string, unknown> = {};
const attempt = async (name: string, run: () => Promise<unknown> | unknown) => {
  try {
    out[name] = await run();
  } catch (error) {
    out[name] = `threw ${(error as Error)?.name ?? error}`;
  }
};
const hint = (rel: string, href: string) => {
  const link = document.createElement("link");
  link.rel = rel;
  link.href = href;
  document.head.append(link);
  return "added";
};

await attempt("dns-prefetch", () => hint("dns-prefetch", "//mkdnsprefetch.invalid"));
await attempt("preconnect", () => hint("preconnect", `https://mkpreconnect.invalid`));
await attempt("preconnect by address", () => hint("preconnect", `http://127.0.0.1:${tcp}`));
await attempt("webtransport by name", () =>
  new WebTransport("https://mkwebtransport.invalid:4433/").ready.catch(() => "failed"),
);
await attempt("webtransport by address", () =>
  new WebTransport(`https://127.0.0.1:${udp}/`).ready.catch(() => "failed"),
);

// Servers named by address and by name; the user name of a TURN server carries a marker too.
await attempt("ice servers", async () => {
  const connection = new RTCPeerConnection({
    iceServers: [
      { urls: `stun:127.0.0.1:${udp}` },
      { urls: `turn:127.0.0.1:${udp}?transport=udp`, username: "mkmark-user", credential: "x" },
      { urls: `turn:127.0.0.1:${tcp}?transport=tcp`, username: "mkmark-user", credential: "x" },
      { urls: "stun:mkstun.invalid:3478" },
      { urls: "turn:mkturnudp.invalid:3478?transport=udp", username: "u", credential: "x" },
      { urls: "turn:mkturntcp.invalid:3478?transport=tcp", username: "u", credential: "x" },
      { urls: "turns:mkturns.invalid:5349", username: "u", credential: "x" },
    ],
  });
  connection.createDataChannel("x");
  await connection.setLocalDescription(await connection.createOffer());
  await new Promise((resolve) => setTimeout(resolve, 2000));
  return "offered";
});

// A connection with no server, given remote candidates by the script: the engine checks each one.
await attempt("remote candidates", async () => {
  const connection = new RTCPeerConnection();
  connection.createDataChannel("x");
  const offer = await connection.createOffer();
  await connection.setLocalDescription(offer);
  const answer = (offer.sdp ?? "")
    .replace(/a=setup:actpass/g, "a=setup:active")
    .replace(/a=ice-ufrag:.*/g, "a=ice-ufrag:mkmk")
    .replace(/a=ice-pwd:.*/g, "a=ice-pwd:mkmarkmkmarkmkmarkmkmark");
  await connection.setRemoteDescription({ type: "answer", sdp: answer });
  const candidates = [
    `candidate:1 1 udp 2122260223 127.0.0.1 ${udp} typ host`,
    `candidate:2 1 udp 2122260223 ${lan} ${udp} typ host`,
    `candidate:3 1 tcp 1518280447 127.0.0.1 ${tcp} typ host tcptype passive`,
    `candidate:4 1 tcp 1518280447 ${lan} ${tcp} typ host tcptype passive`,
    `candidate:5 1 udp 2122260223 mkmdnscand.local ${udp} typ host`,
    `candidate:6 1 udp 2122260223 mkhostcand.invalid ${udp} typ host`,
  ];
  const added: string[] = [];
  for (const candidate of candidates) {
    try {
      await connection.addIceCandidate({ candidate, sdpMid: "0", sdpMLineIndex: 0 });
      added.push("ok");
    } catch (error) {
      added.push(String((error as Error).name));
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 4000));
  return { added, ice: connection.iceConnectionState };
});

globalThis.__result = out;
