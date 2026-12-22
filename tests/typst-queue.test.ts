// The Typst queue (modules/import-export/typst-pdf.ts): one job running or waiting per
// person, and a waiting job leaves the queue when its request ends. A
// stand-in child answers after the number of milliseconds in `main`.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rejectionStatus } from "./helpers/rejection";
import type { TypstJob } from "../modules/import-export/typst-pdf";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-typst-queue-"));
const { compileTypst, typstChildState, useTypstScript } = await import("../modules/import-export/typst-pdf");

const script = join(process.env.FLOWPLAN_DATA_DIR, "child.mjs");
writeFileSync(
  script,
  `process.on("message", (m) => setTimeout(() => process.send({ id: m.id, value: { pdf: new Uint8Array([1]), pages: Number(m.main), warnings: 0, broken: [] } }), Number(m.main)));
process.send({ ready: true, pid: process.pid });
`,
);
useTypstScript(script);
after(() => useTypstScript());
const job = (ms: number): TypstJob => ({ main: String(ms), files: [] });

test("one job per person: a second one is refused, others wait their turn", async () => {
  const first = compileTypst(job(300), { owner: "a" });
  await assert.rejects(compileTypst(job(10), { owner: "a" }), (cause) => rejectionStatus(cause) === 429);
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
  const dropped = assert.rejects(compileTypst(job(10), { owner: "d", signal: ended.signal }), { name: "AbortError" });
  const next = compileTypst(job(10), { owner: "e" });
  assert.equal(typstChildState().waiting, 2);
  ended.abort();
  await dropped;
  assert.equal(typstChildState().waiting, 1);
  // The person whose request ended may start again right away.
  const again = compileTypst(job(10), { owner: "d" });
  assert.equal((await running).pages, 300);
  assert.equal((await next).pages, 10);
  assert.equal((await again).pages, 10);
  const gone = new AbortController();
  gone.abort();
  await assert.rejects(compileTypst(job(10), { owner: "f", signal: gone.signal }), { name: "AbortError" });
});
