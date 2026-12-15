// The file texts' PDF and OCR work in a short-lived child process (#1054,
// modules/platform/workers/file-text-child.mjs) instead of in the server process: what
// Tesseract (WebAssembly memory that only grows), pdf.js and sharp take
// goes back to the system when the child ends – IDLE_MS after its last job
// (FLOWPLAN_FILE_TEXT_IDLE_MS), at a timeout (killed) or with the server.
// One child at a time, started on first use; its jobs run one after the
// other (the file-text duty sends one at a time anyway).
//
// Should no child start (a build without the script, a platform without
// fork), fileTextInChild answers null and the caller does the work in this
// process as before (modules/files/file-text.ts).
import { errorMessage } from "@/modules/platform/error-message";
import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { workerDir } from "./pdf-text";

export type ChildOcr = { languages: string[]; dir: string } | null;
export type ChildJob =
  | { kind: "image"; path: string; turned: boolean; ocr: NonNullable<ChildOcr> }
  | { kind: "pdf"; path: string; ocr: ChildOcr; maxPages: number; ms: number };
type ChildResult = string | { text: string; status: string };
type Answer = { id: number; value: ChildResult; error?: undefined } | { id: number; error: string } | { ready: true; pid: number };
type Pending = { resolve: (value: ChildResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
type State = {
  child: ChildProcess | null;
  pending: Map<number, Pending>;
  next: number;
  broken: boolean;
  hooked: boolean;
  // Tests: a stand-in script and counters.
  script?: string;
  started: number;
  lastPid: number | null;
};
const holder: typeof globalThis & { flowplanFileTextChild?: State } = globalThis;
const state = (): State => (holder.flowplanFileTextChild ??= { child: null, pending: new Map(), next: 1, broken: false, hooked: false, started: 0, lastPid: null });

export const childScript = () => state().script ?? join(workerDir(), "file-text-child.mjs");

function failAll(s: State, error: Error) {
  for (const job of s.pending.values()) {
    clearTimeout(job.timer);
    job.reject(error);
  }
  s.pending.clear();
}
function started(s: State): ChildProcess | null {
  if (s.child) return s.child;
  const script = childScript();
  if (s.broken || !existsSync(script)) return null;
  let child: ChildProcess;
  try {
    // Without the server's flags (a large heap limit, a loader): a plain
    // Node.js process for one script.
    child = fork(script, [], { serialization: "advanced", execArgv: [], stdio: ["ignore", "inherit", "inherit", "ipc"] });
  } catch (error) {
    console.error("File texts: no child process, working in the server process:", errorMessage(error) || "Unknown error");
    s.broken = true;
    return null;
  }
  s.started++;
  s.child = child;
  hookShutdown(s);
  child.on("message", (message: Answer) => {
    if ("ready" in message) {
      s.lastPid = message.pid;
      return;
    }
    const job = s.pending.get(message.id);
    if (!job) return;
    s.pending.delete(message.id);
    clearTimeout(job.timer);
    if (message.error !== undefined) job.reject(new Error(message.error));
    else job.resolve(message.value);
    if (!s.pending.size) idle(child);
  });
  const gone = (error: Error) => {
    if (s.child === child) s.child = null;
    failAll(s, error);
  };
  child.on("error", (error) => gone(error instanceof Error ? error : new Error(String(error))));
  child.on("exit", () => gone(new Error("Der Prozess für die Dateitexte wurde beendet.")));
  return child;
}
// Without jobs the child does not keep the server (or a test) alive; it
// ends on its own after its idle time.
function idle(child: ChildProcess) {
  child.unref();
  child.channel?.unref?.();
}
function busy(child: ChildProcess) {
  child.ref();
  child.channel?.ref?.();
}

// Runs `job` in the child; null when no child could start. A job over
// `timeoutMs` ends the child (and fails).
export function fileTextInChild<T>(job: ChildJob, timeoutMs: number): Promise<T | null>;
export async function fileTextInChild(job: ChildJob, timeoutMs: number): Promise<ChildResult | null> {
  const s = state();
  const child = started(s);
  if (!child) return null;
  busy(child);
  const id = s.next++;
  return await new Promise<ChildResult>((resolve, reject) => {
    const timer = setTimeout(() => {
      s.pending.delete(id);
      reject(new Error("timeout"));
      stopFileTextChild();
    }, timeoutMs);
    timer.unref?.();
    s.pending.set(id, { resolve, reject, timer });
    try {
      child.send({ ...job, id });
    } catch (error) {
      clearTimeout(timer);
      s.pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

// Ends the child now (a timeout, the shutdown, tests).
export function stopFileTextChild() {
  const s = state();
  const child = s.child;
  s.child = null;
  if (!child) return;
  failAll(s, new Error("Der Prozess für die Dateitexte wurde beendet."));
  child.kill("SIGKILL");
}
function hookShutdown(s: State) {
  if (s.hooked) return;
  s.hooked = true;
  import("@/modules/platform/cluster/runtime")
    .then(({ onShutdownTask, SHUTDOWN_PHASE }) => onShutdownTask("file-text-child", SHUTDOWN_PHASE.close, async () => stopFileTextChild()))
    .catch(() => console.error("Failed to register file text child shutdown."));
}

// The child's state (tests): whether one runs, its pid, how many started.
export const fileTextChildState = () => ({ running: !!state().child, pid: state().child?.pid ?? null, started: state().started, pending: state().pending.size });
export const fileTextChildEnded = () =>
  new Promise<void>((resolve) => {
    const child = state().child;
    if (!child) resolve();
    else child.once("exit", () => resolve());
  });
// Tests: another script in place of the child (or the real one again).
export function useFileTextChildScript(script?: string) {
  stopFileTextChild();
  const s = state();
  s.script = script;
  s.broken = false;
}
