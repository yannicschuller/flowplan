import { test } from "node:test";
import assert from "node:assert/strict";
import { isCancelled, sendWithProgress, UploadCancelled } from "../modules/ui/upload-progress";

// The upload with progress (#561, modules/ui/upload-progress.ts) against a fake
// XMLHttpRequest: the request as fetch() sent it (POST, the form, the
// Idempotency-Key), progress reports, the answer read like fetch()'s
// callers read it, a cancel that is no error.
type Sent = { method: string; url: string; headers: Record<string, string>; body: FormData | null };
class RequestEvents extends EventTarget implements XMLHttpRequestEventTarget {
  onabort: XMLHttpRequest["onabort"] = null;
  onerror: XMLHttpRequest["onerror"] = null;
  onload: XMLHttpRequest["onload"] = null;
  onprogress: XMLHttpRequest["onprogress"] = null;
  ontimeout: XMLHttpRequest["ontimeout"] = null;
  onloadend = null;
  onloadstart = null;
}

function progressEvent(type: string, loaded = 0, total = 0, lengthComputable = false): ProgressEvent {
  return Object.assign(new Event(type), { loaded, total, lengthComputable });
}

function fakeRequest() {
  const made: FakeRequest[] = [];
  class FakeRequest extends RequestEvents implements XMLHttpRequest {
    static readonly UNSENT = 0;
    static readonly OPENED = 1;
    static readonly HEADERS_RECEIVED = 2;
    static readonly LOADING = 3;
    static readonly DONE = 4;
    readonly UNSENT = FakeRequest.UNSENT;
    readonly OPENED = FakeRequest.OPENED;
    readonly HEADERS_RECEIVED = FakeRequest.HEADERS_RECEIVED;
    readonly LOADING = FakeRequest.LOADING;
    readonly DONE = FakeRequest.DONE;
    onreadystatechange = null;
    readyState = 0;
    response = null;
    responseType: XMLHttpRequestResponseType = "";
    responseURL = "";
    responseXML = null;
    statusText = "";
    timeout = 0;
    withCredentials = false;
    upload = new RequestEvents();
    getAllResponseHeaders() { return ""; }
    getResponseHeader() { return null; }
    overrideMimeType() { throw new Error("Unexpected MIME override"); }
    sent: Sent = { method: "", url: "", headers: {}, body: null };
    status = 0;
    responseText = "";
    constructor() {
      super();
      made.push(this);
    }
    open(method: string, url: string) {
      Object.assign(this.sent, { method, url });
    }
    setRequestHeader(name: string, value: string) {
      this.sent.headers[name] = value;
    }
    send(body: FormData | null) {
      this.sent.body = body;
    }
    abort() {
      this.onabort?.(progressEvent("abort"));
    }
    answer(status: number, text: string) {
      this.status = status;
      this.responseText = text;
      this.onload?.(progressEvent("load"));
    }
  }
  return { Request: FakeRequest, made };
}

test("sends the form with its headers and reports the progress", async () => {
  const { Request, made } = fakeRequest();
  const form = new FormData();
  form.set("pageId", "p1");
  const seen: { loaded: number; total: number }[] = [];
  const statuses: number[] = [];
  const upload = sendWithProgress("/api/upload", form, {
    headers: { "Idempotency-Key": "key-12345678" },
    size: 1000,
    onProgress: (p) => seen.push(p),
    onStatus: (s) => statuses.push(s),
    Request,
  });
  const request = made[0];
  assert.deepEqual(request.sent, { method: "POST", url: "/api/upload", headers: { "Idempotency-Key": "key-12345678" }, body: form });
  request.upload.onprogress!.call(request, progressEvent("progress", 400, 1200, true));
  // Without a known total: the file's size.
  request.upload.onprogress!.call(request, progressEvent("progress", 600, 0, false));
  request.answer(200, JSON.stringify({ url: "/api/files/abc" }));
  assert.deepEqual(await upload.done, { url: "/api/files/abc" });
  assert.deepEqual(seen, [
    { loaded: 400, total: 1200 },
    { loaded: 600, total: 1000 },
  ]);
  assert.deepEqual(statuses, [200]);
});

