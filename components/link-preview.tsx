"use client";
import { pdfPageLink } from "@/lib/pdf-clip";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { layerHost, takeEscape } from "./layer-host";
import { FOCUSABLE } from "./dialog-focus";
import { api, PageIcon } from "./ui";
import { shownPageIcon } from "@/lib/page-link-icons";
import { linkTargetInfo } from "./page-link-icons-store";
import { foreignPageLink, parsePageLocation, pageLocationHash, inAppPageHash, inAppSettingsHash } from "@/lib/page-location";
import { knownPage } from "./page-link-icons-store";
import { stepOf } from "@/lib/history-nav";
import { linkedTerm } from "./vocabulary-store";
import { revealSpoiler } from "./reveal-spoiler";
import { openFromCard, openModeOf, requestOpen, type OpenMode } from "@/lib/open-place";
import type { ContactCardData } from "@/lib/contacts-io";
import { ContactAvatar } from "./contacts";
import type { IssuePreviewResult } from "@/lib/issue-preview";
import { enableIssueLinks, isIssueLink, issuePreviewOf, IssueCardBody, loadIssuePreview } from "./issue-links-store";
import { setMentionPeople } from "./person-mentions";

type Preview = {
  id: string;
  title: string;
  icon: string;
  kind: "document" | "database" | "record";
  space: string;
  excerpt: string;
  rows: number;
  rowId?: string;
  updatedAt: string;
};
type Card =
  | { kind: "page"; rect: DOMRect; preview: Preview | null; error?: string }
  // A link to a record of a contacts database (issue #64).
  | { kind: "contact"; rect: DOMRect; contact: ContactCardData }
  // `focus`: opened with the keyboard, which goes into it.
  | { kind: "person"; rect: DOMRect; name: string; email: string; focus: boolean }
  // A link to an issue, pull request or merge request (#654).
  | { kind: "issue"; rect: DOMRect; result: IssuePreviewResult | null };

