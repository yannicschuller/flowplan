import { mapAsync } from "./each-async";
import { recordTitle } from "./record-title";
import { withoutPickerFilters } from "./relation-default-filter";
import { withoutDescriptions } from "./field-descriptions";
import { withoutSections } from "./option-sections";
import { escapeInline, isFormattedText } from "./inline-markdown";
import { cleanRichAnswer, FILE_REF, richAnswerEmpty, richAnswerHtml, richAnswerImages, richAnswerInline, richAnswerPlain, richTarget } from "./form-rich-text";
import { appOrigin } from "./public-pages";
import { personIds } from "./person-values";
import { requireModule } from "./instance-modules";
import { z } from "zod";
import { hiddenRowIds, visibleRows } from "./row-access";
import { HIDDEN_FIELD_MESSAGE, fieldWriteMessage, publicHiddenFieldIds, publicWritable } from "./field-access";
import { all, one, run, id, nowText } from "./db";
import { HttpError } from "./auth";
import { isGuest, pageRole, requireMember, requirePage } from "./permissions";
import { inPinJournal, journalLocked } from "./journal-extras";
import {
  EMPTY_FORM_ANSWER,
  emptyFormAnswer,
  formConfigSchema,
  formRules,
  orderedFormFields,
  suggestionList,
  validateFormValues,
  withRequiredProperties,
  type FormConfig,
} from "./form-settings";
import { answerText, answersByName, fillPlaceholders } from "./form-logic";
import type { Identity, Field, Page } from "./types";
import { emitWebhook } from "./webhooks";
import { rowCreated } from "./automations";
import { contentLocale, ct } from "./content-locale";
import { translate } from "./i18n";
import { mailConfig, queueFormConfirmationMail } from "./mail";
import { allow, mailAllowed } from "./action-limits";
import { withDefaults } from "./field-defaults";
import { withoutHiddenRules } from "./field-required";
import { cleanHtml, escaped as escapedHtml, htmlState } from "./document-server";
export async function formSettings(pageId: string) {
  const raw = await one<{
    token: string;
    enabled: number;
    internal: number;
    anonymous: number;
    config: string;
  }>("SELECT * FROM forms WHERE page_id=?", pageId);
  return raw
    ? { ...raw, config: formConfigSchema.parse(JSON.parse(raw.config)) }
    : null;
}
export async function getForm(token: string, user: Identity | null) {
  // Forms switched off for the instance (#386): every form is closed – the
  // public page, its answers, drafts, suggestions and fonts.
  await requireModule("forms");
  const f = await one<{
    page_id: string;
    title: string;
    workspace_id: string;
    internal: number;
    anonymous: number;
    config: string;
  }>(
    "SELECT f.*,p.title,p.workspace_id FROM forms f JOIN pages p ON p.id=f.page_id WHERE f.token=? AND f.enabled=1 AND p.deleted_at IS NULL",
    token,
  );
  // A public form of a database in a journal with a PIN stays closed.
  if (!f || (!f.internal && await inPinJournal({ id: f.page_id }))) throw new HttpError(404, "Formular nicht gefunden.");
  // A public form is a public link (#836): closed while publishing is off
  // for the instance; forms for members stay open.
  if (!f.internal) await requireModule("publishing");
  if (f.internal) {
    if (!user)
      throw new HttpError(
        401,
        "Bitte melde dich an, um dieses Formular auszufüllen.",
      );
    await requireMember(user, f.workspace_id);
  }
  if (!f.anonymous && !user)
    throw new HttpError(401, "Dieses Formular erfordert eine Anmeldung.");
  const fields: Field[] = JSON.parse(
      (await one<{ fields: string }>(
        "SELECT fields FROM databases WHERE page_id=?",
        f.page_id,
      ))!.fields,
    ),
    config = formConfigSchema.parse(JSON.parse(f.config));
  const internal = !!f.internal && !!user;
  const guest = internal && await isGuest(user!, f.workspace_id);
  // Properties with a read or write rule are never asked in a form
  // (lib/field-access.ts).
  // Conditions of required properties (#1953) name only questions asked here.
  const questions = orderedFormFields(askedRules(fields, config, internal), config, internal).filter((q) =>
    publicWritable(q, fields),
  );
  return {
    ...f,
    // Fixed suggestions (#385) only for questions this form asks; required
    // properties (#443) are required questions.
    config: withRequiredProperties(questions, {
      ...config,
      suggestionLists: Object.fromEntries(questions.flatMap((q) => {
        const list = suggestionList(q, config);
        return list ? [[q.id, list]] : [];
      })),
    }),
    title: config.title || f.title,
    fields: withoutSections(withoutDescriptions(withoutPickerFilters(questions))),
    // Choices for people and relations, only for signed-in members; guests
    // see nobody of the workspace but themselves.
    members: internal
      ? (await all<{ id: string; name: string }>(
          "SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=? AND u.disabled=0 ORDER BY u.name",
          f.workspace_id,
        )).filter((m) => !guest || m.id === user!.id)
      : [],
    related: internal ? (await relationChoices(user!, questions)) : {},
  };
}
// The rules a form follows (lib/form-settings.ts formRules): whoever answers
// counts as someone without an account, as for everything a form asks.
const askedRules = (fields: Field[], config: FormConfig, internal: boolean) =>
  formRules(withoutHiddenRules(fields, publicHiddenFieldIds(fields)), config, internal, (f) => publicWritable(f, fields));
