import type * as http from "node:http";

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

// rawHeaders: name, value, name, value …
const withoutHeader = (raw: string[], name: string) => raw.filter((_, i) => raw[i - (i % 2)].toLowerCase() !== name);

const INSTALLED = Symbol.for("flowplan.webdavMethods");
type EmitterPrototype = { emit(event: string | symbol, ...args: unknown[]): boolean };
type InstallGlobal = { [INSTALLED]?: boolean };
// node:http itself is passed in: this file imports only types.
export function installWebdavMethods({ Server, IncomingMessage }: Pick<typeof http, "Server" | "IncomingMessage">) {
  const g: typeof globalThis & InstallGlobal = globalThis;
  if (g[INSTALLED]) return;
  const proto: EmitterPrototype = Server.prototype;
  const emit = proto.emit;
  proto.emit = function (event, ...args) {
    if (event === "request" || event === "checkContinue" || event === "checkExpectation") {
      const [req] = args;
      if (!(req instanceof IncomingMessage)) return emit.call(this, event, ...args);
      // Windows asks the top of the server what it can do before it goes to a
      // folder below: only with this answer it connects the address at all.
      if (req.method === "OPTIONS" && req.url === "/" && (req.headers["user-agent"] || "").startsWith("Microsoft-WebDAV-MiniRedir")) req.url = "/api/webdav/";
      if (isWebdavRequest(req.url)) {
        // Set here only: nobody brings their own. In both forms Node has: the
        // production server (scripts/start-server.mjs) builds the route's
        // request from rawHeaders.
        delete req.headers[WEBDAV_METHOD_HEADER];
        req.rawHeaders = withoutHeader(req.rawHeaders, WEBDAV_METHOD_HEADER);
        if (req.method && WEBDAV_METHODS.includes(req.method)) {
          req.headers[WEBDAV_METHOD_HEADER] = req.method;
          req.rawHeaders.push(WEBDAV_METHOD_HEADER, req.method);
          req.method = "POST";
        }
      }
    }
    return emit.call(this, event, ...args);
  };
  g[INSTALLED] = true;
}
