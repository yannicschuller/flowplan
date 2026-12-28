import { ReadOnlyDocument } from "@/modules/documents/ui/read-only-document"
import { publicText } from "@/modules/publishing/public-value"
import { cellText } from "@/modules/shared/cell-text"
import { resolveCatalogDates } from "@/modules/shared/catalog-dates"
import { templateCategories, templateKindLabel } from "@/modules/platform/template-categories"
import { localeTag } from "@/modules/i18n/i18n"
import { useLocale, useT } from "@/modules/i18n/ui/i18n"
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { loadTemplate } from "../server/templates"
const readData = createServerOnlyFn(loadTemplate)
export const Route = createFileRoute("/templates/$id")({
  loader: ({ params }) => readData(params.id),
  head: ({ loaderData }) => loaderData?.head ?? {},
  component: Page,
})

function Page() {
  const t = useT()
  const locale = useLocale()
  const { id } = Route.useParams()
  const data = Route.useLoaderData()
  if (data.builtIn) {
    // Times of date properties without their own format (#1276).
    const { builtIn, rows, hours } = data
    const reader = { t, tag: localeTag(locale), hours }
    const fields = builtIn.fields || []
    const titles = new Map((builtIn.pages || []).flatMap((p) => (p.rows || []).flatMap((r) => (r.ref ? [[r.ref, r.cells.title] as const] : []))))
    return (
      <main className="public-page template-preview">
        <a href="/templates" className="public-brand flex items-center gap-fixed-8 [font-weight:700]">
          K-Note <span className="muted">/ {t("Vorlagen", "Templates")}</span>
        </a>
        <p className="muted">
          {templateKindLabel(t, builtIn)} · {t(templateCategories[builtIn.category])}
        </p>
        <h1>
          <span aria-hidden="true">{builtIn.icon}</span> {builtIn.name}
        </h1>
        <p>{builtIn.description}</p>
        <a className="button primary" href={`/?useTemplate=starter:${encodeURIComponent(id.slice(8))}`}>
          {t("In meinem Arbeitsbereich verwenden", "Use in my workspace")}
        </a>
        {builtIn.kind === "database" ? (
          <>
            <p className="muted">
              {t("Ansichten:", "Views:")} {(builtIn.views || []).map((v) => v.name).join(" · ")}
            </p>
            <div className="data-table-scroll">
              <table className="data-table border-collapse text-left">
                <thead>
                  <tr>
                    {fields.map((f) => (
                      <th key={f.id}>{f.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((cells, i) => (
                    <tr key={i}>
                      {fields.map((f) => (
                        <td key={f.id}>{f.type === "text" ? cellText(cells[f.id]) : publicText(f, cells[f.id], reader)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          // Links to the template's own databases lead to their tables below.
          <ReadOnlyDocument html={(builtIn.html || "").replace(/\/#page=@([\w-]+)/g, "#template-$1")} />
        )}
        {(builtIn.pages || []).map((page) => (
          <section key={page.key} id={`template-${page.key}`}>
            <h2>
              <span aria-hidden="true">{page.icon}</span> {page.name}
            </h2>
            <p className="muted">
              {t("Ansichten:", "Views:")} {page.views.map((v) => v.name).join(" · ")}
            </p>
            <div className="data-table-scroll">
              <table className="data-table border-collapse text-left">
                <thead>
                  <tr>
                    {page.fields.map((f) => (
                      <th key={f.id}>{f.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(page.rows || []).map((row, i) => (
                    <tr key={i}>
                      {page.fields.map((f) => (
                        <td key={f.id}>
                          {f.type === "relation"
                            ? [row.cells[f.id] ?? []]
                                .flat()
                                .map((ref) => cellText(titles.get(String(ref))))
                                .join(", ")
                            : f.type === "text"
                              ? cellText(row.cells[f.id])
                              : f.type === "rollup"
                                ? ""
                                : publicText(f, resolveCatalogDates(row.cells)[f.id], reader)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </main>
    )
  }

  const { template } = data
  const { fields } = template
  return (
    <main className="public-page template-preview">
      <a href="/templates" className="public-brand flex items-center gap-fixed-8 [font-weight:700]">
        K-Note <span className="muted">/ {t("Vorlagen", "Templates")}</span>
      </a>
      <p className="muted">
        {template.kind === "database" ? t("Datenbank", "Database") : t("Dokument", "Document")}
        {template.categoryLabel && ` · ${t(template.categoryLabel)}`}
      </p>
      <h1>{template.name}</h1>
      {/* After signing in, the app creates a page from this template. */}
      <a className="button primary" href={`/?useTemplate=${encodeURIComponent(template.id)}`}>
        {t("In meinem Arbeitsbereich verwenden", "Use in my workspace")}
      </a>
      {template.kind === "database" ? (
        <div className="data-table-scroll">
          <table className="data-table border-collapse text-left">
            <thead>
              <tr>
                {fields.map((f) => (
                  <th key={f.id}>{f.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {template.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((value, index) => (
                    <td key={fields[index].id}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ReadOnlyDocument html={template.html} />
      )}
    </main>
  )
}
