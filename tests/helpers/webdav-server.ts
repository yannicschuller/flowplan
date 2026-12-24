// The WebDAV handler behind the production server's HTTP adapter (#1663,
// scripts/start-server.mjs): the methods take the same way as in production
// (modules/webdav/webdav-install.ts), bodies stream, with or without a Content-Length.
import http, { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { once } from "node:events";
import { installWebdavMethods } from "../../modules/webdav/webdav-install";
import { createStartServer } from "../../scripts/start-server.mjs";
import { tcpAddress } from "./tcp-address";

const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "DELETE"] as const;
type Handler = Record<(typeof METHODS)[number], (req: Request) => Promise<Response>>;
export async function webdavServer(handler: Handler, port = 0) {
  installWebdavMethods(http);
  const server = createStartServer(
    {
      fetch: async (req: Request) => {
        const method = METHODS.find((known) => known === req.method);
        return method ? await handler[method](req) : new Response(null, { status: 405 });
      },
    },
    "",
    [],
  );
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const at = tcpAddress(server.address()).port;
  return { port: at, url: `http://127.0.0.1:${at}`, close: () => new Promise<void>((done) => {
    if ("closeAllConnections" in server) server.closeAllConnections();
    server.close(() => done());
  }) };
}

export type DavAnswer = { status: number; headers: IncomingHttpHeaders; body: Buffer; text: string };
export type DavRequest = { headers?: Record<string, string>; body?: string | Buffer; chunked?: boolean };
// `path` goes out as it is: tests write what a client would.
export const davRequest = (port: number, method: string, path: string, { headers = {}, body, chunked = false }: DavRequest = {}) =>
  new Promise<DavAnswer>((done, failed) => {
    const data = body === undefined ? null : Buffer.from(body);
    const sent: OutgoingHttpHeaders = { ...headers };
    if (chunked) sent["transfer-encoding"] = "chunked";
    else if (data) sent["content-length"] = data.length;
    const req = request({ host: "127.0.0.1", port, method, path, headers: sent }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("end", () => {
        const all = Buffer.concat(parts);
        done({ status: res.statusCode || 0, headers: res.headers, body: all, text: all.toString("utf8") });
      });
    });
    req.on("error", failed);
    if (data && chunked) for (let at = 0; at < data.length; at += 40_000) req.write(data.subarray(at, at + 40_000));
    else if (data) req.write(data);
    req.end();
  });
