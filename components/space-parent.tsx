"use client";
// Space settings → "Übergeordneter Bereich" (#2014): puts a space into
// another one, or back to the top level. The places and what a move changes
// about who sees the space come from the server ("space.moveCheck",
// lib/space-move.ts), so nothing is offered that "space.move" refuses.
import { useEffect, useId, useState } from "react";
import type { SpaceMoveCheck, SpaceMovePeople } from "@/lib/space-move";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { confirmAsk } from "./confirm-dialog";
import { useT } from "./i18n";
import { Select } from "./select";
import { SettingsRow } from "./settings-dialog";
import { ApiError, api } from "./ui";

type T = (de: string, en: string) => string;
// The space it lies in; id null: the top level.
export type SpaceParent = { id: string | null; name: string };

export function SpaceParentRow({ spaceId, current, value, disabled, onChange, onError }: { spaceId: string; current: SpaceParent; value: SpaceParent; disabled: boolean; onChange: (parent: SpaceParent) => void; onError: (message: string) => void }) {
  const t = useT();
  const hintId = useId();
  const [places, setPlaces] = useState<SpaceMoveCheck | null>(null),
    [closed, setClosed] = useState(false);
  useEffect(() => {
    let alive = true;
    api<SpaceMoveCheck>("/api/command", { action: "space.moveCheck", spaceId }).then(
      (answer) => alive && setPlaces(answer),
      (e) => {
        if (!alive) return;
        // Not for this person or this space (an encrypted one): no row.
        setClosed(true);
        if (!(e instanceof ApiError) || ![403, 404, 409].includes(e.status)) onError((e as Error).message);
      },
    );
    return () => {
      alive = false;
    };
  }, [spaceId, onError]);
  if (closed) return null;
  const spaces = places?.spaces ?? [];
  const elsewhere = spaces.some((s) => s.id !== current.id) || (!!current.id && !!places?.top);
  return (
    <SettingsRow
      label={t("Übergeordneter Bereich", "Parent space")}
      hintId={hintId}
      hint={
        places && !elsewhere
          ? t("Es gibt keinen anderen Platz für diesen Bereich.", "There is no other place for this space.")
          : t("Zieht mit allen Seiten und Unterbereichen um, sobald du speicherst.", "Moves with all its pages and sub-spaces once you save.")
      }
    >
      <Select
        aria-label={t("Übergeordneter Bereich", "Parent space")}
        aria-describedby={hintId}
        value={value.id ?? ""}
        disabled={disabled || !elsewhere}
        onChange={(event) => {
          const id = event.target.value || null;
          onChange(id === current.id ? current : { id, name: spaces.find((s) => s.id === id)?.name ?? "" });
        }}
      >
        {(!current.id || places?.top) && <option value="">{t("Kein übergeordneter Bereich", "No parent space")}</option>}
        {current.id && !spaces.some((s) => s.id === current.id) && <option value={current.id}>{current.name || t("Ein Bereich, den du nicht siehst", "A space you cannot see")}</option>}
        {spaces.map((s) => (
          <option key={s.id} value={s.id}>
            {[...s.path, s.name].join(" / ")}
          </option>
        ))}
      </Select>
    </SettingsRow>
  );
}

const people = (t: T, { total, names }: SpaceMovePeople) => {
  const more = total - names.length;
  return new Intl.ListFormat(LOCALE_TAG, { type: "conjunction" }).format([...names, ...(more ? [more === 1 ? t("1 weitere Person", "1 more person") : t(`${more} weitere Personen`, `${more} more people`)] : [])]);
};

