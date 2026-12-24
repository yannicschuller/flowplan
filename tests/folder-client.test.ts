// Folders in the browser (#1658): what a drag carries, when a move asks
// first, the selection with Shift, the kept look, the folders to choose
// from, and uploads into a folder through the workspace's one queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draggedFiles, folderTargets, moveNeedsAsking, parseFolderLook, selectRange } from "../modules/folders/folder-client";
import { filePageForm, filePageUploads } from "../modules/files/file-page-uploads";
import { moveTargets } from "../modules/database-model/move-targets";
import type { MoveCheck } from "../modules/folders/folders";
import type { PageKind } from "../modules/shared/types";

const check = (changes: Partial<MoveCheck> = {}) =>
  ({ targetId: "t", files: 1, renamed: [], keeps: [], keepsHidden: 0, loses: [], losesHidden: 0, public: false, gain: 0, lose: 0, ...changes }) as MoveCheck;

test("a drop reads only files of a folder", () => {
  assert.deepEqual(draggedFiles('{"fromId":"a","files":[{"id":"1","name":"x.pdf"},{"id":3}]}'), { fromId: "a", files: [{ id: "1", name: "x.pdf" }] });
  for (const raw of ["", "{", "null", "[]", '{"fromId":"a","files":[]}', '{"files":[{"id":"1"}]}']) assert.equal(draggedFiles(raw), null, raw);
});

test("a drop asks first when access or pages change, not for a new number in a name", () => {
  assert.equal(moveNeedsAsking(check()), false);
  assert.equal(moveNeedsAsking(check({ renamed: [{ id: "1", from: "a", to: "a (2)" }] })), false);
  // null: too many people to count.
  for (const changes of [{ public: true }, { gain: 2 }, { gain: null }, { lose: 1 }, { lose: null }, { keeps: [{ id: "p", title: "P" }] }, { keepsHidden: 1 }, { losesHidden: 1 }] as Partial<MoveCheck>[])
    assert.equal(moveNeedsAsking(check(changes)), true, JSON.stringify(changes));
});

test("Shift selects from the last chosen file to this one", () => {
  const ids = ["a", "b", "c", "d"];
  assert.deepEqual([...selectRange(ids, new Set(["b"]), "b", "d")], ["b", "c", "d"]);
  assert.deepEqual([...selectRange(ids, new Set(["d"]), "d", "c")].sort(), ["c", "d"]);
  assert.deepEqual([...selectRange(ids, new Set(), null, "c")], ["c"]);
  assert.deepEqual([...selectRange(ids, new Set(["a"]), "gone", "c")], ["a", "c"]);
});

test("the kept look survives nonsense", () => {
  assert.deepEqual(parseFolderLook('{"view":"tiles","sort":"size","dir":"desc"}'), { view: "tiles", sort: "size", dir: "desc" });
  for (const raw of [null, "", "{", "null", '{"view":"x","sort":1}']) assert.deepEqual(parseFolderLook(raw), { view: "list", sort: "name", dir: "asc" });
});

test("only folders can be chosen, with what is above them", () => {
  const page = (id: string, kind: PageKind, parent_id: string | null = null, space_id = "s1") => ({ id, kind, parent_id, space_id, title: id, position: 1, icon: null, deleted_at: null });
  const spaces = [{ id: "s1", name: "One" }, { id: "s2", name: "Two" }];
  const pages = [page("doc", "document"), page("inner", "folder", "doc"), page("here", "folder"), page("sub", "folder", "here"), page("alone", "document"), page("other", "document", null, "s2")];
  const found = folderTargets(moveTargets({ spaces, pages, untitled: "Untitled" }), "here");
  assert.deepEqual(found.map((o) => o.value).sort(), ["page:doc", "page:here", "page:inner", "page:sub", "space:s1"]);
  assert.deepEqual(found.filter((o) => !o.disabled).map((o) => o.value).sort(), ["page:inner", "page:sub"]);
});

test("files for a folder go up as they are, not as pages", async () => {
  const file = new File(["x"], "photo.jpg", { type: "image/jpeg" });
  const place = { spaceId: "s", parentId: null, folder: "f" };
  assert.deepEqual([...filePageForm(file, place).keys()], ["pageId", "file"]);
  const stored: string[] = [],
    made: string[] = [];
  let prepared = 0;
  await new Promise<void>((done) => {
    const queue = filePageUploads({
      send: () => ({ done: Promise.resolve({ id: "file" } as never), cancel() {} }),
      prepare: async (f) => (prepared++, f),
      onChange: () => {},
      onCreated: (p) => made.push(p.id),
      onStored: (id) => stored.push(id),
      onIdle: () => done(),
    });
    queue.add([file, file], place);
  });
  assert.deepEqual([stored, made, prepared], [["f", "f"], [], 0]);
});
