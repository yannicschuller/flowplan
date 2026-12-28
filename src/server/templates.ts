import { readPair } from "@/modules/platform/read-pair"
import { translatorFor } from "@/modules/i18n/i18n-labels"
import { requestClockHours, requestLocale, serverT } from "@/modules/auth/i18n-server"
import { notFound } from "@tanstack/react-router"
import { publicTemplate, publicTemplates } from "@/modules/templates/public-templates"
import { publicField } from "@/modules/record-access/public-fields"
import { publicText } from "@/modules/publishing/public-value"
import { localeTag } from "@/modules/i18n/i18n"
import { cellText } from "@/modules/shared/cell-text"
import { HttpError } from "@/modules/platform/http-error"
import { resolveCatalogDates } from "@/modules/shared/catalog-dates"
import { catalogFor } from "@/modules/templates/template-catalogs"
import { catalogRows } from "@/modules/templates/template-rows"
import { computedCells } from "@/modules/database-model/database"
import { templateCategories, templateKindLabel } from "@/modules/platform/template-categories"
import { siteUrl } from "@/modules/publishing/seo"
import { getRequest } from "@tanstack/react-start/server"

function metadata(title: string, description: string, url: string) {
  return {
    meta: [{ title }, { name: "description", content: description }, { name: "robots", content: "index, follow" }],
    links: [{ rel: "canonical", href: siteUrl() + url }],
  }
}
export async function loadGallery() {
  const category = new URL(getRequest().url).searchParams.get("category")
  const t = await serverT()
  const active = category && Object.hasOwn(templateCategories, category) ? category : ""
  const list = await publicTemplates(active || undefined)
  const builtIn = Object.entries(catalogFor(await requestLocale()))
    .filter(([, item]) => !active || item.category === active)
    .map(
      ([key, item]) =>
        [
          key,
          { icon: item.icon, name: item.name, description: item.description, category: item.category, label: templateKindLabel(t, item) },
        ] as const,
    )
  const head = metadata(
    t("Vorlagen · K-Note", "Templates · K-Note"),
    t(
      "Fertige Seiten und Datenbanken für K-Note: Projektplanung, Meeting-Notizen, Team-Wiki, OKRs, Kontakte und mehr – ansehen ohne Konto, mit einem Klick übernehmen.",
      "Ready-made pages and databases for K-Note: project plans, meeting notes, a team wiki, OKRs, contacts and more – view without an account, take over in one click.",
    ),
    "/templates",
  )
  return { head, list, active, builtIn }
}
export async function loadTemplate(id: string) {
  const locale = await requestLocale()
  const t = translatorFor(locale)
  const preview = (name: string, description?: string) =>
    metadata(
      `${name} · ${t("Vorlage", "Template")} · K-Note`,
      description || t(`Vorlage „${name}“ für K-Note – ansehen und übernehmen.`, `Template “${name}” for K-Note – view it and take it over.`),
      "/templates/" + encodeURIComponent(id),
    )
  if (id.startsWith("starter-")) {
    const catalog = catalogFor(locale)
    const key = id.slice(8)
    if (!Object.hasOwn(catalog, key)) throw notFound()
    const builtIn = catalog[key]
    const fields = builtIn.fields || []
    const rows = catalogRows(key, builtIn, locale).map((r) => computedCells({ cells: resolveCatalogDates(r.cells) }, fields))
    return { head: preview(builtIn.name, builtIn.description), builtIn, rows, hours: await requestClockHours(locale) }
  }
  const [hours, template] = await readPair(
    () => requestClockHours(locale),
    () => publicTemplate(id).catch((e) => {
      if (e instanceof HttpError && e.status === 404) throw notFound()
      throw e
    }),
  )
  const fields = template.fields.filter(publicField)
  const { name, kind, categoryLabel, html } = template
  const reader = { t, tag: localeTag(locale), hours }
  // Serialize only the text of displayed cells. The stored payload can include private fields.
  const rows = template.rows.map(({ cells }) => fields.map((f) => (f.type === "text" ? cellText(cells[f.id]) : publicText(f, cells[f.id], reader))))
  return { head: preview(name), template: { id, name, kind, categoryLabel, html, rows, fields: fields.map(({ id, name }) => ({ id, name })) } }
}