// Where the page location begins in a link to a page of this instance; -1
// for everything else, links to another Flowplan included.
const elsewhere = (href: string) => foreignPageLink(href, location.origin, knownPage);
// "#library/…" (a library's book or chapter in a block, #1980) and the other
// screens are places of this window as well.
const ownHashAt = (href: string) => (elsewhere(href) ? -1 : /^#./.test(href) && stepOf(href) ? 0 : href.indexOf("#page="));
// Ctrl/⌘-click (or the middle button) on a page link: a new tab, with Shift
// the other frame (#279, lib/open-place.ts; components/frame-tabs.tsx
// answers). False when nobody took it (phones) – then as before.
export function openInTab(href: string, mode: OpenMode, origin: Element | null = null) {
  const hash = ownHashAt(href);
  return hash >= 0 && requestOpen(href.slice(hash), mode, origin);
}
// A plain click inside the right frame goes there, not to the main view.
const inSideFrame = (origin: Element | null) => !!origin?.closest?.(".split-pane");
export function openReference(href: string, event?: MouseEvent) {
  if (!href) return;
  const hash = ownHashAt(href);
  const origin = (event?.target as Element | null) ?? null;
  if (hash >= 0 && !(event?.metaKey || event?.ctrlKey)) {
    if (inSideFrame(origin) && requestOpen(href.slice(hash), "here", origin)) return;
    location.hash = href.slice(hash);
    return;
  }
  if (hash >= 0 && event && openInTab(href, openModeOf(event), origin)) return;
  const settings = event?.metaKey || event?.ctrlKey ? null : inAppSettingsHash(href, location.href);
  if (settings) {
    location.hash = settings;
    return;
  }
  if (href.startsWith("/") && !href.startsWith("//") && !event?.metaKey) {
    location.assign(href);
    return;
  }
  window.open(href, "_blank", "noopener,noreferrer");
}
// A mentioned person; in a comment only where it is read.
const PERSON = 'span[data-mention], span[data-comment-mention][role="button"]';
// The focus in a card goes back to its link or mention; in a text being
// written that is the text.
function leave(card: Element | null, link: Element | null) {
  if (card?.contains(document.activeElement)) (link?.closest<HTMLElement>('[contenteditable="true"]') ?? (link as HTMLElement | null))?.focus({ preventScroll: true });
}
// Hover cards for page links and person mentions in documents, comments and
// database cells. Previews are fetched once per page and respect permissions.
export function LinkPreview({
  members,
}: {
  members: { id: string; name: string; email: string }[];
}) {
  const t = useT();
  const [card, setCard] = useState<Card | null>(null);
  const cache = useRef(new Map<string, Preview | string>());
  // Block links (#88): the block's text in place of the page's beginning.
  const blocks = useRef(new Map<string, { text: string; found: boolean } | null>());
  // Records: their contact card, or null for records of other databases.
  const contacts = useRef(new Map<string, ContactCardData | null>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<Element | null>(null);
  // Its card was closed with Escape: not again until it is left.
  const dismissed = useRef<Element | null>(null);
  const contactCard = useRef<HTMLDivElement>(null);
  // The person whose card a tap opened. A mouse that rests elsewhere (or the
  // pointer a browser makes up after a tap) does not close it: the next tap
  // or click beside it does.
  const tapped = useRef<Element | null>(null);
  // Read when a card opens, so a new member list (a refreshed bootstrap)
  // does not set the listeners up again: that dropped a card about to open
  // and kept its link as the current one, so hovering it showed nothing.
  const membersRef = useRef(members);
  membersRef.current = members;
  useLayoutEffect(() => setMentionPeople(members.map((m) => m.id)), [members]);
  useEffect(() => {
    const clear = () => {
      if (timer.current) clearTimeout(timer.current);
      const link = current.current;
      current.current = null;
      dismissed.current = null;
      tapped.current = null;
      leave(contactCard.current, link);
      setCard(null);
    };
    // False: nobody of this workspace.
    const showPerson = (target: Element, focus: boolean) => {
      const id = target.getAttribute("data-mention") || target.getAttribute("data-comment-mention");
      const member = membersRef.current.find((m) => m.id === id);
      if (member) setCard({ kind: "person", rect: target.getBoundingClientRect(), name: member.name, email: member.email, focus });
      return !!member;
    };
    const show = (target: Element) => {
      if (current.current === target || dismissed.current === target) return;
      if (timer.current) clearTimeout(timer.current);
      current.current = target;
      timer.current = setTimeout(async () => {
        // The link may be gone meanwhile (the page changed under it).
        if (!target.isConnected) return clear();
        if (target.matches(PERSON)) return void showPerson(target, false);
        const rect = target.getBoundingClientRect();
        // Pins on whiteboards (#1071) name their page or record in
        // data-page-preview: the same card as a link to it.
        const href = target.getAttribute("href") || target.getAttribute("data-page-preview") || "";
        if (isIssueLink(target) && !href.includes("#page=")) {
          setCard({ kind: "issue", rect, result: issuePreviewOf(href) ?? null });
          const result = await loadIssuePreview(href);
          if (current.current === target) setCard({ kind: "issue", rect, result: result ?? { url: href, error: "unavailable" } });
          return;
        }
        // A vocabulary's record shows its explanation (components/vocabulary-host.tsx).
        if (linkedTerm(target)) return;
        const location = parsePageLocation(href.slice(href.indexOf("#")));
        if (!location) return;
        if (location.rowId) {
          const key = `${location.pageId}:${location.rowId}`;
          let contact = contacts.current.get(key);
          if (contact === undefined) {
            contact = await api<{ card: ContactCardData | null }>(`/api/contacts?view=card&page=${location.pageId}&row=${location.rowId}`)
              .then((r) => r.card)
              .catch(() => null);
            contacts.current.set(key, contact);
          }
          if (contact) {
            if (current.current === target) setCard({ kind: "contact", rect, contact });
            return;
          }
        }
        const withBlock = async (preview: Preview): Promise<Preview> => {
          if (!location.blockId) return preview;
          const key = `${location.pageId}:${location.rowId || ""}:${location.blockId}`;
          let block = blocks.current.get(key);
          if (block === undefined) {
            block = await api<{ text: string; found: boolean; encrypted?: boolean }>(
              `/api/pages/${location.pageId}/blocks/${encodeURIComponent(location.blockId)}${location.rowId ? `?row=${location.rowId}` : ""}`,
            )
              .then((r) => (r.encrypted ? null : { text: r.text, found: r.found }))
              .catch(() => null);
            blocks.current.set(key, block);
          }
          if (!block) return preview;
          return { ...preview, excerpt: block.found ? block.text : t("Dieser Block existiert nicht mehr.", "This block no longer exists.") };
        };
        // A link to a record shows the record, not its database (#2146).
        const place = location.rowId ? `${location.pageId}:${location.rowId}` : location.pageId;
        const cached = cache.current.get(place);
        if (cached && typeof cached !== "string") {
          const shown = await withBlock(cached);
          if (current.current === target) setCard({ kind: "page", rect, preview: shown });
          return;
        }
        setCard({ kind: "page", rect, preview: null });
        try {
          const preview =
            cached === undefined
              ? await api<Preview>(`/api/pages/${location.pageId}/preview${location.rowId ? `?row=${location.rowId}` : ""}`)
              : null;
          if (!preview) throw new Error(String(cached));
          cache.current.set(place, preview);
          const shown = await withBlock(preview);
          if (current.current === target)
            setCard({ kind: "page", rect, preview: shown });
        } catch (e) {
          const message = (e as Error).message || t("Nicht verfügbar", "Not available");
          cache.current.set(place, message);
          if (current.current === target)
            setCard({ kind: "page", rect, preview: null, error: message });
        }
      }, 350);
    };
    // Page links, mentions, links to issues (#654) and pins on whiteboards (#1071).
    const previewTarget = (element: Element | null) => {
      const target = element?.closest?.(`a[href*="#page="], ${PERSON}, a[href^="https://"], [data-page-preview^="#page="]`) ?? null;
      // The open page's own name in the path: its card would only cover the page.
      if (target?.matches('a[aria-current="page"]')) return null;
      if (target?.matches("a[href]") && elsewhere(target.getAttribute("href") || "") && !isIssueLink(target)) return null;
      if (target?.matches('a[href^="https://"]') && !target.matches('a[href*="#page="]') && !isIssueLink(target)) return null;
      return target;
    };
    // Its link went from under the pointer (the next slide or flashcard): no
    // mouseout comes, what the pointer is on or presses next closes the card.
    const gone = () => !!current.current && !current.current.isConnected;
    const over = (event: Event) => {
      const target = previewTarget(event.target as Element | null);
      if (target && !target.closest(".sidebar, .link-preview")) show(target);
      else if (gone() && !contactCard.current?.contains(event.target as Node)) clear();
    };
    const out = (event: Event) => {
      const related = (event as MouseEvent).relatedTarget as Element | null;
      if (event.type === "mouseout" && tapped.current && tapped.current === current.current) return;
      if (related && (current.current ?? dismissed.current)?.contains(related))
        return;
      // A contact card can be entered (its links are clickable), a person's
      // with the keyboard.
      if (related && contactCard.current?.contains(related)) return;
      if (previewTarget(event.target as Element | null) || contactCard.current?.contains(event.target as Node)) clear();
    };
    // Links and mentions inside editable text do not react to clicks by
    // themselves: page links open the page, other links a new tab, people
    // show their card.
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      if (revealSpoiler(event)) return;
      const target = (event.target as Element | null)?.closest?.(
        `a[href], ${PERSON}`,
      );
      if (!target || target.closest(".sidebar, .link-preview")) return;
      // "Edit" below a file's card (#1664, office-edit-link.tsx) is a control,
      // no text: the browser opens its tab.
      if (target.matches("a[data-office-edit]")) return;
      // A link to a page of a PDF opens the side panel (pdf-viewer.tsx).
      if (pdfPageLink(target.getAttribute("href") || "")) return;
      // Opening a page removes the link before the pointer can leave it, so
      // no mouseout would ever close the card.
      if (target.matches('a[href*="#page="]') || isIssueLink(target)) clear();
      if (target.matches(PERSON)) {
        if (timer.current) clearTimeout(timer.current);
        current.current = null;
        dismissed.current = null;
        show(target);
        tapped.current = mouse ? null : target;
        return;
      }
      // Read-only text (reading mode, split view): Ctrl/⌘-click as well.
      if (
        (event.metaKey || event.ctrlKey) &&
        target.matches('a[href*="#page="]') &&
        !target.closest('[contenteditable="true"]') &&
        openInTab(target.getAttribute("href") || "", openModeOf(event), target)
      ) {
        event.preventDefault();
        return;
      }
      if (!target.closest('[contenteditable="true"]')) {
        // Read-only text in the app (locked pages, reading mode, pages and
        // records one may only read): links to pages, blocks and records
        // open here like in editable text, with history (#274) – their
        // stored target="_blank" would open a new tab (a new window in the
        // desktop app). Modifier clicks stay with the browser; presentations
        // are not left by a click.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (!target.matches('a[target="_blank"]') || target.closest(".presentation-document, .presenter-notes-text")) return;
        const settings = inAppSettingsHash(target.getAttribute("href") || "", location.href);
        const hash = settings || inAppPageHash(target.getAttribute("href") || "", location.href);
        if (!hash) return;
        event.preventDefault();
        if (!settings && inSideFrame(target) && requestOpen(hash, "here", target)) return;
        location.hash = hash;
        return;
      }
      const selection = window.getSelection();
      // Text selected in the link is no click on it. Ctrl/⌘-click makes the
      // editor select the clicked node: still a link click. A selection
      // elsewhere (a mention clicked before) stays when the click lands on
      // the link's icon, which the editor does not place the caret in.
      // A page link chip (#466) is one piece: the editor selects it on the
      // click, which is still a click on it (with Shift: extending the
      // selection).
      const chip = target.matches("a[data-page-link]");
      if (
        selection &&
        !selection.isCollapsed &&
        (chip ? event.shiftKey : selection.containsNode(target, true)) &&
        !(event.metaKey || event.ctrlKey)
      )
        return;
      event.preventDefault();
      openReference(target.getAttribute("href") || "", event);
    };
    // Enter and Space on a mentioned person (a button where one reads,
    // components/person-mentions.ts). In a text being written Enter does it
    // while the arrow keys have the mention selected, as with a date.
    const press = (event: KeyboardEvent) => {
      if ((event.key !== "Enter" && event.key !== " ") || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const at = event.target as HTMLElement | null;
      const selected = event.key === "Enter" && at?.isContentEditable ? at.querySelector("span[data-mention].ProseMirror-selectednode") : null;
      const target = at?.matches?.(`:is(${PERSON})[role="button"]`) ? at : selected;
      if (!target || !showPerson(target, true)) return;
      event.preventDefault();
      event.stopPropagation();
      if (timer.current) clearTimeout(timer.current);
      current.current = target;
      dismissed.current = null;
    };
    // Not every browser says with a click what clicked.
    let mouse = true;
    const down = (event: PointerEvent) => {
      mouse = event.pointerType === "mouse";
      const open = gone() || (tapped.current && tapped.current === current.current) ? current.current : null;
      if (open && !open.contains(event.target as Node) && !contactCard.current?.contains(event.target as Node)) clear();
    };
    document.addEventListener("keydown", press, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("click", click, true);
    document.addEventListener("mouseover", over);
    document.addEventListener("focusin", over);
    document.addEventListener("mouseout", out);
    document.addEventListener("focusout", out);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("hashchange", clear);
    return () => {
      window.removeEventListener("hashchange", clear);
      document.removeEventListener("keydown", press, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("mouseover", over);
      document.removeEventListener("focusin", over);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("focusout", out);
      window.removeEventListener("scroll", clear, true);
      if (timer.current) clearTimeout(timer.current);
      current.current = null;
    };
  }, []);
  // Escape closes the card (also one the pointer brought) and nothing below
  // it. Tab goes from the link into a contact's card and out again behind the
  // link: the card stands elsewhere in the page. So it does out of a
  // person's, which has nothing to go to.
  useEffect(() => {
    if (!card) return;
    if (card.kind === "person" && card.focus) contactCard.current?.focus({ preventScroll: true });
    const close = () => {
      const link = current.current;
      dismissed.current = link;
      current.current = null;
      leave(contactCard.current, link);
      setCard(null);
    };
    const untake = takeEscape(close);
    const tab = (event: KeyboardEvent) => {
      const box = contactCard.current;
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey || !box) return;
      const links = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = links.indexOf(document.activeElement as HTMLElement);
      if (document.activeElement === box) {
        // In a text being written Tab would indent.
        if (event.shiftKey || current.current?.closest('[contenteditable="true"]')) event.preventDefault();
        event.stopImmediatePropagation();
        close();
      } else if (at < 0) {
        if (event.shiftKey || !links.length || document.activeElement !== current.current) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        links[0].focus({ preventScroll: true });
      } else if (at === (event.shiftKey ? 0 : links.length - 1)) {
        // Forwards the browser goes on from the link.
        if (event.shiftKey) event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener("keydown", tab, true);
    return () => {
      untake();
      window.removeEventListener("keydown", tab, true);
    };
  }, [card]);
  // Issue links in view: their status (#654).
  useEffect(() => enableIssueLinks(), []);
  if (!card) return null;
  const top = Math.min(card.rect.bottom + 6, window.innerHeight - (card.kind === "contact" ? 220 : card.kind === "issue" ? 260 : 170)),
    left = Math.max(8, Math.min(card.rect.left, window.innerWidth - 328));
  if (card.kind === "issue") return <IssueCard top={top} left={left} result={card.result} />;
  if (card.kind === "contact") {
    const c = card.contact;
    const close = () => {
      current.current = null;
      setCard(null);
    };
    // In the frame its link stands in, like the link itself.
    const open = (event: React.MouseEvent) => {
      if (event.button > 1 || !openFromCard(event, pageLocationHash({ pageId: c.pageId, rowId: c.rowId }), current.current)) return;
      event.preventDefault();
      close();
    };
    // In the dialog of its link (a record): beside it the card could neither
    // be clicked nor take the focus.
    const host = layerHost(current.current);
    const box = (
      <div ref={contactCard} className="link-preview contact-preview" role="dialog" aria-label={c.name} style={{ top, left }} onMouseLeave={close}>
        <div className="contact-preview-head">
          <ContactAvatar name={c.name} photo={c.photo} size={40} />
          <span>
            <strong>{c.name || t("Ohne Titel", "Untitled")}</strong>
            {(c.position || c.company) && <small>{[c.position, c.company].filter(Boolean).join(" · ")}</small>}
          </span>
        </div>
        {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
        {(c.phone || c.mobile) && <a href={`tel:${(c.phone || c.mobile).replace(/[^\d+]/g, "")}`}>{c.phone || c.mobile}</a>}
        {c.missing && <small className="ldap-marker missing">{t("Nicht mehr im Verzeichnis", "No longer in directory")}</small>}
        <a
          className="contact-preview-open"
          href={`/${pageLocationHash({ pageId: c.pageId, rowId: c.rowId })}`}
          onClick={open}
          onAuxClick={open}
        >
          {t("Profil öffnen", "Open profile")} →
        </a>
      </div>
    );
    return host === document.body ? box : createPortal(box, host);
  }
  if (card.kind === "person") {
    const host = layerHost(current.current);
    const box = (
      <div ref={contactCard} className="link-preview" role="dialog" aria-label={card.name} tabIndex={-1} style={{ top, left }}>
        <strong>{card.name}</strong>
        <small>{card.email}</small>
      </div>
    );
    return host === document.body ? box : createPortal(box, host);
  }
  return (
    <div className="link-preview" role="tooltip" style={{ top, left }}>
      {card.preview ? (
        <>
          <strong>
            {/* The page's own icon, as it is now (#96). */}
            <PageIcon
              name={shownPageIcon(linkTargetInfo({ pageId: card.preview.id, rowId: card.preview.rowId })?.icon ?? card.preview.icon, card.preview.kind)}
              size={16}
            />
            {card.preview.title || t("Ohne Titel", "Untitled")}
          </strong>
          <small>
            {card.preview.space}
            {card.preview.kind === "database"
              ? (card.preview.rows === 1 ? t(" · 1 Eintrag", " · 1 record") : t(` · ${card.preview.rows} Einträge`, ` · ${card.preview.rows} records`))
              : ""}
          </small>
          {card.preview.excerpt && <p>{card.preview.excerpt}</p>}
        </>
      ) : (
        <small>{serverMessage(card.error) || t("Vorschau wird geladen …", "Loading preview …")}</small>
      )}
    </div>
  );
}

// The card of an issue link (#654): placed through custom properties.
function IssueCard({ top, left, result }: { top: number; left: number; result: IssuePreviewResult | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.style.setProperty("--preview-top", `${top}px`);
    ref.current?.style.setProperty("--preview-left", `${left}px`);
  }, [top, left]);
  return (
    <div ref={ref} className="link-preview issue-preview" role="tooltip">
      <IssueCardBody result={result} />
    </div>
  );
}
