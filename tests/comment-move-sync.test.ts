import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { initProseMirrorDoc } from "@tiptap/y-tiptap";
import type { Identity } from "../modules/shared/types";
import { commentAnchor, commentRange } from "../modules/document-model/comment-positions";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-comment-move-sync-"));
const { id, one, run } = await import("../modules/platform/db");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { documentSchema } = await import("../modules/document-model/document-schema");
const { withCommentDocument } = await import("../modules/document-model/comment-document");
const { rowDocumentData } = await import("../modules/document-model/row-document");
const { inlineThreads } = await import("../modules/comments/inline-comments");
const { pendingCommentMoves } = await import("../modules/comments/inline-comment-plugin");

for (const record of [false, true]) {
  test(`${record ? "row" : "page"} sync saves moved comment positions before acknowledging the edit (#314)`, async () => {
    const uid = id();
    const owner: Identity = { id: uid, name: "Editor", email: "", disabled: 0, created_at: "", isAdmin: false, groups: [] };
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, owner.name, `${uid}@test.invalid`);
    const workspaceId = await createWorkspace(uid, "Reorder");
    const spaceId = (await one("SELECT id FROM spaces WHERE workspace_id=?", workspaceId))!.id;
    const { id: pageId } = createdResult(await command(owner, { action: "page.create", workspaceId, spaceId, title: "Reorder", kind: record ? "database" : "document" }));
    const html = "<p>Bravo</p><p>Alpha</p>";
    let rowId: string | undefined;
    if (record) {
      rowId = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "Row" } })).id;
      await rowDocumentData(owner, pageId, rowId);
      await run("UPDATE row_documents SET state=?,html=? WHERE row_id=?", htmlState(html), html, rowId);
    } else await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, pageId);

    const threadId = id();
    const { original, moved, wrong, update } = await withCommentDocument(pageId, rowId ?? null, (binding, generation) => {
      const original = commentAnchor(binding, 1, 6, generation);
      const { type, doc } = binding;
      const copy = type.get(0).clone();
      type.delete(0, 1);
      type.insert(1, [copy]);
      const { doc: content, mapping } = initProseMirrorDoc(type, documentSchema());
      const after = { doc, type, content, mapping };
      assert.equal(commentRange(after, original, generation), null);
      return {
        original, moved: commentAnchor(after, 8, 13, generation), wrong: commentAnchor(after, 1, 6, generation),
        update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"),
      };
    });
    await command(owner, { action: "thread.create", pageId, rowId, threadId, messageId: id(), anchor: original, body: "Review" });
    const sync = { action: record ? "row.document.sync" : "document.sync", pageId, rowId, generation: original.generation, update };
    const pending = pendingCommentMoves();
    pending.add(threadId, original);
    const stale = pending.snapshot();
    pending.add(threadId, moved);
    pending.acknowledge(stale);
    const sent = pending.snapshot();
    assert.deepEqual(sent, { [threadId]: moved.positions });
    await command(owner, { ...sync, movedComments: sent });
    pending.acknowledge(sent);
    assert.equal(pending.snapshot(), undefined);
    const current = async () => (await inlineThreads(owner, pageId, rowId))[0].anchor;
    assert.deepEqual(await current(), structuredClone(moved));
    // An old request finishing last cannot move the thread away from Bravo.
    await command(owner, { ...sync, movedComments: stale });
    await command(owner, { ...sync, movedComments: { [threadId]: wrong.positions } });
    assert.deepEqual(await current(), structuredClone(moved));
  });
}
