import { createHash } from "node:crypto";
import { claimFormReceipt } from "@/modules/platform/idempotency";
import { IDEMPOTENCY_HEADER, REPLAYED_HEADER } from "@/modules/platform/idempotency-key";
import { serverError } from "@/modules/platform/request-context";
import { requireBodySize, sanitizeFileName, stripLocation, uploadMime } from "@/modules/files/upload-safety";
import { z } from "zod";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { activeUserFromRequest, checkOrigin, hash, refuseReadToken } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { confirmFormAnswer, deleteFormDraft, formDraft, getForm, saveFormDraft, saveFormSubmission } from "@/modules/forms/forms";
import {
  FORM_ANSWERS_PER_HOUR,
  protectedForm,
  FORM_FILE_BYTES,
  FORM_FILES_PER_QUESTION,
  FORM_TOTAL_BYTES,
} from "@/modules/database-model/form-settings";
import { one, run, id, transaction, onTransactionRollback } from "@/modules/platform/db";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { takeAnonymousBudget } from "@/modules/platform/anonymous-budget";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import { clientAddress } from "@/modules/platform/client-address";
import { accountKey, ipKey } from "@/modules/auth/security-events";
import { contentLocale, withRequestLocale } from "@/modules/platform/content-locale";
import { createTicket, mailTicketLink } from "@/modules/forms/service-desk";
import { surveyClosed } from "@/modules/database-model/survey";
import { readFormData, readTextLimited } from "@/modules/platform/request-body";
import { mapAsync } from "@/modules/shared/each-async";
import { cleanRichAnswer, FORM_IMAGES_PER_QUESTION, isFormImageMime, richAnswerImages, richTarget } from "@/modules/database-model/form-rich-text";
import { publishUpload } from "@/modules/platform/storage";
import { isCellText } from "@/modules/database-model/empty-value";
import {
  BlockedAnswer,
  checkAnonymousAnswer,
  honeypotFilled,
  FORM_BUSY,
  recordBlocked,
  takeAnonymousAnswer,
  type AnswerGuard,
} from "@/modules/forms/form-protection";

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  // The form whose refusals are counted (anonymous public forms only).
  let blockedFor = "";
  try {
    await checkOrigin(req);
    const { token } = await params;
    const user = await activeUserFromRequest(req);
    refuseReadToken(user);
    const form = await getForm(token, user);
    // Anonymous public forms: proof-of-work, honeypot, minimum time and
    // limits per sender and hour (#847, modules/forms/form-protection.ts).
    const guarded = protectedForm(form);
    blockedFor = guarded ? token : "";
    const perHour = guarded ? form.config.answerLimits.perHour : FORM_ANSWERS_PER_HOUR;
    const fileFields = form.fields.filter((f) => f.type === "files");
    // Long text questions with formatting and pictures (#1269): their
    // pictures come as `image:<question>` parts and count like files.
    const richFields = form.fields.filter((f) => richTarget(f, form.config));
    let raw: string;
    let total = 0;
    const uploads = new Map<string, File[]>();
    const pictureUploads = new Map<string, File[]>();
    if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      requireBodySize(req, FORM_TOTAL_BYTES + 200_000, "Antwort zu groß.");
      const data = await readFormData(req);
      raw = String(data.get("payload") || "");
      for (const field of fileFields) {
        const files = data
          .getAll(`file:${field.id}`)
          .filter((f): f is File => f instanceof File);
        if (files.length > FORM_FILES_PER_QUESTION)
          throw new HttpError(
            400,
            `${field.name}: maximal ${FORM_FILES_PER_QUESTION} Dateien.`,
          );
        for (const file of files) {
          if (file.size > FORM_FILE_BYTES)
            throw new HttpError(413, `${file.name}: maximal 10 MB pro Datei.`);
          total += file.size;
        }
        if (files.length) uploads.set(field.id, files);
      }
      for (const field of richFields) {
        const files = data.getAll(`image:${field.id}`).filter((f): f is File => f instanceof File);
        if (files.length > FORM_IMAGES_PER_QUESTION) throw new HttpError(400, `${field.name}: maximal ${FORM_IMAGES_PER_QUESTION} Bilder.`);
        for (const file of files) {
          if (file.size > FORM_FILE_BYTES) throw new HttpError(413, `${file.name}: maximal 10 MB pro Datei.`);
          total += file.size;
        }
        if (files.length) pictureUploads.set(field.id, files);
      }
      if (total > FORM_TOTAL_BYTES)
        throw new HttpError(413, "Maximal 25 MB Dateien je Antwort.");
    } else raw = await readTextLimited(req, 400_000, "Antwort zu groß.");
    if (raw.length > 100_000) throw new HttpError(413, "Antwort zu groß.");
    const input = z
      .object({ cells: z.record(z.string(), z.unknown()), proof: z.unknown().optional(), honeypot: z.unknown().optional() })
      .parse(JSON.parse(raw));
    // File answers only come from uploads of this request.
    const cells = { ...input.cells };
    for (const field of fileFields) delete cells[field.id];
    // A formatted answer's pictures only from this request's uploads
    // (`upload:<n>`); every other picture reference is dropped.
    for (const field of richFields) {
      const value = cells[field.id];
      if (!isCellText(value)) continue;
      const count = pictureUploads.get(field.id)?.length || 0;
      cells[field.id] = cleanRichAnswer(value, (ref) => {
        const n = /^upload:(\d{1,2})$/.exec(ref);
        return n && Number(n[1]) < count ? ref : null;
      });
    }
    const buffers = new Map<string, { file: File; data: Buffer }[]>();
    for (const [fieldId, files] of uploads)
      buffers.set(
        fieldId,
        await Promise.all(
          files.map(async (file) => ({
            file,
            data: Buffer.from(await file.arrayBuffer()),
          })),
        ),
      );
    // Pictures: only PNG, JPEG, GIF or WebP by their content (no SVG).
    const pictures = new Map<string, { file: File; data: Buffer; mime: string }[]>();
    for (const [fieldId, files] of pictureUploads)
      pictures.set(
        fieldId,
        await Promise.all(
          files.map(async (file) => {
            const data = Buffer.from(await file.arrayBuffer());
            const mime = uploadMime(file.type, file.name, data);
            if (!isFormImageMime(mime)) throw new HttpError(400, `${file.name}: nur PNG, JPEG, GIF oder WebP.`);
            return { file, data, mime };
          }),
        ),
      );
    // Visitors are told apart by their address. Without one (no proxy
    // header) they all look alike, so the per-person checks below are
    // skipped rather than counted against everyone; the per-form caps and
    // the daily upload budget still hold.
    const address = user ? "" : clientAddress(req.headers);
    const known = !!user || !!address;
    // Who answered, for "one answer per person" and the hourly limit below:
    // a keyed hash bound to the form (#848) – never the address or the
    // account id. Answers stored before #848 carry a plain hash; it is
    // computed here only to compare, never stored again.
    const fingerprint = user
      ? await accountKey(`form-answer:${token}`, user.id)
      : address
        ? await ipKey(`form-answer:${token}`, address)
        : "";
    const legacyFingerprint = known ? hash(`${token}|${user?.id || address}`) : "";
    // An address that is no address (a broken proxy header) counts as unknown.
    const counted = known && !!fingerprint;
    // A retry may carry a refreshed proof and a new multipart boundary.
    // Match the answers and original attachments, independent of transport.
    const key = req.headers.get(IDEMPOTENCY_HEADER);
    const digest = key === null ? null : hash(JSON.stringify([
      cells,
      [...buffers].map(([field, files]) => [field, files.map(({ file, data }) =>
        [file.name, file.type, createHash("sha256").update(data).digest("hex")])]),
    ]));
    let replayed = false;
    const ticket = await transaction(async () => {
      // Recheck access above, but do not consume proof, quota or rate
      // limits again. Dropped honeypot submissions never get a receipt.
      if (key !== null && digest && !(guarded && honeypotFilled(input.honeypot))) {
        replayed = !(await claimFormReceipt(token, form.anonymous ? null : user!.id, key, digest));
        if (replayed) return;
      }
      let guard: AnswerGuard | null = null;
      if (guarded) {
        guard = await checkAnonymousAnswer({
          token,
          proof: input.proof,
          honeypot: input.honeypot,
          address: clientAddress(req.headers),
          perSender: form.config.answerLimits.perSender,
        });
        // The honeypot was filled: dropped, answered like a stored answer.
        if (!guard) return;
      }
      if (total) await enforceQuota(form.workspace_id, total);
      // Surveys: closing date, response limit, one answer per person.
      const survey = form.config.survey?.enabled ? form.config.survey : null;
      if (survey) {
        const total = (await one<{ n: number }>("SELECT count(*) n FROM form_submissions WHERE form_token=?", token))?.n || 0;
        const closed = surveyClosed(survey, total);
        if (closed) throw new HttpError(410, closed === "full" ? "Diese Umfrage hat genug Antworten." : "Diese Umfrage ist geschlossen.");
        if (survey.onePerPerson && counted && await one("SELECT 1 FROM form_submissions WHERE form_token=? AND fingerprint IN (?,?)", token, fingerprint, legacyFingerprint))
          throw new HttpError(409, "Du hast an dieser Umfrage schon teilgenommen.");
      }
      const count = counted
        ? (await one<{ n: number }>(
            "SELECT count(*) n FROM form_submissions WHERE form_token=? AND fingerprint=? AND created_at>?",
            token,
            fingerprint,
            Date.now() - 3600000,
          ))?.n || 0
        : 0;
      if (count >= 30)
        throw new HttpError(
          429,
          "Zu viele Antworten. Bitte später erneut versuchen.",
        );
      // The form as a whole: a cap no crowd of real people reaches, which
      // stops scripts that rotate addresses.
      const perForm =
        (await one<{ n: number }>("SELECT count(*) n FROM form_submissions WHERE form_token=? AND created_at>?", token, Date.now() - 3600000))?.n || 0;
      if (perForm >= perHour) throw guarded ? new BlockedAnswer("rate", 429, FORM_BUSY) : new HttpError(429, FORM_BUSY);
      // The challenge is used up and the sender counted with the answer.
      if (guard) await takeAnonymousAnswer(token, guard);
      // Every file counts against a bound: the submitter's personal storage
      // limit when they are signed in; the form's daily budget for visitors
      // without an account, and for anonymous forms, whose files belong to
      // nobody (so no personal limit counts them later).
      let bytes = 0;
      for (const files of buffers.values()) for (const { data } of files) bytes += data.length;
      for (const files of pictures.values()) for (const { data } of files) bytes += data.length;
      if (bytes && user) await enforceUserStorage(user, bytes);
      if (bytes && (!user || form.anonymous)) await takeAnonymousBudget(`form:${token}`, bytes);
      const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
      if (buffers.size || pictures.size) mkdirSync(dir, { recursive: true });
      const store = async (file: File, raw: Buffer, mime: string) => {
        const fid = id(),
          path = resolve(dir, fid);
        // Photos lose their location.
        const data = stripLocation(raw, mime);
        writeFileSync(path, data);
        onTransactionRollback(() => unlinkSync(path));
        await publishUpload(fid);
        await run(
          "INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)",
          fid,
          form.page_id,
          sanitizeFileName(file.name, "Datei"),
          mime,
          data.length,
          form.anonymous ? null : user?.id || null,
        );
        return `/api/files/${fid}`;
      };
      for (const [fieldId, files] of buffers)
        // The type must match the content.
        cells[fieldId] = await mapAsync(files, async ({ file, data }) => await store(file, data, uploadMime(file.type, file.name, data)));
      // Pictures become files of the database; only those the answer shows.
      for (const [fieldId, files] of pictures) {
        const value = cells[fieldId];
        if (!isCellText(value)) continue;
        const stored = new Map<string, string>();
        for (const ref of new Set(richAnswerImages(value))) {
          const picture = files[Number(ref.slice("upload:".length))];
          if (picture) stored.set(ref, await store(picture.file, picture.data, picture.mime));
        }
        cells[fieldId] = cleanRichAnswer(value, (ref) => stored.get(ref) ?? null);
      }
      const sender = user?.id || address;
      const confirm = form.config.confirmation.enabled;
      const saved = await saveFormSubmission(form.page_id, user, cells, false, { confirm: !form.config.portal, sender });
      // Customer portal: a private link to follow the request. With a
      // confirmation e-mail the link goes out in that mail instead.
      let receipt;
      if (form.config.portal) {
        const created = await createTicket({ pageId: form.page_id, rowId: saved.id, title: form.title, fields: form.fields, cells: saved.cells, mail: !confirm });
        let mailed = created.mailed;
        if (confirm) {
          mailed = await confirmFormAnswer(form.page_id, user, saved.answers, { sender, anonymous: !!form.anonymous, ticketUrl: created.url });
          if (!mailed && created.email) mailed = await mailTicketLink({ token: created.token, email: created.email, title: form.title, locale: contentLocale() });
        }
        receipt = { token: created.token, mailed };
      }
      await run(
        "INSERT INTO form_submissions VALUES(?,?,?,?)",
        id(),
        token,
        fingerprint,
        Date.now(),
      );
      return receipt;
    });
    if (replayed) return Response.json({ ok: true }, { headers: { [REPLAYED_HEADER]: "true" } });
    return Response.json(ticket ? { ok: true, ticket: ticket.token, mailed: ticket.mailed } : { ok: true });
  } catch (e) {
    // Counted after the transaction rolled back, so the count stays.
    if (e instanceof BlockedAnswer && blockedFor) await Promise.allSettled([recordBlocked(blockedFor, e.reason)]);
    return Response.json(
      {
        error:
          e instanceof HttpError
            ? e.message
            : e instanceof z.ZodError || e instanceof SyntaxError
              ? "Bitte Eingaben prüfen."
              : "Antwort konnte nicht gespeichert werden.",
      },
      {
        status:
          e instanceof HttpError
            ? e.status
            : e instanceof z.ZodError || e instanceof SyntaxError
              ? 400
              : serverError(e),
      },
    );
  }
}
export const POST = withRequestLocale(handlePOST);

