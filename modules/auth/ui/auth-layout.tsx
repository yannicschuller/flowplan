"use client";
// The frame of the pages before signing in (sign-in, registration, password
// reset, second factor, linking an account). The login form has one column.
// Other screens split in two on wide screens –
// on the left a panel in Flowplan's colours with the logo and one line, on
// the right the page's own column. Phones and narrow windows show only the
// column (app/globals.css, "Sign-in: split layout").
import type { ReactNode } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { desktopApp } from "@/modules/ui/native-app";
import { optInDesktopChrome } from "@/modules/ui/desktop-chrome";
import { BrandLogo, useBrand } from "@/modules/ui/ui/brand-logo";
import { useT } from "@/modules/i18n/ui/i18n";

export function AuthLayout({
  children,
  instanceName = "",
  className = "",
  signedOut = false,
  login = false,
}: {
  children: ReactNode;
  instanceName?: string;
  className?: string;
  login?: boolean;
  // data-signed-out: the offline service worker (public/sw.js) does not
  // store this page as the app.
  signedOut?: boolean;
}) {
  const t = useT();
  // The host's or the instance's own logo and name (#1127, modules/publishing/branding.ts).
  const brand = useBrand();
  const name = brand.name || instanceName;
  // The desktop app's window frame (desktop 1.5.0, app/desktop-chrome.css):
  // the sign-in pages leave the traffic lights room too, so a signed-out
  // window keeps its frame.
  // Before the first paint, so the frame does not change under the page.
  useLayoutSync(() => {
    optInDesktopChrome(desktopApp(window));
  }, []);
  if (login) {
    return (
      <main className={`login auth-login${className ? ` ${className}` : ""}`} data-signed-out={signedOut ? "" : undefined}>
        {children}
      </main>
    );
  }
  return (
    <main className={`login auth-split${className ? ` ${className}` : ""}`} data-signed-out={signedOut ? "" : undefined}>
      <div className="auth-panel">
        {brand.logo ? (
          // An own logo carries its own name; K-Note stays named below it.
          <div className="auth-panel-brand auth-panel-own">
            <BrandLogo size={40} alt={name} />
            <span className="auth-panel-made">{t("Mit K-Note", "Made with K-Note")}</span>
          </div>
        ) : (
          <div className="auth-panel-brand">
            <BrandLogo size={34} />
            K-Note
            {name && <span className="auth-panel-instance"> · {name}</span>}
          </div>
        )}
        <p className="auth-panel-line">
          {t("Raum für deine", "Room for your")}
          <br />
          {t("nächste große Idee.", "next big idea.")}
        </p>
      </div>
      <div className="auth-side min-w-[0] flex items-center">{children}</div>
    </main>
  );
}
