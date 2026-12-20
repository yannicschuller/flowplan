import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

// Wires the mail relay (modules/mail/mail-relay.ts) into the HTTP server: the
// `upgrade` requests for /api/mail/relay are taken before Next.js sees them,
// on every HTTP server of this process – like the peer stamp of
// modules/auth/proxy-auth-config.ts. Other upgrades (the development server's hot
// reload) pass on unchanged. Kept apart from the relay itself, so
// instrumentation.ts loads nothing of the database or the sign-in until the
// first relay request comes.
// The same address as MAIL_RELAY_PATH (modules/mail/mail-client-config.ts).
export const isMailRelayRequest = (url: string | undefined) => !!url && (url === "/api/mail/relay" || url.startsWith("/api/mail/relay?"));

const INSTALLED = Symbol.for("flowplan.mailRelay");
type EmitterPrototype = { emit: (this: unknown, event: string | symbol, ...args: unknown[]) => boolean };
export function installMailRelay(server: { prototype: unknown }) {
  const g = globalThis as { [INSTALLED]?: boolean };
  if (g[INSTALLED]) return;
  const proto = server.prototype as EmitterPrototype;
  const emit = proto.emit;
  proto.emit = function (this: unknown, event: string | symbol, ...args: unknown[]) {
    if (event === "upgrade") {
      const [req, socket, head] = args as [IncomingMessage, Duplex, Buffer];
      if (isMailRelayRequest(req?.url)) {
        // Errors before the relay takes the socket must not crash the process.
        socket.on("error", () => socket.destroy());
        // Nothing is read until the relay listens (its first message may
        // come right after the handshake).
        socket.pause();
        void import("./mail-relay")
          .then(({ handleMailRelayUpgrade }) => handleMailRelayUpgrade(req, socket, head))
          .catch(() => socket.destroy());
        return true;
      }
    }
    return emit.call(this, event, ...args);
  };
  g[INSTALLED] = true;
}
