// One menu per thing (#2032): a file has the same entries in the same order
// in its folder, in an encrypted folder and in the media library
// (components/file-menu.tsx), a mail in the list, for several chosen ones and
// in the reader (components/mail/mail-menu.tsx), a notebook's sheet in the
// strip and in the overview (components/notebook/sheet-menu.tsx). A place only
// leaves entries out. The rarer ones are under "Mehr", the bin is last.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ContextMenuItem } from "../components/context-menu";
import { fileMenu, type FileActions } from "../components/file-menu";
import { mailMenu, removeText, type MailMenuActions } from "../components/mail/mail-menu";
import { sheetMenuItems, type SheetActions } from "../components/notebook/sheet-menu";
import { finalRemoval } from "../lib/mail-app/selection";
import type { FolderEntry, ListedEnvelope } from "../lib/mail-app/inbox";

const de = (text: string) => text;
const en = (_: string, text: string) => text;
const run = () => {};
const labels = (items: ContextMenuItem[]) => items.flatMap((item) => (item === "separator" ? [] : [item.label]));
const level = (items: ContextMenuItem[], label: string) => labels(items.flatMap((item) => (item !== "separator" && item.label === label ? (item.items ?? []) : [])));
// Every entry with the level it is on.
const flat = (items: ContextMenuItem[]): string[] => items.flatMap((item) => (item === "separator" ? [] : item.items ? [item.label, ...labels(item.items).map((l) => `${item.label} › ${l}`)] : [item.label]));
// `part` is `whole` with entries left out.
const within = (part: ContextMenuItem[], whole: ContextMenuItem[], name: string) => {
  const all = flat(whole);
  const at = flat(part).map((label) => {
    assert.ok(all.includes(label), `${name}: “${label}” is not on this level elsewhere`);
    return all.indexOf(label);
  });
  assert.deepEqual(at, [...at].sort((a, b) => a - b), `${name}: another order`);
};
const binLast = (items: ContextMenuItem[], name: string) => {
  const last = items.at(-1);
  assert.ok(last && last !== "separator" && !last.items && last.danger, name);
  assert.equal(items.at(-2), "separator", name);
  assert.equal(items.filter((item) => item !== "separator" && !item.items && item.danger).length, 1, name);
};

const files: Record<string, FileActions> = {
  folder: { open: run, office: { mode: "edit", run }, download: run, copyLink: run, rename: run, move: run, newVersion: run, versions: run, copyTo: run, insert: run, email: { address: "a@example.com", run }, trash: run },
  "a PDF in a folder": { open: run, panel: run, download: run, copyLink: run, rename: run, move: run, newVersion: run, versions: run, copyTo: run, insert: run, trash: run },
  "read-only folder": { open: run, panel: run, download: run, copyLink: run, copyTo: run, insert: run },
  "media library": { open: run, download: run, copyLink: run, rename: run, move: run, newVersion: run, versions: run, copyTo: run, asDatabase: run, asRecord: run, insert: run, place: { kind: "folder", title: "Verträge", run }, trash: run },
  "encrypted folder": { open: run, download: run, rename: run, move: run, newVersion: run, versions: run, copyTo: run, trash: run },
};

test("a file has one menu in every place", () => {
  const whole = fileMenu(de, { ...Object.assign({}, ...Object.values(files)), panel: run });
  assert.deepEqual(labels(whole), ["Öffnen", "Bearbeiten", "Im Seitenfenster öffnen", "Herunterladen", "Link kopieren", "Umbenennen", "Verschieben …", "Mehr", "In den Papierkorb"]);
  assert.deepEqual(level(whole, "Mehr"), ["Neue Version hochladen …", "Versionen …", "In Ordner kopieren …", "Als Datenbank", "Als Eintrag in Datenbank …", "In Seite einfügen …", "E-Mail an a@example.com", "Ordner „Verträge“ öffnen"]);
  for (const [name, can] of Object.entries(files)) {
    const menu = fileMenu(de, can);
    within(menu, whole, name);
    // Never a PDF and an office file at once.
    assert.ok(labels(menu).length <= 8, name);
    if (can.trash) binLast(menu, name);
  }
  // Several chosen ones; a single rarer entry needs no level of its own.
  const many = fileMenu(de, { many: true, download: { run, disabled: true }, move: run, copyTo: run, trash: run });
  assert.deepEqual(labels(many), ["Als ZIP herunterladen", "Verschieben …", "In Ordner kopieren …", "In den Papierkorb"]);
  assert.ok(many[0] !== "separator" && many[0].disabled);
  binLast(many, "several files");
});

const folders: FolderEntry[] = [{ path: "Archive", name: "Archive", use: "archive", depth: 0, selectable: true }];
const move = { folders, run };
const mails: Record<string, MailMenuActions> = {
  row: { open: run, reply: run, unread: { run }, move, archive: run, snooze: run, link: run, replyAll: run, forward: run, flag: { on: false, run }, eml: run, remove: { final: false, run } },
  reader: { unread: { run }, move, snooze: run, link: run, eml: run },
};

