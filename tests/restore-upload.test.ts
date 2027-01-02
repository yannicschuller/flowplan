// The browser's side of restoring from a file (lib/restore-upload.ts): the
// upload's share, Cancel, a lost connection, a proxy that refuses the size
// and a large file in parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { proxyTooLarge, startRestore } from "../lib/restore-upload";
import { UploadCancelled } from "../lib/upload-progress";

const t = (de: string) => de;
const JOB = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
type Answer = { status: number; body: string } | "lost" | "held";
type Sent = { url: string; body: unknown; headers: Record<string, string> };

// What each request is answered with, in order.
async function withRequests<T>(answers: Answer[], work: (sent: Sent[]) => Promise<T>) {
  const sent: Sent[] = [];
  class Request {
    upload: { onprogress?: (e: object) => void } = {};
    status = 0;
    responseText = "";
    url = "";
    headers: Record<string, string> = {};
    onload = () => {};
    onerror = () => {};
    onabort = () => {};
    onloadend = () => {};
    open(_method: string, url: string) {
      this.url = url;
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }
    abort() {
      this.onabort();
      this.onloadend();
    }
    send(body: Blob | null) {
      sent.push({ url: this.url, body, headers: this.headers });
      if (body) this.upload.onprogress?.({ loaded: body.size / 2, total: body.size, lengthComputable: true });
      const answer = answers.shift()!;
      if (answer === "held") return;
      setImmediate(() => {
        if (answer === "lost") this.onerror();
        else {
          this.status = answer.status;
          this.responseText = answer.body;
          this.onload();
        }
        this.onloadend();
      });
    }
  }
  const real = { XMLHttpRequest: globalThis.XMLHttpRequest, setTimeout: globalThis.setTimeout };
  Object.assign(globalThis, { XMLHttpRequest: Request, setTimeout: (run: () => void) => real.setTimeout(run, 0) });
  try {
    return await work(sent);
  } finally {
    Object.assign(globalThis, real);
  }
}
const file = () => new File(["x".repeat(1000)], "backup.zip");
const options = (more: Partial<Parameters<typeof startRestore>[2]> = {}) => ({ url: "/api/backup?workspace=w&background=1", fields: { workspaceId: "w", target: "archive" }, onProgress: () => {}, signal: new AbortController().signal, ...more });
const started = { status: 202, body: JSON.stringify({ job: JOB }) };

test("the upload reports its share; after a lost connection it is sent again with the same key", async () => {
  const shares: number[] = [];
  await withRequests(["lost", { status: 502, body: "<html>Bad gateway</html>" }, started], async (sent) => {
    assert.equal(await startRestore(t, file(), options({ onProgress: ({ loaded, total }) => shares.push(loaded / total) })), JOB);
    assert.equal(sent.length, 3);
    assert.ok(sent[0].headers["Idempotency-Key"]);
    assert.equal(new Set(sent.map((s) => s.headers["Idempotency-Key"])).size, 1);
  });
  assert.deepEqual(shares.slice(0, 2), [0, 0.5]);
});

test("cancelling stops the request and is no error to report", async () => {
  const controller = new AbortController();
  await withRequests(["held"], async (sent) => {
    const going = startRestore(t, file(), options({ signal: controller.signal }));
    while (!sent.length) await new Promise((r) => setImmediate(r));
    controller.abort();
    await assert.rejects(going, UploadCancelled);
    assert.equal(sent.length, 1, "not sent again");
  });
});

test("a proxy's page instead of an answer becomes a sentence, the server's own reason stays", async () => {
  await withRequests([{ status: 413, body: "<html>413 Request Entity Too Large</html>" }], () => assert.rejects(startRestore(t, file(), options()), { message: proxyTooLarge(t) }));
  await withRequests([{ status: 413, body: JSON.stringify({ error: "ZIP darf maximal 2 GB groß sein." }) }], () => assert.rejects(startRestore(t, file(), options()), { message: "ZIP darf maximal 2 GB groß sein." }));
  await withRequests([{ status: 500, body: "<html>" }], () => assert.rejects(startRestore(t, file(), options()), /Fehler auf dem Server \(500\)/));
});

test("a large file goes in parts, the restore names the upload instead of sending it", async () => {
  const real = globalThis.fetch;
  const asked: string[] = [];
  Object.assign(globalThis, { __flowplanChunkedUpload: { threshold: 500, partSize: 600 } });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    asked.push(`${init.method ?? "GET"} ${url}`);
    if (url === "/api/uploads") {
      assert.deepEqual(JSON.parse(String(init.body)).fields, { workspaceId: "w", target: "archive" });
      return Response.json({ id: "u1", partSize: 600, received: 0, size: 1000 });
    }
    return Response.json({ upload: "kept", name: "backup.zip", size: 1000 });
  }) as typeof fetch;
  try {
    const part = (received: number) => ({ status: 200, body: JSON.stringify({ received, size: 1000 }) });
    const shares: number[] = [];
    await withRequests([part(600), part(1000), started], async (sent) => {
      assert.equal(await startRestore(t, file(), options({ onProgress: ({ loaded }) => shares.push(loaded) })), JOB);
      assert.deepEqual(asked, ["POST /api/uploads", "POST /api/uploads/u1/complete"]);
      assert.deepEqual(sent.map((s) => s.url), ["/api/uploads/u1?offset=0", "/api/uploads/u1?offset=600", "/api/backup?workspace=w&background=1&upload=kept"]);
      assert.equal(sent[2].body, null);
    });
    assert.deepEqual([...new Set(shares)], [0, 300, 600, 800, 1000], "also within a part");
  } finally {
    globalThis.fetch = real;
    delete (globalThis as { __flowplanChunkedUpload?: unknown }).__flowplanChunkedUpload;
  }
});
