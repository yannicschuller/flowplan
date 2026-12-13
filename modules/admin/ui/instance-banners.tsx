"use client";
// Banners of the administration that each person clicks away once
// (modules/admin/instance-banners.ts): above the page, with an optional link. Closing
// it or following the link hides it for good, on every device. "Only in the
// browser" banners stay away from the desktop app and the apps.
import { useState } from "react";
import { ArrowSquareOut, Info, Megaphone, Sparkle, Warning, X } from "@phosphor-icons/react";
import type { Banner } from "@/modules/admin/instance-banners";
import { inDesktopApp, nativeApp } from "@/modules/ui/native-app";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { BANNER, BANNERS, BANNER_CLOSE, BANNER_ICONS, BANNER_LINK, BANNER_TEXT, BANNER_TONES } from "./admin-parts";

const ICONS = { info: Info, promo: Megaphone, success: Sparkle, warning: Warning } as const;
const inAnApp = () => globalThis.window !== undefined && (!!nativeApp() || inDesktopApp() || "FlowplanApp" in window);
const external = (href: string) => /^https?:\/\//.test(href);

function seen(id: string, clicked: boolean) {
  return fetch("/api/banners", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "dismiss", id, clicked }),
    keepalive: true,
  }).then((answer) => answer.ok, () => false);
}

// preview: the administration's preview – nothing is sent or remembered.
export function InstanceBanners({ initial, preview = false }: { initial: Banner[]; preview?: boolean }) {
  const t = useT();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const shown = initial.filter((b) => !gone.has(b.id) && (preview || !(b.surface === "browser" && inAnApp())));
  if (!shown.length) return null;
  const close = (b: Banner, clicked: boolean) => {
    if (preview) return;
    setGone((g) => new Set(g).add(b.id));
    return seen(b.id, clicked);
  };
  return (
    <div className={BANNERS}>
      {shown.map((b) => {
        const Icon = ICONS[b.tone] || Info;
        return (
          <div key={b.id} className={cn(BANNER, BANNER_TONES[b.tone])} role="note">
            <Icon size={16} weight={b.tone === "promo" ? "fill" : "regular"} aria-hidden className={BANNER_ICONS[b.tone] || BANNER_ICONS.info} />
            <span className={BANNER_TEXT}>
              {b.title && <strong>{b.title}</strong>} {b.message}
            </span>
            {b.linkUrl && (
              <a
                className={BANNER_LINK}
                href={b.linkUrl}
                {...(external(b.linkUrl) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                onClick={(e) => {
                  if (preview) e.preventDefault();
                  return close(b, true);
                }}
              >
                {b.linkLabel || t("Mehr erfahren", "Learn more")}
                {external(b.linkUrl) && <ArrowSquareOut size={13} aria-hidden />}
              </a>
            )}
            <button type="button" className={BANNER_CLOSE} aria-label={t("Hinweis schließen", "Close notice")} title={t("Schließen – erscheint nicht wieder", "Close – won't appear again")} onClick={() => close(b, false)}>
              <X size={14} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
