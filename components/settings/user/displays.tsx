"use client";
// Settings → Offline & Geräte → Displays (#1516, lib/displays/member.ts): the
// TV at home and other displays a member paired themselves, on the
// administration's building blocks (../admin/displays/). Hidden where there
// are none to have; whoever comes with a display's code reads why.
import { useEffect, useState } from "react";
import type { AdminDisplay } from "@/lib/displays/admin";
import { useT } from "../../i18n";
import { confirmDanger } from "../../confirm-dialog";
import { SaveState, SettingGroup, useSaveState } from "../../settings-ui";
import { showNotice } from "../../ui";
import { DisplayEditor } from "../admin/displays/edit";
import { DisplayList, linkedCode, useDisplays, usePairing } from "../admin/displays/shared";
import { useUserSettings } from "../user-context";

const ENDPOINT = "/api/displays";

export default function OwnDisplays() {
  const t = useT();
  const { boot } = useUserSettings();
  const [asked, setAsked] = useState(() => !!linkedCode());
  // A code scanned while the page is open.
  useEffect(() => {
    const follow = () => linkedCode() && setAsked(true);
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  if (boot.instance?.ownDisplays) return <Displays />;
  if (!asked) return null;
  return (
    <SettingGroup id="displays" title={t("Displays", "Displays")}>
      <p className="setting-note">
        {t(
          "Du kannst hier kein Display koppeln: Deine Verwaltung hat das ausgeschaltet, oder du bist nur als Gast dabei. Frag deine Verwaltung.",
          "You can't pair a display here: your administrators switched this off, or you are only a guest. Ask your administrators.",
        )}
      </p>
    </SettingGroup>
  );
}

function Displays() {
  const t = useT();
  const { boot, onRefresh } = useUserSettings();
  const [error, setError] = useState("");
  const { view, post } = useDisplays(ENDPOINT, setError);
  const pairing = usePairing({ endpoint: ENDPOINT, post, home: { area: "settings", section: "devices" } });
  const [open, setOpen] = useState<string | null>(null);
  const [status, run] = useSaveState();
  const remove = async (d: AdminDisplay) => {
    if (
      await confirmDanger(
        t(`${d.name} entfernen? Das Display meldet sich ab; Playlist und Zeitplan gehen mit.`, `Remove ${d.name}? The display signs out; its playlist and schedule go with it.`),
        t("Entfernen", "Remove"),
      )
    )
      await run(() => post({ action: "remove", id: d.id }));
  };
  const chosen = view?.displays.find((d) => d.id === open) ?? null;
  return (
    <>
      <SettingGroup
        id="displays"
        title={t("Displays", "Displays")}
        description={
          <>
            {t(
              "Zeig Dashboards, Kalender und Dokumente auf deinem Fernseher, Apple TV oder Tablet. Öffne dort Flowplan und gib den Code ein, den es zeigt.",
              "Show dashboards, calendars and documents on your TV, Apple TV or tablet. Open Flowplan there and enter the code it shows.",
            )}
            {boot.user.isAdmin && (
              <>
                {" "}
                <a href="#settings/instance/displays">{t("Alle Displays der Instanz", "All displays of the instance")}</a>
              </>
            )}
          </>
        }
        actions={pairing.error ?? (status.state === "error" && <SaveState status={status} />)}
      >
        {!view ? (
          <p className="setting-note" role="status">
            {error || t("Wird geladen …", "Loading …")}
          </p>
        ) : (
          <>
            {view.pairing ? (
              pairing.rows({
                view,
                anchor: "pair",
                onPaired: (id) => {
                  showNotice(t("Display gekoppelt. Lege jetzt fest, was es zeigt.", "Display paired. Now choose what it shows."));
                  setOpen(id);
                  // Pages offer "Show on a display" from now on.
                  void onRefresh();
                },
              })
            ) : (
              <p className="setting-note">
                {view.enabled
                  ? t(
                      "Koppeln und Ändern sind für dich ausgeschaltet. Deine Displays laufen weiter; du kannst sie hier entfernen.",
                      "Pairing and changing are switched off for you. Your displays keep running; you can remove them here.",
                    )
                  : t(
                      "Displays sind auf dieser Instanz ausgeschaltet und zeigen nichts. Du kannst deine hier entfernen.",
                      "Displays are switched off on this instance and show nothing. You can remove yours here.",
                    )}
              </p>
            )}
            {view.pairing && view.displays.length > 0 && (
              <p className="setting-note">
                {t(
                  "Dokumente und Whiteboards zeigst du dort direkt von der Seite aus: „⋯ → Auf Bildschirm zeigen …“.",
                  "Show documents and whiteboards there right from the page: “⋯ → Show on a display …”.",
                )}
              </p>
            )}
            {view.displays.length > 0 && <DisplayList view={view} onOpen={setOpen} onRemove={(d) => void remove(d)} />}
            {view.pairing && !view.displays.length && (
              <p className="setting-note">
                {t("Im Browser eines Fernsehers öffnest du dafür die Adresse dieser Instanz mit „/display“ am Ende.", "In a TV's browser, open this instance's address with “/display” at the end.")}
              </p>
            )}
          </>
        )}
      </SettingGroup>
      {chosen && view && <DisplayEditor key={chosen.id} display={chosen} view={view} endpoint={ENDPOINT} post={post} onClose={() => setOpen(null)} />}
    </>
  );
}
