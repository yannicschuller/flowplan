import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { errorMessage, errorText } from "../modules/platform/error-message";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-platform-errors-"));
const { run } = await import("../modules/platform/db");
const { jobOutcome, launchJob, personJobs, storedError, trackJob } = await import("../modules/platform/background-jobs");
const { HttpError } = await import("../modules/platform/http-error");
const { readBodyLimited } = await import("../modules/platform/request-body");
const { serializeError } = await import("../modules/platform/worker-pool");
const user = { id: "platform-errors" };
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, "Example", "jobs@example.test");

test("message-only diagnostics never expose a raw rejection or an unreadable message", () => {
  assert.equal(errorMessage(new Error("offline")), "offline");
  assert.equal(errorMessage(new Error()), "");
  assert.equal(errorMessage("private data"), undefined);
  assert.equal(errorMessage({ message: { secret: "hidden" } }), undefined);
  assert.equal(errorMessage(null), undefined);
  assert.equal(errorText(null), "null");
  assert.equal(errorText(0), "0");
  assert.equal(errorText({
    get message() {
      throw new Error("hidden");
    },
    toString: () => "private data",
  }), "Unknown error");
});

test("a failed launch finishes even if its rejection cannot be converted to text", async () => {
  const work = Promise.withResolvers<() => Promise<void>>();
  const id = await launchJob(user, "import", "failed import", () => Promise.reject(Object.create(null)), work.resolve);
  const runJob = await work.promise;
  await runJob();
  const result = await jobOutcome(user, id);
  assert.equal(result?.status, "failed");
  assert.ok(result.error instanceof Error);
  assert.equal(result.error.message, "Unknown error");
});

test("an undefined rejection is a failure, while an undefined result succeeds", async () => {
  const work = Promise.withResolvers<() => Promise<void>>();
  const id = await launchJob(user, "export", "failed export", () => Promise.reject(), work.resolve);
  const runJob = await work.promise;
  await runJob();
  assert.equal((await jobOutcome(user, id))?.status, "failed");
  await assert.rejects(trackJob(user, "git", "failed push", () => Promise.reject()), (cause) => cause === undefined);
  await trackJob(user, "git", "finished push", () => undefined);
  const jobs = await personJobs(user);
  assert.equal(jobs.find((job) => job.label === "failed push")?.status, "failed");
  assert.equal(jobs.find((job) => job.label === "finished push")?.status, "done");
});

test("stored failures retain the message, text fallback, length cap and upstream marker", () => {
  assert.deepEqual(storedError({ message: "no space", private: "hidden" }), { kind: "other", message: "no space" });
  assert.deepEqual(storedError("plain text"), { kind: "other", message: "plain text" });
  assert.deepEqual(storedError(new Error()), { kind: "other", message: "Error" });
  assert.deepEqual(storedError(new Error("a".repeat(2001))), { kind: "other", message: "a".repeat(2000) });
  assert.deepEqual(storedError(new HttpError(502, "offline", { service: "web", host: "https://example.test/hidden" })), {
    kind: "http", status: 502, message: "offline", upstream: { service: "web", host: "example.test" },
  });
});

test("worker retries only read-only failures as writes", () => {
  assert.deepEqual(serializeError(Object.assign(new Error("read only"), { code: "25006" })), { kind: "write", message: "read only" });
  assert.equal(serializeError(Object.assign(new Error("connection lost"), { code: "08006" })).kind, "error");
});

test("a rejected stream cancellation preserves the original size refusal", async () => {
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(2));
    },
    cancel() {
      cancellations++;
      throw new Error("sender disconnected");
    },
  });
  const init = { method: "POST", duplex: "half", body };
  const request = new Request("https://example.test/upload", init);
  await assert.rejects(readBodyLimited(request, 1, "size limit"), { status: 413, message: "size limit" });
  assert.equal(cancellations, 1);
});
