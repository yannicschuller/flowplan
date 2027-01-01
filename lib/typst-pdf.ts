// Typst to PDF on the server (#1205): in a child process of its own
// (lib/workers/typst-child.mjs) with the fonts Flowplan ships, so that the
// compiler's WebAssembly memory goes back to the system and a document that
// takes too long or too much memory ends the child, never the server.
//
// The sandbox, for documents Flowplan writes now and for templates people
// write later (#1206):
//   - Files: the compiler sees only what the job hands in (the document and
//     the pictures the person may read); any other path is refused, there is
//     no package registry and no network access.
//   - Time: a job over its time (TYPST_TIMEOUT_MS) ends the child.
//   - Memory: on Linux the child's resident memory is checked while it
//     works; beyond TYPST_MEMORY_BYTES it is ended. Its JavaScript heap is
//     small; the compiler's memory is WebAssembly.
//   - Size: the caller limits what goes in; the PDF's pages are counted and
//     refused beyond the caller's limit.
// One child, one job at a time; a few more wait (TYPST_QUEUE), beyond that
// the server is busy (503). Each person (the job's owner) has at most one
// job running or waiting: a second one is refused (429), so one person
// cannot fill the queue. A waiting job whose request ended leaves the queue,
// one that runs is ended with the child.
import { fork, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "./auth";
import { workerDir } from "./pdf-text";

export const TYPST_TIMEOUT_MS = 120_000;
export const TYPST_MEMORY_BYTES = 1536 * 1024 * 1024;
const TYPST_QUEUE = 8;
const WATCH_MS = 250;

export type TypstDiagnostic = { severity: string; message: string; range: string; path: string };
// `images`: pictures to try one by one first (lib/workers/typst-child.mjs).
export type TypstJob = { main: string; files: [string, Uint8Array][]; images?: string[] };
export type TypstResult = { pdf: Uint8Array; pages: number; warnings: number; broken: string[] };
// A document that does not compile: the compiler's messages.
export class TypstCompileError extends Error {
  constructor(
    message: string,
    public diagnostics: TypstDiagnostic[],
  ) {
    super(message);
  }
}
// The child ended (time, memory) or could not start.
export class TypstLimitError extends Error {
  constructor(public reason: "timeout" | "memory" | "unavailable") {
    super(reason);
  }
}

type Answer = { id: number; value?: TypstResult; error?: { message: string; diagnostics: TypstDiagnostic[] } } | { ready: true; pid: number };
type Running = { id: number; resolve: (value: TypstResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>; watch: ReturnType<typeof setInterval> | null; child?: ChildProcess };
type State = { child: ChildProcess | null; running: Running | null; next: number; queue: (() => void)[]; owners?: Set<string>; hooked: boolean; script?: string; started: number };
const holder = globalThis as unknown as { flowplanTypstChild?: State };
const state = (): State => (holder.flowplanTypstChild ??= { child: null, running: null, next: 1, queue: [], hooked: false, started: 0 });
export const typstScript = () => state().script ?? join(workerDir(), "typst-child.mjs");

function finish(s: State, error?: Error, value?: TypstResult) {
  const job = s.running;
  if (!job) return;
  s.running = null;
  clearTimeout(job.timer);
  if (job.watch) clearInterval(job.watch);
  if (error) job.reject(error);
  else job.resolve(value!);
  const next = s.queue.shift();
  if (next) next();
  else if (s.child) idle(s.child);
}
function started(s: State): ChildProcess {
  if (s.child) return s.child;
  const script = typstScript();
  if (!existsSync(script)) throw new TypstLimitError("unavailable");
  // A plain Node.js process with a small JavaScript heap; the compiler's
  // memory is WebAssembly and watched from here.
  // In a try like lib/file-text-child.ts: Turbopack tries to resolve a
  // fork() of a computed path and fails the build unless the call is guarded.
  let child: ChildProcess;
  try {
    child = fork(/* turbopackIgnore: true */ script, [], { serialization: "advanced", execArgv: ["--max-old-space-size=256"], stdio: ["ignore", "inherit", "inherit", "ipc"] });
  } catch (error) {
    console.error("Typst: no child process:", (error as Error)?.message);
    throw new TypstLimitError("unavailable");
  }
  s.started++;
  s.child = child;
  hookShutdown(s);
  child.on("message", (message: Answer) => {
    if ("ready" in message || s.running?.id !== message.id) return;
    if (message.error) finish(s, new TypstCompileError(message.error.message, message.error.diagnostics || []));
    else finish(s, undefined, message.value);
  });
  const gone = () => {
    if (s.child === child) s.child = null;
    // Only the job this child was working on.
    if (s.running?.child === child) finish(s, new TypstLimitError("unavailable"));
  };
  child.on("error", gone);
  child.on("exit", gone);
  return child;
}
function idle(child: ChildProcess) {
  child.unref();
  (child.channel as { unref?: () => void } | undefined)?.unref?.();
}
function busy(child: ChildProcess) {
  child.ref();
  (child.channel as { ref?: () => void } | undefined)?.ref?.();
}
// The resident memory of a process (Linux), null elsewhere.
function residentBytes(pid: number | undefined): number | null {
  if (!pid) return null;
  try {
    const match = /VmRSS:\s+(\d+)\s+kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return match ? Number(match[1]) * 1024 : null;
  } catch {
    return null;
  }
}
// Ends the child now (a limit, a request that is gone, the shutdown, tests).
export function stopTypstChild(reason: Error = new TypstLimitError("unavailable")) {
  const s = state();
  const child = s.child;
  s.child = null;
  finish(s, reason);
  child?.kill("SIGKILL");
}

// Waits for the child's turn; leaves the queue when the request ends.
function waitTurn(s: State, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const turn = () => {
      signal?.removeEventListener("abort", gone);
      resolve();
    };
    const gone = () => {
      const at = s.queue.indexOf(turn);
      if (at >= 0) s.queue.splice(at, 1);
      reject(signal!.reason);
    };
    s.queue.push(turn);
    signal?.addEventListener("abort", gone, { once: true });
  });
}

