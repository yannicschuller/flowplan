import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as plan from "../lib/offline-plan";

const [a, b, c, d] = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
  "44444444-4444-4444-8444-444444444444",
];
const [r1, r2, r3] = [
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
];
const [f1, f2, f3] = [
  "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1",
  "f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2",
  "f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3",
];
const keys = [
  "/",
  `/api/bootstrap?workspace=${d}`,
  `/api/pages/${a}`,
  `/api/pages/${b}`,
  `/api/pages/${b}/preview`,
  `/api/pages/${c}`,
  `/api/pages/${c}/rows/${r1}`,
  `/api/pages/${c}/rows/${r2}`,
  `/api/pages/${c}/rows/${r2}/backlinks`,
  `/api/files/${f1}`,
  `/api/files/${f2}?download=1`,
];

const pageInput = { keys, readable: [a, c, d], changed: [c], full: false };
const recordInput = {
  keys,
  rows: { [a]: [], [c]: [r1, r3] },
  changedRows: { [c]: [r1] },
  full: false,
  includeRecords: true,
};
const fileInput = { keys, referenced: [f1, f3], includeRecords: true };
const seenInput = { keys: [`/api/files/${f1}?small=480`, `/api/files/${f2}?small=96`], referenced: [f1], includeRecords: true };
// Flashcards (docs/specs/flashcards.md §10.4): decks studied lately, whole.
const studyInput = { keys: [...keys, `/api/pages/${a}/study?offline=1`, `/api/pages/${c}/study?offline=1`, `/api/pages/${c}/study?limit=50`], decks: [c, d] };

test("pages: new and changed are fetched, gone ones dropped with everything below", () => {
  const result = plan.planPages(pageInput);
  assert.deepEqual(result.fetch, [`/api/pages/${c}`, `/api/pages/${d}`]);
  assert.deepEqual(result.drop, [`/api/pages/${b}`, `/api/pages/${b}/preview`]);
  // Full: every readable page again.
  assert.deepEqual(plan.planPages({ ...pageInput, full: true }).fetch, [a, c, d].map(plan.pageUrl));
});

test("records: changed ones again, hidden or deleted dropped, others added on request", () => {
  const result = plan.planRecords(recordInput);
  assert.deepEqual(result.refresh, [`/api/pages/${c}/rows/${r1}`]);
  assert.deepEqual(result.add, [`/api/pages/${c}/rows/${r3}`]);
  assert.deepEqual(result.drop, [`/api/pages/${c}/rows/${r2}`, `/api/pages/${c}/rows/${r2}/backlinks`]);
  assert.deepEqual(plan.planRecords({ ...recordInput, includeRecords: false }).add, []);
});

test("files: unreferenced dropped, referenced added on request", () => {
  assert.deepEqual(plan.planFiles(fileInput), { add: [`/api/files/${f3}`], drop: [`/api/files/${f2}?download=1`] });
  assert.deepEqual(plan.planFiles({ ...fileInput, includeRecords: false }).add, []);
  // Seen in a list only, the small version of a picture (?small=) is not the
  // picture: it stays, and the picture is added; a new version drops it.
  assert.deepEqual(plan.planFiles(seenInput), { add: [`/api/files/${f1}`], drop: [`/api/files/${f2}?small=96`] });
  assert.deepEqual(plan.planReplaced({ keys: [`/api/files/${f1}`, `/api/files/${f1}?small=480`], replaced: [f1] }), { refresh: [`/api/files/${f1}`], drop: [`/api/files/${f1}?small=480`] });
  // The pictures of stored flashcard decks come without records too.
  assert.deepEqual(plan.planFiles({ ...fileInput, includeRecords: false, cards: [f3.toUpperCase()] }).add, [`/api/files/${f3}`]);
  assert.deepEqual(plan.fileRefs(`{"html":"<img src=\\"/api/files/${f1}\\">","cover":"/api/files/${f1}","x":"/api/files/${f2.toUpperCase()}"}`), [f1, f2]);
  assert.deepEqual(plan.pageRows({ rows: [{ id: r1 }, { id: r2 }] }), [r1, r2]);
  assert.deepEqual(plan.pageRows({ html: "" }), []);
});

const replacedInput = { keys: [`/api/files/${f1}`, `/api/files/${f1}?crop=0,0,1,1`, `/api/files/${f2}`, `/api/pages/${a}`], replaced: [f1.toUpperCase(), f3] };
test("files with a new version (#1659): the stored ones again, what was made from the old content dropped", () => {
  assert.deepEqual(plan.planReplaced(replacedInput), { refresh: [`/api/files/${f1}`], drop: [`/api/files/${f1}?crop=0,0,1,1`] });
});

