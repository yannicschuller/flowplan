// Workspace creation and built-in pages shared by the seed and starter-content paths.
import { eq } from "drizzle-orm";
import { id, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { ct } from "@/modules/platform/content-locale";
import { createPage, defaultFields } from "./page-create";
import { forEachAsync } from "@/modules/shared/each-async";

const setIcon = async (pageId: string, icon: string) => await orm.update(pagesTable).set({ icon }).where(eq(pagesTable.id, pageId));

const setHtml = async (pageId: string, html: string) => await orm.update(documentsTable).set({ html }).where(eq(documentsTable.page_id, pageId));

// The built-in first page of a personal workspace ("Willkommen bei Flowplan").
export async function seedWelcome(wid: string, sid: string, user: string) {
  const home = await createPage(wid, sid, user, ct("Willkommen bei K-Note", "Welcome to K-Note"));
  await setIcon(home, "hand");
  await setHtml(
    home,
    ct(
      '<h2>Ein guter Ort für große Ideen.</h2><p>Hier kommen Wissen, Projekte und Menschen zusammen. Halte Gedanken fest, plane die nächsten Schritte und bringe gemeinsam mit deinem Team Dinge voran.</p><blockquote><p>Dein Arbeitsbereich. So flexibel wie deine Ideen.</p></blockquote><h2>Mach es zu deinem K-Note</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>Eine erste Seite schreiben</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>Ein Projekt mit deinem Team planen</p></div></li></ul><h2>Alles an seinem Platz</h2><p>Nutze Seiten für Notizen und Dokumente. Datenbanken lassen sich als Tabelle, Board, Kalender, Galerie, Liste oder Zeitleiste anzeigen.</p>',
      '<h2>A good place for big ideas.</h2><p>Knowledge, projects and people come together here. Capture thoughts, plan the next steps and move things forward with your team.</p><blockquote><p>Your workspace. As flexible as your ideas.</p></blockquote><h2>Make it your K-Note</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>Write a first page</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>Plan a project with your team</p></div></li></ul><h2>Everything in its place</h2><p>Use pages for notes and documents. Databases can be shown as a table, board, calendar, gallery, list or timeline.</p>',
    ),
  );
  return home;
}

// The built-in examples: a product roadmap and a team handbook. Examples
// are nobody's work: no assignee and nothing overdue, so "My tasks" and the
// reminders of a new account start empty.
export async function seedExamples(wid: string, sid: string, user: string) {
  const project = await createPage(wid, sid, user, ct("Produkt-Roadmap", "Product roadmap"), "database");
  await setIcon(project, "rocket");
  const titles = [
    ct("Onboarding vereinfachen", "Simplify onboarding"),
    ct("Designsystem dokumentieren", "Document the design system"),
    ct("Mobile Navigation optimieren", "Improve mobile navigation"),
    ct("Feedback aus Nutzertests", "Feedback from user tests"),
    ct("Release vorbereiten", "Prepare the release"),
    ct("Dokumentation überarbeiten", "Revise the documentation"),
  ];
  const [status, priority] = [defaultFields()[1].options!, defaultFields()[2].options!];
  await forEachAsync(titles, async (title, i) => {
    const date = new Date();
    date.setDate(date.getDate() + 7 + i * 3);
    await orm.insert(rowsTable).values({
      id: id(),
      page_id: project,
      cells: JSON.stringify({
        title,
        status: i === 4 ? status[2] : i % 2 ? status[0] : status[1],
        priority: priority[i % 3],
        date: date.toISOString().slice(0, 10),
        tags: [i % 2 ? ct("Produkt", "Product") : "Design"],
      }),
      position: i,
      created_by: user,
      updated_by: user,
    });
  });
  const notes = await createPage(wid, sid, user, ct("Team-Handbuch", "Team handbook"));
  await setIcon(notes, "book");
  await setHtml(
    notes,
    ct(
      "<h2>So arbeiten wir zusammen</h2><p>Wir halten Entscheidungen schriftlich fest, teilen Wissen offen und schaffen Raum für konzentrierte Arbeit.</p><h3>Unser Wochenrhythmus</h3><ul><li>Montag: Prioritäten und Planung</li><li>Mittwoch: Offene Fragen und Feedback</li><li>Freitag: Rückblick auf die Woche</li></ul>",
      "<h2>How we work together</h2><p>We write decisions down, share knowledge openly and make room for focused work.</p><h3>Our weekly rhythm</h3><ul><li>Monday: priorities and planning</li><li>Wednesday: open questions and feedback</li><li>Friday: looking back on the week</li></ul>",
    ),
  );
  await createPage(wid, sid, user, ct("Meeting-Notizen", "Meeting notes"), "document", notes);
}

// welcome: false leaves the space empty, for starter content an
// administrator chose instead (modules/workspaces/starter-content.ts).
export async function createWorkspace(user: string, name: string, examples = false, welcome = true) {
  return await transaction(async () => {
    const wid = id(),
      sid = id();
    await orm.insert(workspacesTable).values({ id: wid, name, created_by: user });
    // Chat on for new workspaces when the administrators chose so (#951).
    if ((await (await import("@/modules/instance/instance-settings")).instanceSettings()).chatDefault) await orm.update(workspacesTable).set({ modules_on: JSON.stringify(["chat"]) }).where(eq(workspacesTable.id, wid));
    await orm.insert(membersTable).values({ workspace_id: wid, user_id: user, role: "owner" });
    await orm.insert(spacesTable).values({ id: sid, workspace_id: wid, name: "Teamspace", owner_id: user });
    if (welcome) await seedWelcome(wid, sid, user);
    if (examples) await seedExamples(wid, sid, user);
    return wid;
  });
}
