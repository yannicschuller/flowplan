// The WebDAV handler behind a real HTTP server (#1663): the methods take the
// same way as in production (modules/webdav/webdav-install.ts), bodies stream, with or
// without a Content-Length.
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import http from "node:http";
import { installWebdavMethods } from "../../modules/webdav/webdav-install";

type Handler = Record<"GET" | "HEAD" | "OPTIONS" | "POST" | "PUT" | "DELETE", (req: Request) => Promise<Response>>;
export async function webdavServer(handler: Handler, port = 0) {
  installWebdavMethods(http.Server);
  const server = createServer(async (req, res) => {
    const method = req.method as keyof Handler;
    if (!handler[method]) return void res.writeHead(405).end();
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    const body = method === "GET" || method === "HEAD" ? undefined : Readable.toWeb(req);
    try {
      const answer = await handler[method](new Request(`http://${req.headers.host || "localhost"}${req.url}`, { method, headers, body, duplex: "half" } as RequestInit));
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (!answer.body || method === "HEAD") return void res.end();
      await pipeline(Readable.fromWeb(answer.body as Parameters<typeof Readable.fromWeb>[0]), res);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const at = (server.address() as AddressInfo).port;
  return { port: at, url: `http://127.0.0.1:${at}`, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
}

export type DavAnswer = { status: number; headers: IncomingHttpHeaders; body: Buffer; text: string };
export type DavRequest = { headers?: Record<string, string>; body?: string | Buffer; chunked?: boolean };
// `path` goes out as it is: tests write what a client would.
export const davRequest = (port: number, method: string, path: string, { headers = {}, body, chunked = false }: DavRequest = {}) =>
  new Promise<DavAnswer>((done, failed) => {
    const data = body === undefined ? null : Buffer.from(body);
    const req = request({ host: "127.0.0.1", port, method, path, headers: { ...headers, ...(data && !chunked ? { "content-length": data.length } : {}), ...(chunked ? { "transfer-encoding": "chunked" } : {}) } }, (res) => {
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
