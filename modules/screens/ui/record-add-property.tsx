"use client";
// "+ Add a property" at the end of an open record's property list: a panel
// anchored to the row with a name field and the list of types. Nothing is
// created until a type is chosen (the property then appears in this record
// and in the database).
import { useRef, useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { fieldTypeIcon } from "@/modules/databases/ui/field-type-icon";
import { RecordPopover } from "./record-popover";

export type PropertyTypeChoice = { id: string; label: string };

export function RecordAddProperty({ types, onPick }: { types: PropertyTypeChoice[]; onPick: (type: string, name: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    setName("");
  };
  return (
    <>
      <button ref={button} type="button" className="record-add-property" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Plus size={14} aria-hidden />
        {t("Eigenschaft hinzufügen", "Add a property")}
      </button>
      <RecordPopover open={open} onClose={close} anchor={() => button.current} label={t("Eigenschaft hinzufügen", "Add a property")} className="record-add-property-popover">
        <input
          className="record-add-property-name"
          autoFocus
          value={name}
          maxLength={100}
          placeholder={t("Name der Eigenschaft", "Property name")}
          aria-label={t("Eigenschaftsname", "Property name")}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="record-add-property-heading">{t("Typ", "Type")}</div>
        <ul className="record-add-property-types">
          {types.map((type) => {
            const Icon = fieldTypeIcon(type.id);
            return (
              <li key={type.id}>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    const picked = name.trim();
                    close();
                    onPick(type.id, picked);
                  }}
                >
                  <Icon size={15} aria-hidden />
                  <span className="dropdown-item-label">{type.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </RecordPopover>
    </>
  );
}
