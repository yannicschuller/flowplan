"use client";
// The frame of the pages before signing in (sign-in, registration, password
// reset, second factor, linking an account): on wide screens split in two –
// on the left a panel in Flowplan's colours with the logo and one line, on
// the right the page's own column. Phones and narrow windows show only the
// column (app/globals.css, "Sign-in: split layout").
import { useEffect, type ReactNode } from "react";
import { optInDesktopChrome } from "@/lib/desktop-chrome";
import { BrandLogo, useBrand } from "./brand-logo";
import { useT } from "./i18n";

export function AuthLayout({
  children,
  instanceName = "",
  className = "",
  signedOut = false,
  busy = false,
}: {
  children: ReactNode;
  instanceName?: string;
  className?: string;
  // data-signed-out: the offline service worker (public/sw.js) does not
  // store this page as the app.
  signedOut?: boolean;
  // Signing in is under way: the panel's mark flows (#851); the page says
  // so in its own status.
  busy?: boolean;
}) {
  const t = useT();
  // The host's or the instance's own logo and name (#1127, lib/branding.ts).
  const brand = useBrand();
  const name = brand.name || instanceName;
  // The desktop app's window frame (desktop 1.5.0, app/desktop-chrome.css):
  // the sign-in pages leave the traffic lights room too, so a signed-out
  // window keeps its frame.
  useEffect(() => {
    optInDesktopChrome();
  }, []);
  return (
    <main className={`login auth-split${className ? ` ${className}` : ""}`} data-signed-out={signedOut ? "" : undefined}>
      <div className="auth-panel">
        {brand.logo ? (
          // An own logo carries its own name; Flowplan stays named below it.
          <div className="auth-panel-brand auth-panel-own">
            <BrandLogo size={40} alt={name} />
            <span className="auth-panel-made">{t("Mit Flowplan", "Made with Flowplan")}</span>
          </div>
        ) : (
          <div className="auth-panel-brand">
            <BrandLogo size={34} animation={busy ? "flow" : undefined} />
            flowplan
            {name && <span className="auth-panel-instance"> · {name}</span>}
          </div>
        )}
        <p className="auth-panel-line">
          {t("Raum für deine", "Room for your")}
          <br />
          {t("nächste große Idee.", "next big idea.")}
        </p>
      </div>
      <div className="auth-side">{children}</div>
    </main>
  );
}
