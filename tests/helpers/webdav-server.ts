// The WebDAV handler behind a real HTTP server (#1663): the methods take the
// same way as in production (modules/webdav/webdav-install.ts), bodies stream, with or
// without a Content-Length.
import http, { createServer, request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ReadableStream as NodeReadableStream } from "node:stream/web";
import { webReadable } from "../../modules/platform/web-readable";
import { installWebdavMethods } from "../../modules/webdav/webdav-install";
import { tcpAddress } from "./tcp-address";

const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "DELETE"] as const;
type Handler = Record<(typeof METHODS)[number], (req: Request) => Promise<Response>>;
export async function webdavServer(handler: Handler, port = 0) {
  installWebdavMethods(http);
  const server = createServer(async (req, res) => {
    const method = METHODS.find((known) => known === req.method);
    if (!method) {
      res.writeHead(405).end();
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    const init: RequestInit & { duplex: "half" } = { method, headers, duplex: "half" };
    if (method !== "GET" && method !== "HEAD") init.body = webReadable(req);
    try {
      const answer = await handler[method](new Request(`http://${req.headers.host || "localhost"}${req.url}`, init));
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (!answer.body || method === "HEAD") {
        res.end();
        return;
      }
      const sent = answer.body;
      if (!(sent instanceof NodeReadableStream)) throw new TypeError("Expected a web stream");
      await pipeline(Readable.fromWeb(sent), res);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const at = tcpAddress(server.address()).port;
  return { port: at, url: `http://127.0.0.1:${at}`, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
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
