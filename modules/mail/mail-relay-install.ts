import { IncomingMessage } from "node:http";
import { Duplex } from "node:stream";
import { isMailRelayRequest } from "./mail-relay-path";

// Wires the mail relay (modules/mail/mail-relay.ts) into the HTTP server: the
// `upgrade` requests for /api/mail/relay are taken before Next.js sees them,
// on every HTTP server of this process – like the peer stamp of
// modules/auth/proxy-auth-config.ts. Other upgrades (the development server's hot
// reload) pass on unchanged. Kept apart from the relay itself, so
// instrumentation.ts loads nothing of the database or the sign-in until the
// first relay request comes.
export { isMailRelayRequest };

const INSTALLED = Symbol.for("flowplan.mailRelay");
type EmitterPrototype = { emit(event: string | symbol, ...args: unknown[]): boolean };
type InstallGlobal = { [INSTALLED]?: boolean };
// `server` is http.Server (passed in, like modules/auth/proxy-auth-config.ts).
export function installMailRelay(server: { prototype: EmitterPrototype }) {
  const g: typeof globalThis & InstallGlobal = globalThis;
  if (g[INSTALLED]) return;
  const proto = server.prototype;
  const emit = proto.emit;
  proto.emit = function (event, ...args) {
    if (event === "upgrade") {
      const [req, socket, head] = args;
      if (req instanceof IncomingMessage && socket instanceof Duplex && Buffer.isBuffer(head) && isMailRelayRequest(req.url)) {
        // Errors before the relay takes the socket must not crash the process.
        socket.on("error", () => socket.destroy());
        // Nothing is read until the relay listens (its first message may
        // come right after the handshake).
        socket.pause();
        import("./mail-relay")
          .then(({ handleMailRelayUpgrade }) => handleMailRelayUpgrade(req, socket, head))
          .catch((error) => {
            console.error("Mail relay: upgrade failed", error);
            socket.destroy();
          });
        return true;
      }
    }
    return emit.call(this, event, ...args);
  };
  g[INSTALLED] = true;
}