// Asks before the move, naming what changes about access as the server
// computed it. `visibility`: as it is saved with the move. Null: cancelled;
// else whether the person could move the space back.
export async function askSpaceMove(t: T, space: { id: string; name: string }, to: SpaceParent, visibility: "team" | "private"): Promise<{ back: boolean } | null> {
  const { move } = await api<SpaceMoveCheck>("/api/command", { action: "space.moveCheck", spaceId: space.id, parentId: to.id, private: visibility === "private" });
  if (!move) return null;
  const lines = [
    to.id ? t(`„${space.name}“ nach „${to.name}“ verschieben?`, `Move “${space.name}” to “${to.name}”?`) : t(`„${space.name}“ auf die oberste Ebene verschieben?`, `Move “${space.name}” to the top level?`),
    move.access === "own"
      ? t("Der Bereich hat eigene Rechte: Nur wer dort eingetragen ist, sieht ihn.", "The space has access of its own: only those listed there see it.")
      : move.access === "parent"
        ? t(`Danach gelten die Rechte von „${to.name}“, auch in Unterbereichen ohne eigene Rechte.`, `The access of “${to.name}” then applies, also in sub-spaces without access of their own.`)
        : t("Danach sehen ihn alle Mitglieder des Arbeitsbereichs, samt Unterbereichen ohne eigene Rechte.", "All members of the workspace then see it, including sub-spaces without access of their own."),
  ];
  const { change } = move;
  if (!change) lines.push(t("Wer dadurch Zugriff bekommt oder verliert, steht hier nicht, weil du die Zugriffslisten nicht einsehen darfst.", "Who gets or loses access is not shown here because you may not see the access lists."));
  else {
    const list = [
      change.gains.total > 0 && t(`Zugriff bekommen: ${people(t, change.gains)}`, `Get access: ${people(t, change.gains)}`),
      change.loses.total > 0 && t(`Zugriff verlieren: ${people(t, change.loses)}`, `Lose access: ${people(t, change.loses)}`),
      change.writes.total > 0 && t(`Dürfen dann auch bearbeiten: ${people(t, change.writes)}`, `May then also edit: ${people(t, change.writes)}`),
      change.reads.total > 0 && t(`Dürfen dann nur noch lesen: ${people(t, change.reads)}`, `May then only read: ${people(t, change.reads)}`),
    ].filter((line) => typeof line === "string");
    lines.push(list.length ? list.join("\n") : t("Am Zugriff ändert sich für niemanden etwas.", "Access changes for nobody."));
  }
  if (move.ai === "opens") lines.push(t("Danach darf die KI diesen Bereich lesen. Bisher sperrt ihn ein übergeordneter Bereich für KI.", "AI can then read this space. Until now it is closed to AI by a space above it."));
  if (move.ai === "closes") lines.push(t("Danach darf die KI diesen Bereich nicht mehr lesen, denn der neue Platz ist für KI gesperrt.", "AI can then no longer read this space, because its new place is closed to AI."));
  if (move.git)
    lines.push(
      move.git.name
        ? t(`Der Git-Export von „${move.git.name}“ kopiert dann auch diesen Bereich in sein Repository.`, `The Git export of “${move.git.name}” then copies this space to its repository too.`)
        : t("Der Git-Export eines übergeordneten Bereichs kopiert dann auch diesen Bereich in sein Repository.", "The Git export of a space above then copies this space to its repository too."),
    );
  if (move.emergency) lines.push(t("Deine Vertrauenspersonen können ihn dann lesen, sobald ihr Notfallzugriff freigegeben ist.", "Your trusted contacts can then read it once their emergency access is granted."));
  if (move.account) lines.push(t("Der oberste Bereich dort ist privat: Wird das Konto gelöscht, dem er gehört, verschwindet dieser Bereich mit.", "The top space there is private: if the account it belongs to is deleted, this space goes with it."));
  if (to.id) lines.push(t(`Wer „${to.name}“ verwaltet, verwaltet dann auch diesen Bereich.`, `Whoever manages “${to.name}” then manages this space too.`));
  if (!move.back) lines.push(t("Zurück verschieben kannst du ihn danach nicht selbst.", "You cannot move it back yourself afterwards."));
  return (await confirmAsk(lines.join("\n\n"), t("Verschieben", "Move"))) ? { back: move.back } : null;
}