async function relationChoices(user: Identity, fields: Field[]) {
  const related: Record<string, { id: string; cells: { title: string } }[]> =
    {};
  for (const f of fields) {
    if (f.type !== "relation" || !f.relationPage || related[f.relationPage])
      continue;
    const target = await one<Page>(
      "SELECT * FROM pages WHERE id=? AND deleted_at IS NULL",
      f.relationPage,
    );
    if (!target || !(await pageRole(user, target)) || await journalLocked(user, target)) continue;
    const schema = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", target.id))?.fields || "[]") as Field[];
    const names = new Map<string, string>();
    related[target.id] = await mapAsync(await visibleRows(
      user,
      target,
      await all<{ id: string; cells: string; access: string; created_by: string }>(
        "SELECT id,cells,access,created_by FROM rows WHERE page_id=? ORDER BY position LIMIT 1000",
        target.id,
      ),
    ), async (r) => ({
      id: r.id,
      cells: { title: await recordTitle(schema, JSON.parse(r.cells), undefined, { reader: user, names }) },
    }));
  }
  return related;
}
// Options: `confirm: false` when the caller sends the confirmation e-mail
// itself (with the customer portal's link); `sender` tells visitors apart
// for the e-mail limits (account or address).
// Responses go to the end in the order they arrive. Date.now() alone gave
// two responses in the same millisecond the same position (and the same
// created_at), so their order – in the table and among suggested earlier
// answers – was left to chance.
let lastPosition = 0;
function submissionPosition() {
  lastPosition = Math.max(Date.now(), lastPosition + 1);
  return lastPosition;
}
export async function saveFormSubmission(
  pageId: string,
  user: Identity | null,
  values: Record<string, unknown>,
  memberSubmission = false,
  options: { confirm?: boolean; sender?: string } = {},
) {
  const form = await formSettings(pageId),
    config = form?.config || formConfigSchema.parse({});
  const internal = memberSubmission || (!!form?.internal && !!user);
  const fields: Field[] = JSON.parse(
    (await one<{ fields: string }>(
      "SELECT fields FROM databases WHERE page_id=?",
      pageId,
    ))!.fields,
  );
  for (const key of Object.keys(values)) {
    const f = fields.find((f) => f.id === key);
    if (f && !publicWritable(f, fields))
      throw new HttpError(403, f.access?.read && f.access.read !== "all" ? HIDDEN_FIELD_MESSAGE : fieldWriteMessage(f));
  }
  // A property that got a read or write rule is no longer asked, so it is
  // no longer required either.
  // Required properties of the database (#443) are required questions too.
  // Those with conditions (#1953) where these answers match them.
  const asked = withRequiredProperties(askedRules(fields, config, internal), config, values, internal);
  const result = validateFormValues(
    fields,
    {
      ...asked,
      requiredFields: asked.requiredFields.filter((key) => {
        const f = fields.find((f) => f.id === key);
        return !f || publicWritable(f, fields);
      }),
    },
    values,
    internal,
  );
  if (Object.keys(result.errors).length)
    throw new HttpError(400, Object.values(result.errors).join(" "));
  // Nothing filled in at all (#1564).
  if (emptyFormAnswer(fields.filter((f) => publicWritable(f, fields)), config, values, internal))
    throw new HttpError(400, EMPTY_FORM_ANSWER);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  for (const f of fields) {
    const value = result.cells[f.id];
    if (value === undefined || value === null || value === "") continue;
    if (f.type === "person")
      for (const uid of personIds(value))
        if (!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", page.workspace_id, uid)))
          throw new HttpError(400, `${f.name}: Mitglied nicht gefunden.`);
    if (f.type === "relation" && Array.isArray(value) && value.length) {
      if (!f.relationPage || !user)
        throw new HttpError(400, `${f.name}: Verknüpfung nicht möglich.`);
      await requirePage(user, f.relationPage);
      for (const rid of value)
        if (
          !(await one(
            "SELECT 1 FROM rows WHERE id=? AND page_id=?",
            rid,
            f.relationPage,
          ))
        )
          throw new HttpError(400, `${f.name}: Eintrag nicht gefunden.`);
    }
    // Attached files must belong to this database.
    if (f.type === "files" && Array.isArray(value))
      for (const url of value)
        if (
          !(await one(
            "SELECT 1 FROM files WHERE id=? AND page_id=?",
            String(url).split("/").pop() || "",
            pageId,
          ))
        )
          throw new HttpError(400, `${f.name}: Datei nicht gefunden.`);
  }
  const rid = id();
  // Formatted answers (#1269, lib/form-rich-text.ts), cleaned once more:
  // pictures only as files of this database.
  const rich = await richAnswers(pageId, fields, config, result.cells);
  // A required answer that only held what cleaning removed is no answer.
  for (const { field, value } of rich.values())
    if (asked.requiredFields.includes(field.id) && richAnswerEmpty(value)) throw new HttpError(400, `${field.name}: Bitte ausfüllen.`);
  // Answers are plain text: formatted text properties (#126) store them
  // escaped, so "*" or "_" stay as typed.
  const escaped = { ...result.cells };
  for (const f of fields)
    if (isFormattedText(f, fields) && typeof escaped[f.id] === "string" && !rich.has(f.id)) escaped[f.id] = escapeInline(escaped[f.id] as string);
  // Into the question's property (formatting as a text property holds it,
  // pictures as links to their files; the title as plain text) or into the
  // record's document, where the property stays empty.
  const documentParts: { name: string; html: string }[] = [];
  for (const [fieldId, { field, target, value }] of rich) {
    if (target === "document") {
      delete escaped[fieldId];
      const html = richAnswerHtml(value);
      if (html) documentParts.push({ name: field.name, html });
    } else {
      escaped[fieldId] = isFormattedText(field, fields) ? richAnswerInline(value, (ref) => `${appOrigin()}${ref}`) : richAnswerPlain(value);
    }
  }
  // Several questions into the document: each under its name.
  const documentHtml = documentParts.length
    ? cleanHtml(documentParts.map((p) => (documentParts.length > 1 ? `<h3>${escapedHtml(p.name)}</h3>${p.html}` : p.html)).join(""))
    : "";
  // Questions hidden or left empty get the property's default (#411); "Ersteller"
  // is the person who sends it (nobody for an anonymous answer).
  const stored = withDefaults(withoutHiddenRules(fields, publicHiddenFieldIds(fields)), escaped, { creator: form?.anonymous ? null : user?.id || null });
  await run(
    "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content) VALUES(?,?,?,?,?,?,?)",
    rid,
    pageId,
    JSON.stringify(stored),
    submissionPosition(),
    form?.anonymous ? null : user?.id || null,
    form?.anonymous ? null : user?.id || null,
    documentHtml,
  );
  if (documentHtml) await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rid, htmlState(documentHtml), documentHtml, id());
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
  // Survey answers without a title get a running one ("Antwort 12").
  const titleField = fields[0];
  let cells = stored;
  if (config.survey?.enabled && titleField?.type === "text" && !result.cells[titleField.id]) {
    const number = (await one<{ number: number }>("SELECT number FROM rows WHERE id=?", rid))?.number;
    if (number) {
      cells = { ...stored, [titleField.id]: `${ct("Antwort", "Response")} ${number}` };
      await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(cells), rid);
    }
  }
  // Replies to requesters (#1093): the address given in the form's
  // requester question counts as known – the person sent it themselves.
  const requester = await import("./requester-mail");
  const reply = await requester.replyConfig(pageId, fields);
  const given = reply ? requester.requesterAddresses(result.cells[reply.field.id]) : [];
  if (reply && given.length) {
    await requester.ensureThread(rid, pageId, reply.address.id);
    await requester.noteKnownRequesters(rid, pageId, reply.address.id, given, "form");
  }
  // A sent answer replaces the person's saved draft.
  if (user) await run("DELETE FROM form_drafts WHERE page_id=? AND user_id=?", pageId, user.id);
  await notifyTeam(page, config, rid);
  const confirmed =
    options.confirm !== false &&
    await confirmFormAnswer(pageId, user, plainAnswers(result.cells, rich), { sender: options.sender ?? user?.id ?? "", anonymous: !!form?.anonymous });
  // Automations: "a new record arrives through a form".
  await rowCreated(user, page, rid, true);
  const workspace = await one<{ workspace_id: string }>("SELECT workspace_id FROM pages WHERE id=?", pageId);
  if (workspace) {
    const payload = { pageId, rowId: rid, cells: stored, anonymous: !!form?.anonymous };
    await emitWebhook(workspace.workspace_id, "form.submitted", payload);
    await emitWebhook(workspace.workspace_id, "row.created", payload);
  }
  // `answers`: what the person gave, formatted answers as plain text – for
  // e-mails sent after this (the customer portal's confirmation).
  return { id: rid, cells, confirmed, answers: plainAnswers(result.cells, rich) };
}

