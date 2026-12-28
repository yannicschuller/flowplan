import { withoutPickerFilters } from "@/modules/database-model/relation-default-filter";
import { escapeInline, isFormattedText } from "@/modules/shared/inline-markdown";
import { isCellText } from "@/modules/database-model/empty-value";
import { cleanRichAnswer, FILE_REF, richAnswerEmpty, richAnswerHtml, richAnswerImages, richAnswerInline, richAnswerPlain, richTarget } from "@/modules/database-model/form-rich-text";
import { appOrigin } from "@/modules/instance/public-origin";
import { personIds } from "@/modules/database-model/person-values";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { z } from "zod";
import { hiddenRowIds, visibleRows } from "@/modules/record-access/row-access";
import { HIDDEN_FIELD_MESSAGE, fieldWriteMessage, publicWritable } from "@/modules/record-access/field-access";
import { and, asc, eq, getTableColumns, isNull, lt, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { one, id, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { formDraftsTable } from "@/modules/platform/db-schema/form-drafts";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { inPinJournal, journalLocked } from "@/modules/page-locks/page-locks";
import { cellText } from "@/modules/shared/cell-text";
import {
  EMPTY_FORM_ANSWER,
  emptyFormAnswer,
  formConfigSchema,
  orderedFormFields,
  suggestionList,
  validateFormValues,
  withRequiredProperties,
  type FormConfig,
} from "@/modules/database-model/form-settings";
import { answerText, answersByName, fillPlaceholders } from "@/modules/database-model/form-logic";
import type { Identity, Field, Page, Row } from "@/modules/shared/types";
import { emitWebhook } from "@/modules/notifications/webhooks";
import { rowCreated } from "@/modules/workflows/automations";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { translate } from "@/modules/i18n/i18n";
import { mailConfig, queueFormConfirmationMail } from "@/modules/notifications/mail";
import { allow, mailAllowed } from "@/modules/platform/action-limits";
import { withDefaults } from "@/modules/database-model/field-defaults";
import { cleanHtml, escaped as escapedHtml, htmlState } from "@/modules/document-model/document-server";
import { formSettings, type FormSettings } from "./form-settings-read";

export { formSettings, type FormSettings } from "./form-settings-read";
export async function getForm(token: string, user: Identity | null) {
  // Forms switched off for the instance (#386): every form is closed – the
  // public page, its answers, drafts, suggestions and fonts.
  await requireModule("forms");
  const [stored] = await orm
    .select({ ...getTableColumns(formsTable), title: pagesTable.title, workspace_id: pagesTable.workspace_id })
    .from(formsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, formsTable.page_id))
    .where(and(eq(formsTable.token, token), eq(formsTable.enabled, 1), isNull(pagesTable.deleted_at)))
    .limit(1);
  const f: Pick<Page, "title" | "workspace_id"> & Pick<FormSettings, "internal" | "anonymous"> & {
    page_id: string;
    config: string;
  } = stored && {
    ...stored,
    workspace_id: stored.workspace_id!,
    internal: stored.internal!,
    anonymous: stored.anonymous!,
  };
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
  const fields = await requireDatabaseFields(f.page_id),
    config = formConfigSchema.parse(JSON.parse(f.config));
  const internal = !!f.internal && !!user;
  const guest = internal && await isGuest(user!, f.workspace_id);
  // Properties with a read or write rule are never asked in a form
  // (modules/record-access/field-access.ts).
  const questions = orderedFormFields(fields, config, internal).filter((q) =>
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
    fields: withoutPickerFilters(questions),
    // Choices for people and relations, only for signed-in members; guests
    // see nobody of the workspace but themselves.
    members: internal
      ? (await orm
          .select({ id: usersTable.id, name: usersTable.name })
          .from(usersTable)
          .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
          .where(and(eq(membersTable.workspace_id, f.workspace_id), eq(usersTable.disabled, 0)))
          .orderBy(asc(usersTable.name))).filter((m) => !guest || m.id === user!.id)
      : [],
    related: internal ? (await relationChoices(user!, questions)) : {},
  };
}
async function exists(table: PgTable, where: SQL | undefined) {
  return (await orm.select({ one: sql`1` }).from(table).where(where).limit(1)).length > 0;
}
// The properties of a page's database, or undefined without a database.
export async function databaseFields(pageId: string): Promise<Field[] | undefined> {
  const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  return db && JSON.parse(db.fields);
}
// A form whose database is gone is a server error (500), not a bad answer.
async function requireDatabaseFields(pageId: string) {
  const fields = await databaseFields(pageId);
  if (!fields) throw new Error(`The database of form page ${pageId} is missing.`);
  return fields;
}
async function relationChoices(user: Identity, fields: Field[]) {
  const related: Record<string, { id: string; cells: { title: string } }[]> =
    {};
  for (const f of fields) {
    if (f.type !== "relation" || !f.relationPage || related[f.relationPage])
      continue;
    // Raw: the whole row, read as a Page for pageRole().
    const target = await one<Page>(
      "SELECT * FROM pages WHERE id=? AND deleted_at IS NULL",
      f.relationPage,
    );
    if (!target || !(await pageRole(user, target)) || await journalLocked(user, target)) continue;
    const title = (await databaseFields(target.id))?.[0]?.id || "title";
    related[target.id] = (await visibleRows(
      user,
      target,
      await orm
        .select({ id: rowsTable.id, cells: rowsTable.cells, access: rowsTable.access, created_by: rowsTable.created_by })
        .from(rowsTable)
        .where(eq(rowsTable.page_id, target.id))
        .orderBy(asc(rowsTable.position))
        .limit(1000),
    )).map((r) => ({
      id: r.id,
      cells: { title: cellText(JSON.parse(r.cells)[title]) },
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
  values: Row["cells"],
  memberSubmission = false,
  options: { confirm?: boolean; sender?: string } = {},
) {
  const form = await formSettings(pageId),
    config = form?.config || formConfigSchema.parse({});
  const internal = memberSubmission || (!!form?.internal && !!user);
  const fields = await requireDatabaseFields(pageId);
  for (const key of Object.keys(values)) {
    const f = fields.find((f) => f.id === key);
    if (f && !publicWritable(f, fields))
      throw new HttpError(403, f.access?.read && f.access.read !== "all" ? HIDDEN_FIELD_MESSAGE : fieldWriteMessage(f));
  }
  // A property that got a read or write rule is no longer asked, so it is
  // no longer required either.
  // Required properties of the database (#443) are required questions too.
  const asked = withRequiredProperties(fields, config);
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
  // Raw: the whole row, read as a Page.
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  for (const f of fields) {
    const value = result.cells[f.id];
    if (value === undefined || value === null || value === "") continue;
    if (f.type === "person")
      for (const uid of personIds(value))
        if (!(await exists(membersTable, and(eq(membersTable.workspace_id, page.workspace_id), eq(membersTable.user_id, uid)))))
          throw new HttpError(400, `${f.name}: Mitglied nicht gefunden.`);
    if (f.type === "relation" && Array.isArray(value) && value.length) {
      if (!f.relationPage || !user)
        throw new HttpError(400, `${f.name}: Verknüpfung nicht möglich.`);
      await requirePage(user, f.relationPage);
      for (const rid of value)
        if (
          !(await exists(rowsTable, and(eq(rowsTable.id, rid), eq(rowsTable.page_id, f.relationPage))))
        )
          throw new HttpError(400, `${f.name}: Eintrag nicht gefunden.`);
    }
    // Attached files must belong to this database.
    if (f.type === "files" && Array.isArray(value))
      for (const url of value)
        if (
          !(await exists(filesTable, and(eq(filesTable.id, String(url).split("/").pop() || ""), eq(filesTable.page_id, pageId))))
        )
          throw new HttpError(400, `${f.name}: Datei nicht gefunden.`);
  }
  const rid = id();
  // Formatted answers (#1269, modules/database-model/form-rich-text.ts), cleaned once more:
  // pictures only as files of this database.
  const rich = await richAnswers(pageId, fields, config, result.cells);
  // A required answer that only held what cleaning removed is no answer.
  for (const { field, value } of rich.values())
    if (asked.requiredFields.includes(field.id) && richAnswerEmpty(value)) throw new HttpError(400, `${field.name}: Bitte ausfüllen.`);
  // Answers are plain text: formatted text properties (#126) store them
  // escaped, so "*" or "_" stay as typed.
  const escaped = { ...result.cells };
  for (const f of fields) {
    if (!isFormattedText(f, fields) || rich.has(f.id)) continue;
    const value = escaped[f.id];
    if (isCellText(value)) escaped[f.id] = escapeInline(value);
  }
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
  const stored = withDefaults(fields, escaped, { creator: form?.anonymous ? null : user?.id || null });
  await orm.insert(rowsTable).values({
    id: rid,
    page_id: pageId,
    cells: JSON.stringify(stored),
    position: submissionPosition(),
    created_by: form?.anonymous ? null : user?.id || null,
    updated_by: form?.anonymous ? null : user?.id || null,
    content: documentHtml,
  });
  if (documentHtml) await orm.insert(rowDocumentsTable).values({ row_id: rid, state: htmlState(documentHtml), html: documentHtml, generation: id() });
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, pageId));
  // Survey answers without a title get a running one ("Antwort 12").
  const titleField = fields[0];
  let cells = stored;
  if (config.survey?.enabled && titleField?.type === "text" && !result.cells[titleField.id]) {
    const number = (await orm.select({ number: rowsTable.number }).from(rowsTable).where(eq(rowsTable.id, rid)).limit(1))[0]?.number;
    if (number) {
      cells = { ...stored, [titleField.id]: `${ct("Antwort", "Response")} ${number}` };
      await orm.update(rowsTable).set({ cells: JSON.stringify(cells) }).where(eq(rowsTable.id, rid));
    }
  }
  // Replies to requesters (#1093): the address given in the form's
  // requester question counts as known – the person sent it themselves.
  const requester = await import("@/modules/databases/requester-records");
  const reply = await requester.replyConfig(pageId, fields);
  const given = reply ? requester.requesterAddresses(result.cells[reply.field.id]) : [];
  if (reply && given.length) {
    await requester.ensureThread(rid, pageId, reply.address.id);
    await requester.noteKnownRequesters(rid, pageId, reply.address.id, given, "form");
  }
  // A sent answer replaces the person's saved draft.
  if (user) await orm.delete(formDraftsTable).where(and(eq(formDraftsTable.page_id, pageId), eq(formDraftsTable.user_id, user.id)));
  await notifyTeam(page, config, rid);
  const confirmed =
    options.confirm !== false &&
    await confirmFormAnswer(pageId, user, plainAnswers(result.cells, rich), { sender: options.sender ?? user?.id ?? "", anonymous: !!form?.anonymous });
  // Automations: "a new record arrives through a form".
  await rowCreated(user, page, rid, true);
  const [workspace] = await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1);
  if (workspace) {
    const payload = { pageId, rowId: rid, cells: stored, anonymous: !!form?.anonymous };
    const workspaceId = workspace.workspace_id!;
    await emitWebhook(workspaceId, "form.submitted", payload);
    await emitWebhook(workspaceId, "row.created", payload);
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
async function richAnswers(pageId: string, fields: Field[], config: FormConfig, cells: Row["cells"]) {
  const out = new Map<string, RichAnswer>();
  for (const field of fields) {
    const target = richTarget(field, config);
    const value = cells[field.id];
    if (!target || !isCellText(value)) continue;
    const known = new Set<string>();
    for (const ref of richAnswerImages(value)) {
      const fid = FILE_REF.exec(ref)?.[1];
      if (fid && (await exists(filesTable, and(eq(filesTable.id, fid), eq(filesTable.page_id, pageId), isNull(filesTable.deleted_at))))) known.add(ref);
    }
    out.set(field.id, { field, target, value: cleanRichAnswer(value, (ref) => (known.has(ref) ? ref : null)) });
  }
  return out;
}
// The answers as text, for the confirmation e-mail.
export function plainAnswers(cells: Row["cells"], rich: ReadonlyMap<string, RichAnswer>): Row["cells"] {
  return Object.fromEntries(Object.entries(cells).map(([key, value]) => [key, rich.has(key) ? richAnswerPlain(value) : value]));
}

// Members chosen in the form settings hear about each new answer (kind
// "guest", like guest comments and records) – if they can see the record.
async function notifyTeam(page: Page, config: FormConfig, rowId: string) {
  if (!config.notifyMembers.length) return;
  const title = config.title || page.title;
  const members: Identity[] = [];
  for (const uid of new Set(config.notifyMembers)) {
    // Raw: the whole user row, read as an Identity.
    const member = await one<Identity>(
      "SELECT u.* FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=? WHERE u.id=? AND u.disabled=0",
      page.workspace_id,
      uid,
    );
    if (member) members.push(member);
  }
  await notifyRecordReaders(page, rowId, members, `Neue Antwort über „${title.slice(0, 200)}“`);
}

// A notification of kind "guest" about the record for each of these people
// who may see it.
export async function notifyRecordReaders(page: Page, rowId: string, people: Identity[], body: string) {
  for (const person of people) {
    const who: Identity = { ...person, groups: [], isAdmin: false };
    if (!(await pageRole(who, page)) || (await hiddenRowIds(who, page)).has(rowId)) continue;
    await orm.insert(notificationsTable).values({ id: id(), user_id: person.id, body, page_id: page.id, row_id: rowId, kind: "guest" });
  }
}

// "1 file" or "<n> files" in the language of `t`; empty for none.
export function fileCountText(t: ReturnType<typeof translate>, count: number) {
  return count === 1 ? t("1 Datei", "1 file") : count ? t(`${count} Dateien`, `${count} files`) : "";
}

// The first e-mail question answered with an address that has a domain with
// a dot: where the confirmation and the customer portal link go.
export function answeredEmail(fields: Field[], cells: Row["cells"]): string | undefined {
  return fields
    .filter((f) => f.type === "email")
    .map((f) => String(cells[f.id] ?? "").trim())
    .find((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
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
  cells: Row["cells"],
  options: { sender?: string; anonymous?: boolean; ticketUrl?: string } = {},
) {
  const form = await formSettings(pageId);
  const config = form?.config;
  if (!config?.confirmation.enabled || !mailConfig()) return false;
  // Raw: the whole row, read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page) return false;
  const fields = (await databaseFields(pageId)) ?? [];
  // People and relations never appear; they are internal.
  const questions = orderedFormFields(fields, config, false);
  const typed = answeredEmail(questions, cells);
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
      const files = fileCountText(t, Array.isArray(value) ? value.length : 0);
      return files ? [{ question: f.name, answer: files }] : [];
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
  const [draft] = await orm
    .select({ cells: formDraftsTable.cells, page: formDraftsTable.page, updated_at: formDraftsTable.updated_at })
    .from(formDraftsTable)
    .where(and(eq(formDraftsTable.page_id, form.page_id), eq(formDraftsTable.user_id, user!.id)))
    .limit(1);
  if (!draft) return null;
  const cells: Row["cells"] = JSON.parse(draft.cells);
  return { cells, page: draft.page, updatedAt: draft.updated_at };
}
export async function saveFormDraft(token: string, user: Identity | null, input: Parameters<typeof draftInput.parse>[0]) {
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
      .map(([key, value]) => [key, rich.has(key) && isCellText(value) ? cleanRichAnswer(value, () => null) : value]),
  );
  const json = JSON.stringify(cells);
  if (json.length > 100_000) throw new HttpError(413, "Entwurf zu groß.");
  const now = Date.now();
  await orm
    .insert(formDraftsTable)
    .values({ page_id: form.page_id, user_id: user!.id, cells: json, page: b.page, updated_at: now })
    .onConflictDoUpdate({
      target: [formDraftsTable.page_id, formDraftsTable.user_id],
      set: { cells: sql`excluded.cells`, page: sql`excluded.page`, updated_at: sql`excluded.updated_at` },
    });
  // Drafts nobody came back to for half a year go away.
  await orm.delete(formDraftsTable).where(lt(formDraftsTable.updated_at, now - 180 * 24 * HOUR));
  return { updatedAt: now };
}
export async function deleteFormDraft(token: string, user: Identity | null) {
  const form = await draftForm(token, user);
  await orm.delete(formDraftsTable).where(and(eq(formDraftsTable.page_id, form.page_id), eq(formDraftsTable.user_id, user!.id)));
  return { ok: true };
}
