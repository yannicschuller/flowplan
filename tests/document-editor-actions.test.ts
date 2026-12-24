import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as Y from "yjs";
import { Schema } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, type Selection } from "@tiptap/pm/state";
import { pendingCommentMoves } from "../modules/comments/inline-comment-plugin";
import { takeRide } from "../modules/editor-kit/cursor-ride";
import { FolderNotUploadable } from "../modules/files/dropped-files";
import { describeError, kindForStatus } from "../modules/shared/error-kinds";
import { ApiError, isTransient } from "../modules/ui/ui/ui";
import { UnreadableFile } from "../modules/ui/unreadable-file";
import { isCancelled, UploadCancelled } from "../modules/ui/upload-progress";

const source = readFileSync("modules/screens/ui/editor.tsx", "utf8");
function section(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return stripTypeScriptTypes(source.slice(from, to));
}
const handlers = section("const actionFailed =", "const keyHints =");
const base64 = section("function bytesTo64(", "// Headings and blocks");
const leave = section("const persistOnLeave =", "useSubscription(");
const syncCode = section("const applyRemote =", "const lastChecked =");

function documentSession() {
  const errors: string[] = [], warnings: string[][] = [], statuses: string[] = [];
  const doc = new Y.Doc();
  doc.getText().insert(0, "Local");
  const commentMoves = pendingCommentMoves();
  const notes: string[] = [];
  commentMoves.add("thread", { generation: "v1", quote: "Local", positions: { anchor: { tname: "default" }, head: { tname: "default" } } });
  return {
    Error, ApiError, isCancelled, UnreadableFile, FolderNotUploadable, describeError, kindForStatus, isTransient,
    Y, doc, commentMoves, TextEncoder, Uint8Array, btoa, atob, takeRide,
    useCallback: <T>(fn: T) => fn, t: (_de: string, en: string) => en,
    errors, warnings, statuses, console: { warn: (...args: string[]) => warnings.push(args) },
    onError: (message: string) => errors.push(message), onStatus: (label: string) => statuses.push(label),
    navigator: { onLine: true }, sessionEnded: () => false, hasPendingUploads: () => false,
    notes, writer: { current: { mark: () => notes.push("mark"), clear: () => notes.push("clear") } }, stored: { current: null }, notKept: { current: false },
    accountHeaders: (id: string) => ({ "X-Flowplan-Account": id }),
    userId: "user", pageId: "page", rowId: "row", generation: "v1", liveId: "client", editable: true, editor: {},
    ready: { current: true }, dirty: { current: true }, created: { current: true }, sendAll: { current: true },
    inflight: { current: false }, outdated: { current: false }, marked: { current: false }, checkPending: { current: false },
    pending: { current: [Y.encodeStateAsUpdate(doc)] }, currentHtml: { current: () => "<p>Local</p>" }, ensureCreated: assert.fail,
  };
}

test("editor actions return immediately and only report non-cancelled failures without private details", async () => {
  const session = documentSession();
  const run: (task: Promise<unknown>) => void = runInNewContext(handlers + "\nrunAction", session);
  const pending = Promise.withResolvers<void>();
  assert.equal(run(pending.promise), undefined);
  run(Promise.reject(new UploadCancelled()));
  run(Promise.reject(new DOMException("private selection", "AbortError")));
  run(Promise.resolve());
  pending.reject(new Error("private document title"));
  run(Promise.reject(new ApiError("private server details", 403)));
  await Promise.resolve();
  assert.deepEqual(session.errors, ["That did not work. Try again.", "You don't have permission to do that."]);
});

test("leaving starts the full save before cleanup and keeps edits and comment moves on HTTP or transport failure", async () => {
  for (const result of ["http", "network"]) {
    const session = documentSession();
    const response = Promise.withResolvers<Response>();
    const requests: { body: string; keepalive: boolean; headers: Record<string, string> }[] = [];
    const persist: () => void = runInNewContext(base64 + leave + "\npersistOnLeave", {
      ...session,
      fetch: (url: string, request: typeof requests[number]) => {
        assert.equal(url, "/api/command");
        requests.push(request);
        return response.promise;
      },
    });
    assert.equal(persist(), undefined);
    assert.equal(requests.length, 1);
    session.ready.current = false;
    persist();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].keepalive, true);
    assert.equal(requests[0].headers["X-Flowplan-Account"], "user");
    const body = JSON.parse(requests[0].body);
    assert.equal(body.action, "row.document.sync");
    assert.deepEqual(body.movedComments, session.commentMoves.snapshot());
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Buffer.from(body.update, "base64"));
    assert.equal(copy.getText().toString(), "Local");
    if (result === "http") response.resolve(new Response("private document", { status: 500 }));
    else response.reject(new Error("private request"));
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(session.warnings, [["Document save on leave was not confirmed"]]);
    assert.deepEqual(session.notes, []);
    assert.equal(session.dirty.current, true);
    assert.deepEqual(session.commentMoves.snapshot(), body.movedComments);
  }
  assert.match(source, /persistOnLeave\(\);\s*alive = false;\s*ready.current = false;/);
});

