// #518: S3 requests go out with a known length. Inside Next.js the patched
// fetch passed the body of a Request object on as a stream, so a PUT went
// out chunked without Content-Length and S3 servers answered 411. The test
// watches fetch: a plain URL and a body that is no stream; the S3 server
// stand-in refuses a PUT without Content-Length, as VersityGW and AWS do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tcpAddress } from "./helpers/tcp-address";
import { z } from "zod";

const puts: { path: string; length: string | undefined; chunked: boolean; bytes: number }[] = [];
const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const url = new URL(req.url || "", "http://x");
    if (req.method === "PUT") {
      const bytes = Buffer.concat(chunks).length;
      puts.push({ path: url.pathname, length: req.headers["content-length"], chunked: req.headers["transfer-encoding"] === "chunked", bytes });
      if (!req.headers["content-length"]) {
        res.writeHead(411).end();
        return;
      }
    }
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      res.writeHead(200).end("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>");
      return;
    }
    res.writeHead(200).end();
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
server.unref();

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-s3-length-"));
process.env.S3_ENDPOINT = `http://127.0.0.1:${tcpAddress(server.address()).port}`;
process.env.S3_BUCKET = "bucket";
process.env.S3_ACCESS_KEY_ID = "key";
process.env.S3_SECRET_ACCESS_KEY = "secret";

await import("../modules/platform/db");
const { runScheduledBackup, errorText } = await import("../modules/admin/scheduled-backup");

test("the backup PUT carries Content-Length and is not chunked (#518)", async (t) => {
  const sent = t.mock.method(globalThis, "fetch");
  const result = await runScheduledBackup(Date.UTC(2026, 10, 24, 3));
  assert.equal(result.error, null);
  const toBucket = sent.mock.calls.filter((call) => String(call.arguments[0] instanceof Request ? call.arguments[0].url : call.arguments[0]).startsWith(process.env.S3_ENDPOINT ?? "-"));
  assert.ok(toBucket.some((call) => call.arguments[1]?.method === "PUT"));
  for (const call of toBucket) {
    assert.ok(z.string().safeParse(call.arguments[0]).success, "a plain URL, not a Request whose body goes on as a stream");
    assert.ok(!(call.arguments[1]?.body instanceof ReadableStream), "a body of known length");
  }
  const put = puts.find((p) => p.path.includes("/backups/"));
  assert.ok(put, "a backup was uploaded");
  assert.equal(put.chunked, false);
  assert.equal(Number(put.length), put.bytes);
  assert.ok(put.bytes > 0);
});

test("a stored error names its cause (#518)", () => {
  const error = new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
  assert.equal(errorText(error), "fetch failed: other side closed");
  assert.equal(errorText(new Error("Hochladen: HTTP 411")), "Hochladen: HTTP 411");
});
