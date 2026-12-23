import { notFound, redirect } from "@tanstack/react-router"
import { currentUser } from "@/modules/auth/auth"
import { serverT } from "@/modules/auth/i18n-server"

export async function remoteData(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound()
  if (!(await currentUser())) throw redirect({ href: "/api/auth/login?returnTo=" + encodeURIComponent("/remote/" + id), statusCode: 307 })
  return { title: (await serverT())("Fernbedienung der Präsentation", "Presentation remote") }
}
