"use client";
import { useT } from "./i18n";
import { useEffect, useRef, useState } from "react";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type NodeViewProps,
} from "@tiptap/react";
import dynamic from "next/dynamic";
import { loadView } from "@/components/load-view";
import { LinkedDatabase } from "@/lib/document-schema";
import type { Page, User, Role } from "@/lib/types";
import type { DatabaseData } from "./database-view";
import { api, ApiError, apiWithTag, PageIcon } from "./ui";
import { shownPageIcon } from "@/lib/page-link-icons";
import { LoadState } from "./load-state";
import { ViewSkeleton } from "./skeleton";
import { useEditorEditable } from "./editor-editable";
import { useInstantChanges } from "./use-instant-changes";
import { usePacedReload } from "./use-paced-reload";
import { useUnlockWatch } from "./use-unlock-watch";
import { linkedDatabaseAccess, readingAllows } from "@/lib/embed-access";
import { unresolvedThisRecord } from "@/lib/this-record";
import { LINKED_SEARCH_EVENT, linkedBlockOptions } from "@/lib/linked-block-options";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { ArrowSquareOut, Check, DotsThree, MagnifyingGlass, Trash } from "@phosphor-icons/react";
import { safeCollisionPadding } from "./safe-area";
import { registerLinkedDatabase } from "./linked-database-registry";
import { linkedUrl, takeLinked } from "./linked-preload";
import { freshDatabase, NewDatabaseTitle } from "./new-database-block";
const DatabaseView = dynamic(() => loadView(() => import("./database-view")), {
  ssr: false,
  loading: () => <ViewSkeleton />,
});
export type LinkedEditorContext = {
  pageId: string;
  // Set when the host is a record document.
  rowId?: string;
  userId: string;
  pages: Page[];
  members: User[];
  generation: string;
  update: () => string;
  receive: (state: string) => void;
};
type LinkedData = DatabaseData & {
  page: Page;
  role: Role;
  hostRole: Role;
  hostLocked: boolean;
  sourceVersion: number;
};
// The server's own no (no access any more, the database gone), unlike an
// answer that did not come or a session that ended.
const refused = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500 && ![401, 408, 429].includes(error.status);
const MESSAGE_MS = 10_000;
export function LinkedDatabaseView({
  node,
  extension,
  deleteNode,
  editor,
  updateAttributes,
}: NodeViewProps) {
  const t = useT();
  const context = () =>
    (extension.options.context as () => LinkedEditorContext)();
  const host = context().pageId,
    hostRow = context().rowId,
    block = String(node.attrs.id);
  const [data, setData] = useState<LinkedData | null>(null),
    // Of a change or the title: goes with the next one or after a while
    // (MESSAGE_MS), not with a reload that comes meanwhile.
    [error, setError] = useState(""),
    // Why the database itself did not come; null while it loads.
    [failed, setFailed] = useState<unknown>(null);
  // Just made here (components/new-database-block.tsx): its title is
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
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const ask = () => setSearchRequest((n) => n + 1);
    el.addEventListener(LINKED_SEARCH_EVENT, ask);
    return () => el.removeEventListener(LINKED_SEARCH_EVENT, ask);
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
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [error]);
  const lockedRef = useRef(false);
  lockedRef.current = !!access?.reading;
  const { shown, run } = useInstantChanges(data, { id: context().userId, name: context().members.find((m) => m.id === context().userId)?.name ?? "" });
  const sequence = useRef(0),
    // Changes on their way to the server, one after the other: each answer
    // brings the data, one overtaken by the next would take its change back.
    busy = useRef(0),
    sending = useRef<Promise<unknown>>(Promise.resolve()),
    // Asked for while a change was on its way: loaded after it.
    missed = useRef(false),
    alive = useRef(true),
    // The ETag of the data shown (unchanged, the server sends nothing).
    tag = useRef<string | null>(null);
  async function read() {
    if (busy.current) {
      missed.current = true;
      return;
    }
    const request = ++sequence.current;
    try {
      const url = linkedUrl(host, block, hostRow);
      // The first answer may have been loaded with the document (components/linked-preload.ts).
      const next = await (takeLinked<LinkedData>(url) ?? apiWithTag<LinkedData>(url, tag.current));
      if (alive.current && request === sequence.current) {
        if (next) {
          setData(next.data);
          tag.current = next.tag;
        }
        setFailed(null);
      }
    } catch (error) {
      if (alive.current && request === sequence.current) {
        // Whatever is open in it (a record, a cell being typed in) stays
        // over a failed refresh; the next one brings it up to date.
        if (refused(error)) {
          setData(null);
          setError("");
          tag.current = null;
        }
        setFailed(error);
      }
    }
  }
  // The views are kept in the document: as it has them now, changed here or
  // by somebody else, but not in the data yet.
  const behind = !!data && String(node.attrs.version) !== String(data.database.version);
  const load = usePacedReload(read, {
    pages: [String(node.attrs.source), ...Object.keys(data?.related ?? {})],
    // A failed refresh is tried again soon: what it was asked for is missing.
    // So is a block the server does not know yet (409), but not a database
    // one may not see (any more).
    settled: data ? !behind && failed === null : refused(failed) && (failed as ApiError).status !== 409,
  });
  useEffect(() => {
    alive.current = true;
    // A new block: asked for once the server has it.
    const start = freshDatabase(block)?.saved;
    if (start) void start.then(() => {
        if (alive.current) void load();
      });
    else void load();
    window.addEventListener("focus", load);
    return () => {
      alive.current = false;
      sequence.current++;
      window.removeEventListener("focus", load);
    };
  }, [host, hostRow, block, load]);
  // The text around it may be written again (or no longer): whether its
  // views may be changed comes with the data. And the document's views.
  useEffect(() => {
    if (!tag.current) return;
    const timer = setTimeout(() => void load(), 300);
    return () => clearTimeout(timer);
  }, [editorEditable, load]);
  useEffect(() => {
    if (!behind) return;
    const timer = setTimeout(() => void load(), 300);
    return () => clearTimeout(timer);
  }, [behind, node.attrs.version, load]);
  // Behind a protection or a journal PIN: closed as soon as the unlock ends.
  useUnlockWatch(data, load);
  // Shown in the page: its "+ Eigenschaft" can offer this database's
  // properties for formulas, relations and rollups (#853).
  const sourceId = data?.page.id,
    sourceTitle = data?.page.title;
  useEffect(() => {
    if (!sourceId) return;
    return registerLinkedDatabase({ block, host, hostRow, source: sourceId, title: sourceTitle || "" });
  }, [block, host, hostRow, sourceId, sourceTitle]);
  useEffect(() => {
    if (named !== null && named === sourceTitle) setNamed(null);
  }, [named, sourceTitle]);
  async function mutate(mutation: Record<string, unknown>) {
    if (!data) throw new Error(t("Datenquelle wird geladen.", "Loading data source."));
    // Reading mode (#1347): the records stay editable, the views as saved.
    if (lockedRef.current && !readingAllows(mutation.action))
      throw new Error(t("Im Lesemodus lassen sich die Ansichten nicht ändern.", "In reading mode the views cannot be changed."));
    // Imported records go to the source itself: a linked command is another
    // one each time, so after a lost answer they would be added once more
    // (lib/upload-retry.ts importRun).
    if (mutation.action === "rows.import") {
      const added = await api("/api/command", mutation);
      void load();
      return added;
    }
    // A record of a related database, made in the relation picker (#1517):
    // a linked command only reaches this view's own source.
    if (mutation.action === "row.create" && typeof mutation.pageId === "string" && mutation.pageId !== data.page.id) {
      const created = await api("/api/command", mutation);
      await load();
      return created;
    }
    busy.current++;
    ++sequence.current;
    setError("");
    const send = async () => {
      const current = context();
      const response = await api<{
        data: LinkedData;
        tag?: string;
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
      if (alive.current) {
        setData(response.data);
        tag.current = response.tag ?? null;
      }
      return response.result;
    };
    try {
      return await run({ ...mutation, pageId: data.page.id }, () => {
        const turn = sending.current.then(send);
        sending.current = turn.catch(() => {});
        return turn;
      });
    } catch (error) {
      // Refused, often because of somebody else's change: only a change that
      // went through brings the data with it.
      missed.current = true;
      throw error;
    } finally {
      busy.current--;
      if (!busy.current && missed.current) {
        missed.current = false;
        void load();
      }
    }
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
              className="icon-button linked-database-handle"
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
      <header className="linked-database-header">
        <span>{t("Verknüpfte Datenbank", "Linked database")}</span>
        {naming && (
          <NewDatabaseTitle
            editor={editor as Editor}
            block={block}
            onNamed={(title) => {
              setNaming(false);
              setNamed(title);
              setError("");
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
        <div className="linked-database-error" role="status">
          {error}
          <button
            className="button compact"
            onClick={() => {
              setError("");
              void load();
            }}
          >
            {t("Erneut laden", "Reload")}
          </button>
        </div>
      )}
      {!data && (
        <LoadState
          size="sm"
          error={failed}
          onRetry={() => {
            setFailed(null);
            void load();
          }}
        >
          <ViewSkeleton />
        </LoadState>
      )}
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
        <div className="linked-database-body">
          <DatabaseView
            data={shown ?? data}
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
