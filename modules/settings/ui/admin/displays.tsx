"use client";
// Settings → Instance → Displays (#1473, modules/displays/admin.ts): the
// switches, pairing with the code a screen shows (also from its QR code:
// …/displays/pair/<code>), and the paired displays with their state, room
// and content (displays/shared.tsx, which members' own displays use too). A
// display opens in displays/edit.tsx.
import { useState } from "react";
import { Monitor } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState } from "@/modules/ui/ui/form-primitives";
import { showNotice } from "@/modules/ui/ui/ui";
import { useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { AdminStatus, FixLink, InstanceSwitch, useDocs, type StatusItem } from "./parts";
import { DisplayEditor } from "./displays/edit";
import { DisplayList, useDisplays, usePairing } from "./displays/shared";

const ENDPOINT = "/api/admin/displays";

export default function DisplaysSection() {
  const t = useT();
  const docs = useDocs();
  const { data: admin, onError } = useAdminData();
  const { view, post } = useDisplays(ENDPOINT, onError, admin?.settings.displays);
  const pairing = usePairing({ endpoint: ENDPOINT, post, home: { area: "admin", section: "displays" } });
  const [open, setOpen] = useState<string | null>(null);
  if (!view || !admin) return <AdminLoading />;

  const online = view.displays.filter((d) => d.status === "online").length;
  const away = view.displays.filter((d) => d.status === "offline").length;
  const items: StatusItem[] = [view.enabled ? { tone: "ok", label: t("Displays an", "Displays on") } : { tone: "off", label: t("Displays aus", "Displays off") }];
  if (view.enabled && view.displays.length) items.push({ tone: online ? "ok" : "off", label: t(`${online} online`, `${online} online`) });
  if (view.enabled && away) items.push({ tone: "warn", label: t(`${away} offline`, `${away} offline`) });
  const chosen = view.displays.find((d) => d.id === open) ?? null;
  return (
    <>
      <AdminStatus items={items} action={<FixLink href={docs("displays")}>{t("Anleitung", "Guide")}</FixLink>}>
        {t("Ein Display ist ein Gerät, keine Person: Es zeigt nur, was ihm hier zugewiesen ist.", "A display is a device, not a person: it only shows what is assigned to it here.")}{" "}
        <a href="#settings/instance/rooms">{t("Räume verwalten", "Manage rooms")}</a>
      </AdminStatus>
      <SettingGroup id="displays-switch" title={t("Displays", "Displays")}>
        <InstanceSwitch
          field="displays"
          label={t("Displays erlauben", "Allow displays")}
          description={t(
            "Aus: Nichts lässt sich koppeln, und gekoppelte Displays bekommen keine Inhalte mehr. Ihre Einstellungen bleiben.",
            "Off: nothing can be paired, and paired displays get no content any more. Their settings stay.",
          )}
        />
        {view.enabled && (
          <InstanceSwitch
            field="memberDisplays"
            label={t("Mitglieder dürfen eigene Displays koppeln", "Members may pair displays of their own")}
            description={t(
              "Unter Einstellungen → Offline & Geräte, bis zu zehn je Person, mit Inhalten, die sie selbst lesen dürfen. Gäste dürfen das nicht. Aus: Gekoppelte Displays laufen weiter.",
              "Under Settings → Offline & devices, up to ten per person, with content they may read themselves. Guests may not. Off: paired displays keep running.",
            )}
          />
        )}
      </SettingGroup>
      {view.enabled && (
        <SettingGroup
          id="pair"
          title={t("Display koppeln", "Pair a display")}
          description={t("Der Fernseher oder das Tablet zeigt einen Code mit acht Zeichen, zehn Minuten lang gültig.", "The TV or tablet shows a code of eight characters, valid for ten minutes.")}
          actions={pairing.error}
        >
          {pairing.rows({
            view,
            onPaired: (id) => {
              showNotice(t("Display gekoppelt. Lege jetzt fest, was es zeigt.", "Display paired. Now choose what it shows."));
              setOpen(id);
            },
          })}
        </SettingGroup>
      )}
      <SettingGroup
        id="display-list"
        title={t("Gekoppelte Displays", "Paired displays")}
        description={t("Ein Display ohne Kontakt seit drei Minuten gilt als offline.", "A display without contact for three minutes counts as offline.")}
      >
        {view.displays.length ? (
          <DisplayList view={view} onOpen={setOpen} />
        ) : (
          <EmptyState icon={<Monitor size={18} />} title={t("Noch kein Display", "No display yet")}>
            {t("Öffne Flowplan auf dem Fernseher und gib den Code, den er zeigt, oben ein.", "Open Flowplan on the TV and enter the code it shows above.")}
          </EmptyState>
        )}
      </SettingGroup>
      {chosen && <DisplayEditor key={chosen.id} display={chosen} view={view} endpoint={ENDPOINT} post={post} onClose={() => setOpen(null)} />}
    </>
  );
}

