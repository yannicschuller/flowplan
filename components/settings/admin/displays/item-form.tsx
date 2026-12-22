"use client";
// What a display shows (#1473): the type, then the page or database view
// (found by name on the server, only what this administrator may read), the
// rooms, or the texts of a welcome screen and QR codes.
import dynamic from "next/dynamic";
import { useEffect, useId, useState } from "react";
import { MagnifyingGlass, Plus } from "@phosphor-icons/react";
import type { AdminDisplayItem, DisplayTarget } from "@/lib/displays/admin";
import type { ItemConfig } from "@/lib/displays/store";
import type { DisplayItemType } from "@/lib/displays/types";
import { useT } from "../../../i18n";
import { Select } from "../../../select";
import { SettingsBlock, SettingsFooter, SettingsGroup, SettingsRow } from "../../../settings-dialog";
import { api } from "../../../ui";
import { typeNames } from "./names";

const MediaPickerDialog = dynamic(() => import("../../../media-picker"), { ssr: false });

export type ItemDraft = { type: DisplayItemType; config: ItemConfig; title: string };
const TYPES: DisplayItemType[] = ["dashboard", "announcements", "calendar", "board", "page", "picture", "roomPlan", "welcome", "qr"];
type Qr = { title: string; text: string; qr: string };

export function ItemForm({
  workspaceId,
  rooms,
  initial,
  onDone,
  onCancel,
}: {
  workspaceId: string;
  rooms: { id: string; name: string }[];
  initial: AdminDisplayItem | null;
  onDone: (draft: ItemDraft) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const id = useId();
  const names = typeNames(t);
  const [type, setType] = useState<DisplayItemType>(initial?.type ?? "dashboard");
  const start = initial?.config;
  const [target, setTarget] = useState<{ page: DisplayTarget; viewId: string } | null>(null);
  const [roomIds, setRooms] = useState<string[]>(start && "roomIds" in start ? start.roomIds : rooms.map((r) => r.id));
  const [welcome, setWelcome] = useState(start && "headline" in start ? { ...start, guests: start.guests.join("\n") } : { headline: t("Willkommen", "Welcome"), guests: "", text: "" });
  const [codes, setCodes] = useState<Qr[]>(start && "items" in start ? start.items : [{ title: "", text: "", qr: "" }]);
  const [picking, setPicking] = useState(false);
  const picture = "imageFileId" in welcome ? welcome.imageFileId : undefined;
  const byPage = !["roomPlan", "welcome", "qr"].includes(type);
  const byView = ["board", "calendar", "announcements"].includes(type);
  const guests = welcome.guests
    .split("\n")
    .map((g) => g.trim())
    .filter(Boolean);
  const draft: ItemDraft | null = byPage
    ? target && (!byView || target.viewId)
      ? { type, title: target.page.title, config: byView ? { pageId: target.page.id, viewId: target.viewId } : { pageId: target.page.id } }
      : null
    : type === "roomPlan"
      ? roomIds.length
        ? { type, title: names.roomPlan, config: { roomIds } }
        : null
      : type === "welcome"
        ? welcome.headline.trim()
          ? { type, title: welcome.headline.trim(), config: { ...welcome, headline: welcome.headline.trim(), text: welcome.text.trim(), guests } }
          : null
        : codes.every((c) => c.title.trim() && c.qr.trim())
          ? { type, title: names.qr, config: { items: codes } }
          : null;
  return (
    <form
      className="display-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft) onDone(draft);
      }}
    >
      <SettingsGroup>
        <SettingsRow label={t("Was", "What")} htmlFor={`${id}-type`}>
          <Select
            id={`${id}-type`}
            value={type}
            onChange={(e) => {
              setType(e.target.value as DisplayItemType);
              setTarget(null);
            }}
          >
            {TYPES.filter((x) => x !== "roomPlan" || rooms.length || type === "roomPlan").map((x) => (
              <option key={x} value={x}>
                {names[x]}
              </option>
            ))}
          </Select>
        </SettingsRow>
        {byPage && <TargetPicker key={type} workspaceId={workspaceId} type={type} value={target} onPick={setTarget} />}
        {type === "roomPlan" && (
          <SettingsBlock className="display-choices">
            {rooms.map((r) => (
              <label key={r.id} className="checkbox-label">
                <input type="checkbox" checked={roomIds.includes(r.id)} onChange={(e) => setRooms(e.target.checked ? [...roomIds, r.id] : roomIds.filter((x) => x !== r.id))} />
                {r.name}
              </label>
            ))}
          </SettingsBlock>
        )}
        {type === "welcome" && (
          <>
            <SettingsRow label={t("Überschrift", "Heading")} htmlFor={`${id}-headline`} wide>
              <input id={`${id}-headline`} maxLength={120} value={welcome.headline} onChange={(e) => setWelcome({ ...welcome, headline: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("Gäste", "Guests")} hint={t("Ein Name pro Zeile, höchstens zwölf.", "One name per line, at most twelve.")} htmlFor={`${id}-guests`} wide>
              <textarea id={`${id}-guests`} rows={3} value={welcome.guests} onChange={(e) => setWelcome({ ...welcome, guests: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("Text", "Text")} htmlFor={`${id}-text`} wide>
              <textarea id={`${id}-text`} rows={3} maxLength={1000} value={welcome.text} onChange={(e) => setWelcome({ ...welcome, text: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("Bild", "Picture")} hint={t("Aus der Mediathek des Arbeitsbereichs.", "From the workspace's media library.")}>
              {picture && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="display-welcome-picture" src={`/api/files/${picture}`} alt={t("Gewähltes Bild", "Chosen picture")} />
              )}
              <button type="button" className="button compact" onClick={() => setPicking(true)}>
                {picture ? t("Bild ändern", "Change picture") : t("Bild auswählen", "Choose picture")}
              </button>
              {picture && (
                <button type="button" className="button compact" onClick={() => setWelcome({ headline: welcome.headline, guests: welcome.guests, text: welcome.text })}>
                  {t("Bild entfernen", "Remove picture")}
                </button>
              )}
            </SettingsRow>
            {picking && (
              <MediaPickerDialog
                open
                workspaceId={workspaceId}
                pageId=""
                filters={["images"]}
                intro={t("Bilder aus allen Seiten, die du lesen kannst. Das Display zeigt das Bild, solange du es lesen darfst.", "Pictures from all pages you can read. The display shows the picture as long as you may read it.")}
                choose={async (item) => ({ id: item.id, url: item.url, name: item.name, mime: item.mime, size: item.size })}
                onPick={(file) => {
                  setWelcome({ ...welcome, imageFileId: file.id });
                  setPicking(false);
                }}
                onClose={() => setPicking(false)}
              />
            )}
          </>
        )}
        {type === "qr" &&
          codes.map((code, i) => {
            const set = (patch: Partial<Qr>) => setCodes(codes.map((c, j) => (j === i ? { ...c, ...patch } : c)));
            return (
              <SettingsBlock key={i} className="display-qr">
                <input aria-label={t("Titel", "Title")} placeholder={t("Titel, z. B. Gäste-WLAN", "Title, e.g. guest Wi-Fi")} maxLength={80} value={code.title} onChange={(e) => set({ title: e.target.value })} />
                <input aria-label={t("Text", "Text")} placeholder={t("Text darunter (optional)", "Text below it (optional)")} maxLength={200} value={code.text} onChange={(e) => set({ text: e.target.value })} />
                <input aria-label={t("Inhalt des QR-Codes", "Content of the QR code")} placeholder="https://" maxLength={1000} value={code.qr} onChange={(e) => set({ qr: e.target.value })} />
                {codes.length > 1 && (
                  <button type="button" className="text-button display-add" onClick={() => setCodes(codes.filter((_, j) => j !== i))}>
                    {t("Code entfernen", "Remove code")}
                  </button>
                )}
              </SettingsBlock>
            );
          })}
        {type === "qr" && codes.length < 6 && (
          <SettingsBlock>
            <button type="button" className="button compact display-add" onClick={() => setCodes([...codes, { title: "", text: "", qr: "" }])}>
              <Plus size={16} aria-hidden />
              {t("Weiterer Code", "Another code")}
            </button>
          </SettingsBlock>
        )}
        <SettingsFooter>
          <button type="button" className="button" onClick={onCancel}>
            {t("Zurück", "Back")}
          </button>
          <button className="button primary" disabled={!draft || guests.length > 12}>
            {initial ? t("Übernehmen", "Apply") : t("Hinzufügen", "Add")}
          </button>
        </SettingsFooter>
      </SettingsGroup>
    </form>
  );
}

// A page of the display's workspace by name, and one of its views.
function TargetPicker({ workspaceId, type, value, onPick }: { workspaceId: string; type: DisplayItemType; value: { page: DisplayTarget; viewId: string } | null; onPick: (value: { page: DisplayTarget; viewId: string }) => void }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<DisplayTarget[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      () =>
        api<{ targets: DisplayTarget[] }>("/api/admin/displays", { action: "targets", workspaceId, type, query })
          .then((answer) => {
            if (!current) return;
            setFound(answer.targets);
            setError("");
          })
          .catch((e) => current && setError((e as Error).message)),
      query ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [workspaceId, type, query]);
  return (
    <>
      <SettingsBlock>
        <span className="admin-search">
          <MagnifyingGlass size={16} aria-hidden />
          <input type="search" aria-label={t("Seite suchen", "Search pages")} placeholder={t("Seite suchen …", "Search pages …")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </span>
        {error && <small role="alert">{error}</small>}
        {found && !found.length && !error && <small>{t("Nichts Passendes gefunden, das du lesen darfst.", "Nothing suitable found that you may read.")}</small>}
        {!!found?.length && (
          <div className="display-targets" role="radiogroup" aria-label={t("Seite", "Page")}>
            {found.map((page) => (
              <label key={page.id} className="sd-choice" data-active={value?.page.id === page.id}>
                <input type="radio" name={`${id}-page`} checked={value?.page.id === page.id} onChange={() => onPick({ page, viewId: page.views[0]?.id ?? "" })} />
                <span className="sd-choice-mark" aria-hidden="true" />
                <span className="sd-choice-text">
                  <strong>{page.title || t("Ohne Titel", "Untitled")}</strong>
                  <small>{page.place}</small>
                </span>
              </label>
            ))}
          </div>
        )}
      </SettingsBlock>
      {value && value.page.views.length > 1 && (
        <SettingsRow label={t("Ansicht", "View")} htmlFor={`${id}-view`}>
          <Select id={`${id}-view`} value={value.viewId} onChange={(e) => onPick({ page: value.page, viewId: e.target.value })}>
            {value.page.views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </SettingsRow>
      )}
    </>
  );
}
