"use client";
// Pages and records that name this page or record without linking to it;
// "Verlinken" turns the first mention there into a link.
import { documentError, documentFailed, useDocumentScope } from "./document-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { CaretDown, CaretRight, LinkSimple } from "@phosphor-icons/react";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { recordPart } from "@/modules/databases/record-context-client";

type Mention = { id: string; rowId?: string; pageTitle?: string; title: string; icon: string; snippet: string; alias?: string };

export function UnlinkedMentions({
  pageId,
  rowId,
  editable,
  onOpen,
  onLinked,
  onError,
}: {
  pageId: string;
  rowId?: string;
  editable: boolean;
  onOpen: (id: string, rowId?: string) => void;
  onLinked: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const current = useDocumentScope(JSON.stringify([pageId, rowId]));
  const load = useCallback((first = false) => {
      const own = () =>
        api<{ mentions: Mention[] }>(rowId ? `/api/pages/${pageId}/rows/${rowId}/unlinked` : `/api/pages/${pageId}/unlinked`);
      // A record's first load comes with the record view's other parts.
      return (first && rowId ? recordPart(pageId, rowId, "unlinked", own) : own())
        .then((result) => {
          if (current()) setMentions(result.mentions);
        })
        .catch(() => {
          if (current()) setMentions([]);
        });
    }, [pageId, rowId, current]);
  const scopeKey = JSON.stringify([pageId, rowId]);
  const [scopeSeen, setScopeSeen] = useState(scopeKey);
  if (scopeSeen !== scopeKey) {
    setScopeSeen(scopeKey);
    setBusy("");
    setMentions([]);
  }
  const loadFirst = useCallback(() => load(true), [load]);
  useAbortableTask(loadFirst, { onError: documentFailed });
  if (!mentions.length) return null;
  return (
    <section className="unlinked-mentions">
      <button type="button" className="unlinked-toggle inline-flex items-center gap-fixed-6 [font-weight:600]" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <CaretDown size={13} /> : <CaretRight size={13} />}
        {t("Nicht verlinkte Erwähnungen", "Unlinked mentions")}{" "}<small>{mentions.length}</small>
      </button>
      {open && (
        <ul>
          {mentions.map((mention) => (
            <li key={`${mention.id}-${mention.rowId || ""}`}>
              <button type="button" className="unlinked-page inline-flex items-center gap-fixed-6 [font-weight:550] [justify-self:start]" onClick={() => onOpen(mention.id, mention.rowId)}>
                <PageIcon name={mention.icon} size={15} />
                {mention.title}
                {mention.alias && <span className="alias-hit text-secondary-text [font-weight:400]"> · {mention.alias}</span>}
                {mention.pageTitle && <small className="muted">{mention.pageTitle}</small>}
              </button>
              <span className="unlinked-snippet col-1 [font-size:var(--text-md)]">{mention.snippet}</span>
              {editable && (
                <button
                  type="button"
                  className="button compact"
                  disabled={!!busy}
                  onClick={async () => {
                    setBusy(mention.rowId || mention.id);
                    const work = async () => {
                      try {
                        await api("/api/command", {
                          action: "mention.link",
                          pageId: mention.id,
                          rowId: mention.rowId,
                          targetId: pageId,
                          targetRowId: rowId,
                        });
                        if (!current()) return;
                        await load();
                        if (current()) onLinked();
                      } catch (e) {
                        if (current()) onError(documentError(e));
                      }
                    };
                    await work().finally(() => {
                      if (current()) setBusy("");
                    });
                  }}
                >
                  <LinkSimple size={14} /> {t("Verlinken", "Link||action")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
