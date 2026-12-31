// Which parts of a mail become files (#1981, lib/mail-fetch-parts.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { savedParts } from "../lib/mail-fetch-parts";
import type { BodyPart } from "../lib/mail/imap-parser";

const part = (section: string, type: string, extra: Partial<BodyPart> = {}): BodyPart => ({ part: section, type, params: {}, id: null, description: null, encoding: "base64", size: 780, lines: null, disposition: null, dispositionParams: {}, children: [], ...extra });
const attached = (name: string) => ({ disposition: "attachment", dispositionParams: { filename: name } });
const multi = (kind: string, ...children: BodyPart[]) => part("", `multipart/${kind}`, { children });
const names = (root: BodyPart) => savedParts(root).map((p) => p.name);

test("attachments are saved, the text and what belongs to it is not", () => {
  const mail = multi(
    "mixed",
    multi("related", multi("alternative", part("1.1.1", "text/plain"), part("1.1.2", "text/html")), part("1.2", "image/png", { id: "<logo>", ...attached("logo.png") }), part("1.3", "image/jpeg", { id: "<sig>", disposition: "inline", dispositionParams: { filename: "sig.jpg" } })),
    part("2", "application/pdf", attached("Rechnung.pdf")),
    part("3", "image/png", { id: "<x>", ...attached("scan.png") }),
    part("4", "text/calendar"),
    part("5", "application/pkcs7-signature", attached("smime.p7s")),
  );
  assert.deepEqual(names(mail), ["Rechnung.pdf", "scan.png"]);
  assert.deepEqual(savedParts(mail)[0], { section: "2", name: "Rechnung.pdf", type: "application/pdf", encoding: "base64", size: 570, transfer: 780 });
});

test("a photo sent inline without an id is an attachment, a picture shown by its id is not", () => {
  const inline = { disposition: "inline", dispositionParams: { filename: "IMG_1.jpg" } };
  assert.deepEqual(names(multi("mixed", part("1", "text/plain"), part("2", "image/jpeg", inline), part("3", "image/jpeg", { ...inline, id: "<a>" }))), ["IMG_1.jpg"]);
  assert.deepEqual(names(multi("mixed", part("1", "text/plain"), part("2", "application/pdf", { disposition: "inline", dispositionParams: { filename: "a.pdf" } }))), ["a.pdf"]);
});

test("an attached mail is one file; the one a delivery report returns is none", () => {
  const mail = part("2", "message/rfc822", { children: [part("2.1", "application/pdf", attached("inside.pdf"))] });
  assert.deepEqual(names(multi("mixed", part("1", "text/plain"), mail)), ["Mail.eml"]);
  assert.deepEqual(names(multi("report", part("1", "text/plain"), mail)), []);
});

test("names: encoded ones are read, missing ones follow the type", () => {
  assert.deepEqual(names(multi("mixed", part("1", "application/pdf", attached("=?utf-8?Q?B=C3=A4r.pdf?=")), part("2", "application/pdf", { disposition: "attachment" }))), ["Bär.pdf", "Mail.pdf"]);
  assert.deepEqual(names(part("1", "text/plain")), []);
});