export type TypstLimits = { timeoutMs?: number; memoryBytes?: number; owner?: string; signal?: AbortSignal };
// Compiles `job.main` (with its files) to a PDF. `owner`: whose job (one
// at a time each); `signal`: the request, the job is dropped when it ends.
export async function compileTypst(job: TypstJob, limits: TypstLimits = {}): Promise<TypstResult> {
  const s = state();
  const owners = (s.owners ??= new Set());
  const { owner, signal } = limits;
  signal?.throwIfAborted();
  if (owner && owners.has(owner)) throw new HttpError(429, "Es wird schon ein PDF für dich erstellt. Bitte warte, bis es fertig ist.");
  if (owner) owners.add(owner);
  try {
    while (s.running) {
      if (s.queue.length >= TYPST_QUEUE) throw new HttpError(503, "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal.");
      await waitTurn(s, signal);
    }
    if (signal?.aborted) {
      // Handed the turn after the request ended: on to the next one.
      s.queue.shift()?.();
      throw signal.reason;
    }
    const running = run(s, job, limits);
    const mine = s.running;
    const gone = () => {
      if (mine && s.running === mine) stopTypstChild(signal!.reason);
    };
    signal?.addEventListener("abort", gone, { once: true });
    return await running.finally(() => signal?.removeEventListener("abort", gone));
  } finally {
    if (owner) owners.delete(owner);
  }
}
async function run(s: State, job: TypstJob, limits: TypstLimits): Promise<TypstResult> {
  const timeoutMs = limits.timeoutMs ?? TYPST_TIMEOUT_MS,
    memoryBytes = limits.memoryBytes ?? TYPST_MEMORY_BYTES;
  return await new Promise<TypstResult>((resolve, reject) => {
    let child: ChildProcess;
    const id = s.next++;
    const timer = setTimeout(() => stopTypstChild(new TypstLimitError("timeout")), timeoutMs);
    s.running = { id, resolve, reject, timer, watch: null };
    try {
      child = started(s);
    } catch (error) {
      finish(s, error instanceof Error ? error : new Error(String(error)));
      return;
    }
    busy(child);
    s.running.child = child;
    s.running.watch = setInterval(() => {
      const used = residentBytes(child.pid);
      if (used !== null && used > memoryBytes) stopTypstChild(new TypstLimitError("memory"));
    }, WATCH_MS);
    try {
      child.send({ id, main: job.main, files: job.files, images: job.images });
    } catch (error) {
      finish(s, error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function hookShutdown(s: State) {
  if (s.hooked) return;
  s.hooked = true;
  void import("./cluster/runtime")
    .then(({ onShutdownTask, SHUTDOWN_PHASE }) => onShutdownTask("typst-child", SHUTDOWN_PHASE.close, async () => stopTypstChild()))
    .catch(() => {});
}
// Tests: the child's state, and another script in its place.
export const typstChildState = () => ({ running: !!state().child, pid: state().child?.pid ?? null, started: state().started, waiting: state().queue.length });
export function useTypstScript(script?: string) {
  stopTypstChild();
  state().script = script;
}
