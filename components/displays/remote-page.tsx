"use client";
// The remote in a page of its own (/remote/<id>): the phone, or a window
// beside the presentation's page.
import { useT } from "../i18n";
import { PresentRemote } from "./present-remote";
import { keepPresentation } from "./show-on-display";

export function RemotePage({ id }: { id: string }) {
  const t = useT();
  const leave = (running: boolean) => {
    keepPresentation(running ? id : null);
    location.assign("/");
  };
  return (
    <main aria-label={t("Fernbedienung der Präsentation", "Presentation remote")}>
      <PresentRemote id={id} onClose={() => leave(false)} onLeave={() => leave(true)} />
    </main>
  );
}