test("the service worker plans the same way", () => {
  const context: Record<string, unknown> = {
    self: { addEventListener() {}, location: { origin: "https://example.test" } },
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.offlinePlan = offlinePlan;`, context);
  const worker = (context.self as { offlinePlan: typeof plan }).offlinePlan;
  const same = (x: unknown, y: unknown) => assert.deepEqual(JSON.parse(JSON.stringify(x)), JSON.parse(JSON.stringify(y)));
  same(worker.planPages(pageInput), plan.planPages(pageInput));
  same(worker.planPages({ ...pageInput, full: true }), plan.planPages({ ...pageInput, full: true }));
  same(worker.planRecords(recordInput), plan.planRecords(recordInput));
  same(worker.planFiles(fileInput), plan.planFiles(fileInput));
  same(worker.planFiles(seenInput), plan.planFiles(seenInput));
  same(worker.planFiles({ ...fileInput, includeRecords: false, cards: [f3] }), plan.planFiles({ ...fileInput, includeRecords: false, cards: [f3] }));
  same(worker.fileRefs(`/api/files/${f1} /api/files/${f1}`), plan.fileRefs(`/api/files/${f1} /api/files/${f1}`));
  same(worker.planStudy(studyInput), plan.planStudy(studyInput));
  same(worker.planReplaced(replacedInput), plan.planReplaced(replacedInput));
  // What a refresh could not store (#1741).
  const failed: plan.OfflineFailed[] = [`/api/pages/${a}`, `/api/pages/${c}/rows/${r2}`, `/api/files/${f3}`, "/"].map((url) => ({ url, reason: "failed" }));
  const changes = { changed: [c], rows: { [c]: [r1] }, files: [f1] };
  same(worker.withFailed(changes, failed), plan.withFailed(changes, failed));
  same(worker.recoveredRows({}, { [a]: [r1] }, failed, []), plan.recoveredRows({}, { [a]: [r1] }, failed, []));
  for (const pages of [1, 2, 60]) same(worker.countsAsUpdate({ pages, others: 3, failed }), plan.countsAsUpdate({ pages, others: 3, failed }));
});

test("study: recent decks fetched every time, others dropped", () => {
  const result = plan.planStudy(studyInput);
  assert.deepEqual(result.fetch, [plan.studyUrl(c), plan.studyUrl(d)]);
  assert.deepEqual(result.drop, [`/api/pages/${a}/study?offline=1`]);
  assert.ok(plan.isStudyKey(plan.studyUrl(a)));
  assert.equal(plan.isPageKey(plan.studyUrl(a)), false);
  // A page no longer readable takes its deck along (planPages).
  assert.ok(plan.planPages({ ...pageInput, keys: studyInput.keys }).drop.includes(`/api/pages/${a}/study?offline=1`) === false);
  assert.ok(plan.planPages({ ...pageInput, keys: studyInput.keys, readable: [c, d] }).drop.includes(`/api/pages/${a}/study?offline=1`));
});

test("kept items (#417): their records and files come without includeRecords, and first", () => {
  // c is kept: its missing record r3 is added although includeRecords is off.
  assert.deepEqual(plan.planRecords({ ...recordInput, includeRecords: false, kept: [c.toUpperCase()] }).add, [`/api/pages/${c}/rows/${r3}`]);
  // With includeRecords the kept database's records lead.
  const rows = { [a]: [r1], [c]: [r3] };
  const mixed = plan.planRecords({ ...recordInput, keys: [], rows, kept: [c] });
  assert.deepEqual(mixed.add, [`/api/pages/${c}/rows/${r3}`, `/api/pages/${a}/rows/${r1}`]);
  // Kept files: added without includeRecords, before the others.
  assert.deepEqual(plan.planFiles({ ...fileInput, includeRecords: false, kept: [f3] }).add, [`/api/files/${f3}`]);
  assert.deepEqual(plan.planFiles({ keys: [], referenced: [f1, f2, f3], includeRecords: true, kept: [f3] }).add, [f3, f1, f2].map(plan.fileUrl));
  // A kept file is never dropped as unreferenced.
  assert.deepEqual(plan.planFiles({ keys: [`/api/files/${f2}`], referenced: [], includeRecords: false, kept: [f2] }).drop, []);
  // The service worker plans the same way.
  const context: Record<string, unknown> = { self: { addEventListener() {}, location: { origin: "https://example.test" } } };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.offlinePlan = offlinePlan;`, context);
  const worker = (context.self as { offlinePlan: typeof plan }).offlinePlan;
  const same = (x: unknown, y: unknown) => assert.deepEqual(JSON.parse(JSON.stringify(x)), JSON.parse(JSON.stringify(y)));
  same(worker.planRecords({ ...recordInput, keys: [], rows, kept: [c] }), mixed);
  same(worker.planFiles({ keys: [], referenced: [f1, f2, f3], includeRecords: true, kept: [f3] }), plan.planFiles({ keys: [], referenced: [f1, f2, f3], includeRecords: true, kept: [f3] }));
});

test("the bar of a refresh waits for the list of pages and never goes back", () => {
  let now = plan.advanced(null, 0, 3, false);
  assert.deepEqual(now, { done: 0, total: 3, share: null });
  now = plan.advanced(now, 2, 3, false);
  assert.equal(now.share, null);
  // 7 pages to fetch.
  now = plan.advanced(now, 2, 10, true);
  assert.equal(now.share, 0.2);
  now = plan.advanced(now, 9, 10, true);
  // 40 files follow: the count says so, the bar stands still until they
  // caught up.
  now = plan.advanced(now, 9, 50, true);
  assert.deepEqual(now, { done: 9, total: 50, share: 0.9 });
  now = plan.advanced(now, 48, 50, true);
  assert.equal(now.share, 0.96);
  assert.equal(plan.advanced(now, 51, 50, true).share, 1);
});
