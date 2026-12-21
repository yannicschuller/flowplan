"use client";
// "Begriffe für Umsteiger" / "Terms for switchers" (#1374): the term table of
// the introduction's step "So heißt das hier" (modules/onboarding/ui/onboarding-import.tsx,
// modules/import-export/migration-glossary.ts) again at any time, for any tool – Settings →
// Über Flowplan. The documentation has the same lists (migrate-glossary).
import { useState } from "react";
import { Translate } from "@phosphor-icons/react";
import { MIGRATION_SOURCES } from "@/modules/import-export/migration-sources";
import type { GlossaryTool } from "@/modules/import-export/migration-glossary";
import { docsLanguage } from "@/modules/i18n/i18n";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { TermsTable } from "@/modules/onboarding/ui/onboarding-import";

// The button of the row "Begriffe für Umsteiger" (modules/settings/ui/user/
// about.tsx) and its dialog.
export function MigrationTermsButton() {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<GlossaryTool>(MIGRATION_SOURCES[0].id);
  return (
    <>
      <button type="button" className="button" onClick={() => setOpen(true)}>
        <Translate size={16} aria-hidden />
        {t("Begriffe ansehen", "Show terms")}
      </button>
      {open && (
        <Modal open wide className="migration-terms-dialog" title={t("Begriffe für Umsteiger", "Terms for switchers")} onClose={() => setOpen(false)}>
          <label className="migration-terms-tool">
            {t("Werkzeug", "Tool")}
            <Select value={tool} onChange={(e) => setTool(MIGRATION_SOURCES.find((s) => s.id === e.target.value)?.id ?? tool)}>
              {MIGRATION_SOURCES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
          <TermsTable key={tool} source={tool} />
          <p className="muted small">
            <a href={`https://docs.flowplan.org/${docsLanguage(locale)}/migrate-glossary`} target="_blank" rel="noopener">
              {t("Alle Listen in der Dokumentation", "All lists in the documentation")}
            </a>
          </p>
        </Modal>
      )}
    </>
  );
}
