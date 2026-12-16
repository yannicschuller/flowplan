import { useT } from "@/modules/i18n/ui/i18n"
import { templateCategories } from "@/modules/platform/template-categories"
import { PageIcon } from "@/modules/ui/ui/ui"
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { loadGallery } from "../server/templates"
const categoryLabels = new Map<string, string>(Object.entries(templateCategories))
const readData = createServerOnlyFn(loadGallery)
export const Route = createFileRoute("/templates/")({
  loader: () => readData(),
  head: ({ loaderData }) => loaderData?.head ?? {},
  component: Page,
})

function Page() {
  const t = useT()
  const { active, builtIn, list } = Route.useLoaderData()
  return (
    <main className="public-page template-gallery-page">
      <a href="/" className="public-brand flex items-center gap-fixed-8 [font-weight:700]">
        K-Note <span className="muted">/ {t("Vorlagen", "Templates")}</span>
      </a>
      <h1>{t("Vorlagengalerie", "Template gallery")}</h1>
      <p className="muted">
        {t("Fertige Seiten und Datenbanken zum Übernehmen in deinen Arbeitsbereich.", "Ready-made pages and databases to take into your workspace.")}
      </p>
      <nav className="public-views" aria-label={t("Kategorien", "Categories")}>
        <a href="/templates" aria-current={!active ? "page" : undefined}>
          {t("Alle", "All")}
        </a>
        {Object.entries(templateCategories).map(([id, label]) => (
          <a key={id} href={`/templates?category=${id}`} aria-current={active === id ? "page" : undefined}>
            {t(label)}
          </a>
        ))}
      </nav>
      <div className="template-cards [display:grid] grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-200),_1fr))] gap-fixed-12 m-[theme(--spacing-fixed-16)_0]">
        {builtIn.map(([key, template]) => (
          <a key={key} className="template-card [display:grid] gap-fixed-6 p-fixed-14 [text-decoration:none]" href={`/templates/starter-${key}`}>
            <span className="template-emoji text-[length:theme(--spacing-fixed-24)] [line-height:1] mb-fixed-4" aria-hidden="true">
              {template.icon}
            </span>
            <strong>{template.name}</strong>
            <small>{template.description}</small>
            <small className="muted">
              {template.label} · {t(templateCategories[template.category])}
            </small>
          </a>
        ))}
        {list.map((template) => (
          <a
            key={template.id}
            className="template-card [display:grid] gap-fixed-6 p-fixed-14 [text-decoration:none]"
            href={`/templates/${template.id}`}
          >
            <PageIcon name={template.kind === "database" ? "table" : "file"} size={22} />
            <strong>{template.name}</strong>
            <small className="muted">
              {template.kind === "database" ? t("Datenbank", "Database") : t("Dokument", "Document")}
              {template.category && ` · ${t(categoryLabels.get(template.category) || "")}`}
            </small>
          </a>
        ))}
      </div>
      <footer className="home-footnote">{t("Mit K-Note veröffentlicht", "Published with K-Note")}</footer>
    </main>
  )
}
