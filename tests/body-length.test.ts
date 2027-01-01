// Next.js sends no Content-Length for a route handler's answer: the size goes
// along under another name and the HTTP server writes the header
// (lib/body-length.ts, instrumentation.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { BODY_LENGTH_HEADER, bodyLength, installBodyLength } from "../lib/body-length";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-body-length-"));
installBodyLength(http.ServerResponse);
installBodyLength(http.ServerResponse);
const require = createRequire(import.meta.url);
const { sendResponse } = require("next/dist/server/send-response") as { sendResponse: (req: unknown, res: unknown, response: Response) => Promise<void> };
const { NodeNextRequest, NodeNextResponse } = require("next/dist/server/base-http/node") as Record<string, new (x: unknown) => unknown>;

// As a route handler's answer goes out in production.
async function through(answer: () => Promise<Response> | Response, method = "GET", before?: (res: http.ServerResponse) => void) {
  const server = http.createServer(async (req, res) => {
    before?.(res);
    await sendResponse(new NodeNextRequest(req), new NodeNextResponse(res), await answer());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    return await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((done, fail) =>
      http
        .request({ port: (server.address() as AddressInfo).port, method }, async (res) => done({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(await res.toArray()) }))
        .on("error", fail)
        .end(),
    );
  } finally {
    server.close();
  }
}

test("a file says how large it is, whole, in part and when only asked about", async () => {
  const { fileResponse } = await import("../lib/file-response");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
  const bytes = Buffer.alloc(200_000, 7);
  writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", "a"), bytes);
  const file = { id: "a", name: "a.pdf", mime: "application/pdf", content_key: null };
  const get = (headers: Record<string, string> = {}, method = "GET") => through(() => fileResponse(new Request("http://localhost/api/files/a", { headers, method }), file), method);
  const whole = await get();
  assert.deepEqual([whole.status, whole.headers["content-length"], whole.headers["transfer-encoding"], whole.body.equals(bytes)], [200, "200000", undefined, true]);
  const part = await get({ range: "bytes=100-299" });
  assert.deepEqual([part.status, part.headers["content-length"], part.body.length], [206, "200", 200]);
  const asked = await get({}, "HEAD");
  assert.deepEqual([asked.status, asked.headers["content-length"], asked.body.length], [200, "200000", 0]);
  const same = await get({ "if-none-match": String(whole.headers.etag) });
  assert.deepEqual([same.status, same.headers["content-length"]], [304, undefined]);
  for (const answer of [whole, part, asked, same]) assert.equal(answer.headers[BODY_LENGTH_HEADER], undefined, "the name of its own stays inside");
});

test("an answer compressed on the way gets no size", async () => {
  const body = gzipSync("x".repeat(5000));
  const answer = await through(() => new Response(new Uint8Array(body), { headers: bodyLength(5000) }), "GET", (res) => res.setHeader("Content-Encoding", "gzip"));
  assert.equal(answer.headers["content-length"], undefined);
  assert.equal(answer.headers[BODY_LENGTH_HEADER], undefined);
  assert.equal(answer.body.length, body.length);
});

test("no answer of the server sets the header alone", () => {
  const found = execFileSync("git", ["grep", "-nEi", "\"content-length\"(: | *, *)(String|`)", "--", "lib/*.ts", "app/*.ts"], { encoding: "utf8" }).split("\n").filter(Boolean);
  // Requests Flowplan sends itself.
  const requests = ["lib/safe-fetch.ts", "lib/nextcloud.ts", "lib/ai/transport.ts", "lib/instance-move-pull.ts", "lib/transcribe.ts", "lib/space-git-export.ts", "lib/body-length.ts"];
  assert.deepEqual(found.filter((line) => !requests.some((file) => line.startsWith(`${file}:`))), [], "use bodyLength(): Next.js drops Content-Length");
});
