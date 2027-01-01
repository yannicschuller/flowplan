"use client";
// Settings → Darstellung & Sprache, below the switches of "Verwandte Seiten
// und Rückverweise": what these lists leave out and how they show the rest
// (#2011, lib/discovery-lists.ts). The person's own, on every device.
import { useState } from "react";
import { saveDiscoveryLists, useDiscoveryLists } from "@/lib/discovery-lists-client";
import type { DiscoveryLists } from "@/lib/discovery-lists";
import { useT } from "../../i18n";
import { Modal } from "../../ui";
import { SaveState, SettingRow, SwitchRow, useSaveState } from "../../settings-ui";
import { useUserSettings } from "../user-context";

export function DiscoveryListSettings() {
  const t = useT();
  const { boot, mutate } = useUserSettings();
  const lists = useDiscoveryLists();
  const [status, run] = useSaveState();
  const [choosing, setChoosing] = useState(false);
  const save = (patch: Partial<DiscoveryLists>) => void run(() => saveDiscoveryLists(mutate, patch));
  // Only spaces the person sees; choices about others (another workspace's)
  // stay as they are.
  const spaces = boot.spaces.filter((space) => !space.deleted_at);
  const shown = spaces.filter((space) => !lists.spaces.includes(space.id)).length;
  const choice = <T extends string>(name: string, label: string, value: T, options: readonly (readonly [T, string])[], onChange: (value: T) => void) => (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([option, text]) => (
        <label key={option} data-active={value === option}>
          <input type="radio" name={name} checked={value === option} onChange={() => onChange(option)} /> {text}
        </label>
      ))}
    </div>
  );
  const groupLabel = t("Listen gruppieren", "Group the lists");
  const spacesLabel = t("Bereiche in diesen Listen", "Spaces in these lists");
  const mentionsLabel = t("Darstellung der Erwähnungen", "Look of mentions");
  const recordsLabel = t("Platz in Einträgen", "Place in records");
  return (
    <>
      <SwitchRow
        anchor="discovery-linked"
        label={t("Schon in Eigenschaften Verknüpftes weglassen", "Leave out what properties already link")}
        description={t(
          "Einträge, die in einer Relation derselben Seite oder desselben Eintrags stehen, erscheinen nicht noch einmal in den drei Listen.",
          "Records named in a relation of the same page or record do not appear again in the three lists.",
        )}
        checked={lists.skipLinked}
        onChange={(skipLinked) => save({ skipLinked })}
      />
      <SettingRow anchor="discovery-spaces" label={spacesLabel} description={t("Seiten und Einträge aus ausgeschalteten Bereichen erscheinen in keiner der drei Listen.", "Pages and records from spaces turned off appear in none of the three lists.")}>
        <SaveState status={status} />
        <button type="button" className="button compact" aria-haspopup="dialog" onClick={() => setChoosing(true)}>
          {shown === spaces.length ? t("Alle Bereiche", "All spaces") : t(`${shown} von ${spaces.length} Bereichen`, `${shown} of ${spaces.length} spaces`)}
        </button>
      </SettingRow>
      <SettingRow anchor="discovery-group" label={groupLabel} description={t("Gruppen haben eine Anzahl und lassen sich einklappen.", "Groups have a count and can be folded.")}>
        {choice("discovery-group", groupLabel, lists.group, [["none", t("Nicht", "Not grouped")], ["space", t("Nach Bereich", "By space")], ["database", t("Nach Datenbank", "By database")]], (group) => save({ group }))}
      </SettingRow>
      <SettingRow anchor="discovery-mention-look" label={mentionsLabel} description={t("Nicht verlinkte Erwähnungen als Karte mit dem Satz oder nur als Link.", "Unlinked mentions as a card with the sentence or just as a link.")}>
        {choice("discovery-mention-look", mentionsLabel, lists.mentions, [["card", t("Karte", "Card")], ["link", "Link"]], (mentions) => save({ mentions }))}
      </SettingRow>
      <SettingRow anchor="discovery-record-place" label={recordsLabel} description={t("Wo die drei Listen in einem Eintrag stehen. Unter Seiten stehen sie immer unten.", "Where the three lists sit in a record. Below pages they are always at the bottom.")}>
        {choice("discovery-record-place", recordsLabel, lists.records, [["properties", t("Unter den Eigenschaften", "Below the properties")], ["bottom", t("Unter dem Inhalt", "Below the content")]], (records) => save({ records }))}
      </SettingRow>
      <Modal open={choosing} onClose={() => setChoosing(false)} title={spacesLabel}>
        <div className="discovery-spaces">
          {spaces.map((space) => (
            <SwitchRow
              key={space.id}
              label={space.name}
              checked={!lists.spaces.includes(space.id)}
              onChange={(on) => save({ spaces: on ? lists.spaces.filter((id) => id !== space.id) : [...lists.spaces, space.id] })}
            />
          ))}
        </div>
      </Modal>
    </>
  );
}
