"use client";
// The options of a select or multi-select in a list field or as
// checkboxes, by section where the property has them (#2144,
// lib/option-sections.ts); the search of a cell is components/option-picker.tsx.
import { Fragment, type ReactNode } from "react";
import { groupOptions, sectionValue, type OptionGroup, type OptionSection } from "@/lib/option-sections";
import type { Field } from "@/lib/types";
import { useT } from "./i18n";

// The sections with options; an empty one only where a filter has it
// (`keep`), so that it can be taken out again.
function shownGroups(field: Field, keep?: (section: OptionSection) => boolean): OptionGroup[] | null {
  const empty = keep ? (field.optionSections || []).filter((s) => !s.options.length && keep(s)) : [];
  const groups = groupOptions(field);
  return groups && [...empty.map((section) => ({ section, options: [] })), ...groups];
}

// The <option>s of a <Select>. `whole`: a filter, which takes a section as
// one value too; `value` is the chosen one.
export function OptionItems({ field, whole = false, value }: { field: Field; whole?: boolean; value?: string }) {
  const t = useT();
  const items = (options: readonly string[]) =>
    options.map((o) => (
      <option key={o} value={o}>
        {o}
      </option>
    ));
  const groups = shownGroups(field, (s) => whole && value === sectionValue(s.id));
  if (!groups) return <>{items(field.options || [])}</>;
  return (
    <>
      {groups.map(({ section, options }) => (
        <optgroup key={section?.id ?? ""} label={section?.name ?? t("Ohne Abschnitt", "No section")}>
          {whole && section && <option value={sectionValue(section.id)}>{t(`${section.name} (ganzer Abschnitt)`, `${section.name} (whole section)`)}</option>}
          {items(options)}
        </optgroup>
      ))}
    </>
  );
}

// Checkboxes: `item` is the one of an option, `head` what stands above a
// section's in place of its name.
export function OptionChecks({
  field,
  item,
  head,
  keep,
}: {
  field: Field;
  item: (option: string) => ReactNode;
  head?: (section: OptionSection) => ReactNode;
  keep?: (section: OptionSection) => boolean;
}) {
  const t = useT();
  const groups = shownGroups(field, keep);
  const items = (options: readonly string[]) => options.map((o) => <Fragment key={o}>{item(o)}</Fragment>);
  if (!groups) return <>{items(field.options || [])}</>;
  return (
    <>
      {groups.map(({ section, options }) => {
        const name = section?.name ?? t("Ohne Abschnitt", "No section");
        return (
          <div key={section?.id ?? ""} className="option-check-group" role="group" aria-label={name}>
            <div className="option-check-head">{section && head ? head(section) : name}</div>
            {items(options)}
          </div>
        );
      })}
    </>
  );
}
