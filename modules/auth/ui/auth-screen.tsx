"use client";
// One layout for every page before signing in (#737): the sign-in's column
// (modules/auth/ui/login.tsx) – the mark, a heading in the display face, the
// instance's name, a line or two – then the page's own content and the
// same footer with the legal links, the AGPL source and the language.
// Inside AuthLayout: the panel on the left from 960 px.
import { AuthNotice, authRefusal } from "./auth-action";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/browser";
import type { ReactNode } from "react";
import { BrandLogo, useBrand } from "@/modules/ui/ui/brand-logo";
import { AuthLayout } from "./auth-layout";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { LanguageSwitch } from "@/modules/ui/ui/language-switch";
import { LegalFooter } from "@/modules/ui/ui/legal-footer";
import type { LegalLinks } from "@/modules/platform/legal-links";
import { GITHUB_URL, LICENSE_URL } from "@/modules/instance/about";
import { serverMessage } from "@/modules/i18n/server-message";

// The footer of the sign-in and the other pages before it.
export function AuthFooter({ legal, sourceUrl = GITHUB_URL }: { legal?: LegalLinks; sourceUrl?: string }) {
  const t = useT();
  // Every render, whether or not there are legal links (#742).
  const locale = useLocale();
  return (
    <footer className="login-footer">
      <div className="login-footer-links flex flex-wrap items-center justify-center">
        {legal && <LegalFooter links={legal} locale={locale} />}
        {/* AGPL-3.0: the licence and the source of what runs here. */}
        <nav className="legal-footer" aria-label={t("Lizenz und Quellcode", "Licence and source code")}>
          <a href={LICENSE_URL} rel="noopener license">
            AGPL-3.0
          </a>
          <a href={sourceUrl} rel="noopener">
            {t("Quellcode", "Source code")}
          </a>
        </nav>
        <LanguageSwitch className="language-switch" />
      </div>
    </footer>
  );
}

// What the server pages hand to every screen before signing in.
export type AuthFrame = {
  instanceName?: string;
  // Legal notice and privacy policy of the instance (when set).
  legal?: LegalLinks;
  // The source of the running code (FLOWPLAN_SOURCE_URL, modules/instance/about.ts).
  sourceUrl?: string;
};

// Headings longer than this are set smaller (a whole question, not a
// greeting of two lines).
const LONG_TITLE = 28;

export function AuthScreen({
  instanceName = "",
  legal,
  sourceUrl,
  title,
  intro,
  children,
  after,
  screen,
  signedOut = true,
}: AuthFrame & {
  title: string;
  // One or two paragraphs under the heading.
  intro?: ReactNode;
  // The form, buttons and messages.
  children?: ReactNode;
  // Quiet lines under the content (back to the app's profiles …).
  after?: ReactNode;
  // data-screen on the column: which page this is (CSS, tests).
  screen: string;
  signedOut?: boolean;
}) {
  // A domain profile's name over the instance's (#1127).
  const shownName = useBrand().name || instanceName;
  return (
    <AuthLayout instanceName={instanceName} signedOut={signedOut}>
      <div className="login-column flex w-full auth-screen" data-screen={screen}>
        <header className="login-head">
          <span className="login-head-mark">
            <BrandLogo size={72} />
          </span>
          <h1 data-long={title.length > LONG_TITLE ? "" : undefined}>{title}</h1>
          {shownName && <p className="login-instance">{shownName}</p>}
          {intro}
        </header>
        {children && <div className="login-body display-grid gap-fixed-10 pt-fixed-28">{children}</div>}
        {after}
      </div>
      <AuthFooter legal={legal} sourceUrl={sourceUrl} />
    </AuthLayout>
  );
}

type Translate = (de: string, en: string) => string;
type AuthFields =
  | { token: string; password?: string }
  | { password: FormDataEntryValue | null }
  | { code: FormDataEntryValue | null }
  | { response: RegistrationResponseJSON; name: string }
  | AuthenticationResponseJSON;

// A request of these pages: the server's message on a refusal, and a
// readable one when the request does not get through – offline, or the
// server not answering (#733). Throws; the caller shows the message.
export async function authRequest<T extends object>(t: Translate, path: string, body?: AuthFields): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AuthNotice(
      globalThis.navigator?.onLine === false
        ? t("Du bist offline. Prüfe die Verbindung und versuch es noch einmal.", "You are offline. Check the connection and try again.")
        : t("Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.", "The server cannot be reached right now. Please try again in a moment."),
    );
  }
  const data: T & { error?: string } = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = response.status < 500 && serverMessage(data?.error);
    if (message) throw new AuthNotice(authRefusal(response.status, message, body));
    throw new AuthNotice(
      response.status >= 500
        ? t(`Fehler auf dem Server (${response.status}). Versuch es gleich noch einmal.`, `Server error (${response.status}). Try again in a moment.`)
        : t(`Anfrage abgelehnt (${response.status}).`, `Request refused (${response.status}).`),
    );
  }
  return data;
}
