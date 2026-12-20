"use client";
// "Begriffe für Umsteiger" / "Terms for switchers" (#1374): the term table of
// the introduction's step "So heißt das hier" (components/onboarding-import.tsx,
// lib/migration-glossary.ts) again at any time, for any tool – Settings →
// Über Flowplan. The documentation has the same lists (migrate-glossary).
import { useState } from "react";
import { Translate } from "@phosphor-icons/react";
import { MIGRATION_SOURCES } from "@/lib/migration-sources";
import type { GlossaryTool } from "@/lib/migration-glossary";
import { docsLanguage } from "@/lib/i18n";
import { useLocale, useT } from "./i18n";
import { Modal } from "./ui";
import { Select } from "./select";
import { TermsTable } from "./onboarding-import";

// The button of the row "Begriffe für Umsteiger" (components/settings/user/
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
            <Select value={tool} onChange={(e) => setTool(e.target.value as GlossaryTool)}>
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