type RichAnswer = { field: Field; target: "document" | "property"; value: string };
// The formatted answers of a submission, cleaned: the allowed marks and
// safe links, pictures only as files of this database that exist (the
// form route put in only this request's uploads; a member's in-app form
// uploaded them before).
async function richAnswers(pageId: string, fields: Field[], config: FormConfig, cells: Record<string, unknown>) {
  const out = new Map<string, RichAnswer>();
  for (const field of fields) {
    const target = richTarget(field, config);
    const value = cells[field.id];
    if (!target || typeof value !== "string") continue;
    const known = new Set<string>();
    for (const ref of richAnswerImages(value)) {
      const fid = FILE_REF.exec(ref)?.[1];
      if (fid && (await one("SELECT 1 FROM files WHERE id=? AND page_id=? AND deleted_at IS NULL", fid, pageId))) known.add(ref);
    }
    out.set(field.id, { field, target, value: cleanRichAnswer(value, (ref) => (known.has(ref) ? ref : null)) });
  }
  return out;
}
// The answers as text, for the confirmation e-mail.
export function plainAnswers(cells: Record<string, unknown>, rich: Map<string, RichAnswer>) {
  return Object.fromEntries(Object.entries(cells).map(([key, value]) => [key, rich.has(key) ? richAnswerPlain(value) : value]));
}

