/**
 * The script of the phone's link context (`ios/build-contexts.ts`): the shell defines the global
 * `linkHost`, a plain object, before it evaluates it. At load it calls `linkHost.port.listen` and
 * nothing else. The port's messages are the codec's (`../codec.ts`): the Mac's port needs none.
 */
import { decode, encode } from "../codec.ts";
import type { LinkPort, PhoneLinkHost, TextPort } from "./host.ts";
import { serveLink } from "./main.ts";

declare const linkHost: PhoneLinkHost;

const messages = (port: TextPort): LinkPort => ({
  listen(receive) {
    port.listen((text, beside) => {
      let message: unknown;
      try {
        message = decode(text, beside);
      } catch {
        return; // not the codec's: no message of the wire
      }
      receive(message);
    });
  },
  post: (message) => {
    const beside: Uint8Array[] = [];
    port.post(encode(message, beside), beside);
  },
});

serveLink({ ...linkHost, port: messages(linkHost.port) }, { encode, decode }, "iPhone");
