"use client";
import { commandAnswerSchema } from "@/modules/shared/command-answer";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { databaseError, reportDatabaseError, useLatestRequest } from "./database-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { loadHost, type Hosts } from "@/modules/ui/host-slots";
import { LinkedDatabase } from "@/modules/document-model/document-schema";
import type { Page, MemberProfile, Role } from "@/modules/shared/types";
import type { DatabaseData } from "@/modules/database-model/database-data";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { ViewSkeleton } from "@/modules/ui/ui/skeleton";
import { useEditorEditable } from "@/modules/editor-kit/ui/editor-editable";
import { linkedDatabaseAccess, readingAllows } from "@/modules/databases/embed-access";
import { unresolvedThisRecord } from "@/modules/database-model/this-record";
import { LINKED_SEARCH_EVENT, linkedBlockOptions } from "@/modules/database-model/linked-block-options";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowSquareOut, Check, DotsThree, MagnifyingGlass, Trash } from "@phosphor-icons/react";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { registerLinkedDatabase } from "./linked-database-registry";
import { linkedUrl, takeLinked } from "./linked-preload";
import { freshDatabase, NewDatabaseTitle } from "./new-database-block";
const DatabaseView = dynamic(() => loadView(() => loadHost("databaseView")), {
  ssr: false,
  loading: () => <ViewSkeleton />,
});
export type LinkedEditorContext = {
  pageId: string;
  // Set when the host is a record document.
  rowId?: string;
  userId: string;
  pages: Page[];
  members: MemberProfile[];
  generation: string;
  update: () => string;
  receive: (state: string) => void;
};
type DatabaseMutation = Parameters<Hosts["databaseView"]["default"]>[0]["mutate"];
type LinkedData = DatabaseData & {
  page: Page;
  role: Role;
  hostRole: Role;
  hostLocked: boolean;
  sourceVersion: number;
};
function LinkedDatabaseView({
  node,
  extension,
  deleteNode,
  editor,
  updateAttributes,
}: NodeViewProps) {
  const t = useT();
  const context = (): LinkedEditorContext => extension.options.context();
  const host = context().pageId,
    hostRow = context().rowId,
    block = String(node.attrs.id);
  const [data, setData] = useState<LinkedData | null>(null),
    [error, setError] = useState("");
  // Just made here (modules/databases/ui/new-database-block.tsx): its title is
  // written first; `named`: shown until the data has it.
  const [naming, setNaming] = useState(() => !!freshDatabase(block)),
    [named, setNamed] = useState<string | null>(null);
  // Block options (#852): compact (no header, no toolbar) and full width;
  // without a frame (#1347): the header and toolbar stay.
  const { compact, fullWidth, borderless } = linkedBlockOptions(node.attrs);
  // "Suchen" from the block menu or the handle of a compact block: each
  // request opens (and focuses) the view's search field.
  const [searchRequest, setSearchRequest] = useState(0);
  const searching = useRef(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useSubscription(() => {
    const el = wrapper.current;
    const ask = () => setSearchRequest((n) => n + 1);
    el?.addEventListener(LINKED_SEARCH_EVENT, ask);
    return () => el?.removeEventListener(LINKED_SEARCH_EVENT, ask);
  }, []);
  // Reading mode keeps the embed's views as saved; its records stay
  // editable (issues #67, #1347).
  const editorEditable = useEditorEditable(editor);
  const access = data
    ? linkedDatabaseAccess({
        editorEditable,
        role: data.role,
        locked: !!data.page.locked,
        hostRole: data.hostRole,
        hostLocked: data.hostLocked,
      })
    : null;
  const lockedRef = useLiveRef(!!access?.reading);
  const busy = useRef(0);
  const url = useMemo(() => linkedUrl(host, block, hostRow), [host, block, hostRow]);
  const start = useLatestRequest(url);
  const load = useCallback(async () => {
    if (busy.current) return;
    const currentRequest = start();
    try {
      // The first answer may have been loaded with the document (modules/databases/ui/linked-preload.ts).
      const next = await (takeLinked<LinkedData>(url) ?? api<LinkedData>(url));
      if (currentRequest()) {
        setData(next);
        setError("");
      }
      return next;
    } catch (error) {
      if (currentRequest()) {
        setData(null);
        setError(databaseError(error));
      }
    }
  }, [url, start]);
  useSubscription(() => {
    let refreshing = false;
    let stopped = false;
    // A new block: asked for once the server has it.
    let saved = freshDatabase(block)?.saved;
    const refresh = () => {
      if (refreshing) return;
      refreshing = true;
      const answer = saved ? saved.then(() => (stopped ? undefined : load())) : load();
      saved = undefined;
      answer.finally(() => { refreshing = false; }).catch(reportDatabaseError);
    };
    refresh();
    const timer = setInterval(refresh, 2500);
    window.addEventListener("focus", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [block, load]);
  // Shown in the page: its "+ Eigenschaft" can offer this database's
  // properties for formulas, relations and rollups (#853).
  const sourceId = data?.page.id,
    sourceTitle = data?.page.title;
  useSubscription(() => {
    const unregister = sourceId ? registerLinkedDatabase({ block, host, hostRow, source: sourceId, title: sourceTitle || "" }) : undefined;
    return () => unregister?.();
  }, [block, host, hostRow, sourceId, sourceTitle]);
  if (named !== null && named === sourceTitle) setNamed(null);
  async function mutate(mutation: Parameters<DatabaseMutation>[0]) {
    if (!data) throw new Error(t("Datenquelle wird geladen.", "Loading data source."));
    // Reading mode (#1347): the records stay editable, the views as saved.
    if (lockedRef.current && !readingAllows(String(mutation.action)))
      throw new Error(t("Im Lesemodus lassen sich die Ansichten nicht ändern.", "In reading mode the views cannot be changed."));
    // A record of a related database, made in the relation picker (#1517):
    // a linked command only reaches this view's own source.
    if (mutation.action === "row.create" && !!mutation.pageId && mutation.pageId !== data.page.id) {
      const created = commandAnswerSchema.parse(await api("/api/command", mutation));
      await load();
      return created;
    }
    busy.current++;
    const currentRequest = start();
    setError("");
    const work = async () => {
      const current = context();
      const response = await api<{
        data: LinkedData;
        state: string;
        result: unknown;
      }>("/api/command", {
        action: "linked.command",
        pageId: host,
        rowId: hostRow,
        blockId: block,
        generation: current.generation,
        update: current.update(),
        sourceVersion: data.sourceVersion,
        mutation,
      });
      current.receive(response.state);
      if (currentRequest()) setData(response.data);
      return commandAnswerSchema.parse(response.result);
    };
    return await work().finally(() => {
      busy.current--;
    });
  }
  const current = context();
  const sourceLink = data ? `/#page=${data.page.id}` : undefined;
  return (
    <NodeViewWrapper
      ref={wrapper}
      className={`linked-database${access?.reading ? " reading" : ""}${compact ? " compact" : borderless ? " borderless" : ""}${fullWidth ? " full-width" : ""}`}
      data-linked-view={block}
      data-reading={access?.reading ? "" : undefined}
      contentEditable={false}
    >
      {/* Compact (#852): no header; editors reach the options through a
          small handle that shows on hover and on keyboard focus. */}
      {compact && editorEditable && (
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger asChild>
            <button
              type="button"
              className="icon-button linked-database-handle z-3"
              aria-label={t("Optionen der verknüpften Datenbank", "Linked database options")}
              title={t("Optionen der verknüpften Datenbank", "Linked database options")}
            >
              <DotsThree size={18} weight="bold" aria-hidden />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent
              collisionPadding={safeCollisionPadding()}
              className="dropdown"
              align="end"
              sideOffset={4}
              onCloseAutoFocus={(e) => {
                // "Suchen": the focus stays in the search field.
                if (!searching.current) return;
                searching.current = false;
                e.preventDefault();
              }}
            >
              <Dropdown.Item
                className="dropdown-item"
                onSelect={() => {
                  searching.current = true;
                  setSearchRequest((n) => n + 1);
                }}
              >
                <MagnifyingGlass size={15} aria-hidden />
                {t("Suchen", "Search")}
              </Dropdown.Item>
              {sourceLink && (
                <Dropdown.Item className="dropdown-item" onSelect={() => (location.hash = sourceLink.slice(2))}>
                  <ArrowSquareOut size={15} aria-hidden />
                  {t("Datenquelle öffnen", "Open data source")}
                </Dropdown.Item>
              )}
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.CheckboxItem className="dropdown-item" checked onCheckedChange={() => updateAttributes({ compact: false })}>
                <Check size={15} aria-hidden />
                {t("Kompakt", "Compact")}
              </Dropdown.CheckboxItem>
              <Dropdown.CheckboxItem className="dropdown-item" checked={fullWidth} onCheckedChange={(on) => updateAttributes({ fullWidth: on === true })}>
                <Check size={15} aria-hidden className={fullWidth ? undefined : "invisible-check"} />
                {t("Volle Breite", "Full width")}
              </Dropdown.CheckboxItem>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item danger" onSelect={deleteNode}>
                <Trash size={15} aria-hidden />
                {t("Entfernen", "Remove")}
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
      {!compact && (
      <header className="linked-database-header flex items-center gap-fixed-12 flex-wrap mb-fixed-12 [font-size:var(--text-sidebar)] text-muted-foreground">
        <span>{t("Verknüpfte Datenbank", "Linked database")}</span>
        {naming && (
          <NewDatabaseTitle
            editor={editor}
            block={block}
            onNamed={(title) => {
              setNaming(false);
              setNamed(title);
            }}
            onError={setError}
          />
        )}
        {data && !naming && (
          <a href={`/#page=${data.page.id}`} title={t("Datenquelle öffnen", "Open data source")}>
            {/* The database's own icon (#96), in place of the plain link symbol. */}
            <span className="page-link-icon" aria-hidden="true">
              <span className="page-link-glyph">
                <PageIcon name={shownPageIcon(data.page.icon, "database")} size={14} />
              </span>
            </span>
            {named ?? data.page.title} ↗
          </a>
        )}
        {/* No "Entfernen" here (#1347): the block goes like any other,
            by keyboard or from its block menu (the six dots). */}
      </header>
      )}
      {error && (
        <div className="linked-database-error flex flex-wrap items-center gap-fixed-12 p-[theme(--spacing-fixed-12)_0]" role="status">
          {error}
          <button className="button compact" onClick={() => load()}>
            {t("Erneut laden", "Reload")}
          </button>
        </div>
      )}
      {!data && !error && <ViewSkeleton />}
      {data &&
        data.database.views.some((v) =>
          unresolvedThisRecord(v, data.database.fields, data.thisRecord),
        ) && (
          <p className="linked-database-note muted" role="note">
            {t(
              "Der Filter „Dieser Eintrag“ wirkt nur im Inhalt eines Eintrags der verknüpften Datenbank. Hier steht er für keinen Eintrag.",
              "The “This record” filter only works in the content of a record of the related database. Here it stands for no record.",
            )}
          </p>
        )}
      {data && access && (
        <div className="linked-database-body min-w-[0]">
          <DatabaseView
            data={data}
            page={data.page}
            userId={current.userId}
            members={current.members}
            pages={current.pages}
            editable={access.editable}
            viewEditable={access.viewEditable}
            allowFieldChanges={false}
            compact={compact}
            personalTarget={{ pageId: host, rowId: hostRow, blockId: block }}
            searchRequest={searchRequest}
            mutate={mutate}
            onRefresh={load}
            onError={setError}
          />
        </div>
      )}
    </NodeViewWrapper>
  );
}
export function linkedDatabaseNode(context: () => LinkedEditorContext) {
  return LinkedDatabase.extend({
    addOptions() {
      return { context };
    },
    addNodeView() {
      return ReactNodeViewRenderer(LinkedDatabaseView, {
        stopEvent: () => true,
        // On the block's outer element (a direct child of the editor for a
        // block at the top level): "Volle Breite" leaves the text column
        // there (app/globals.css). Always both values – the renderer only
        // sets attributes, it never removes one.
        attrs: ({ node }) => {
          const options = linkedBlockOptions(node.attrs);
          return { "data-full-width": String(options.fullWidth), "data-compact": String(options.compact) };
        },
      });
    },
  });
}
