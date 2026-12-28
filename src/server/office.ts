import { notFound, redirect } from "@tanstack/react-router"
import { currentUser } from "@/modules/auth/auth"
import { serverT } from "@/modules/auth/i18n-server"
import { HttpError } from "@/modules/platform/http-error"
import { extensionOf } from "@/modules/files/file-kinds"
import { officeHash, officePageUrl, ownOfficeEdits } from "@/modules/files/office-edit"
import { officeServer } from "@/modules/office/office-server"
import { officeAccess } from "@/modules/office/office-sessions"
import { instanceSettings } from "@/modules/instance/instance-settings"

// An office file in the editor of the instance's office server (#1664). The
// address gives nobody anything: the page asks for the file as the signed-in
// person (POST /api/office/open, modules/office/office-sessions.ts). The only
// page whose policy lets the office server be framed and sent a form (proxy.ts).
export async function officeData(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound()
  const user = await currentUser()
  if (!user) throw redirect({ href: "/api/auth/login?returnTo=" + encodeURIComponent(officePageUrl(id)), statusCode: 307 })
  // Without an office server: K-Note's own editor, in the app, for the files
  // it can open. The page says why any other does not open.
  if (!(await officeServer()) && (await instanceSettings()).officeEditors) {
    const found = await officeAccess(user, id).catch((cause: unknown) => {
      if (!(cause instanceof HttpError)) console.error("[office] Could not read the file's access:", cause)
      return null
    })
    if (found && ownOfficeEdits(extensionOf(found.file.name || ""))) throw redirect({ href: "/" + officeHash(id), statusCode: 307 })
  }
  return { title: (await serverT())("Office-Editor", "Office editor") }
}
