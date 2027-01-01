// The browser's side of the large exports (components/export-download.ts):
// the job is followed, its file downloaded by address – never fetched into
// memory –, and cancelling reaches the server even while the start is still
// on its way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadPdf, prepareLargeExport, prepareMarkdown, type ExportStage } from "../components/export-download";
import { DEFAULT_PRINT_OPTIONS } from "../lib/print-options";

const JOB = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
const FILE = "1c9f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f11";
async function answering(answer: (call: string, body: string) => Response | Promise<Response>, work: (asked: string[]) => Promise<void>) {
  const before = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const call = `${init.method ?? "GET"} ${url}`;
    asked.push(call);
    init.signal?.throwIfAborted();
    return await answer(call, String(init.body ?? ""));
  }) as typeof fetch;
  try {
    await work(asked);
  } finally {
    globalThis.fetch = before;
  }
}
const clicked = async (handOver: () => void) => {
  const link = { href: "", download: "-", click() {}, remove() {} };
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => link, body: { append() {} } } });
  try {
    handOver();
  } finally {
    if (before) Object.defineProperty(globalThis, "document", before);
    else delete (globalThis as { document?: unknown }).document;
  }
  return link.href;
};

test("a large export starts a job, says how far it is and is downloaded by its address", async () => {
  const step = { phase: "prepare", done: 40, total: 120 };
  const states = [{ status: "running", progress: 0.3, step }, { status: "done", result: { file: FILE, size: 9 } }];
  await answering(
    (call) => Response.json(call.includes("/job") ? states.shift() : { job: JOB }, { status: call.includes("/job") ? 200 : 202 }),
    async (asked) => {
      const stages: ExportStage[] = [];
      let started = 0;
      const handOver = await prepareMarkdown({ spaceId: "s", format: "zip" }, "Bereich", { onStart: () => started++, onStage: (stage) => stages.push(stage) });
      assert.equal(started, 1);
      assert.deepEqual(stages, [{ share: 0.3, step }]);
      assert.equal(await clicked(handOver), `/api/export/file?id=${FILE}`);
      assert.deepEqual(asked, ["POST /api/markdown-export?background=1", `GET /api/import/source/job?id=${JOB}`, `GET /api/import/source/job?id=${JOB}`]);
    },
  );
});

test("the phone apps get the finished file itself, under its name", async () => {
  const saved = new Promise<unknown[]>((resolve) => Object.assign(globalThis, { window: { FlowplanApp: { platform: "android", version: "1.6.3", saveFile: (...file: unknown[]) => resolve(file) } } }));
  const headers = { "content-type": "application/zip", "content-disposition": "attachment; filename=\"flowplan.zip\"; filename*=UTF-8''B%C3%BCro.zip" };
  try {
    await answering(
      (call) => (call.includes("/api/export/file") ? new Response("ZIP", { headers }) : Response.json(call.includes("/job") ? { status: "done", result: { file: FILE, size: 3 } } : { job: JOB })),
      async (asked) => {
        (await prepareLargeExport("/api/export/epub?space=s"))();
        assert.deepEqual(await saved, ["Büro.zip", btoa("ZIP"), "application/zip"]);
        assert.equal(asked.at(-1), `GET /api/export/file?id=${FILE}`);
      },
    );
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("one record or page is answered right away, without a job", async () => {
  await answering(
    () => new Response("PDF"),
    async (asked) => {
      await downloadPdf({ pageId: "p", rowId: "r" }, DEFAULT_PRINT_OPTIONS, "Eintrag.pdf");
      await prepareMarkdown({ pageId: "p", format: "zip" }, "Seite");
      assert.deepEqual(asked, ["POST /api/export/pdf-file", "POST /api/markdown-export"]);
    },
  );
});

test("cancelling stops the waiting at once and the job on the server", async () => {
  for (const early of [true, false]) {
    const controller = new AbortController();
    let start!: (answer: Response) => void;
    const cancelled: string[] = [];
    await answering(
      (call, body) => {
        if (call.startsWith("POST /api/import/source/job")) {
          cancelled.push(body);
          return Response.json({ cancelled: true });
        }
        if (call.includes("/job")) return Response.json({ status: "running", progress: null });
        return new Promise((resolve) => (start = resolve));
      },
      async () => {
        const going = prepareLargeExport("/api/export/epub?space=s", { signal: controller.signal, onStage: () => controller.abort() });
        await new Promise((r) => setTimeout(r, 5));
        const answer = () => start(Response.json({ job: JOB }, { status: 202 }));
        if (early) controller.abort();
        else answer();
        await assert.rejects(going, { name: "AbortError" });
        if (early) answer();
        await new Promise((r) => setTimeout(r, 20));
        assert.deepEqual(cancelled, [JSON.stringify({ id: JOB, action: "cancel" })]);
      },
    );
  }
});

test("a refusal says why", async () => {
  await answering(
    () => Response.json({ error: "Bitte höchstens 200 Seiten je E-Book-Export auswählen." }, { status: 413 }),
    () => assert.rejects(prepareLargeExport("/api/export/epub?space=s"), /200/),
  );
});
