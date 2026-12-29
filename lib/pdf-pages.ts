// Pages of a PDF as text or as pictures for an assistant (read_file,
// lib/mcp-read-file.ts, #1932), in a child process per job
// (lib/workers/pdf-pages-child.mjs). The job ends with the process: after
// its time (PDF_PAGES_TIMEOUT_MS), beyond its memory (on Linux the resident
// memory is checked while it works), or when it is done. The child gets
// the path of the file and none of the server's environment (tokens and
// passwords are there). Two at a time, a few more wait, beyond that the
// server is busy (503).
import { fork, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "./auth";
import { workerDir } from "./pdf-text";

export const PDF_PAGES_TIMEOUT_MS = 60_000;
const MEMORY_BYTES = 1024 * 1024 * 1024;
const WATCH_MS = 200;
const RUNNING = 2,
  WAITING = 8;

export type PdfText = { total: number; pages: { page: number; text: string; cut?: boolean }[] };
export type PdfPictures = { total: number; pages: { page: number; width: number; height: number; bytes: Uint8Array }[] };
type Job = { path: string; from: number; count: number } & ({ kind: "text"; maxChars: number } | { kind: "pictures"; width: number });
type Answer = { value?: unknown; error?: string };

const holder = globalThis as unknown as { flowplanPdfPages?: { running: number; waiting: (() => void)[] } };
const slots = () => (holder.flowplanPdfPages ??= { running: 0, waiting: [] });
async function inSlot<T>(work: () => Promise<T>): Promise<T> {
  const s = slots();
  if (s.running < RUNNING) s.running++;
  else {
    if (s.waiting.length >= WAITING) throw new HttpError(503, "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal.");
    // The slot is handed over by the one that ends.
    await new Promise<void>((resolve) => s.waiting.push(resolve));
  }
  try {
    return await work();
  } finally {
    const next = s.waiting.shift();
    if (next) next();
    else s.running--;
  }
}

function residentBytes(pid: number | undefined) {
  try {
    return Number(/^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) * 1024;
  } catch {
    return 0;
  }
}
const REASONS: Record<string, [number, string]> = {
  password: [422, "Diese PDF-Datei ist mit einem Passwort geschützt und lässt sich nicht lesen."],
  broken: [422, "Diese PDF-Datei lässt sich nicht lesen; sie ist vielleicht beschädigt."],
  canvas: [501, "Dieser Server kann keine PDF-Seiten als Bild zeichnen. Lies die Datei als Text."],
  limit: [422, "Diese PDF-Seiten sind zu aufwendig. Lies weniger Seiten auf einmal oder die Datei als Text."],
};
const failure = (reason: string) => new HttpError(...(REASONS[reason] ?? REASONS.broken));

async function inChild<T>(job: Job, timeoutMs: number): Promise<T> {
  const script = join(workerDir(), "pdf-pages-child.mjs");
  if (!existsSync(script)) throw failure("canvas");
  return await inSlot(
    () =>
      new Promise<T>((resolve, reject) => {
        // Guarded like in lib/typst-pdf.ts: Turbopack fails the build on a
        // fork() of a computed path otherwise.
        let child: ChildProcess;
        try {
          child = fork(/* turbopackIgnore: true */ script, [], {
            serialization: "advanced",
            execArgv: ["--max-old-space-size=512"],
            env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH },
            stdio: ["ignore", "ignore", "ignore", "ipc"],
          });
        } catch (error) {
          console.error("PDF pages: no child process:", (error as Error)?.message);
          reject(failure("canvas"));
          return;
        }
        let over = false;
        const end = (done: () => void) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          clearInterval(watch);
          child.kill("SIGKILL");
          done();
        };
        const timer = setTimeout(() => end(() => reject(failure("limit"))), timeoutMs);
        const watch = setInterval(() => {
          if (residentBytes(child.pid) > MEMORY_BYTES) end(() => reject(failure("limit")));
        }, WATCH_MS);
        child.on("message", (answer: Answer) => end(() => (answer.error ? reject(failure(answer.error)) : resolve(answer.value as T))));
        child.on("error", () => end(() => reject(failure("broken"))));
        child.on("exit", () => end(() => reject(failure("broken"))));
        child.send(job, (error) => {
          if (error) end(() => reject(failure("broken")));
        });
      }),
  );
}
export const pdfPagesText = (path: string, from: number, count: number, maxChars: number) => inChild<PdfText>({ kind: "text", path, from, count, maxChars }, PDF_PAGES_TIMEOUT_MS);
export const pdfPagesPictures = (path: string, from: number, count: number, width: number, timeoutMs = PDF_PAGES_TIMEOUT_MS) =>
  inChild<PdfPictures>({ kind: "pictures", path, from, count, width }, timeoutMs);