// Save and continue later (signed-in people, forms that are not
// anonymous): GET reads the draft, PUT stores it, DELETE discards it.
function draftHandler(kind: "get" | "put" | "delete") {
  return async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
    try {
      if (kind !== "get") await checkOrigin(req);
      const { token } = await params;
      const user = await activeUserFromRequest(req);
      if (kind !== "get") refuseReadToken(user);
      if (kind === "get") return Response.json({ draft: await formDraft(token, user) });
      if (kind === "delete") return Response.json(await deleteFormDraft(token, user));
      requireBodySize(req, 110_000, "Entwurf zu groß.");
      const raw = await readTextLimited(req, 110_000, "Entwurf zu groß.");
      if (raw.length > 110_000) throw new HttpError(413, "Entwurf zu groß.");
      return Response.json(await saveFormDraft(token, user, JSON.parse(raw)));
    } catch (e) {
      const known = e instanceof HttpError,
        input = e instanceof z.ZodError || e instanceof SyntaxError;
      return Response.json(
        { error: known ? e.message : input ? "Bitte Eingaben prüfen." : "Entwurf konnte nicht gespeichert werden." },
        { status: known ? e.status : input ? 400 : serverError(e) },
      );
    }
  };
}
export const GET = withRequestLocale(draftHandler("get"));
export const PUT = withRequestLocale(draftHandler("put"));
export const DELETE = withRequestLocale(draftHandler("delete"));
