import type { Metadata } from "next";
import { serverT } from "@/lib/i18n-server";
import { moduleOff } from "@/lib/instance-modules";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { ExternalLinkGuard } from "@/components/external-link-guard";
import { activeUser, HttpError } from "@/lib/auth";
import { getForm } from "@/lib/forms";
import { formPrefill } from "@/lib/feedback";
import FormClient from "@/components/form-client";
import { PublicBrand } from "@/components/public-brand";
import { brandHead } from "@/lib/publication-meta";
import { surveyClosed } from "@/lib/survey";
import { one } from "@/lib/db";
import { workspaceLook } from "@/lib/workspace-fonts";
import { WorkspaceThemeStyle } from "@/components/workspace-theme-style";
import { notFound, redirect } from "next/navigation";
import { appOrigin, publicPagesOrigin } from "@/lib/public-pages";
import { servedOnPublicHost } from "@/lib/public-pages-server";
export const dynamic = "force-dynamic";
// The form's title only for those who may fill it in.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const t = await serverT();
  const { token } = await params;
  const form = await activeUser().then((user) => getForm(token, user)).catch(() => null);
  return { title: form?.title || t("Formular", "Form") };
}
export default async function FormPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await serverT();
  const { token } = await params;
  const query = await searchParams;
  // With an address for public pages (PUBLIC_PAGES_URL, #819): public forms
  // there, members-only forms on the app's address, which has the session.
  // Temporary redirects: a form can switch between the two.
  const publicPages = publicPagesOrigin();
  if (publicPages) {
    const stored = await one<{ internal: number }>("SELECT internal FROM forms WHERE token=?", token);
    const onPublic = await servedOnPublicHost();
    if (stored && stored.internal && onPublic) redirect(`${appOrigin()}/forms/${encodeURIComponent(token)}`);
    if (stored && !stored.internal && !onPublic) redirect(`${publicPages}/forms/${encodeURIComponent(token)}`);
  }
  // Forms switched off for the instance (#386): closed, with a message.
  if (await moduleOff("forms"))
    return (
      <>
        <main className="public-page">
          <PublicBrand brand={await brandHead()} />
          <h1>{t("Formular", "Form")}</h1>
          <p>{t("Dieses Formular ist nicht verfügbar: Formulare sind auf dieser Instanz ausgeschaltet.", "This form is not available: forms are switched off on this instance.")}</p>
        </main>
        <PublicLegalFooter />
      </>
    );
  try {
    const form = await getForm(token, await activeUser());
    const survey = form.config.survey?.enabled ? form.config.survey : null;
    const state = survey ? surveyClosed(survey, (await one<{ n: number }>("SELECT count(*) n FROM form_submissions WHERE form_token=?", token))?.n || 0) : null;
    return (
      <>
      {/* The look of the form's workspace (#196). */}
      <WorkspaceThemeStyle look={await workspaceLook(form.workspace_id)} fontUrl={(id) => `/api/forms/${token}/fonts/${id}`} />
      <FormClient
        closed={state === "full" ? t("Diese Umfrage hat genug Antworten – danke für dein Interesse.", "This survey has enough answers – thank you for your interest.") : state ? t("Diese Umfrage ist geschlossen.", "This survey is closed.") : ""}
        brand={await brandHead(form.workspace_id)}
        token={token}
        config={form.config}
        title={form.title}
        fields={form.fields}
        anonymous={!!form.anonymous}
        internal={!!form.internal}
        members={form.members}
        related={form.related}
        // Opened from "Feedback" (#846, lib/feedback.ts): the diagnostic
        // fields where the form has matching text or select properties.
        prefill={formPrefill(form.fields, query, { bug: t("Fehler", "Bug"), idea: t("Idee", "Idea") })}
      />
      {/* Links to other sites ask first on public forms (#819). */}
      {!form.internal && <ExternalLinkGuard />}
      {/* "Inhalt melden" (lib/content-reports.ts): public forms only. */}
      <PublicLegalFooter report={form.internal ? undefined : { form: token }} userContent={!form.internal} />
      </>
    );
  } catch (e) {
    // An unknown or closed form: the same 404 page as an unknown share link (#1581).
    if (e instanceof HttpError && e.status === 404) notFound();
    return (
      <>
      <main className="public-page">
        <PublicBrand brand={await brandHead()} />
        <h1>{t("Formular", "Form")}</h1>
        <p>
          {e instanceof HttpError
            ? e.message
            : t("Formular konnte nicht geladen werden. Lade die Seite neu.", "The form could not be loaded. Reload the page.")}
        </p>
        {e instanceof HttpError && e.status === 401 && (
          // The sign-in page with every way this instance offers (password,
          // passkey, SSO, LDAP); afterwards back to this form (#416).
          <a className="button primary" href={`/login?form=${encodeURIComponent(token)}`}>
            {t("Anmelden", "Sign in")}
          </a>
        )}
      </main>
      <PublicLegalFooter />
      </>
    );
  }
}