test("a refusal carries the server's message, no connection fetch()'s TypeError", async () => {
  const { Request, made } = fakeRequest();
  const refused = sendWithProgress("/api/upload", new FormData(), { Request });
  made[0].answer(413, JSON.stringify({ error: "Die Datei ist größer als 20 MB." }));
  await assert.rejects(refused.done, (e: Error) => e.message === "Die Datei ist größer als 20 MB." && !isCancelled(e));

  const offline = sendWithProgress("/api/upload", new FormData(), { Request });
  made[1].onerror!(progressEvent("error"));
  await assert.rejects(offline.done, (e: Error) => e instanceof TypeError && e.message === "Failed to fetch");

  // Not JSON (a proxy's error page): as r.json() would fail.
  const html = sendWithProgress("/api/upload", new FormData(), { Request });
  made[2].answer(502, "<html>Bad Gateway</html>");
  await assert.rejects(html.done, SyntaxError);
});

test("cancel aborts the request and is told apart from errors", async () => {
  const { Request, made } = fakeRequest();
  let aborted = 0;
  const upload = sendWithProgress("/api/upload", new FormData(), { Request });
  const request = made[0];
  const abort = request.abort.bind(request);
  request.abort = () => {
    aborted++;
    abort();
  };
  upload.cancel();
  await assert.rejects(upload.done, (e) => e instanceof UploadCancelled && isCancelled(e));
  assert.equal(aborted, 1);
});

test("with a key it is sent again after a lost connection, with the same key; never without one", async () => {
  type Fake = { sent: Sent; onerror: () => void; answer: (s: number, t: string) => void };
  const { Request, made } = fakeRequest();
  const fakes = made as unknown as Fake[];
  const turn = () => new Promise((r) => setTimeout(r, 5));
  const waits: number[] = [];
  const wait = async (ms: number) => void waits.push(ms);
  const headers = { "Idempotency-Key": "key-12345678" };
  const upload = sendWithProgress("/api/upload", new FormData(), { headers, Request, wait });
  fakes[0].onerror();
  await turn();
  fakes[1].answer(503, "<html>");
  await turn();
  // The first one had arrived and is still being stored.
  fakes[2].answer(409, JSON.stringify({ error: "…", code: "idempotency_in_progress" }));
  await turn();
  fakes[3].answer(200, JSON.stringify({ url: "/api/files/abc" }));
  assert.deepEqual(await upload.done, { url: "/api/files/abc" });
  assert.deepEqual(waits, [1000, 2000, 2000]);
  assert.equal(new Set(fakes.map((f) => f.sent.headers["Idempotency-Key"])).size, 1);

  // Away for good: the error after four more tries.
  const lost = sendWithProgress("/api/upload", new FormData(), { headers, Request, wait });
  lost.done.catch(() => {});
  for (let i = 4; i < 9; i++, await turn()) fakes[i].onerror();
  await assert.rejects(lost.done, TypeError);
  assert.equal(made.length, 9);
  // Left to the caller, or without a key: once.
  for (const options of [{ headers, retry: false }, {}]) {
    const once = sendWithProgress("/api/upload", new FormData(), { ...options, Request, wait });
    fakes.at(-1)!.onerror();
    await assert.rejects(once.done, TypeError);
  }
  assert.equal(made.length, 11);
  // Cancelled in a pause: at once.
  const cancelled = sendWithProgress("/api/upload", new FormData(), { headers, Request, wait: () => new Promise(() => {}) });
  fakes.at(-1)!.onerror();
  await turn();
  cancelled.cancel();
  await assert.rejects(cancelled.done, isCancelled);
  assert.equal(made.length, 12);
});
