import type { IncomingMessage } from "node:http";

// The methods of WebDAV (#1663, modules/webdav/webdav.ts) on their way into a route
// handler. Next.js hands only the standard methods to one, and proxy.ts,
// which answers CalDAV and CardDAV, holds every body in memory and cuts it
// at 10 MB. So below /api/webdav the HTTP server passes PROPFIND, LOCK … on
// as POST, with the real method in a header; everything there – a PUT of
// several gigabytes too – reaches app/api/webdav/[[...path]]/handler.ts as a
// stream. Like the mail relay (modules/mail/mail-relay-install.ts), and as small:
// instrumentation.ts loads nothing else for it.
export const WEBDAV_METHODS = ["PROPFIND", "PROPPATCH", "MKCOL", "COPY", "MOVE", "LOCK", "UNLOCK"];
export const WEBDAV_METHOD_HEADER = "x-flowplan-dav-method";
export const isWebdavRequest = (url: string | undefined) => !!url && /^\/api\/webdav(?:[/?]|$)/.test(url);

const INSTALLED = Symbol.for("flowplan.webdavMethods");
type EmitterPrototype = { emit: (this: unknown, event: string | symbol, ...args: unknown[]) => boolean };
export function installWebdavMethods(server: { prototype: unknown }) {
  const g = globalThis as { [INSTALLED]?: boolean };
  if (g[INSTALLED]) return;
  const proto = server.prototype as EmitterPrototype;
  const emit = proto.emit;
  proto.emit = function (this: unknown, event: string | symbol, ...args: unknown[]) {
    if (event === "request" || event === "checkContinue" || event === "checkExpectation") {
      const req = args[0] as IncomingMessage | undefined;
      // Windows asks the top of the server what it can do before it goes to a
      // folder below: only with this answer it connects the address at all.
      if (req?.method === "OPTIONS" && req.url === "/" && /^Microsoft-WebDAV-MiniRedir/.test(req.headers["user-agent"] || "")) req.url = "/api/webdav/";
      if (req?.headers && isWebdavRequest(req.url)) {
        // Set here only: nobody brings their own.
        delete req.headers[WEBDAV_METHOD_HEADER];
        if (WEBDAV_METHODS.includes(req.method || "")) {
          req.headers[WEBDAV_METHOD_HEADER] = req.method;
          req.method = "POST";
        }
      }
    }
    return emit.call(this, event, ...args);
  };
  g[INSTALLED] = true;
}
