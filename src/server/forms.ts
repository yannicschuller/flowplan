import { readPair } from "@/modules/platform/read-pair"
import { requestLocale } from "@/modules/auth/i18n-server"
import { translatorFor } from "@/modules/i18n/i18n-labels"
import { localizedMessage } from "@/modules/i18n/i18n-errors"
import { moduleOff } from "@/modules/feature-modules/instance-modules"
import { activeUser } from "@/modules/auth/auth"
import { HttpError } from "@/modules/platform/http-error"
import { getForm } from "@/modules/forms/forms"
import { formPrefill } from "@/modules/app-shell/feedback"
import { surveyClosed } from "@/modules/database-model/survey"
import { one } from "@/modules/platform/db"
import { workspaceLook } from "@/modules/appearance/workspace-fonts"
import { appOrigin, publicPagesOrigin } from "@/modules/publishing/public-pages"
import { servedOnPublicHost } from "@/modules/publishing/public-pages-server"
import { legalLinks } from "@/modules/platform/legal-links"
import { reportsEnabled, reportHref } from "@/modules/publishing/content-reports"
import { notFound, redirect } from "@tanstack/react-router"
import { getRequest } from "@tanstack/react-start/server"
export async function loadForm(token: string) {
  const locale = await requestLocale()
  const t = translatorFor(locale)
  const search = new URL(getRequest().url).searchParams
  const query = Object.fromEntries([...search.keys()].map((key) => [key, search.getAll(key).length > 1 ? search.getAll(key) : search.get(key)!]))
  // With an address for public pages (PUBLIC_PAGES_URL, #819): public forms
  // there, members-only forms on the app's address, which has the session.
  // Temporary redirects: a form can switch between the two.
  const publicPages = publicPagesOrigin()
  if (publicPages) {
    const stored = await one<{ internal: number }>("SELECT internal FROM forms WHERE token=?", token)
    const onPublic = await servedOnPublicHost()
    if (stored && stored.internal && onPublic) throw redirect({ href: `${appOrigin()}/forms/${encodeURIComponent(token)}`, statusCode: 307 })
    if (stored && !stored.internal && !onPublic) throw redirect({ href: `${publicPages}/forms/${encodeURIComponent(token)}`, statusCode: 307 })
  }
  if (await moduleOff("forms"))
    return {
      error: t(
        "Dieses Formular ist nicht verfügbar: Formulare sind auf dieser Instanz ausgeschaltet.",
        "This form is not available: forms are switched off on this instance.",
      ),
    }
  try {
    const form = await getForm(token, await activeUser())
    const survey = form.config.survey?.enabled ? form.config.survey : null
    const state = survey
      ? surveyClosed(survey, (await one<{ n: number }>("SELECT count(*) n FROM form_submissions WHERE form_token=?", token))?.n || 0)
      : null
    const [look, canReport] = await readPair(
      () => workspaceLook(form.workspace_id),
      async () => !form.internal && reportsEnabled(),
    )

    return {
      look,
      footer: {
        links: legalLinks(),
        locale,
        report: canReport ? reportHref({ form: token }, false) : undefined,
        userContent: !form.internal,
      },
      props: {
        closed:
          state === "full"
            ? t("Diese Umfrage hat genug Antworten – danke für dein Interesse.", "This survey has enough answers – thank you for your interest.")
            : state
              ? t("Diese Umfrage ist geschlossen.", "This survey is closed.")
              : "",
        token,
        config: form.config,
        title: form.title,
        fields: form.fields,
        anonymous: !!form.anonymous,
        internal: !!form.internal,
        members: form.members,
        related: form.related,
        prefill: formPrefill(form.fields, query, { bug: t("Fehler", "Bug"), idea: t("Idee", "Idea") }),
      },
    }
  } catch (e) {
    // An unknown or closed form: the same 404 page as an unknown share link (#1581).
    if (e instanceof HttpError && e.status === 404) throw notFound()
    return {
      error:
        e instanceof HttpError ? localizedMessage(e.message, locale) : t("Formular konnte nicht geladen werden. Lade die Seite neu.", "The form could not be loaded. Reload the page."),
      login: e instanceof HttpError && e.status === 401,
    }
  }
}