test("a mail has one menu in the list and in the reader", () => {
  const menu = mailMenu(de, mails.row);
  assert.deepEqual(labels(menu), ["Öffnen", "Antworten", "Als ungelesen markieren", "Verschieben nach …", "Archivieren", "Zurückstellen …", "In Flowplan übernehmen", "Mehr", "In den Papierkorb"]);
  assert.deepEqual(level(menu, "In Flowplan übernehmen"), ["Als Aufgabe …", "Als Seite …", "Als Eintrag …", "In Seite einfügen …"]);
  assert.deepEqual(level(menu, "Mehr"), ["Allen antworten", "Weiterleiten", "Markieren", "Als .eml herunterladen"]);
  assert.deepEqual(level(menu, "Verschieben nach …"), ["Archiv"]);
  binLast(menu, "row");
  // The reader's one rarer entry stands for itself, in the place of "Mehr".
  const reader = mailMenu(de, mails.reader);
  assert.deepEqual(labels(reader), ["Als ungelesen markieren", "Verschieben nach …", "Zurückstellen …", "In Flowplan übernehmen", "Als .eml herunterladen"]);
  within(reader.slice(0, -1), menu, "reader");
  const chosen = mailMenu(de, { read: { run }, unread: { run, several: true }, move, archive: run, remove: { final: false, run } });
  assert.deepEqual(labels(chosen), ["Als gelesen markieren", "Als ungelesen markieren", "Verschieben nach …", "Archivieren", "In den Papierkorb"]);
  binLast(chosen, "several mails");
  // The keys beside the words, not in them; "unread" has none for several.
  const keys = (items: ContextMenuItem[]): string[] => items.flatMap((item) => (item === "separator" ? [] : item.items ? keys(item.items) : item.shortcut ? [`${item.label} ${item.shortcut}`] : []));
  assert.deepEqual(keys(menu), ["Antworten R", "Als ungelesen markieren U", "Archivieren E", "Allen antworten A", "Weiterleiten F", "Markieren S", "In den Papierkorb #"]);
  assert.deepEqual(keys(chosen), ["Archivieren E", "In den Papierkorb #"]);
});

test("deleting a mail says whether it is for good, in the same words everywhere", () => {
  const mail = (folder: string, account = "one") => ({ uid: 1, account, folder }) as ListedEnvelope;
  const trash: FolderEntry = { path: "Trash", name: "Trash", use: "trash", depth: 0, selectable: true };
  const known = { one: [...folders, trash], none: folders };
  assert.equal(finalRemoval([mail("INBOX")], known), false);
  assert.equal(finalRemoval([mail("Trash")], known), true);
  assert.equal(finalRemoval([mail("INBOX", "none")], known), true, "a mailbox without a trash");
  assert.equal(finalRemoval([mail("Trash"), mail("INBOX")], known), false);
  assert.equal(finalRemoval([mail("Trash", "unknown")], known), false, "its folders are not there yet");
  assert.equal(finalRemoval([], known), false);
  assert.deepEqual([false, true].map((final) => removeText(en, final)), ["Move to trash", "Delete permanently"]);
  for (const final of [false, true]) assert.equal(labels(mailMenu(en, { remove: { final, run } }))[0], removeText(en, final));
});

test("a notebook's sheet has about eight entries, the rarer ones under “Mehr”", () => {
  const guest: SheetActions = { bookmarked: false, add: run, duplicate: run, up: { run, disabled: true }, down: run, remove: run };
  const member: SheetActions = { ...guest, bookmark: run, rename: run, chapter: run, link: run, pdfBefore: run, pdfAfter: run, paper: run, transfer: run };
  const menu = sheetMenuItems(de, member);
  assert.deepEqual(labels(menu), ["Als Lesezeichen", "Umbenennen …", "Neues Blatt danach", "Duplizieren", "Nach oben", "Nach unten", "Mehr", "Löschen"]);
  assert.deepEqual(level(menu, "Mehr"), ["Blatt als Kapitel markieren …", "Link einfügen …", "PDF davor einfügen …", "PDF danach einfügen …", "Papier ändern …", "In anderes Notizbuch …"]);
  binLast(menu, "member");
  assert.equal(labels(sheetMenuItems(en, { ...member, bookmarked: true }))[0], "Remove bookmark");
  // A page of a PDF has no paper of its own, a guest nothing rarer at all.
  const pdf = sheetMenuItems(de, { ...member, paper: undefined });
  within(pdf, menu, "a PDF's page");
  assert.equal(level(pdf, "Mehr").length, 5);
  assert.deepEqual(labels(sheetMenuItems(de, guest)), ["Neues Blatt danach", "Duplizieren", "Nach oben", "Nach unten", "Löschen"]);
  binLast(sheetMenuItems(de, guest), "guest");
  // One or two rarer ones stand where “Mehr” would be.
  assert.deepEqual(labels(sheetMenuItems(de, { ...guest, link: run, paper: run })).slice(-3), ["Link einfügen …", "Papier ändern …", "Löschen"]);
});

test("no place writes entries of its own", () => {
  const source = (file: string) => readFileSync(join(import.meta.dirname, "../components", file), "utf8");
  for (const file of ["folder-view.tsx", "media-library.tsx", "encrypted-folder.tsx"]) {
    const code = source(file);
    const start = code.indexOf("function menuItems(");
    assert.ok(start > 0, file);
    const body = code.slice(start, code.indexOf("\n  }\n", start));
    assert.match(body, /return fileMenu\(t, /, file);
    assert.doesNotMatch(body, /label:/, file);
  }
  assert.match(source("mail/mail-view.tsx"), /<MailRowMenu\b/);
  assert.match(source("mail/mail-reader.tsx"), /<MailRowMenu\s+reader\b/);
  for (const file of ["mail/mail-view.tsx", "mail/mail-reader.tsx", "mail/mail-select-bar.tsx"]) {
    assert.match(source(file), /removeText\(t, /, file);
    assert.doesNotMatch(source(file), /t\("(Löschen|Endgültig löschen|In den Papierkorb)/, file);
  }
});
