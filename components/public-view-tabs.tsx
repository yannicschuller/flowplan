"use client";
// The views of a published database as links. On phones one row that scrolls
// sideways, like the tabs in the app, with the shown view in sight.
import { useEffect, useRef } from "react";
import { ScrollFade } from "./scroll-fade";

export function PublicViewTabs({ label, tabs }: { label: string; tabs: { id: string; name: string; href: string; active: boolean }[] }) {
  const shown = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const tab = shown.current;
    const bar = tab?.parentElement;
    if (tab && bar) bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
  }, []);
  return (
    <ScrollFade className="public-views" role="navigation" aria-label={label}>
      {tabs.map((tab) => (
        <a key={tab.id} ref={tab.active ? shown : undefined} href={tab.href} aria-current={tab.active ? "page" : undefined}>
          {tab.name}
        </a>
      ))}
    </ScrollFade>
  );
}
