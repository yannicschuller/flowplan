import { readPair } from "@/modules/platform/read-pair";
import { storedObject } from "@/modules/shared/stored-object";
import { errorMessage } from "@/modules/platform/error-message";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { ZodError, z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { browseUnits, contactsSourceStatus, importContacts, listPeople, syncContactsNow, unsubscribeUnit } from "@/modules/contacts/contacts-ldap";
import { MAX_EXPORT_ROWS, contactCard, exportVCards, importVCards } from "@/modules/contacts/contacts-io";
import { cardDavProperties, createCardDavAccess, createCardDavProfileLink, hasCardDavAccess, redeemCardDavProfileLink, revokeCardDavAccess } from "@/modules/contacts/carddav";
import { contactDuplicates, mergeContacts } from "@/modules/contacts/contact-duplicates";
import { requireContactsPage } from "@/modules/contacts/contacts";
import { exportName } from "@/modules/shared/export-name";

// Contacts databases of the browser app (issue #64, modules/contacts/):
// GET  ?page=…&view=status                 LDAP source, CardDAV access
// GET  ?page=…&view=units&parent=DN        organizational units below a DN
// GET  ?page=…&view=people&unit=DN&q=…     people of a unit (search: below it)
// GET  ?page=…&row=…&view=card             the card of a mentioned contact
// GET  ?page=…&view=duplicates             likely duplicates (#1444)
// GET  ?profile=…                          iOS configuration profile (once)
// POST { action, pageId, … }               ldap.import, ldap.sync,
//      ldap.unsubscribe, vcard.import, vcard.export, carddav.create,
//      carddav.revoke, carddav.profile (both with `properties`, #1444),
//      contacts.merge { keep, merge, choose }
const headers = { "Cache-Control": "no-store" };
const uuid = z.uuid();

function failure(cause: unknown) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  return Response.json(
    { error: status === 500 ? "Aktion fehlgeschlagen." : cause instanceof ZodError || cause instanceof SyntaxError ? "Ungültige Anfrage." : errorMessage(cause) },
    { status, headers },
  );
}
async function sessionUser() {
  const user = await requireUser();
  // Directory and address book accesses belong to the browser app.
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  return user;
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const profile = params.get("profile");
    if (profile !== null) {
      const body = await redeemCardDavProfileLink(profile);
      if (!body)
        return new Response("Dieser Link ist abgelaufen oder wurde schon benutzt. / This link has expired or was already used.", {
          status: 410,
          headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
        });
      return new Response(body, {
        headers: { ...headers, "Content-Type": "application/x-apple-aspen-config; charset=utf-8", "Content-Disposition": 'attachment; filename="flowplan-contacts.mobileconfig"' },
      });
    }
    const user = await sessionUser();
    const pageId = uuid.parse(params.get("page"));
    switch (params.get("view")) {
      case "status": {
        const page = await requireContactsPage(user, pageId);
        const [source, carddav] = await readPair(() => contactsSourceStatus(page.id, user), () => hasCardDavAccess(user, page.id));
        return Response.json({ ...source, carddav, carddavProperties: await cardDavProperties(user, page.id) }, { headers });
      }
      case "units":
        return Response.json(await browseUnits(user, pageId, params.get("parent") || undefined), { headers });
      case "people":
        return Response.json(await listPeople(user, pageId, params.get("unit") || undefined, params.get("q") || ""), { headers });
      case "card":
        return Response.json({ card: await contactCard(user, pageId, uuid.parse(params.get("row"))) }, { headers });
      case "duplicates":
        return Response.json(await contactDuplicates(user, pageId), { headers });
      default:
        throw new HttpError(400, "Unbekannte Aktion.");
    }
  } catch (e) {
    return failure(e);
  }
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await sessionUser();
    const text = await readTextLimited(req, 6 * 1024 * 1024, "Die Datei ist zu groß (höchstens 5 MB).");
    const b = storedObject.parse(JSON.parse(text || "{}"));
    const pageId = uuid.parse(b.pageId);
    switch (b.action) {
      case "ldap.import":
        return Response.json({ result: await importContacts(user, pageId, b), status: await contactsSourceStatus(pageId) }, { headers });
      case "ldap.sync":
        return Response.json({ result: await syncContactsNow(user, pageId), status: await contactsSourceStatus(pageId) }, { headers });
      case "ldap.unsubscribe":
        return Response.json({ status: await unsubscribeUnit(user, pageId, z.string().max(1000).parse(b.unit)) }, { headers });
      case "vcard.import":
        return Response.json(await importVCards(user, pageId, z.string().parse(b.text), { createCompanies: b.createCompanies !== false }), { headers });
      case "vcard.export": {
        const rowIds = b.rowIds === undefined ? undefined : z.array(uuid).max(MAX_EXPORT_ROWS).parse(b.rowIds);
        const version = b.version === "4.0" ? "4.0" : "3.0";
        const file = await exportVCards(user, pageId, rowIds, version);
        const name = `${exportName(file.title || "Kontakte")}.vcf`;
        return new Response(file.text, {
          headers: {
            ...headers,
            "Content-Type": "text/vcard; charset=utf-8",
            "Content-Disposition": `attachment; filename="contacts.vcf"; filename*=UTF-8''${encodeURIComponent(name)}`,
            "X-Contacts": String(file.count),
          },
        });
      }
      case "carddav.create":
        return Response.json(await createCardDavAccess(user, pageId, b.properties), { headers });
      case "carddav.revoke":
        await revokeCardDavAccess(user, pageId);
        return Response.json({ ok: true }, { headers });
      case "carddav.profile":
        return Response.json(await createCardDavProfileLink(user, pageId, undefined, b.properties), { headers });
      case "contacts.merge": {
        const input = z
          .object({ keep: uuid, merge: z.array(uuid).min(1).max(50), choose: z.record(z.string().max(100), uuid).optional() })
          .parse({ keep: b.keep, merge: b.merge, choose: b.choose });
        return Response.json(await mergeContacts(user, pageId, input), { headers });
      }
      default:
        throw new HttpError(400, "Unbekannte Aktion.");
    }
  } catch (e) {
    return failure(e);
  }
}
