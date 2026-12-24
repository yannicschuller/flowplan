import { notFound, redirect } from "@tanstack/react-router"
import { currentUser } from "@/modules/auth/auth"
import { serverT } from "@/modules/auth/i18n-server"
import { officePageUrl } from "@/modules/files/office-edit"

// An office file in the editor of the instance's office server (#1664). The
// address gives nobody anything: the page asks for the file as the signed-in
// person (POST /api/office/open, modules/office/office-sessions.ts). The only
// page whose policy lets the office server be framed and sent a form (proxy.ts).
export async function officeData(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound()
  if (!(await currentUser())) throw redirect({ href: "/api/auth/login?returnTo=" + encodeURIComponent(officePageUrl(id)), statusCode: 307 })
  return { title: (await serverT())("Office-Editor", "Office editor") }
}
