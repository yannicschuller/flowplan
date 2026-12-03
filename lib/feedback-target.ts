// "Feedback geht an" (#846, Administration → Wartung & Hinweise): where the
// Feedback entries of the help menu, the phone's "Mehr" sheet and the
// command palette lead (lib/feedback.ts) – the Flowplan project on GitHub
// (default), a form of this instance, or nowhere ("off").
//
// The form is stored as its database page and form view
// (instance setting `feedbackForm`). An administrator chooses among the
// form views of databases they can read whose form is enabled
// ("Formular teilen → Formular aktivieren"); saving checks that again. If
// the form later disappears – the page deleted, the view removed or no
// longer a form, the form switched off, forms switched off for the
// instance – the entries behave as "off" and the administration says why
// (feedbackStatus `problem`), until another form is chosen.
//
// Each person learns only what they need (feedbackFor, in the boot data):
// the target, and with a form its token – only when they may fill it in
// (a public form: everyone signed in; a members-only one: the members of
// its workspace). Otherwise the menu says so instead of opening a 404.
import { HttpError } from "./auth";
import { all, one } from "./db";
import type { FeedbackView } from "./feedback";
import { instanceSettings, type InstanceSettings } from "./instance-settings";
import { moduleOff } from "./instance-modules";
import { inPinJournal } from "./journal-extras";
import { memberRole, pageRole } from "./permissions";
import type { Identity, Page, View } from "./types";

export type FeedbackFormRef = { pageId: string; viewId: string };
export type FeedbackFormProblem = "page gone" | "not a form" | "form disabled" | "forms off";
type FormRow = { token: string | null; enabled: number; internal: number };

type Resolved = { page: Page; view: View; form: FormRow } | { problem: FeedbackFormProblem; page?: Page };

// The chosen form as it stands now.
async function resolveForm(ref: FeedbackFormRef | null): Promise<Resolved> {
  if (!ref) return { problem: "page gone" };
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", ref.pageId);
  if (!page || page.deleted_at || page.kind !== "database") return { problem: "page gone" };
  const db = await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", page.id);
  let views: View[] = [];
  try {
    views = db ? (JSON.parse(db.views) as View[]) : [];
  } catch {}
  const view = Array.isArray(views) ? views.find((v) => v?.id === ref.viewId) : undefined;
  if (!view || view.type !== "form") return { problem: "not a form", page };
  if (await moduleOff("forms")) return { problem: "forms off", page };
  const form = await one<FormRow>("SELECT token,enabled,internal FROM forms WHERE page_id=?", page.id);
  if (!form?.token || !form.enabled || (!form.internal && (await inPinJournal({ id: page.id })))) return { problem: "form disabled", page };
  return { page, view, form };
}

// Administration: the stored choice, its form and – when it does not work –
// why. `effective` is what the entries do now.
export async function feedbackStatus(settings?: InstanceSettings) {
  const s = settings ?? (await instanceSettings());
  if (s.feedback !== "form") return { target: s.feedback, effective: s.feedback, form: null, problem: null };
  const resolved = await resolveForm(s.feedbackForm);
  const workspace = async (page?: Page) =>
    page ? ((await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", page.workspace_id))?.name ?? "") : "";
  if ("problem" in resolved)
    return {
      target: s.feedback,
      effective: "off" as const,
      form: s.feedbackForm ? { ...s.feedbackForm, title: resolved.page?.title ?? null, workspace: await workspace(resolved.page), view: null } : null,
      problem: resolved.problem,
    };
  return {
    target: s.feedback,
    effective: "form" as const,
    form: { ...s.feedbackForm!, title: resolved.page.title, workspace: await workspace(resolved.page), view: resolved.view.name },
    problem: null,
  };
}

// What the Feedback entries do for this person.
export async function feedbackFor(user: Identity, settings?: InstanceSettings): Promise<FeedbackView> {
  const s = settings ?? (await instanceSettings());
  if (s.feedback === "github") return { target: "github" };
  if (s.feedback === "off") return { target: "off" };
  const resolved = await resolveForm(s.feedbackForm);
  if ("problem" in resolved) return { target: "off" };
  // A members-only form: the members (guests included) of its workspace.
  const allowed = !resolved.form.internal || !!(await memberRole(user, resolved.page.workspace_id));
  return { target: "form", token: allowed && !user.demo ? resolved.form.token : null };
}

// The forms an administrator may choose: form views of databases they can
// read, whose form is enabled. One entry per form view.
export async function feedbackFormChoices(admin: Identity) {
  const rows = await all<Page & { views: string; workspace_name: string }>(
    `SELECT p.*,d.views,w.name workspace_name FROM pages p
     JOIN databases d ON d.page_id=p.id
     JOIN forms f ON f.page_id=p.id AND f.enabled=1 AND f.token IS NOT NULL
     JOIN workspaces w ON w.id=p.workspace_id
     JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=?
     WHERE p.deleted_at IS NULL AND p.kind='database'
     ORDER BY lower(w.name),lower(p.title)`,
    admin.id,
  );
  const out: { pageId: string; viewId: string; title: string; view: string; workspace: string }[] = [];
  for (const row of rows) {
    let views: View[] = [];
    try {
      views = JSON.parse(row.views) as View[];
    } catch {}
    const forms = Array.isArray(views) ? views.filter((v) => v?.type === "form") : [];
    if (!forms.length) continue;
    const { views: _views, workspace_name, ...page } = row;
    if (!(await pageRole(admin, page as Page))) continue;
    for (const v of forms) out.push({ pageId: row.id, viewId: v.id, title: row.title, view: v.name, workspace: workspace_name });
  }
  return out.slice(0, 500);
}

// Before admin.settings saves (lib/api.ts) and before the settings file's
// import (lib/settings-file.ts): a chosen form must be one this
// administrator can read, a form view, and enabled. "form" needs a form.
export async function feedbackSettingsInput(admin: Identity, input: unknown) {
  if (!input || typeof input !== "object") return input;
  const next = input as Record<string, unknown>;
  if ("feedbackForm" in next && next.feedbackForm !== null) {
    const ref = next.feedbackForm as Partial<FeedbackFormRef> | undefined;
    if (!ref || typeof ref !== "object" || typeof ref.pageId !== "string" || typeof ref.viewId !== "string") throw new HttpError(400, "Ungültige Eingabe.");
    const resolved = await resolveForm({ pageId: ref.pageId, viewId: ref.viewId });
    if ("problem" in resolved || !(await pageRole(admin, resolved.page))) {
      const problem = "problem" in resolved ? resolved.problem : "page gone";
      if (problem === "form disabled") throw new HttpError(409, "Das Formular ist nicht aktiviert – aktiviere es unter „Formular teilen“.");
      if (problem === "forms off") throw new HttpError(409, "Formulare sind auf dieser Instanz ausgeschaltet.");
      if (problem === "not a form") throw new HttpError(400, "Diese Ansicht ist kein Formular.");
      throw new HttpError(404, "Formular nicht gefunden.");
    }
  }
  if (next.feedback === "form") {
    const form = "feedbackForm" in next ? next.feedbackForm : (await instanceSettings()).feedbackForm;
    if (!form) throw new HttpError(400, "Wähle zuerst ein Formular.");
  }
  return next;
}
