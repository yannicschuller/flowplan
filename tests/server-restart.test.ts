// While the server restarts (#284) the reverse proxy answers instead of
// Flowplan – Traefik's "404 page not found", or 502/503. The service worker
// shows the stored app for such a page, never for an answer of Flowplan
// itself (which names its build in X-Flowplan-Build).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const ORIGIN = "https://flowplan.example";
const STORED = "<!doctype html><title>Flowplan</title><p>stored app</p>";

function worker(network: () => Response) {
  const store = new Map<string, Response>([["/", new Response(STORED, { headers: { "content-type": "text/html" } })]]);
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => void store.set(key, response),
  };
  const context: Record<string, unknown> = {
    self: { addEventListener() {}, location: { origin: ORIGIN } },
    URL,
    Response,
    fetch: async () => network(),
    caches: { open: async () => cache, match: async (key: string) => store.get(key)?.clone() },
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.networkFirst = networkFirst;`, context);
  const networkFirst = (context.self as { networkFirst: (r: unknown, c: string, k: string, a?: boolean) => Promise<Response> }).networkFirst;
  return (navigate = true) => networkFirst({ url: `${ORIGIN}/`, mode: navigate ? "navigate" : "cors" }, "flowplan-data-v1", "/");
}

test("a proxy's error page for the app's page is replaced by the stored app", async () => {
  for (const status of [404, 502, 503]) {
    const open = worker(() => new Response("404 page not found", { status, headers: { "content-type": "text/plain" } }));
    assert.equal(await (await open()).text(), STORED, `proxy ${status}`);
  }
});

test("Flowplan's own answers and other requests pass through", async () => {
  const own = worker(() => new Response("{}", { status: 404, headers: { "X-Flowplan-Build": "b1" } }));
  assert.equal((await own()).status, 404);
  const proxied = worker(() => new Response("404 page not found", { status: 404 }));
  assert.equal((await proxied(false)).status, 404);
  const fresh = worker(() => new Response("<p>fresh</p>", { status: 200, headers: { "X-Flowplan-Build": "b2" } }));
  assert.equal(await (await fresh()).text(), "<p>fresh</p>");
});

// A device with a connection whose requests get no answer (a home server
// without the VPN): the whole worker, with a network that answers when told.
function hangingWorker(extra: Record<string, string> = {}) {
  const data = new Map<string, Response>(Object.entries({ "/": STORED, "/api/bootstrap?workspace=w": "copy", "/api/pages/p": "copy", ...extra }).map(([key, body]) => [key, new Response(body)]));
  const files = new Map<string, Response>();
  const named: Record<string, Map<string, Response>> = { "flowplan-settings": new Map([["/__flowplan-offline", new Response("{}")]]), "flowplan-data-v1": data };
  const find = (map: Map<string, Response>, key: string) => map.get(key)?.clone();
  const waiting: { path: string; answer: (response: Response) => void; fail: () => void }[] = [];
  let listener: (event: unknown) => void = () => {};
  let heard: (event: unknown) => void = () => {};
  // The tabs told that the server answers.
  const told: string[] = [];
  const context: Record<string, unknown> = {
    self: {
      addEventListener: (type: string, l: typeof listener) => void (type === "fetch" ? (listener = l) : type === "message" && (heard = l)),
      location: { origin: ORIGIN },
      clients: { get: async (id: string) => (id === "closed" ? undefined : { postMessage: (data: { type: string }) => told.push(`${id} ${data.type}`) }) },
    },
    URL,
    URLSearchParams,
    Response,
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    fetch: (request: { url: string }) =>
      new Promise<Response>((resolve, reject) => {
        const { pathname, search } = new URL(request.url);
        waiting.push({ path: pathname + search, answer: resolve, fail: () => reject(new TypeError("Failed to fetch")) });
      }),
    caches: {
      open: async (name: string) => {
        const map = (named[name] ??= new Map());
        return { match: async (key: string) => find(map, key), put: async (key: string, response: Response) => void map.set(key, response), delete: async (key: string) => map.delete(key) };
      },
      match: async (key: string) => find(files, key),
    },
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), context);
  // `text` stays undefined while the page still waits for its answer.
  const ask = (path: string, { mode = "cors", method = "GET", type = "", tab = "tab" } = {}) => {
    const asked: { text?: string; error?: unknown; answered: boolean } = { answered: false };
    listener({
      request: { url: ORIGIN + path, mode, method, headers: new Headers(type ? { "content-type": type } : {}) },
      ...(mode === "navigate" ? { clientId: "", resultingClientId: tab } : { clientId: tab }),
      waitUntil: () => undefined,
      respondWith: (answer: Promise<Response>) => {
        asked.answered = true;
        answer.then(async (r) => (asked.text = await r.text()), (error) => (asked.error = error));
      },
    });
    return asked;
  };
  const from = (body: string, init: ResponseInit = {}) => {
    const response = new Response(body, { ...init, headers: { "X-Flowplan-Build": "b1", ...(init.headers as object) } });
    return Object.defineProperty(response, "type", { value: "basic" });
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  const listen = (tab = "tab") => heard({ data: { type: "flowplan-start" }, source: { id: tab } });
  return { ask, waiting, data, files, from, settle, told, listen, open: (tab = "tab") => ask("/", { mode: "navigate", tab }) };
}

test("a start without an answer opens the copy after four seconds, and what the page asks for comes from it until the server answers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = hangingWorker();
  const page = w.open();
  await w.settle();
  t.mock.timers.tick(3900);
  await w.settle();
  assert.equal(page.text, undefined, "the server still has time");
  t.mock.timers.tick(100);
  await w.settle();
  assert.equal(page.text, STORED);
  // No waiting again for each of the page's requests; each still goes out.
  const boot = w.ask("/api/bootstrap?workspace=w"),
    one = w.ask("/api/pages/p"),
    unknown = w.ask("/api/pages/not-kept");
  await w.settle();
  assert.deepEqual([boot.text, one.text, unknown.text], ["copy", "copy", undefined]);
  assert.deepEqual(w.waiting.map((r) => r.path), ["/", "/api/bootstrap?workspace=w", "/api/pages/p", "/api/pages/not-kept"]);
  // An answer of the browser's own cache or of a proxy is none of the server.
  w.ask("/_next/static/chunks/a.js");
  w.ask("/api/pages/p");
  await w.settle();
  w.waiting.find((r) => r.path.startsWith("/_next/"))!.answer(w.from("script"));
  w.waiting.findLast((r) => r.path === "/api/pages/p")!.answer(new Response("bad gateway", { status: 502 }));
  await w.settle();
  const still = w.ask("/api/pages/p");
  await w.settle();
  assert.equal(still.text, "copy");
  // The first answer ends it, and has renewed the copy.
  w.waiting[1].answer(w.from("fresh"));
  await w.settle();
  assert.equal(await w.data.get("/api/bootstrap?workspace=w")!.clone().text(), "fresh");
  const later = w.ask("/api/pages/p");
  await w.settle();
  assert.equal(later.text, undefined, "waits for the server again");
  w.waiting.at(-1)!.answer(w.from("now"));
  await w.settle();
  assert.equal(later.text, "now");
});

test("a page that comes late renews the copy; one of a signed-out session or a protected one does not stay in it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const cases: [string, ResponseInit, string | undefined][] = [
    ["<p>new app</p>", {}, "<p>new app</p>"],
    ['<html data-signed-out="">', {}, STORED],
    ["<p>protected</p>", { headers: { "X-Flowplan-No-Copy": "1" } }, undefined],
  ];
  for (const [answer, init, kept] of cases) {
    const w = hangingWorker();
    const page = w.open();
    await w.settle();
    t.mock.timers.tick(4000);
    await w.settle();
    assert.equal(page.text, STORED);
    w.waiting[0].answer(w.from(answer, init));
    await w.settle();
    assert.equal(await w.data.get("/")?.clone().text(), kept);
    // From now on the server is asked first, which ends the session here too.
    const next = w.ask("/api/pages/p");
    await w.settle();
    assert.equal(next.text, undefined);
  }
});

test("what became protected leaves the copy, under whatever address the page asked for it", async () => {
  const page = "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f",
    picture = "/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  for (const [asked, kept] of [
    [`${page}?rows=window`, [page, `${page}?rows=slim`]],
    [`${picture}?small=480`, [picture, `${picture}?small=480`]],
  ] as const) {
    const w = hangingWorker();
    for (const key of kept) w.data.set(key, new Response("kept"));
    w.ask(asked);
    await w.settle();
    w.waiting.at(-1)!.answer(w.from("protected", { headers: { "X-Flowplan-No-Copy": "1" } }));
    await w.settle();
    for (const key of [asked, ...kept]) assert.equal(w.data.has(key), false, `${asked}: ${key}`);
  }
});

test("without a whole copy, and while one works, an answer is waited for", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // A file of the stored page is missing.
  const partial = hangingWorker({ "/": '<script src="/_next/static/chunks/a.js"></script>' });
  const page = partial.open();
  await partial.settle();
  t.mock.timers.tick(60_000);
  await partial.settle();
  assert.equal(page.text, undefined);
  partial.waiting[0].answer(partial.from("live"));
  await partial.settle();
  assert.equal(page.text, "live");
  // The app is open: a slow answer to a refresh after an own change is never
  // replaced by the copy of before it.
  const w = hangingWorker();
  const start = w.open();
  await w.settle();
  w.waiting[0].answer(w.from("live"));
  await w.settle();
  assert.equal(start.text, "live");
  const refresh = w.ask("/api/bootstrap?workspace=w");
  await w.settle();
  t.mock.timers.tick(60_000);
  await w.settle();
  assert.equal(refresh.text, undefined);
});

test("after a change made in a page from the copy, the page reads what the server has", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const upload of [false, true]) {
    const w = hangingWorker();
    w.open();
    await w.settle();
    t.mock.timers.tick(4000);
    await w.settle();
    const change = w.ask("/api/command", { method: "POST", type: upload ? "multipart/form-data; boundary=x" : "application/json" });
    await w.settle();
    // An upload passes the worker by, everything else is seen answered.
    assert.equal(change.answered, !upload);
    if (!upload) {
      w.waiting.at(-1)!.answer(w.from("saved"));
      await w.settle();
      assert.equal(change.text, "saved");
    }
    const refresh = w.ask("/api/bootstrap?workspace=w");
    await w.settle();
    assert.equal(refresh.text, undefined);
    w.waiting.at(-1)!.answer(w.from("after"));
    await w.settle();
    assert.equal(refresh.text, "after");
  }
});

test("a page from the copy hears once that the server answers, also when it listens later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = hangingWorker();
  for (const tab of ["one", "two", "closed"]) w.open(tab);
  await w.settle();
  t.mock.timers.tick(4000);
  await w.settle();
  w.listen("one");
  w.listen("closed");
  // A tab that was open before shows no copy.
  w.listen("other");
  await w.settle();
  assert.deepEqual(w.told, []);
  w.waiting[0].answer(w.from("<p>app</p>"));
  await w.settle();
  assert.deepEqual(w.told, ["one flowplan-answered"]);
  w.listen("two");
  await w.settle();
  assert.deepEqual(w.told, ["one flowplan-answered", "two flowplan-answered"]);
  // Said once: a change of the workspace listens anew.
  w.listen("one");
  w.waiting[1].answer(w.from("<p>app</p>"));
  await w.settle();
  assert.equal(w.told.length, 2);
});

test("a tab that was open before waits for the server while another one shows the copy", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = hangingWorker();
  w.files.set("/_next/static/chunks/a.js", new Response("script"));
  w.open("new");
  await w.settle();
  t.mock.timers.tick(4000);
  await w.settle();
  const mine = w.ask("/api/bootstrap?workspace=w", { tab: "old" }),
    page = w.ask("/api/pages/p", { tab: "new" }),
    file = w.ask("/_next/static/chunks/a.js", { tab: "old" });
  await w.settle();
  assert.deepEqual([mine.text, page.text, file.text], [undefined, "copy", "script"]);
});

test("after the sign-in page a start waits for the server: the copy may be somebody else's", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = hangingWorker();
  const signIn = w.open();
  await w.settle();
  w.waiting[0].answer(w.from('<html data-signed-out="">'));
  await w.settle();
  assert.equal(signIn.text, '<html data-signed-out="">');
  const next = w.open();
  await w.settle();
  t.mock.timers.tick(60_000);
  await w.settle();
  assert.equal(next.text, undefined);
  w.waiting[1].answer(w.from("<p>the next person's</p>"));
  await w.settle();
  assert.equal(next.text, "<p>the next person's</p>");
  // Signed in: a start opens the copy again.
  const again = w.open();
  await w.settle();
  t.mock.timers.tick(4000);
  await w.settle();
  assert.equal(again.text, "<p>the next person's</p>");
});
