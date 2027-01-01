// The Typst queue (lib/typst-pdf.ts): one job running or waiting per
// person, and a waiting job leaves the queue when its request ends. A
// stand-in child answers after the number of milliseconds in `main`.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-typst-queue-"));
const { compileTypst, typstChildState, useTypstScript } = await import("../lib/typst-pdf");

const script = join(process.env.FLOWPLAN_DATA_DIR, "child.mjs");
writeFileSync(
  script,
  `process.on("message", (m) => setTimeout(() => process.send({ id: m.id, value: { pdf: new Uint8Array([1]), pages: Number(m.main), warnings: 0, broken: [] } }), Number(m.main)));
process.send({ ready: true, pid: process.pid });
`,
);
useTypstScript(script);
after(() => useTypstScript());
const job = (ms: number) => ({ main: String(ms), files: [] as [string, Uint8Array][] });
const status = (error: unknown) => (error as { status?: number })?.status;

test("one job per person: a second one is refused, others wait their turn", async () => {
  const first = compileTypst(job(300), { owner: "a" });
  assert.equal(status(await compileTypst(job(10), { owner: "a" }).catch((e: unknown) => e)), 429);
  const other = compileTypst(job(10), { owner: "b" });
  assert.equal((await first).pages, 300);
  assert.equal((await other).pages, 10);
  // Free again once done; jobs without an owner are not limited.
  assert.equal((await compileTypst(job(5), { owner: "a" })).pages, 5);
  assert.deepEqual((await Promise.all([compileTypst(job(20)), compileTypst(job(20))])).map((r) => r.pages), [20, 20]);
});

test("a waiting job whose request ended leaves the queue; the turn goes on", async () => {
  const running = compileTypst(job(300), { owner: "c" });
  const ended = new AbortController();
  const dropped = compileTypst(job(10), { owner: "d", signal: ended.signal }).catch((e: unknown) => e);
  const next = compileTypst(job(10), { owner: "e" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typstChildState().waiting, 2);
  ended.abort();
  assert.equal(((await dropped) as Error).name, "AbortError");
  assert.equal(typstChildState().waiting, 1);
  // The person whose request ended may start again right away.
  const again = compileTypst(job(10), { owner: "d" });
  assert.equal((await running).pages, 300);
  assert.equal((await next).pages, 10);
  assert.equal((await again).pages, 10);
  const gone = new AbortController();
  gone.abort();
  assert.equal(((await compileTypst(job(10), { owner: "f", signal: gone.signal }).catch((e: unknown) => e)) as Error).name, "AbortError");
});

test("a running job whose request ended stops the child; the next one gets a new one", async () => {
  const ended = new AbortController();
  // Far longer than the test may take.
  const running = compileTypst(job(600_000), { owner: "g", signal: ended.signal }).catch((e: unknown) => e);
  const next = compileTypst(job(10), { owner: "h" });
  const { pid, started } = typstChildState();
  ended.abort();
  assert.equal(((await running) as Error).name, "AbortError");
  assert.equal((await next).pages, 10);
  assert.equal(typstChildState().started, started + 1);
  assert.notEqual(typstChildState().pid, pid);
  // The person may try again right away, and a request that ends after its
  // job was done stops nobody else's.
  const late = new AbortController();
  assert.equal((await compileTypst(job(10), { owner: "g", signal: late.signal })).pages, 10);
  const other = compileTypst(job(50), { owner: "i" });
  late.abort();
  assert.equal((await other).pages, 50);
});
