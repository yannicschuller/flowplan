// A person's own things on pages everybody shares: favourites, reminders,
// capture and its inbox, saved searches; and journals, which are pages.
import { z } from "zod";
import { EDITORS, EVERYONE, MEMBERS, type Area, type Case } from "./matrix";
import { as, made, editor, extend, owner, workspace, type Who } from "./world";
const { run } = await import("../../modules/platform/db");
const { htmlState } = await import("../../modules/document-model/document-server");

// Whoever sees the open space; the guest has only `shared`.
const READERS: readonly Who[] = ["owner", "editor", "viewer"];
const PIN = "471108";
const FUTURE = Date.now() + 30 * 86400e3;
const today = new Date().toISOString().slice(0, 10);
const rolled = z.object({ dayId: z.string() });
const reminded = z.object({ reminder: z.object({ id: z.string() }) });

await extend(async (c) => {
  const page = async (title: string, kind = "document") =>
    await made(owner, { action: "page.create", workspaceId: workspace, spaceId: c.space, title: `${c.word} ${title}`, kind });
  const journal = await page("journal", "journal");
  const { dayId: day } = rolled.parse(await as(owner, { action: "journal.roll", pageId: journal, date: today, write: true }));
  // Names the document and the second record in its text.
  const source = await page("source");
  const html = `<p>See ${c.word} document and ${c.word} second record.</p>`;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), source);
  const { reminder } = reminded.parse(await as(owner, { action: "pageReminder.set", pageId: c.doc, at: FUTURE, note: `${c.word} reminder` }));
  const search = await made(owner, { action: "search.save", workspaceId: workspace, name: `${c.word} search`, query: `${c.word}`, kind: "all" });
  return { journal, day, source, reminder: reminder.id, search };
});
// Shared with everybody but guests, by the editor.
const sharedSearch = await made(editor, { action: "collection.create", workspaceId: workspace, name: "Shared search", query: "record", shared: true });
const ownersView = await made(owner, { action: "recordView.save", workspaceId: workspace, name: "SECRET view", filter: {} });

// Whoever asks captures into this database.
const inbox: Case["before"] = async (c, me) =>
  await run("INSERT INTO capture_targets(user_id,workspace_id,page_id) VALUES(?,?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET page_id=excluded.page_id", me.id, workspace, c.db);
// The journal behind a PIN its creator set.
const pinned: Case["before"] = async (c) => await as(owner, { action: "journal.lock", pageId: c.journal, pin: PIN });

