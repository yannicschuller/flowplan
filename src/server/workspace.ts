import { readPair } from "@/modules/platform/read-pair"
import { redirect } from "@tanstack/react-router"
import { getRequest } from "@tanstack/react-start/server"
import { acceptInviteToken, currentUser } from "@/modules/auth/auth"
import { acceptInviteLink } from "@/modules/workspaces/invite-links"
import { clientAddress } from "@/modules/platform/client-address"
import { one } from "@/modules/platform/db"
import type { Bootstrap, User } from "@/modules/shared/types"
import { bootstrap } from "@/modules/api/api"
import { ensureWorkspace } from "@/modules/workspaces/seed"
import { withContentLocale } from "@/modules/platform/content-locale"
import { rememberLocale } from "@/modules/platform/user-locale"
import { requestLocale } from "@/modules/auth/i18n-server"
import { phoneUserAgent } from "@/modules/shared/start-screen"
import { readOnlyState } from "@/modules/instance/instance-read-only"
import { cookies, headers } from "@/modules/platform/http-context"
import { WORKSPACE_COOKIE, lastWorkspace } from "@/modules/workspaces/last-workspace"
import { LAYOUT_COOKIE, parseLayout } from "@/modules/app-shell/layout-cookie"
import { ZONE_COOKIE, parseZone } from "@/modules/shared/person-day"
import { requestBrand } from "@/modules/publishing/branding"
import { maintenanceNotice } from "@/modules/admin/admin-ops"
import { authFrame } from "@/modules/auth/auth-frame"
import { loginOptions } from "@/modules/auth/local-auth"
import { marketplaceConfig } from "@/modules/marketplace/marketplace-config"

export async function workspaceData() {
  const request = getRequest()
  const search = new URL(request.url).searchParams
  const head = await headers()
  const move = await readOnlyState()
  if (move.redirect && move.movedTo) throw redirect({ href: move.movedTo, statusCode: 307 })
  const user = await currentUser()
  const speculative = request.method !== "GET" || /prefetch|prerender/i.test([head.get("sec-purpose"), head.get("purpose")].join(" "))
  const invite = speculative ? undefined : (search.get("invite") ?? undefined)
  const join = speculative ? undefined : (search.get("join") ?? undefined)
  const useTemplate = search.get("useTemplate")
  if (!user) {
    const [config, frame] = await readPair(marketplaceConfig, authFrame)
    return {
      kind: "login" as const,
      move,
      config,
      login: {
        ...frame,
        ...(await loginOptions(search.get("setup") ?? undefined, invite, join, clientAddress(head))),
        error: search.get("authError") ?? undefined,
        notice: search.get("confirmed") ? ("confirmed" as const) : undefined,
      },
    }
  }
  if (user.twoFactorSetup) return { kind: "secondFactor" as const, name: user.name, frame: await authFrame() }
  const locale = await requestLocale()
  await rememberLocale(user.id, locale)
  await withContentLocale(locale, () => ensureWorkspace(user.id))
  const account = invite || join ? await one<User>("SELECT * FROM users WHERE id=?", user.id) : null
  const invited = invite && account ? await acceptInviteToken(account, invite) : null
  const joined = join && !invite && account ? await acceptInviteLink(account, join, clientAddress(head)) : null
  const jar = await cookies()
  // On a host with a domain branding profile (#1127, modules/publishing/branding.ts) the
  // profile's workspace, until another one was used on this host (the
  // cookie is the host's own); bootstrap ignores it for non-members.
  const remembered = lastWorkspace(jar.get(WORKSPACE_COOKIE)?.value) || (await requestBrand())?.workspaceId || undefined
  const initial: Bootstrap = await bootstrap(
    user,
    invited || (joined && joined.status !== "refused" ? joined.workspaceId : null) || remembered,
    parseZone(jar.get(ZONE_COOKIE)?.value),
  )
  const startGate =
    initial.startScreen === "capture" && !invite && !join && !useTemplate && phoneUserAgent(head.get("user-agent"), head.get("sec-ch-ua-mobile"))
  return {
    kind: "workspace" as const,
    move,
    props: {
      initial,
      startGate,
      maintenance: await maintenanceNotice(),
      inviteResult: invite ? (invited ? ("accepted" as const) : ("invalid" as const)) : undefined,
      joinResult: joined ? (joined.status === "refused" ? joined.reason : joined.status) : undefined,
      layout: parseLayout(jar.get(LAYOUT_COOKIE)?.value),
      useTemplate: useTemplate && (/^[0-9a-f-]{36}$/i.test(useTemplate) || /^starter:[A-Za-z]{1,40}$/.test(useTemplate)) ? useTemplate : undefined,
    },
  }
}
