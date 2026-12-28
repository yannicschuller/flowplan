import { isOfflinePageKind, offlineTemplate, pageChange } from "@/modules/offline/offline-create";
import { isPendingPage } from "@/modules/ui/offline-pending";
import { newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { pageLocationHash } from "@/modules/ui/page-location";
import { proposalPayload } from "@/modules/ai/ui/ai-database";
import { queueNotebookImport } from "@/modules/notebooks/ui/pending-import";
import { deviceOffline, offlineNotice as offlineNoteText, showNotice } from "@/modules/ui/ui/ui";
import { QuickCapture } from "@/modules/capture/ui/quick-capture";
import type { PagesMoved } from "@/modules/databases/ui/page-to-record";
import { databaseChoicePayload, rememberDatabaseKind } from "@/modules/databases/ui/database-kind-picker";
import { newOfficeKinds, officeHash } from "@/modules/files/office-edit";
import { newOfficeFile } from "@/modules/files/office-client";
import { useOfficeStarts } from "@/modules/office/ui/starts";
import { NewPageDialog } from "@/modules/documents/ui/new-page-dialog";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { encryptTitle, openSpace } from "@/modules/auth/ui/e2ee-store";
import { ENCRYPTED_TITLE } from "@/modules/auth/e2ee";
import { queueDrawioOpen } from "@/modules/drawio/editor-session";
import { CATALOG_LOCALE, catalogNow, TasksToDatabase, PageToRecord, PagesToRecords, DroppedFilesToRecords } from "../lazy-views";
import { typeAhead } from "@/modules/editor-kit/typed-ahead";
import { runWorkspaceAction } from "../background-tasks";
import type { ShellModel } from "../shell-model";
export function NewPageDialogs({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, core, dialogs, env, newPageDraft, newPageFlow, pageOpening, pageSelection, prefs, titleFocus, view } = shell;
  const { filePages, filesDrop, pickFilePages, setFilesDrop } = addPageFlow;
  const { act, boot, mutate, notify, notifyError, offlineQueue, online, pageId, refreshInBackground } = core;
  const { capture, setCapture, setE2eeDialog, setTasksToDatabase, setToRecord, setToRecords, tasksToDatabase, toRecord, toRecords } = dialogs;
  const { t } = env;
  const { aiCreate, aiProposal, create, databaseChoice, newKind, newOffice, newOfficeStart, newTitle, notebookPdf, parent, parentRow, setAiCreate, setAiProposal, setCreate, setDatabaseChoice, setNewKind, setNewOffice, setNewOfficeStart, setNewTitle, setNotebookPdf, setParent, setParentRow, setSpaceId, setTemplates, setTemplatesFor, spaceId } = newPageDraft;
  const { createScope, savedTemplate, setSavedTemplate, setStarterTemplate, setSuggestedTitle, setTemplateValues, starterTemplate, suggestedTitle, templateFields, templateRequest, templateValues } = newPageFlow;
  const { openPage } = pageOpening;
  const { clearSelection, pagesLabel } = pageSelection;
  const { featureShown, uiAi } = prefs;
  const { newPageShown } = titleFocus;
  const { activePages, canCreate, e2eeState } = view;
  // What a new office file can start with (modules/office/ui/starts.ts).
  const officeStartsOf = useOfficeStarts(boot.instance?.office);
  const leaveOffice = () => {
    setNewOffice(null);
    setNewOfficeStart(null);
  };
  return (
    <>
      <NewPageDialog
        open={create}
        onClose={() => {
          setCreate(false);
          leaveOffice();
        }}
        boot={{ workspace: boot.workspace, spaces: boot.spaces, ai: uiAi }}
        title={newTitle}
        onTitle={setNewTitle}
        officeKinds={canCreate && !parentRow && featureShown("folders") && !boot.spaces.find((s) => s.id === spaceId)?.encrypted ? newOfficeKinds(boot.instance?.office) : []}
        office={newOffice}
        officeStarts={newOffice ? officeStartsOf(newOffice) : []}
        officeStart={newOfficeStart}
        onOfficeStart={setNewOfficeStart}
        onOffice={(kind) => {
          setNewOffice(kind);
          setNewOfficeStart(null);
          setStarterTemplate(null);
          setSavedTemplate(null);
          if (suggestedTitle !== null && newTitle === suggestedTitle) setNewTitle("");
          setSuggestedTitle(null);
        }}
        kind={newKind}
        onKind={(kind) => {
          leaveOffice();
          setNewKind(kind);
          setStarterTemplate(null);
          setSavedTemplate(null);
          // The template's name goes with it, a name typed by hand stays.
          if (suggestedTitle !== null && newTitle === suggestedTitle) setNewTitle("");
          setSuggestedTitle(null);
        }}
        template={
          savedTemplate
            ? { name: savedTemplate.name }
            : starterTemplate
              ? { name: catalogNow()[starterTemplate]?.name ?? "" }
              : null
        }
        titleFromTemplate={suggestedTitle !== null && newTitle === suggestedTitle}
        onTemplateTitle={(name) => {
          if (newTitle.trim() && newTitle !== suggestedTitle) return;
          setNewTitle(name);
          setSuggestedTitle(name);
        }}
        templateValues={
          savedTemplate && templateFields?.length
            ? {
                fields: templateFields,
                values: templateValues,
                members: boot.members,
                onChange: (key, value) => setTemplateValues((values) => ({ ...values, [key]: value })),
              }
            : null
        }
        onTemplates={() => {
          const request = templateRequest.current;
          if (!request || !createScope) return;
          loadCatalog(CATALOG_LOCALE).then(() => {
            if (request.signal.aborted) return;
            setTemplatesFor({ spaceId: createScope.spaceId, parent: createScope.parent });
            setCreate(false);
            leaveOffice();
            setTemplates(true);
          }).catch(notifyError);
        }}
        databaseChoice={databaseChoice}
        onDatabaseChoice={setDatabaseChoice}
        aiCreate={aiCreate}
        onAiCreate={setAiCreate}
        aiProposal={aiProposal}
        onAiProposal={setAiProposal}
        onNotebookPdf={setNotebookPdf}
        onUploadFiles={
          canCreate && !parentRow
            ? () => {
                setCreate(false);
                pickFilePages(spaceId, parent, newKind === "database" && !starterTemplate && !savedTemplate);
              }
            : undefined
        }
        spaceId={spaceId}
        onSpace={(id) => {
          setSpaceId(id);
          setParent(null);
          setParentRow(null);
        }}
        onOpenDuplicate={(id, rowId) => {
          setCreate(false);
          runWorkspaceAction(openPage(id, rowId ? { pageId: id, rowId } : undefined));
        }}
        onError={notifyError}
        onSubmit={async (e) => {
          e.preventDefault();
          if (newOffice) {
            if (deviceOffline()) return showNotice(offlineNoteText());
            const first = { document: t("Neues Textdokument", "New text document"), sheet: t("Neue Tabelle", "New spreadsheet"), slides: t("Neue Präsentation", "New presentation") }[newOffice];
            try {
              // Into the folder the dialog was opened for, else the space's "Office".
              const under = parent ? boot.pages.find((p) => p.id === parent && p.kind === "folder") : undefined;
              const start = newOfficeStart && officeStartsOf(newOffice).find((s) => s.id === newOfficeStart)?.name;
              const made = await newOfficeFile(under ? { pageId: under.id } : { spaceId }, newOffice, newTitle.trim() || start || first, newOfficeStart);
              setCreate(false);
              setNewTitle("");
              leaveOffice();
              refreshInBackground();
              if (boot.instance?.office?.own) location.hash = officeHash(made.id);
              else location.hash = pageLocationHash({ pageId: made.pageId });
            } catch (error) {
              notifyError(error);
            }
            return;
          }
          // Where the caret goes once the page is open: with a name into the
          // first line of the text – of a page without one (a database, a
          // whiteboard …) to the end of the title – without a name into the
          // title.
          const caretFor = (kind: string) => (!newTitle.trim() ? "title" : kind === "document" ? "text" : "title-end");
          // Offline – or below a page made offline that the server does not
          // have yet – the page is made on this device and created once the
          // connection is back (#370). Not offline: journals, dashboards,
          // workflows, saved templates, AI databases, PDF notebooks, pages
          // of encrypted spaces: they need the server, the note says so.
          const space = boot.spaces.find((s) => s.id === spaceId);
          if (deviceOffline() || (parent && isPendingPage(parent))) {
            const catalog = catalogNow();
            const starter = starterTemplate ? catalog[starterTemplate] : undefined;
            const kind = starter?.kind ?? newKind;
            const local =
              isOfflinePageKind(kind) &&
              !savedTemplate &&
              !space?.encrypted &&
              !parentRow &&
              !(starterTemplate && !offlineTemplate(starterTemplate, starter)) &&
              !(kind === "notebook" && notebookPdf) &&
              !(kind === "database" && !starterTemplate && (aiCreate || databaseChoice.startsWith("template:")));
            if (!local) {
              showNotice(offlineNoteText());
              return;
            }
            const id = crypto.randomUUID();
            offlineQueue.addPage(
              pageChange({
                id,
                workspaceId: boot.workspace.id,
                spaceId,
                parentId: parent,
                kind,
                title: newTitle.trim() || starter?.name || t("Ohne Titel", "Untitled"),
                databaseKind: kind === "database" && !starterTemplate ? databaseChoice : undefined,
                starter: starterTemplate && starter ? { key: starterTemplate, template: starter } : undefined,
                newId: () => crypto.randomUUID(),
                key: newIdempotencyKey(),
                at: Date.now(),
              }),
            );
            if (kind === "database" && !starterTemplate) rememberDatabaseKind(databaseChoice);
            setNotebookPdf(null);
            setCreate(false);
            setAiCreate(false);
            setAiProposal(null);
            const typing = typeAhead();
            runWorkspaceAction(openPage(id));
            typing.into(caretFor(kind), newPageShown(id));
            return;
          }
          // A failure shows inside this dialog, with "Retry" submitting again.
          const form = e.currentTarget;
          // Encrypted titles: the page starts with the placeholder, then
          // gets its title encrypted in the browser.
          const titleEncrypted = !!(boot.spaces.find((s) => s.id === spaceId))?.encrypt_titles;
          if (titleEncrypted && !e2eeState.unlocked) return setE2eeDialog("unlock");
          const typing = typeAhead();
          const result = await act({
            action: "page.create",
            workspaceId: boot.workspace.id,
            spaceId,
            parentId: parent,
            ...(!!parent && !!parentRow && { parentRowId: parentRow }),
            title: titleEncrypted ? ENCRYPTED_TITLE : newTitle.trim() || savedTemplate?.name || (starterTemplate && catalogNow()[starterTemplate]?.name) || t("Ohne Titel", "Untitled"),
            kind: newKind,
            // A workflow's schedule and "today" in the creator's time zone,
            // as the {{Heute}} of a page template (#653).
            ...((newKind === "workflow" || !!savedTemplate) && { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }),
            ...(savedTemplate
              ? {
                  templateId: savedTemplate.id,
                  // Decided for the space the template was chosen for; in
                  // another one the server's default.
                  ...(!!savedTemplate.meta && savedTemplate.metaSpace === spaceId && { meta: savedTemplate.meta }),
                  // The values typed under "Eigenschaftswerte" (#653): over
                  // the template's, before its placeholders are filled.
                  ...(!!templateFields && Object.keys(templateValues).length > 0 && { properties: templateValues }),
                }
              : { starterTemplate }),
            ...(newKind === "database" && !starterTemplate && !savedTemplate &&
              (aiCreate && aiProposal
                ? { aiDatabase: proposalPayload(aiProposal) }
                : databaseChoicePayload(databaseChoice))),
          }, () => form.requestSubmit());
          if (result?.id && titleEncrypted && newTitle.trim())
            try {
              await openSpace(spaceId);
              await act({ action: "e2ee.title", pageId: String(result.id), cipher: await encryptTitle(spaceId, String(result.id), newTitle.trim()) });
            } catch (error) {
              notifyError(error);
            }
          if (result?.id) {
            if (newKind === "notebook" && notebookPdf && !savedTemplate) queueNotebookImport(String(result.id), notebookPdf);
            // "Diagramm-Seite": draw.io opens for the new page's diagram.
            if (starterTemplate && catalogNow()[starterTemplate]?.openDiagram)
              queueDrawioOpen(String(result.id));
            setNotebookPdf(null);
            if (newKind === "database" && !starterTemplate && !savedTemplate && !aiCreate) rememberDatabaseKind(databaseChoice);
            setCreate(false);
            setAiCreate(false);
            setAiProposal(null);
            runWorkspaceAction(openPage(String(result.id)));
            typing.into(caretFor(starterTemplate ? (catalogNow()[starterTemplate]?.kind ?? newKind) : newKind), newPageShown(String(result.id)));
          } else {
            // Not created: the words typed on go into the name's field.
            const typed = typing.cancel();
            if (typed) setNewTitle(newTitle + typed);
          }
        }}
      />
      {toRecord && (
        <PageToRecord
          pageId={toRecord.pageId}
          databaseId={toRecord.databaseId}
          onClose={() => setToRecord(null)}
          onError={notifyError}
          onMoved={(db, rowId) => {
            setToRecord(null);
            notify(t("Als Eintrag in die Datenbank verschoben.", "Moved into the database as a record."));
            refreshInBackground();
            window.dispatchEvent(new Event("flowplan:pages-changed"));
            location.hash = pageLocationHash({ pageId: db, rowId });
          }}
        />
      )}
      {toRecords && (
        <PagesToRecords
          workspaceId={boot.workspace.id}
          pageIds={toRecords.pageIds}
          databaseId={toRecords.databaseId}
          titleOf={(id) => activePages.find((p) => p.id === id)?.title ?? ""}
          onClose={() => setToRecords(null)}
          onError={notifyError}
          onMoved={(moved: PagesMoved) => {
            setToRecords(null);
            clearSelection();
            const done = t(`${pagesLabel(moved.records.length)} als Einträge in die Datenbank verschoben.`, `${pagesLabel(moved.records.length)} moved into the database as records.`);
            const skipped = moved.skipped.length;
            notify(skipped ? `${done} ${t(`${pagesLabel(skipped)} übersprungen.`, `${pagesLabel(skipped)} skipped.`)}` : done);
            refreshInBackground();
            window.dispatchEvent(new Event("flowplan:pages-changed"));
            if (moved.records.length) location.hash = pageLocationHash({ pageId: moved.id });
          }}
        />
      )}
      {filesDrop && (
        <DroppedFilesToRecords
          count={filesDrop.files.length}
          database={filesDrop.title}
          options={filesDrop.options}
          onClose={() => setFilesDrop(null)}
          onConfirm={(choice) => {
            filePages.upload(filesDrop.files, { spaceId: filesDrop.spaceId, parentId: null, record: { databaseId: filesDrop.databaseId, ...choice } });
            setFilesDrop(null);
          }}
        />
      )}
      {tasksToDatabase && pageId && (
        <TasksToDatabase
          pageId={pageId}
          act={act}
          onClose={() => setTasksToDatabase(false)}
          onError={notifyError}
          onDone={() => setTasksToDatabase(false)}
        />
      )}
      {capture && (
        <QuickCapture
          workspaceId={boot.workspace.id}
          online={online}
          onClose={() => setCapture(false)}
          mutate={mutate}
          onError={notifyError}
          onSaved={(pid, _rowId, offline) => {
            setCapture(false);
            if (offline) notify(t("Gespeichert auf diesem Gerät – wird erfasst, sobald die Verbindung zurück ist.", "Saved on this device – captured once the connection is back."));
            else {
              notify(t("Erfasst.", "Captured."));
              if (pageId === pid) refreshInBackground();
            }
          }}
        />
      )}
    </>
  );
}
