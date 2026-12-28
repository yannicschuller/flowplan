// Comments on pages and records, and text comments (threads).
import { anchor, comment, thread } from "./pages-content";
import { EDITORS, MEMBERS, type Area, type Case } from "./matrix";
import { owner, people, type Content } from "./world";
import type { Identity } from "../../modules/shared/types";
const { id, one, run } = await import("../../modules/platform/db");

// Members read what is in the open space; the guest only the shared page.
const READERS = ["owner", "editor", "viewer"] as const;
const SHARED = "the page shared with the guest";
// What `before` made for the case that runs right after it.
let made = { comment: "", threadId: "", messageId: "" };
const ownComment = async (c: Content, me: Identity) => { made.comment = await comment(c.doc, me, "Mine"); };
const ownRowComment = async (c: Content, me: Identity) => { made.comment = await comment(c.db, me, "Mine", c.row); };
const ownThread = async (c: Content, me: Identity) => { Object.assign(made, await thread(c.pText, me, "Mine")); };
const ownersThread = async (c: Content) => { Object.assign(made, await thread(c.shared, owner, "By the owner")); };
const ofShared = (body: Case["body"], as: Case["as"] = MEMBERS, before: Case["before"] = ownersThread): Case => ({ name: SHARED, as, before, body });

export const comments: Area = {
  "comment.create": [
    { as: READERS, body: (c) => ({ pageId: c.doc, body: "Hello" }) },
    { name: "on a record", as: READERS, body: (c) => ({ pageId: c.db, rowId: c.row, body: "Hello" }) },
    {
      name: "naming a page and a file", as: READERS,
      before: async (c, me) => { await run("UPDATE files SET created_by=? WHERE id=?", me.id, c.file); },
      body: (c) => ({
        pageId: c.doc,
        content: {
          type: "doc", attrs: { attachments: [{ src: `/api/files/${c.file}`, name: "x", mime: "text/plain", size: 1 }] },
          content: [{ type: "paragraph", content: [{ type: "text", text: "See " }, { type: "pageMention", attrs: { pageId: c.pText, label: "x" } }] }],
        },
      }),
    },
    { name: SHARED, as: MEMBERS, body: (c) => ({ pageId: c.shared, body: "Hello" }) },
  ],
  "comment.react": [
    { as: READERS, body: (c) => ({ pageId: c.doc, commentId: c.comment, emoji: "👍", active: true }) },
    { name: "on a record", as: READERS, body: (c) => ({ pageId: c.db, commentId: c.rowComment, emoji: "👍", active: true }) },
    { name: SHARED, as: MEMBERS, before: async (c) => { made.comment = await comment(c.shared, owner, "By the owner"); }, body: (c) => ({ pageId: c.shared, commentId: made.comment, emoji: "👍" }) },
  ],
  "comment.resolve": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, commentId: c.comment, resolved: true }) },
    { name: "on a record", as: EDITORS, body: (c) => ({ pageId: c.db, commentId: c.rowComment, resolved: true }) },
    { name: SHARED, as: EDITORS, before: async (c) => { made.comment = await comment(c.shared, owner, "By the owner"); }, body: (c) => ({ pageId: c.shared, commentId: made.comment, resolved: true }) },
  ],
  "comment.edit": [
    { name: "the own one", as: READERS, before: ownComment, body: (c) => ({ pageId: c.doc, commentId: made.comment, version: 1, body: "Changed" }) },
    { name: "the own one on a record", as: READERS, before: ownRowComment, body: (c) => ({ pageId: c.db, commentId: made.comment, version: 1, body: "Changed" }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ pageId: c.doc, commentId: c.comment, version: 1, body: "Changed" }) },
    { name: SHARED, as: MEMBERS, before: async (c, me) => { made.comment = await comment(c.shared, me, "Mine"); }, body: (c) => ({ pageId: c.shared, commentId: made.comment, version: 1, body: "Changed" }) },
  ],
  "comment.delete": [
    { name: "the own one", as: READERS, before: ownComment, body: (c) => ({ pageId: c.doc, commentId: made.comment, version: 1 }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ pageId: c.db, commentId: c.rowComment, version: 1 }) },
    { name: SHARED, as: MEMBERS, before: async (c, me) => { made.comment = await comment(c.shared, me, "Mine"); }, body: (c) => ({ pageId: c.shared, commentId: made.comment, version: 1 }) },
  ],
  // For comments nobody can change after sending (#1090): only owners of the
  // workspace, not even their author.
  "comment.remove": {
    as: ["owner"],
    before: async (c) => {
      made.comment = await comment(c.db, people.editor, "Sent", c.row);
      await run("UPDATE comments SET locked_at='2027-01-01 00:00:00' WHERE id=?", made.comment);
    },
    body: (c) => ({ pageId: c.db, commentId: made.comment }),
  },

  // ---- Text comments ----
  "thread.create": [
    { as: READERS, body: async (c) => ({ pageId: c.pText, threadId: id(), messageId: id(), anchor: await anchor(c.pText), body: "Hello" }) },
    { name: SHARED, as: MEMBERS, body: async (c) => ({ pageId: c.shared, threadId: id(), messageId: id(), anchor: await anchor(c.shared), body: "Hello" }) },
  ],
  "thread.reply": [
    { as: READERS, body: (c) => ({ pageId: c.pText, threadId: c.pThread, messageId: id(), body: "Hello" }) },
    ofShared((c) => ({ pageId: c.shared, threadId: made.threadId, messageId: id(), body: "Hello" })),
  ],
  "thread.react": [
    { as: READERS, body: (c) => ({ pageId: c.pText, threadId: c.pThread, messageId: c.pMessage, emoji: "👍", active: true }) },
    ofShared((c) => ({ pageId: c.shared, threadId: made.threadId, messageId: made.messageId, emoji: "👍", active: true })),
  ],
  "thread.resolve": [
    { name: "somebody else's", as: EDITORS, body: (c) => ({ pageId: c.pText, threadId: c.pThread, version: 1, resolved: true }) },
    { name: "the own one", as: READERS, before: ownThread, body: (c) => ({ pageId: c.pText, threadId: made.threadId, version: 1, resolved: true }) },
    ofShared((c) => ({ pageId: c.shared, threadId: made.threadId, version: 1, resolved: true }), EDITORS),
  ],
  "thread.color": [
    { name: "somebody else's", as: EDITORS, body: (c) => ({ pageId: c.pText, threadId: c.pThread, color: "green" }) },
    { name: "the own one", as: READERS, before: ownThread, body: (c) => ({ pageId: c.pText, threadId: made.threadId, color: "green" }) },
    ofShared((c) => ({ pageId: c.shared, threadId: made.threadId, color: "green" }), EDITORS),
  ],
  "thread.reanchor": [
    { as: EDITORS, body: async (c) => ({ pageId: c.pText, threadId: c.pThread, anchor: await stored(c.pThread) }) },
    { name: "the reader's own one", as: EDITORS, body: async (c) => ({ pageId: c.pText, threadId: c.pReaderThread, anchor: await stored(c.pReaderThread) }) },
  ],
  "thread.edit": [
    { name: "the own one", as: READERS, before: ownThread, body: (c) => ({ pageId: c.pText, threadId: made.threadId, messageId: made.messageId, version: 1, body: "Changed" }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ pageId: c.pText, threadId: c.pThread, messageId: c.pMessage, version: 1, body: "Changed" }) },
    { name: "the reader's", as: ["viewer"], body: (c) => ({ pageId: c.pText, threadId: c.pReaderThread, messageId: c.pReaderMessage, version: 1, body: "Changed" }) },
    ofShared((c) => ({ pageId: c.shared, threadId: made.threadId, messageId: made.messageId, version: 1, body: "Changed" }), ["owner"]),
  ],
  "thread.deleteMessage": [
    { name: "the own one", as: READERS, before: ownThread, body: (c) => ({ pageId: c.pText, threadId: made.threadId, messageId: made.messageId, version: 1 }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ pageId: c.pText, threadId: c.pThread, messageId: c.pMessage, version: 1 }) },
    ofShared((c) => ({ pageId: c.shared, threadId: made.threadId, messageId: made.messageId, version: 1 }), ["owner"]),
  ],
};
const stored = async (threadId: string) => JSON.parse((await one<{ anchor: string }>("SELECT anchor FROM inline_threads WHERE id=?", threadId))!.anchor);
