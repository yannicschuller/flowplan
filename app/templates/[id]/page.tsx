import { serverT } from "@/lib/i18n-server";
import { notFound } from "next/navigation";
import { publicTemplate } from "@/lib/public-templates";
import { ReadOnlyDocument } from "@/components/read-only-document";
import { PublicBrand } from "@/components/public-brand";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { brandedTitle } from "@/lib/branding";
import { brandHead } from "@/lib/publication-meta";
import { publicField } from "@/lib/shared-content";
import { publicText } from "@/lib/public-value";
import { cellText } from "@/lib/cell-text";
import { HttpError } from "@/lib/auth";
import { resolveCatalogDates } from "@/lib/template-catalog";
import { catalogFor } from "@/lib/template-catalogs";
import { catalogRows } from "@/lib/template-rows";
import { requestClockHours, requestLocale } from "@/lib/i18n-server";
import { localeTag } from "@/lib/i18n";
import { computedCells } from "@/lib/database";
import type { Row } from "@/lib/types";
import { templateCategories, templateKindLabel } from "@/lib/template-categories";
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const t = await serverT();
  const { id } = await params;
  const builtIn = id.startsWith("starter-") ? catalogFor(await requestLocale())[id.slice(8)] : undefined;
  let name = builtIn?.name,
    description = builtIn?.description;
  if (!builtIn)
    try {
      name = (await publicTemplate(id)).name;
    } catch {
      return { robots: { index: false, follow: false } };
    }
  return {
    title: await brandedTitle(`${name} · ${t("Vorlage", "Template")}`),
    description: description || t(`Vorlage „${name}“ für Flowplan – ansehen und übernehmen.`, `Template “${name}” for Flowplan – view it and take it over.`),
    alternates: { canonical: `/templates/${id}` },
    robots: { index: true, follow: true },
  };
}

export default async function TemplatePreview({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [t, brand] = await Promise.all([serverT(), brandHead()]);
  const { id } = await params;
  // Times of date properties without their own format (#1276).
  const locale = await requestLocale();
  const reader = { t, tag: localeTag(locale), hours: await requestClockHours(locale) };
  // Templates that come with Flowplan: "starter-<key>".
  const builtIn = id.startsWith("starter-") ? catalogFor(await requestLocale())[id.slice(8)] : undefined;
  if (id.startsWith("starter-") && !builtIn) notFound();
  if (builtIn) {
    const fields = builtIn.fields || [];
    // Formulas are computed like in the app.
    const rows = catalogRows(id.slice(8), builtIn, await requestLocale()).map((r) =>
      computedCells({ cells: resolveCatalogDates(r.cells) } as Row, fields),
    );
    // The example records of a template of several pages by their ref.
    const titles = new Map((builtIn.pages || []).flatMap((p) => (p.rows || []).flatMap((r) => (r.ref ? [[r.ref, r.cells.title] as const] : []))));
    return (
      <>
      <main className="public-page template-preview">
        <PublicBrand brand={brand} href="/templates" place={t("Vorlagen", "Templates")} />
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
              {t("Ansichten:", "Views:")}{" "}{(builtIn.views || []).map((v) => v.name).join(" · ")}
            </p>
            <div className="data-table-scroll">
              <table className="data-table">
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
                        <td key={f.id}>
                          {f.type === "text" ? cellText(cells[f.id]) : publicText(f, cells[f.id], reader)}
                        </td>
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
              <table className="data-table">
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
                            ? [row.cells[f.id] ?? []].flat().map((ref) => cellText(titles.get(String(ref)))).join(", ")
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
      <PublicLegalFooter />
      </>
    );
  }
  let template;
  try {
    template = await publicTemplate(id);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  const fields = template.fields.filter(publicField);
  return (
    <>
    <main className="public-page template-preview">
      <PublicBrand brand={brand} href="/templates" place={t("Vorlagen", "Templates")} />
      <p className="muted">
        {template.kind === "database" ? t("Datenbank", "Database") : t("Dokument", "Document")}
        {template.categoryLabel && ` · ${t(template.categoryLabel)}`}
      </p>
      <h1>{template.name}</h1>
      {/* After signing in, the app creates a page from this template. */}
      <a
        className="button primary"
        href={`/?useTemplate=${encodeURIComponent(template.id)}`}
      >
        {t("In meinem Arbeitsbereich verwenden", "Use in my workspace")}
      </a>
      {template.kind === "database" ? (
        <div className="data-table-scroll">
          <table className="data-table">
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
                  {fields.map((f) => (
                    <td key={f.id}>
                      {f.type === "text"
                        ? cellText(row.cells[f.id])
                        : publicText(f, row.cells[f.id], reader)}
                    </td>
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
    <PublicLegalFooter />
    </>
  );
}
