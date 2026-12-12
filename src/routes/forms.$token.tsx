import { ExternalLinkGuard } from "@/modules/publishing/ui/external-link-guard"
import FormClient from "@/modules/forms/ui/form-client"
import { WorkspaceThemeStyle } from "@/modules/appearance/ui/workspace-theme-style"
import { useT } from "@/modules/i18n/ui/i18n"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { loadForm } from "../server/forms"
const readData = createServerOnlyFn(loadForm)
export const Route = createFileRoute("/forms/$token")({
  loader: ({ params }) => readData(params.token),

  component: Page,
})

function Page() {
  const data = Route.useLoaderData()
  const t = useT()
  const { token } = Route.useParams()
  if (!data.props)
    return (
      <main className="public-page">
        <a className="public-brand flex items-center gap-fixed-8 [font-weight:700]" href="/">
          K-Note
        </a>
        <h1>{t("Formular", "Form")}</h1>
        <p>{data.error}</p>
        {data.login && (
          <a className="button primary" href={`/login?form=${encodeURIComponent(token)}`}>
            {t("Anmelden", "Sign in")}
          </a>
        )}
      </main>
    )
  return (
    <>
      <WorkspaceThemeStyle look={data.look} fontUrl={(id) => `/api/forms/${token}/fonts/${id}`} />
      <FormClient {...data.props} />
      {!data.props.internal && <ExternalLinkGuard />}
      <LegalFooter {...data.footer} />
    </>
  )
}
