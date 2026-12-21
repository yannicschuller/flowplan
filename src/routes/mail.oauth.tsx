import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { mailOAuthData } from "../server/auth-pages"
import MailOAuthReturn from "@/modules/mail/ui/oauth-return"

// Where the mail provider sends the browser back after signing in
// (modules/mail/ui/oauth-popup.ts). The code alone is useless: exchanging it
// needs the PKCE verifier only the mail client's tab has.
const readPage = createServerOnlyFn(mailOAuthData)
export const Route = createFileRoute("/mail/oauth")({
  loader: () => readPage(),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title }, { name: "referrer", content: "no-referrer" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  staleTime: Infinity,
  preload: false,
  component: MailOAuthReturn,
})
