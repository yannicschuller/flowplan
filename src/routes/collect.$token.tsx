// Sending files through a link (#1661), without an account (src/server/collect.ts).
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { CollectClient } from "@/modules/collect/ui/collect-client"
import { CollectFrame } from "@/modules/collect/ui/collect-frame"
import { CollectNotFound } from "@/modules/collect/ui/collect-not-found"
import { COLLECT_TEXT, COLLECT_TITLE } from "@/modules/collect/ui/styles"
import { useT } from "@/modules/i18n/ui/i18n"
import { SharePasswordForm } from "@/modules/publishing/ui/share-password-form"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { loadCollect } from "../server/collect"

const readCollect = createServerOnlyFn(loadCollect)
export const Route = createFileRoute("/collect/$token")({
  loader: ({ params }) => readCollect(params.token),
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData?.state === "open" ? loaderData.title : "K-Note" },
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  staleTime: Infinity,
  preload: false,
  component: Page,
  notFoundComponent: CollectNotFound,
})

function Page() {
  const t = useT()
  const { token } = Route.useParams()
  const data = Route.useLoaderData()
  if (data.state === "password")
    return (
      <CollectFrame footer={<LegalFooter {...data.footer} />}>
        <h1 className={COLLECT_TITLE}>{data.title}</h1>
        <p className={COLLECT_TEXT}>{t("Gib das Passwort ein, das du mit dem Link bekommen hast.", "Enter the password you got with the link.")}</p>
        <SharePasswordForm token={token} base="collect" />
      </CollectFrame>
    )
  return (
    <CollectFrame footer={<LegalFooter {...data.footer} />}>
      <CollectClient token={token} page={data.page} />
    </CollectFrame>
  )
}
