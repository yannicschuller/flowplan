import { readPair } from "@/modules/platform/read-pair"
import { redirect } from "@tanstack/react-router"
import { getRequest } from "@tanstack/react-start/server"
import { authFrame } from "@/modules/auth/auth-frame"
import { currentUser } from "@/modules/auth/auth"
import { serverT } from "@/modules/auth/i18n-server"
import { demoEnabled } from "@/modules/auth/demo"
import { isAppPasskeyReturn } from "@/modules/auth/app-passkey"
import { appPasskeyTokenAccount, loginOptions } from "@/modules/auth/local-auth"
import { pendingLinkInfo } from "@/modules/auth/oidc-link"
import { welcomeAccount } from "@/modules/admin/account-create"
import { clientAddress } from "@/modules/platform/client-address"
import { cookies, headers } from "@/modules/platform/http-context"
import { siteUrl } from "@/modules/publishing/seo"
import { requestBrand } from "@/modules/publishing/branding"

// Tokens and callback URLs are opaque strings. Repeated values are invalid,
// including two identical callbacks. Do not JSON-coerce search parameters.
function search(query = new URL(getRequest().url).searchParams) {
  return (key: string) => {
    const values = query.getAll(key)
    return values.length === 1 ? values[0] : undefined
  }
}

async function loggedOutOnly() {
  if (await currentUser()) throw redirect({ href: "/", statusCode: 307 })
}

export async function loginData(mode: "login" | "register") {
  await loggedOutOnly()
  const t = await serverT()
  const get = search()
  const register = mode === "register"
  const [options, brand] = await readPair(
    async () => register ? loginOptions(get("setup"), get("invite"), get("join"), clientAddress(await headers())) : loginOptions(),
    requestBrand,
  )
  // The host's or the instance's own app name (#1127).
  const app = brand?.appName || "K-Note"
  const title = register ? t("Konto erstellen · K-Note", "Create account · K-Note") : t(`Anmelden · ${app}`, `Sign in · ${app}`)
  const description = register
    ? t(
        "Erstelle ein K-Note-Konto: Dokumente, Datenbanken, Whiteboards und Journal in einem Arbeitsbereich.",
        "Create a K-Note account: documents, databases, whiteboards and a journal in one workspace.",
      )
    : t("Melde dich bei K-Note an – mit Passkey, Passwort oder Single Sign-on.", "Sign in to K-Note – with a passkey, password or single sign-on.")
  return {
    head: {
      meta: [{ title }, { name: "description", content: description }, { name: "robots", content: "index, follow" }],
      links: [{ rel: "canonical", href: siteUrl() + "/" + mode }],
    },
    props: {
      ...(await authFrame()),
      ...options,
      mode: register ? (options.signupOpen ? ("register" as const) : ("signin" as const)) : undefined,
      error: register ? undefined : get("authError"),
    },
  }
}

export async function linkAccountData() {
  const info = await pendingLinkInfo((await cookies()).get("flowplan_link")?.value)
  return { title: (await serverT())("Konto verbinden · K-Note", "Connect account · K-Note"), props: { info, ...(await authFrame()) } }
}

export async function passkeyAddData() {
  const query = new URL(getRequest().url).searchParams
  const get = search(query)
  const token = get("token") ?? ""
  const callback = get("return")
  // Desktop has no callback. Only an approved native callback may inspect
  // the one-time token. The browser consumes it later during registration.
  const returnTo = !query.has("return") ? null : callback && isAppPasskeyReturn(callback) ? callback : (false as const)
  const account = returnTo === false ? null : await appPasskeyTokenAccount(token)
  return {
    title: (await serverT())("Passkey hinzufügen · K-Note", "Add a passkey · K-Note"),
    props: { token: account ? token : "", returnTo, account, ...(await authFrame()) },
  }
}

export async function welcomeData() {
  const token = search()("token") ?? ""
  const account = await welcomeAccount(token)
  return {
    title: (await serverT())("Passwort festlegen · K-Note", "Set your password · K-Note"),
    props: { token: account ? token : "", account, ...(await authFrame()) },
  }
}

export async function demoData() {
  await loggedOutOnly()
  if (!(await demoEnabled())) throw redirect({ href: "/login", statusCode: 307 })
  return { title: (await serverT())("Demo · K-Note", "Demo · K-Note"), props: await authFrame() }
}

// Link scanners follow these URLs too. Only the action on the page changes
// the account, never a GET or a preload.
export async function emailChangeData() {
  const get = search()
  return {
    title: (await serverT())("E-Mail-Adresse ändern · K-Note", "Change e-mail address · K-Note"),
    props: { token: get("token") ?? "", cancel: !!get("cancel"), ...(await authFrame()) },
  }
}

export async function reactivateData() {
  const get = search()
  return {
    title: (await serverT())("Konto reaktivieren · K-Note", "Reactivate account · K-Note"),
    props: { token: get("token") ?? "", keep: !!get("keep"), ...(await authFrame()) },
  }
}

export async function resetData() {
  const get = search()
  return {
    title: (await serverT())("Neues Passwort · K-Note", "New password · K-Note"),
    props: { token: get("token") ?? "", confirmed: !!get("confirmed"), ...(await authFrame()) },
  }
}

export async function shareTargetData() {
  const get = search()
  const title = (await serverT())("In K-Note speichern", "Save to K-Note")
  const input = {
    title: (get("title") ?? "").slice(0, 300),
    text: (get("text") ?? "").slice(0, 20_000),
    url: (get("url") ?? "").slice(0, 2000),
  }
  if (await currentUser()) return { title, kind: "capture" as const, props: input }
  const options = await loginOptions()
  if (!options.configured) return { title, kind: "login" as const, props: { ...options, ...(await authFrame()) } }
  const query = new URLSearchParams(Object.entries(input).filter(([, v]) => v)).toString()
  throw redirect({ href: "/api/auth/login?returnTo=" + encodeURIComponent("/share-target?" + query), statusCode: 307 })
}

export async function presenterData() {
  const get = search()
  const deck = get("deck")
  // `slides`: the presenter's window of a pptx (modules/office/ui/slides/presenter-link.ts).
  const slides = get("slides")
  const deckId = deck && /^[0-9a-f-]{36}$/i.test(deck) ? deck : ""
  return { title: (await serverT())("Referentenansicht", "Presenter view"), slides: slides && /^[0-9a-f-]{8,36}$/i.test(slides) ? slides : "", props: { deckId } }
}

export async function uiKitData() {
  if (!(await currentUser())) throw redirect({ href: "/", statusCode: 307 })
  return null
}

// Where Microsoft sends the browser back after "Mit … anmelden" for a mail
// account (docs/specs/mail.md, modules/mail/ui/oauth-popup.ts). The page reads
// nothing on the server: the browser hands code and state to the mail
// client's tab and closes the window.
export async function mailOAuthData() {
  return { title: (await serverT())("Mail-Anmeldung · K-Note", "Mail sign-in · K-Note") }
}

// The unsubscribe link of a serial mail (#1441, modules/mail/serial-mail.ts):
// opening the page changes nothing (mail scanners open links too), its
// button does.
export async function unsubscribeData() {
  return {
    title: (await serverT())("Abmelden · K-Note", "Unsubscribe · K-Note"),
    props: { token: search()("token") ?? "", ...(await authFrame()) },
  }
}
