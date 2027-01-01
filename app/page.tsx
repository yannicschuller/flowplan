import { acceptInviteToken, currentUser } from "@/lib/auth";
import { acceptInviteLink } from "@/lib/invite-links";
import { clientAddress } from "@/lib/client-address";
import { one } from "@/lib/db";
import type { Bootstrap, User } from "@/lib/types";
import { legalLinks } from "@/lib/legal-links";
import { bootstrap } from "@/lib/api";
import { slimBootstrap } from "@/lib/bootstrap-pages";
import { ensureWorkspace } from "@/lib/seed";
import { withContentLocale } from "@/lib/content-locale";
import { rememberLocale } from "@/lib/user-locale";
import { requestLocale } from "@/lib/i18n-server";
import { AppEntry } from "@/components/app-entry";
import { phoneUserAgent } from "@/lib/start-screen";
import { MoveBanner } from "@/components/move-banner";
import { readOnlyState } from "@/lib/instance-read-only";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { WORKSPACE_COOKIE, lastWorkspace } from "@/lib/last-workspace";
import { LAYOUT_COOKIE, parseLayout } from "@/lib/layout-cookie";
import { ZONE_COOKIE, parseZone } from "@/lib/person-day";
import { sourceUrl } from "@/lib/about";
import { maintenanceNotice } from "@/lib/admin-ops";
import { instanceSettings } from "@/lib/instance-settings";
import { authFrame } from "@/lib/auth-frame";
import { requestBrand } from "@/lib/branding";
import { SecondFactorRequired, SignIn as Login } from "@/components/sign-in-entry";
import { invitationPreview, loginOptions } from "@/lib/local-auth";
import { marketplaceConfig } from "@/lib/marketplace-config";
import { MarketplaceSignInReceiver } from "@/components/marketplace-signin-receiver";
export const dynamic = "force-dynamic";
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ authError?: string; useTemplate?: string; invite?: string; join?: string; confirmed?: string; setup?: string }>;
}) {
  // An instance that has moved (lib/instance-move.ts) may send the browser
  // to its new address; otherwise a banner says where it went.
  const move = await readOnlyState();
  if (move.redirect && move.movedTo) redirect(move.movedTo);
  const user = await currentUser();
  // Visitors sign in.
  if (!user)
    return (
      <>
        <MoveBanner initial={move} poll={false} />
        {/* A template from the marketplace (#marketplace-import) waits in this browser until signing in. */}
        <MarketplaceSignInReceiver config={await marketplaceConfig()} />
        <Login
          legal={legalLinks()}
          {...await loginOptions((await searchParams).setup, (await searchParams).invite, (await searchParams).join, clientAddress(await headers()))}
          error={(await searchParams).authError}
          notice={(await searchParams).confirmed ? "confirmed" : undefined}
          instanceName={(await instanceSettings()).name}
          sourceUrl={sourceUrl()}
        />
      </>
    );
  // The instance requires a second factor this account does not have yet.
  if (user.twoFactorSetup) return <SecondFactorRequired name={user.name} {...await authFrame()} />;
  const locale = await requestLocale();
  await rememberLocale(user.id, locale);
  await withContentLocale(locale, async () => await ensureWorkspace(user.id));
  const { useTemplate, invite, join } = await searchParams;
  // The page it shares, read before it is used up: the app opens there.
  const invitePage = invite ? (await invitationPreview(invite))?.page?.id : undefined;
  // An invitation link: taken over by whoever opens it signed in, and the
  // app opens in that workspace.
  const invited = invite ? (await acceptInviteToken((await one<User>("SELECT * FROM users WHERE id=?", user.id))!, invite)) : null;
  // An invitation link for several people (#320, lib/invite-links.ts): the
  // person joins with the link's role (a member already stays as is).
  const joined = join && !invite ? await acceptInviteLink((await one<User>("SELECT * FROM users WHERE id=?", user.id))!, join, clientAddress(await headers())) : null;
  // Otherwise the workspace last open on this device (#188); bootstrap
  // falls back to the first one when the person is no longer a member.
  const jar = await cookies();
  // On a host with a domain branding profile (#1127, lib/branding.ts) the
  // profile's workspace, until another one was used on this host (the
  // cookie is the host's own); bootstrap ignores it for non-members.
  const remembered = lastWorkspace(jar.get(WORKSPACE_COOKIE)?.value) || (await requestBrand())?.workspaceId || undefined;
  const head = await headers();
  const initial = (await bootstrap(user, invited || (joined && joined.status !== "refused" ? joined.workspaceId : null) || remembered, head.get("user-agent"), parseZone(jar.get(ZONE_COOKIE)?.value))) as unknown as Bootstrap;
  // "Beim Öffnen auf dem Handy: Schnellerfassung" (lib/start-screen.ts): on
  // a phone the capture may come first – components/start-capture.tsx
  // decides on the device and loads the workspace only when it is needed
  // (components/app-entry.tsx). Invitations and templates always open the
  // workspace.
  const startGate = initial.startScreen === "capture" && !invite && !join && !useTemplate && phoneUserAgent(head.get("user-agent"), head.get("sec-ch-ua-mobile"));
  return (
    <>
      <MoveBanner initial={move} poll />
      <AppEntry
        startGate={startGate}
        // A scheduled maintenance announced in Administration → Operations:
        // a bar in the page above the top bar (#683).
        maintenance={await maintenanceNotice()}
        // The page list slim, the largest part of a large workspace's HTML
        // (components/app-entry.tsx puts it back).
        initial={slimBootstrap(initial) as never}
        invitePage={invited ? invitePage : undefined}
        inviteResult={invite ? (invited ? "accepted" : "invalid") : undefined}
        joinResult={joined ? (joined.status === "refused" ? joined.reason : joined.status) : undefined}
        // The sidebar and "KI fragen" widths kept on this device, so the
        // first paint has them (lib/layout-cookie.ts).
        layout={parseLayout(jar.get(LAYOUT_COOKIE)?.value)}
        useTemplate={
          useTemplate && (/^[0-9a-f-]{36}$/i.test(useTemplate) || /^starter:[A-Za-z]{1,40}$/.test(useTemplate))
            ? useTemplate
            : undefined
        }
      />
    </>
  );
}