export const pages: Area = {
  favorite: [
    { as: READERS, body: (c) => ({ pageId: c.doc, value: true }) },
    { name: "a page shared with a guest", as: MEMBERS, body: (c) => ({ pageId: c.shared, value: true }) },
  ],
  "favorite.row": { as: READERS, body: (c) => ({ pageId: c.db, rowId: c.row, value: true }) },
  "favorite.today": { as: READERS, body: (c) => ({ pageId: c.journal, value: true }) },

  "reminder.set": { as: READERS, body: (c) => ({ pageId: c.db, rowId: c.row, fieldId: "due", offset: 1440, timeZone: "UTC" }) },
  "pageReminder.set": [
    { name: "a page", as: READERS, body: (c) => ({ pageId: c.doc, at: FUTURE }) },
    { name: "a page shared with a guest", as: MEMBERS, body: (c) => ({ pageId: c.shared, at: FUTURE }) },
    { name: "a record", as: READERS, body: (c) => ({ pageId: c.db, rowId: c.row, at: FUTURE }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ id: c.reminder, pageId: c.doc, at: FUTURE }) },
  ],
  "pageReminder.delete": { name: "somebody else's", as: ["owner"], body: (c) => ({ id: c.reminder }) },
  // One's own only: for the others the list of the same page is empty.
  "pageReminder.list": { as: EVERYONE, body: (c) => ({ pageId: c.doc }), hidden: EVERYONE },

  "capture.record": { as: EDITORS, body: (c) => ({ pageId: c.db, title: "Captured" }) },
  "capture.target": { as: EDITORS, body: (c) => ({ workspaceId: workspace, pageId: c.db }) },
  // One's own list of rules; a destination counts only while one may write there.
  "inbox.rules": { as: MEMBERS, body: (c) => ({ workspaceId: workspace, rules: [{ id: "r", field: "title", contains: "note", target: `page:${c.doc}` }] }), hidden: MEMBERS },
  "inbox.apply": [
    { name: "to a page", as: EDITORS, before: inbox, body: (c) => ({ pageId: c.db, rowId: c.row, target: `page:${c.doc}` }) },
    { name: "to a space", as: EDITORS, before: inbox, body: (c) => ({ pageId: c.db, rowId: c.row, target: `space:${c.space}` }) },
    { name: "not one's own inbox", as: [], body: (c) => ({ pageId: c.db, rowId: c.row, target: `page:${c.doc}` }) },
  ],
  "bookmarks.import": { as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, html: '<DL><DT><A HREF="https://example.org/">Example</A></DL>' }) },

  "search.save": [
    { as: MEMBERS, body: () => ({ workspaceId: workspace, name: "Mine", query: "record", kind: "all" }) },
    { name: "in a space", as: READERS, body: (c) => ({ workspaceId: workspace, name: "Mine", query: "record", kind: "document", spaceId: c.space }) },
  ],
  "search.delete": [
    { name: "somebody else's", as: ["owner"], body: (c) => ({ searchId: c.search }) },
    { name: "a shared one", as: EDITORS, body: () => ({ searchId: sharedSearch }) },
  ],
  "recordView.save": { as: MEMBERS, body: (c) => ({ workspaceId: workspace, name: "Mine", filter: { databases: [c.db] } }), hidden: MEMBERS },
  // Removes only one's own: another person's stays
  // (tests/rights-personal.test.ts).
  "recordView.delete": { as: EVERYONE, body: () => ({ viewId: ownersView }) },

  "mention.link": [
    { name: "a page", as: EDITORS, body: (c) => ({ pageId: c.source, targetId: c.doc }) },
    { name: "a record", as: EDITORS, body: (c) => ({ pageId: c.source, targetId: c.db, targetRowId: c.row2 }) },
  ],

  "journal.settings": { as: EDITORS, body: (c) => ({ pageId: c.journal, template: "<p>Plan</p>", options: { completed: true } }) },
  "journal.lock": [
    { name: "the owner of the workspace", as: ["owner"], body: (c) => ({ pageId: c.journal, pin: PIN }) },
    {
      name: "whoever created it, while they may edit it", as: EDITORS,
      before: async (c, me) => { if (me.id !== owner.id && c.word !== "SECRET") await run("UPDATE pages SET created_by=? WHERE id=?", me.id, c.journal); },
      body: (c) => ({ pageId: c.journal, pin: PIN }),
    },
  ],
  "journal.unlock": [
    { name: "with the PIN", as: READERS, before: pinned, body: (c) => ({ pageId: c.journal, pin: PIN }) },
    { name: "with another PIN", as: [], before: pinned, body: (c) => ({ pageId: c.journal, pin: "000000" }) },
  ],
  "journal.relock": { as: READERS, before: pinned, body: (c) => ({ pageId: c.journal }) },
  "journal.completedMine": { as: READERS, body: (c) => ({ pageId: c.journal, mine: false }) },
  "journal.entry": { as: EDITORS, body: (c) => ({ pageId: c.day, entry: { values: { mood: 4 } } }) },
  "journal.summary": { as: EDITORS, body: (c) => ({ pageId: c.journal, month: today.slice(0, 7) }) },
  "journal.aiSummary": { as: EDITORS, body: (c) => ({ pageId: c.journal, from: "2026-11-01", to: "2026-11-30", markdown: "Quiet." }) },
  "journal.roll": [
    { name: "a journal", as: EDITORS, body: (c) => ({ pageId: c.journal, date: today }) },
    // Every journal one may write in; none is no refusal.
    { name: "the workspace", as: MEMBERS, body: () => ({ workspaceId: workspace, date: today }) },
  ],
  // The day of the first journal one may read; the guest has none.
  "journal.link": { as: READERS, body: (c) => ({ workspaceId: workspace, date: today, today, fromPageId: c.day }), hidden: READERS },
  "journal.removeEmpty": { as: EDITORS, body: (c) => ({ pageId: c.journal, dayIds: [c.day], today }) },
  "meeting.note": [
    { name: "an appointment", as: EDITORS, body: (c) => ({ pageId: c.day, event: { title: "Call", start: "09:00" } }) },
    { name: "a record", as: EDITORS, body: (c) => ({ pageId: c.day, event: { title: "Call", start: "09:00", pageId: c.db, rowId: c.row } }) },
  ],
};
