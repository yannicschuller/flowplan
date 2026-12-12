import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { loadDocs } from "../server/api-docs"
const readData = createServerOnlyFn(loadDocs)
export const Route = createFileRoute("/api/docs")({
  loader: () => readData(),
  head: ({ loaderData: d }) => ({ meta: [{ title: d?.title }, { name: "description", content: d?.description }] }),
  component: Page,
})

function Page() {
  const { html } = Route.useLoaderData()
  return <div dangerouslySetInnerHTML={{ __html: html }} />
}