// Members chosen in the form settings hear about each new answer (kind
// "guest", like guest comments and records) – if they can see the record.
async function notifyTeam(page: Page, config: FormConfig, rowId: string) {
  if (!config.notifyMembers.length) return;
  const title = config.title || page.title;
  for (const uid of new Set(config.notifyMembers)) {
    const member = await one<Identity>(
      "SELECT u.* FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=? WHERE u.id=? AND u.disabled=0",
      page.workspace_id,
      uid,
    );
    if (!member) continue;
    const who = { ...member, groups: [], isAdmin: false } as Identity;
    if (!(await pageRole(who, page)) || (await hiddenRowIds(who, page)).has(rowId)) continue;
    await run(
      "INSERT INTO notifications(id,user_id,body,page_id,row_id,kind) VALUES(?,?,?,?,?,'guest')",
      id(),
      uid,
      `Neue Antwort über „${title.slice(0, 200)}“`,
      page.id,
      rowId,
    );
  }
}

const HOUR = 3_600_000;
// The confirmation e-mail: the form's text, the answers the person gave
// (only asked questions, no internal properties) and the customer portal's
// link. It goes to the first e-mail question answered – or, in forms that
// are not anonymous, to the signed-in person's address. Limited per
// recipient, per sender and per form, since the text partly comes from the
// person answering. Returns whether a mail was queued.
export async function confirmFormAnswer(
  pageId: string,
  user: Identity | null,
  cells: Record<string, unknown>,
  options: { sender?: string; anonymous?: boolean; ticketUrl?: string } = {},
) {
  const form = await formSettings(pageId);
  const config = form?.config;
  if (!config?.confirmation.enabled || !mailConfig()) return false;
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page) return false;
  const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]");
  // People and relations never appear; they are internal.
  const questions = orderedFormFields(fields, config, false);
  const typed = questions
    .filter((f) => f.type === "email")
    .map((f) => String(cells[f.id] ?? "").trim())
    .find((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
  const anonymous = options.anonymous ?? !!form?.anonymous;
  const to = typed || (!anonymous && user?.email ? user.email : "");
  if (!to) return false;
  if (!allow(`form-confirm:${pageId}`, 300, HOUR)) return false;
  if (options.sender && !allow(`form-confirm-from:${options.sender}`, 10, HOUR)) return false;
  if (!mailAllowed(to)) return false;
  const locale = contentLocale();
  const t = translate(locale);
  const title = config.title || page.title;
  const answer = answersByName(questions, cells);
  const fill = (text: string) => fillPlaceholders(text, answer);
  const answers = questions.flatMap((f) => {
    const value = cells[f.id];
    if (f.type === "files") {
      const count = Array.isArray(value) ? value.length : 0;
      return count ? [{ question: f.name, answer: count === 1 ? t("1 Datei", "1 file") : t(`${count} Dateien`, `${count} files`) }] : [];
    }
    const text = answerText(value);
    return text ? [{ question: f.name, answer: text.slice(0, 2000) }] : [];
  });
  const message = config.confirmation.message.trim()
    ? fill(config.confirmation.message)
    : t(`Danke, deine Antwort über „${title}“ ist angekommen.`, `Thank you, your answer through “${title}” has arrived.`);
  const lines = message.split(/\n\s*\n/).map((l) => l.trim()).filter(Boolean);
  if (options.ticketUrl)
    lines.push(
      t(
        "Unter dem Link unten siehst du jederzeit den Stand und kannst dem Team antworten. Behalte den Link für dich – wer ihn hat, kann die Anfrage sehen.",
        "At the link below you can see the status at any time and reply to the team. Keep the link to yourself – anyone who has it can see the request.",
      ),
    );
  return await queueFormConfirmationMail({
    to,
    locale,
    subject: (config.confirmation.subject.trim() ? fill(config.confirmation.subject) : t(`Deine Antwort: ${title}`, `Your answer: ${title}`)).replace(/\s+/g, " "),
    title: t("Deine Antwort ist angekommen", "Your answer has arrived"),
    lines,
    heading: t("Deine Antworten", "Your answers"),
    answers,
    action: options.ticketUrl ? { label: t("Anfrage ansehen", "View request"), url: options.ticketUrl } : undefined,
  });
}

// Save and continue later: a draft per signed-in person and form. Not for
// anonymous forms, which must not tie answers to an account.
const draftInput = z.object({
  cells: z.record(z.string().max(500), z.unknown()),
  page: z.number().int().min(0).max(300).default(0),
});
async function draftForm(token: string, user: Identity | null) {
  if (!user) throw new HttpError(401, "Bitte melde dich an, um einen Entwurf zu speichern.");
  const form = await getForm(token, user);
  if (form.anonymous) throw new HttpError(400, "Anonyme Formulare speichern keine Entwürfe.");
  return form;
}
export async function formDraft(token: string, user: Identity | null) {
  const form = await draftForm(token, user);
  const draft = await one<{ cells: string; page: number; updated_at: number }>(
    "SELECT cells,page,updated_at FROM form_drafts WHERE page_id=? AND user_id=?",
    form.page_id,
    user!.id,
  );
  return draft ? { cells: JSON.parse(draft.cells) as Record<string, unknown>, page: draft.page, updatedAt: draft.updated_at } : null;
}
export async function saveFormDraft(token: string, user: Identity | null, input: unknown) {
  const form = await draftForm(token, user);
  if (!allow(`form-draft:${user!.id}`, 60, 60_000)) throw new HttpError(429, "Zu viele Entwürfe in kurzer Zeit. Bitte später erneut versuchen.");
  const b = draftInput.parse(input);
  // Only answers to the form's questions; files are chosen again on sending.
  const asked = new Set(form.fields.filter((f) => f.type !== "files").map((f) => f.id));
  // Formatted answers keep their text, not their pictures (#1269): those
  // are added again before sending, like files.
  const rich = new Set(form.fields.filter((f) => richTarget(f, form.config)).map((f) => f.id));
  const cells = Object.fromEntries(
    Object.entries(b.cells)
      .filter(([key, value]) => asked.has(key) && value !== undefined)
      .map(([key, value]) => [key, rich.has(key) && typeof value === "string" ? cleanRichAnswer(value, () => null) : value]),
  );
  const json = JSON.stringify(cells);
  if (json.length > 100_000) throw new HttpError(413, "Entwurf zu groß.");
  const now = Date.now();
  await run(
    "INSERT INTO form_drafts(page_id,user_id,cells,page,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(page_id,user_id) DO UPDATE SET cells=excluded.cells,page=excluded.page,updated_at=excluded.updated_at",
    form.page_id,
    user!.id,
    json,
    b.page,
    now,
  );
  // Drafts nobody came back to for half a year go away.
  await run("DELETE FROM form_drafts WHERE updated_at<?", now - 180 * 24 * HOUR);
  return { updatedAt: now };
}
export async function deleteFormDraft(token: string, user: Identity | null) {
  const form = await draftForm(token, user);
  await run("DELETE FROM form_drafts WHERE page_id=? AND user_id=?", form.page_id, user!.id);
  return { ok: true };
}
