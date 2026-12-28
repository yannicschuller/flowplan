"use client";
// The remote in a page of its own (/remote/<id>): the phone, or a window
// beside the presentation's page.
import { useT } from "../i18n";
import { PresentRemote } from "./present-remote";

export function RemotePage({ id }: { id: string }) {
  const t = useT();
  return (
    <main aria-label={t("Fernbedienung der Präsentation", "Presentation remote")}>
      <PresentRemote id={id} onClose={() => location.assign("/")} />
    </main>
  );
}