test("a confirmed save on leaving clears the note for the background sender, unless more was written meanwhile", async () => {
  for (const more of [false, true]) {
    const session = documentSession();
    const response = Promise.withResolvers<Response>();
    const persist: () => void = runInNewContext(base64 + leave + "\npersistOnLeave", { ...session, fetch: () => response.promise });
    persist();
    if (more) session.pending.current.push(new Uint8Array());
    response.resolve(new Response("{}"));
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(session.notes, more ? [] : ["clear"]);
  }
});

test("a failed generation check keeps the full update for retry and merges the next reply as remote", async () => {
  const session = documentSession();
  const remote = new Y.Doc();
  remote.getText("remote").insert(0, "Other");
  const origins: string[] = [];
  session.doc.on("update", (_change, origin) => origins.push(origin));
  const sent: string[] = [];
  const sync: () => Promise<void> = runInNewContext(base64 + handlers + syncCode + "\nsync", {
    ...session,
    useRef: <T>(current: T) => ({ current }),
    api: async (_url: string, command: { update: string }) => {
      sent.push(command.update);
      if (sent.length === 1) throw new ApiError("private conflict", 409);
      return { state: Buffer.from(Y.encodeStateAsUpdate(remote)).toString("base64") };
    },
    apiIfChanged: async () => { throw new Error("private generation"); },
  });
  await sync();
  assert.deepEqual(session.warnings, [["Document generation check failed"]]);
  assert.deepEqual(session.errors, ["This was just changed elsewhere. Reload and try again."]);
  assert.equal(session.inflight.current, false);
  assert.equal(session.dirty.current, true);
  assert.equal(session.sendAll.current, true);
  assert.deepEqual(session.notes, []);
  assert.ok(session.commentMoves.snapshot());
  await sync();
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
  assert.deepEqual(session.statuses, ["saving", "failed", "saving", "saved"]);
  assert.deepEqual(session.notes, ["clear"]);
  assert.equal(session.commentMoves.snapshot(), undefined);
  assert.equal(session.doc.getText().toString(), "Local");
  assert.equal(session.doc.getText("remote").toString(), "Other");
  assert.deepEqual(origins, ["remote"]);
});

test("the regular poll waits for a pending save and dispatches immediately once the timer clears", async () => {
  const session = documentSession();
  const saveTimer = { current: 1 };
  let calls = 0;
  const failure = Promise.withResolvers<void>();
  const interval = section("const interval = setInterval(", "const shown =");
  const poll: () => void = runInNewContext(handlers + interval + "\ninterval", {
    ...session, saveTimer, setInterval: (tick: () => void) => tick,
    sync: () => { calls++; return failure.promise; },
  });
  poll();
  assert.equal(calls, 0);
  saveTimer.current = 0;
  poll();
  assert.equal(calls, 1);
  failure.reject(new Error("private text"));
  await Promise.resolve();
  assert.deepEqual(session.errors, ["That did not work. Try again."]);
});

test("copy uses the selected image immediately and leaves a later selection intact on cancellation", async () => {
  const session = documentSession();
  const schema = new Schema({ nodes: { doc: { content: "image+" }, text: {}, image: { attrs: { src: { default: "" } } } } });
  const doc = schema.node("doc", null, [schema.node("image", { src: "first" }), schema.node("image", { src: "second" })]);
  const createState = (selection: Selection) => ({ selection });
  const state = createState(new AllSelection(doc));
  const selected: string[] = [];
  const pending = Promise.withResolvers<void>();
  const guard = section("function hasSelectedNode(", "type EditorPluginData =");
  const copy = section("async function copySelectedImage()", "// Uploads the marked-up image");
  const start: () => void = runInNewContext(handlers + guard + copy + "\n() => runAction(copySelectedImage())", {
    ...session, editor: { state },
    copyImage: (src: string) => { selected.push(src); return pending.promise; },
  });
  start();
  assert.deepEqual(selected, []);
  state.selection = NodeSelection.create(doc, 0);
  start();
  assert.deepEqual(selected, ["first"]);
  state.selection = NodeSelection.create(doc, 1);
  pending.reject(new DOMException("private path", "AbortError"));
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(session.errors, []);
  assert.equal(state.selection.from, 1);
});
