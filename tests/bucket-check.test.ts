// Why the bucket's check failed: against a real local server, and the system's
// codes that fetch() hides in its cause.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { checkBucket, checkFailure } from "../lib/cluster/health";

test("the bucket's check names HTTP status, S3 code, refusal and silence", async (t) => {
  let silent = false;
  const server = createServer((_, response) => {
    if (silent) return;
    response.writeHead(503, { "content-type": "application/xml" }).end("<Error><Code>SlowDown</Code></Error>");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  Object.assign(process.env, { S3_BUCKET: "b", S3_ENDPOINT: `http://127.0.0.1:${port}`, S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s", S3_REGION: "r" });
  t.after(() => server.close());
  const at = Date.now();
  const http = await checkBucket(at);
  assert.deepEqual([http.ok, http.cause, http.status, http.error], [false, "http", 503, "HTTP 503 SlowDown"]);
  silent = true;
  const none = await checkBucket(at + 11_000);
  assert.deepEqual([none.cause, none.error], ["timeout", "no answer within 3000 ms"]);
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  const refused = await checkBucket(at + 22_000);
  assert.equal(refused.cause, "refused");
  assert.match(refused.error!, /ECONNREFUSED/);
});

test("system codes behind fetch failed", () => {
  const of = (code: string) => checkFailure(Object.assign(new TypeError("fetch failed"), { cause: { code } })).cause;
  assert.deepEqual(["ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID", "ECONNRESET"].map(of), ["dns", "dns", "timeout", "timeout", "tls", "tls", "tls", "network"]);
});
