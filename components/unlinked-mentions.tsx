"use client";
// Pages and records that name this page or record without linking to it;
// "Verlinken" turns the first mention there into a link.
import { useT } from "./i18n";
import { useCallback, useEffect, useState } from "react";
import { CaretRight, LinkSimple } from "@phosphor-icons/react";
import { api, PageIcon } from "./ui";
import { recordPart } from "@/lib/record-context-client";
import { useDiscoveryLists, useDiscoveryListsSaved } from "@/lib/discovery-lists-client";
import { DiscoveryGroups } from "./discovery-groups";

export type Mention = { id: string; rowId?: string; pageTitle?: string; title: string; icon: string; snippet: string; alias?: string; space?: { id: string; name: string } };
const busyKey = (mention: Mention) => mention.rowId || mention.id;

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
  // Another choice of what is left out (#2011): asked for again.
  const saved = useDiscoveryListsSaved();
  const load = useCallback(
    async (first = false) => {
      const own = () =>
        api<{ mentions: Mention[] }>(rowId ? `/api/pages/${pageId}/rows/${rowId}/unlinked` : `/api/pages/${pageId}/unlinked`);
      try {
        // A record's first load comes with the record view's other parts.
        setMentions((await (first && rowId ? recordPart(pageId, rowId, "unlinked", own) : own())).mentions);
      } catch {
        setMentions([]);
      }
    },
    [pageId, rowId],
  );
  useEffect(() => {
    void load(true);
  }, [load, saved]);
  if (!mentions.length) return null;
  return (
    <section className="unlinked-mentions">
      <button type="button" className="related-pages-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
        <span className="related-pages-label">{t("Nicht verlinkte Erwähnungen", "Unlinked mentions")}</span> <span className="related-pages-count">· {mentions.length}</span>
      </button>
      {open && (
        <MentionList
          mentions={mentions}
          target={{ pageId, rowId }}
          editable={editable}
          onOpen={onOpen}
          onError={onError}
          onLinked={async () => {
            await load();
            onLinked();
          }}
        />
      )}
    </section>
  );
}

// The mentions themselves, also in the block (#2011,
// components/page-blocks-view.tsx): cards with the sentence, or links.
export function MentionList({
  mentions,
  target,
  editable,
  onOpen,
  onLinked,
  onError,
}: {
  mentions: Mention[];
  target: { pageId: string; rowId?: string };
  editable: boolean;
  onOpen: (id: string, rowId?: string) => void;
  onLinked: () => unknown;
  onError: (message: string) => void;
}) {
  const t = useT();
  const { mentions: look } = useDiscoveryLists();
  const [busy, setBusy] = useState("");
  const link = async (mention: Mention) => {
    setBusy(busyKey(mention));
    try {
      await api("/api/command", { action: "mention.link", pageId: mention.id, rowId: mention.rowId, targetId: target.pageId, targetRowId: target.rowId });
      await onLinked();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <DiscoveryGroups list="mentions" items={mentions}>
      {(items, grouped) => (
        <ul className={look === "link" ? "unlinked-links" : undefined}>
          {items.map((mention) => (
            <li key={`${mention.id}-${mention.rowId || ""}`}>
              <button type="button" className="unlinked-page" title={look === "link" ? mention.snippet : undefined} onClick={() => onOpen(mention.id, mention.rowId)}>
                <PageIcon name={mention.icon} size={15} />
                {mention.title}
                {mention.alias && <span className="alias-hit"> · {mention.alias}</span>}
                {mention.pageTitle && grouped !== "database" && <small className="muted">{mention.pageTitle}</small>}
              </button>
              {look === "card" && <span className="unlinked-snippet">{mention.snippet}</span>}
              {editable && (
                <button type="button" className="button compact" disabled={busy === busyKey(mention)} onClick={() => void link(mention)}>
                  <LinkSimple size={14} /> {t("Verlinken", "Link||action")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </DiscoveryGroups>
  );
}
