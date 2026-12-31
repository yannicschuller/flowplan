"use client";
// One layout for every page before signing in (#737): the sign-in's column
// (components/login.tsx) – the mark, a heading in the display face, the
// instance's name, a line or two – then the page's own content and the
// same footer with the legal links, the AGPL source and the language.
// Inside AuthLayout: the panel on the left from 960 px.
import type { ReactNode } from "react";
import { BrandLogo, useBrand } from "./brand-logo";
import { useFocusOnChange } from "./focus-after";
import { AuthLayout } from "./auth-layout";
import { LanguageSwitch, useLocale, useT } from "./i18n";
import { LegalFooter } from "./legal-footer";
import type { LegalLinks } from "@/lib/legal-links";
import { GITHUB_URL, LICENSE_URL } from "@/lib/about";
import { jsonPost, serverJson } from "@/lib/server-fetch";

// The footer of the sign-in and the other pages before it.
export function AuthFooter({ legal, sourceUrl = GITHUB_URL }: { legal?: LegalLinks; sourceUrl?: string }) {
  const t = useT();
  // Every render, whether or not there are legal links (#742).
  const locale = useLocale();
  return (
    <footer className="login-footer">
      <div className="login-footer-links">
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
  // The source of the running code (FLOWPLAN_SOURCE_URL, lib/about.ts).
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
  // A step that replaced the one before ("Passwort geändert."): the button
  // pressed went with it.
  const heading = useFocusOnChange<HTMLHeadingElement>(title, true);
  return (
    <AuthLayout instanceName={instanceName} signedOut={signedOut}>
      <div className="login-column auth-screen" data-screen={screen}>
        <header className="login-head">
          <span className="login-head-mark">
            <BrandLogo size={72} />
          </span>
          <h1 ref={heading} tabIndex={-1} data-long={title.length > LONG_TITLE ? "" : undefined}>{title}</h1>
          {shownName && <p className="login-instance">{shownName}</p>}
          {intro}
        </header>
        {children && <div className="login-body">{children}</div>}
        {after}
      </div>
      <AuthFooter legal={legal} sourceUrl={sourceUrl} />
    </AuthLayout>
  );
}

type Translate = (de: string, en: string) => string;
// A request of these pages: the server's message on a refusal, and a
// readable one when the request does not get through – offline, or the
// server not answering (#733, lib/server-fetch.ts). Throws; the caller shows the message.
// path: below /api/auth/, or a whole one ("/api/oauth/consent").
export async function authRequest<T extends object>(t: Translate, path: string, body?: unknown): Promise<T> {
  return serverJson<T>(t, path.startsWith("/") ? path : `/api/auth/${path}`, jsonPost(body));
}
