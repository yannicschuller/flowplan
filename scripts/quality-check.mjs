// Quality budgets for the production build: accessibility (axe-core), focus
// inside aria-hidden, horizontal overflow, JavaScript sent per page and the
// largest contentful paint. The sign-in page and pages of a seeded workspace
// are opened at 1280 and 390 px wide in Chromium; the script fails when one
// of them breaks a rule or a budget.
//
//   npm run build && npm run quality
//
// It starts the standalone server with an empty data directory and signs up
// an account with example content through the API
// (scripts/production-server.mjs). The browser is Playwright's Chromium;
// QUALITY_CHROMIUM names another binary, otherwise /opt/pw-browsers/chromium
// is used when it exists. With QUALITY_OPTIONAL=1 a missing browser skips
// the check instead of failing it (the own CI runner downloads nothing).
//
// JavaScript budgets: each page lists the last measured value (`measuredKb`,
// gzip); its budget is that value plus JS_HEADROOM (2 %, rounded up to a
// whole KB – 6 KB on sign-in, 18–28 KB on the signed-in pages). A feature
// of a few KB no longer turns CI red, a regression of tens of KB (a library
// slipping into the shell, a chunk no longer split) still does. When a page
// comes within 1 KB of its budget the check prints a warning (it does not
// fail): measure, trim if something slipped in, otherwise move `measuredKb`
// to the new value and add a line to the history below.
//
// Style sheets: nothing shows before those in the page's HTML are there, and
// app/layout.tsx puts the same ones on every page (BUDGET.cssKb, gzip). The
// sheet of a feature that loads on demand belongs in that feature's component.
import { createRequire } from "node:module";
import { request as playwrightRequest } from "@playwright/test";
import { launchChromium } from "./chromium.mjs";
import { hasBuild, seedAccount, startProductionServer } from "./production-server.mjs";

// ---------------------------------------------------------------- settings
// Measured 2026-10-22 (gzip): sign-in and sign-up 375.3 KB, a document
// 2017.5 KB, a database 1534.9 KB – the workspace loads the editor and the
// database views with its first page. Settings and administration (landing
// pages and a section, 2026-10-22): 1573.9 KB; the start page (2026-10-25)
// 1652.4 KB, its editor (about 10 KB) loads only when customizing. LCP on localhost: sign-in 140–280 ms,
// database 250–500 ms, document 1.0–1.7 s. The JS budgets are about 10 %
// above the measured values. Since the French catalogue left the shared
// JavaScript (2026-10-31, lib/i18n-catalogs.ts) sign-in and registration
// measure 262.1 KB, the signed-in pages about 170 KB less than before.
// 2026-11-14: a document 2221.5 KB after the editor gained the Tabs block,
// block selection/copy/paste rules, meeting time chips and the motion
// setting (0.9.6) – the document budget moves to 2300 KB; the other pages
// did not grow.
// 2026-11-15: a database 1692.7 KB, a workflow 1833.7 KB after the
// workspace bundle gained the toolbar layout (#292), the settings levels
// (#294), the start screen on phones and the onboarding's checklist hooks
// (#295) – the database budget moves to 1720 KB, the workflow's to 1860 KB.
// Later on 2026-11-15: a database 1719.0 KB, a workflow 1860.0 KB, the
// other signed-in pages 1719.0 KB after indent/outdent, record property
// order, formatted form descriptions, checklist reset, the drawing touch
// shield and optional ID prefixes (#302–#313) – database 1760, workflow
// 1900, the other signed-in pages 1760. The bundle needs trimming rather
// than further raises.
// 2026-11-16, after trimming the workspace bundle: a database and the start
// page 962.1 KB, a workflow 1143.5 KB, a document 1936.9 KB, the settings
// 978.2 KB (a section 1046.4 KB), the administration 983.3 KB (monitoring
// 1000.3, push 992.0). Settings, the administration and each of their
// sections, the presentation (KaTeX, the read-only renderer), the Ask panel,
// the AI summaries, the space manager, the share dialog, "Meine Aufgaben",
// the database views other than table/board/gallery/list and the "…" tools
// of a database now load when opened; the workspace no longer pulls in
// TipTap, ProseMirror and Yjs for small helpers (link icon store, link
// rules, block lookup, due labels). The budgets are about 3 % above.
// 2026-11-17, the emoji data loading with the picker and the English of the
// server messages on first use: sign-in 244.9 KB, a database and the start
// page 924.4 KB, the settings 940.6 KB (a section 1008.8 KB), the
// administration 948.1 KB (monitoring 970.4, push 956.8), a workflow
// 1153.2 KB; a document about 1706 KB with KaTeX and mathjs still in it.
// The budgets move down to about 3 % above (the workflow's stays).
// Then KaTeX and mathjs loading with the first formula or calculation: a
// document 1447.4 KB, its budget 1490 KB.
// 2026-11-19, after trimming the shell again (each step a commit of its
// own with its measurement): the icons keep only the weights the app draws
// (scripts/icon-weights-loader.cjs: regular, bold, fill, duotone; thin and
// light were a third of every icon, -75 KB); the database view with its
// toolbar, tools and records loads with the first database, started with
// the page's data and on hover (-121 KB on every other page); an embedded
// whiteboard loads its renderer with the first board (-43 KB in a
// document); the root page's sign-in and second-factor screen load only
// for visitors (components/sign-in-entry.tsx, -15 KB). Measured: document
// 1227.8, database 883.9, workflow 998.2, home 764.7, settings 777.7,
// settings section 854.1, administration 785.3, monitoring 812.8, push
// 793.7 KB (before: 1497.8, 977.4, 1214.2, 977.4, 993.5, 1065.8, 1001.3,
// 1029.6, 1010.1). The offline copy still holds every chunk; what stays in
// the shell for offline use (components/offline-local-data.ts, the new-page
// dialog and the built-in templates) stayed. The budgets are about 3 %
// above.
// 2026-11-23 again, 0.11.3: the tab bar with pinned tabs and tab groups
// (#444), the board's move retry (#445) and the $-formula input (#446) –
// all in the shell, +2-6 KB per page. Measured: document 1264.1, database
// 927.5, workflow 1032.5, home 790.5, settings 804.0, settings section
// 890.3, administration 811.4, monitoring 839.2, push 819.7 KB; every
// budget is about 3 % above.
// 2026-11-26: upload progress (#561) and the office card (#562) in the
// editor chunk the workflow page shares – measured 1063.0 KB, its budget
// moves to 1070 KB; the sidebar tools menu and the chart accent (#589, #590) add
// about 2 KB to the workspace: 1074 KB, monitoring 901 KB.
// 2026-11-27: after #610/#612/#613 monitoring measured 901.0 KB: 905 KB.
// The quick capture start screen renders the workspace look (#626), which
// puts lib/workspace-theme into the shared start chunk: measured workflow
// 1073.7, settings 868.1, settings section 955.1, instance 868.1, push
// 876.0 KB; each budget +4 KB.
// 2026-11-28: issue link previews (#654), the forward swipe and history list
// (#647), the shared page chrome of the split view (#652) and the offline
// sync status (#644) in the shared start chunk: measured database 992.4,
// workflow 1082.9, home 842.8, settings 878.1, settings section 965.1,
// instance 878.1, monitoring 911.1, push 886.0 KB; each budget about 4 KB
// above.
// 2026-11-29: the shared pre-login layout and footer (#737 #742), the themed
// confirm dialog (#696), the viewers' loading frame (#725) and the folding
// settings groups (#744): measured login/register 255.1, database 996.4,
// settings 882.3, settings section 970.2, instance 882.3, monitoring 917.3,
// push 890.7 KB; login and register +3 KB, the rest about 4 KB above.
// 2026-11-29 (later): shared menu keys for whiteboard menus (#770), the
// clipboard helper (#747), the settings back target (#775) and the journal
// rule (#547) in the shared chunks: measured document 1340.5, database 999.9,
// workflow 1089.9, home 849.7, settings 885.8, settings section 973.7,
// instance 885.8, monitoring 920.8, push 894.3 KB; each budget about 4 KB above.
// 2026-11-30: the meeting block's six new summary languages and the language
// choice (#778): measured document 1345.4 KB; document raised to 1349.
// 2026-12-01: reporting content on public pages and the comments module
// (#794): measured database 1004.3, workflow 1094.3 KB; both raised by 3 KB.
// 2026-12-03: the building blocks and the feature assistant (#836-#839) –
// the cards, the assistant, the setup link dialog and the hint on a hidden
// block load when shown; what stays in every signed-in page is the
// blocks' dependency graph and names (lib/feature-block-graph.ts), the
// three levels instance/workspace/person (lib/feature-levels.ts, the
// workspace's switches in lib/feature-modules-client.ts), the opening of
// a #setup link (components/workspace-app.tsx), the new settings search
// entries and the checks at the new entry points (about 3 KB). Measured
// document 1378.5, database 1028.0, workflow 1115.9, home 868.6 KB (main:
// 1375.5, 1024.9, 1112.2, 865.5); these four budgets +3-5 KB, the settings pages
// stayed within theirs.
// 2026-12-05: pages of every kind and dropped files into a database (#905, its dialogs load when they open: components/page-to-record.tsx) and the upload limit message (#907) leave in the shell the drop and undo handling of files on a database, the upload panel's record texts and the English of the new server messages (lib/i18n-errors.ts, loaded while idle after the start of a page not in German): document 1387.2, database 1035.4, workflow 1123.4, home 875.1, settings 909.2, settings section 997.7, instance 908.7, monitoring 942.4, push status 917.6 KB (before #905: 1385.2, 1033.0, 1121.1, 873.1, 907.2, 995.7, 906.7, 940.5, 915.7); each budget about 1 KB above.
// 2026-12-07: chat, calls and meetings (#956: the chat and call entries in the sidebar, presence, the incoming-call banner and the call panel's shell part) on every signed-in page: database 1061.5, workflow 1152.0, home 895.6, settings 929.7, settings section 1018.3, instance 929.2, monitoring 963.6, push status 938.2 KB (from 1035.4, 1123.4, 875.1, 909.2, 997.7, 908.7, 942.4, 917.6).
// 2026-12-08: databases on phones (#992: cards, the full-screen record,
// swipes, quick add, the date sheet – components/database-phone*.tsx, part of
// the database view) and the calls package's shell parts: database 1090.7 KB
// (from 1061.5); the other pages grew about 14 KB and stay within budget.
// The phone parts are a candidate for loading only on phones.
// 2026-12-09, 0.14.1: settings and monitoring tabs, the document list (#1010), numbered favourites and digit chords, discovery panels per account (#1015), phone databases (#1013), large databases' windows and deltas (#383), the wizards' entry points (each wizard itself loads when it opens) – no library slipped in, the growth is spread over these features: measured login/register 260.3, document 1446.9, workflow 1176.4, home 918.4, settings 952.5, settings section 1041.6, instance 952.0, push status 961.0 KB.
// 2026-12-11: the checklist view (#1050: its settings, ticking and bulk actions in the database view; the list itself loads when opened, components/database-checklist.tsx), nested tag paths (#1045, lib/tag-paths.ts), calendar sync's location and attendees (#1035) and the usage card's largest tables – no library slipped in, the expand viewer (#1046) loads when it opens: measured database 1120.0 (1110.9 before these), monitoring 982.2 KB (978.0 before).
// 2026-12-14: the My tasks batch since 0.14.2 – select sorting by the options' order (#1105, lib/option-order.ts in lib/database.ts), the count on the person's day with its zone cookie and overdue badge (#1112, lib/person-day.ts, lib/task-badge-label.ts), times in the person's clock (#1117, lib/clock-pref.ts), quick capture's task lists, reminders, #heading and folding text (#1111, #1116, #1119, #1122) and the chips' type icons (#1121) – no library slipped in: measured at 4293a898 database 1140.1, home 939.5, settings 973.6, instance 973.0, monitoring 991.2, push status 982.1 KB (805b2372 before them: 1126.0, 927.3, 961.4, 960.9, 979.0, 969.9). Trimmed afterwards, not yet measured: the option drag list (#1105) loads with the property settings, the desktop rail's identity code (desktop 1.5.0) only inside the desktop app, the start page's timer notices with the first start (#1107), and the chips' fallback icon is one the shell already carries.
// 2026-12-15: the full-screen viewer shows an image's crop, rotation and mirroring (#1139): the expand host in the root layout reads an image's view when it opens (lib/expand-viewer.ts imageItem, lib/image-view.ts) – no library slipped in; the viewers themselves now load when an image opens (next/dynamic), which took about 1 KB off the signed-in pages (document 1470.7 instead of 1471.7). Main was already at 265.0 of 266 KB on sign-in: measured login/register 267.9 KB.
// 2026-12-15: My tasks' assign chip and the record bell (#1131, #1132) and renaming files (#1138) on every signed-in page put the workflow page at 1202.1 KB, 0.1 KB over its budget (measured 1177.8 on 2026-12-12) – no library slipped in: measured workflow 1202.1 KB.
// 2026-12-15: the shared date picker (#1137: components/calendar-grid.tsx, date-picker.tsx, lib/date-grid.ts, about 3 KB on every signed-in page) – no library slipped in; the workflow page was already within 1 KB of its budget on main (1199.3 at 505479f9): measured workflow 1202.2 KB.
// 2026-12-15: renaming uploaded files (#1138: lib/file-rename.ts, the rename prompt and inline field) and the shared date picker (#1137) together on main – no library slipped in: measured document 1477.5, settings section 1064.5 KB.
// 2026-12-16: Spanish (#1244: the language list), chat webhooks (#1234: the channel settings' Webhooks section and the webhook message look), the desktop notification test (#1241) and the sharing overview (#1232: its settings entry; the overview itself loads when it opens) – no library slipped in, the growth is spread over these features: measured document 1486.0, database 1163.3, workflow 1214.8, home 954.6, settings 989.2, settings section 1072.2, instance 988.6, monitoring 1006.8, push status 997.7 KB.
// 2026-12-21: main had grown to 1516.0 of 1516 KB on a document. The journal views (overview, day bar, PIN lock with its passkey code), the inbox screen, the shortcut overlay and the command palette left the workspace shell; each loads when it opens (components/workspace-app.tsx), the palette with its first opening, keeping a wish to open until its handle attaches. Measured: document 1460.3, database 1122.2, workflow 1172.4, home 907.1, settings 943.3, settings section 1035.7 KB (main: 1516.0, 1177.9, 1227.8, 963.8, 998.8, 1082.0 KB). The measured values stay, so the shell has room again.
// 2026-12-23: a document at 1516.3 KB, 0.3 KB over its budget; main was at 1515.5. Since 0.16.0 (1503.6 at 4a123b4c5) the fixes of the test rounds (#1559-#1615, about 9 KB over two batches), the administrators' server warnings in the inbox (#1558: their words, lib/ops-warnings.ts, about 3 KB) and Back for file viewers (#1639), tidying only after own edits (#1633, 0.8 KB) - no library slipped in: measured document 1516.3 KB.
// 2026-12-23: Next.js 16.5.3 (security fixes, from 16.4.6) with the same code of ours: sign-in +2.7 KB, the signed-in pages +10 to 15 KB, spread over all of them, LCP no slower: measured database 1190.4, workflow 1237.3 KB (main: 1178.1, 1226.7).
// 2026-12-23: monitoring at 1028.1 KB, 1.1 KB over its budget; main was at 1024.7 since Next.js 16.5.3 (above). The booking pages for calendars, one-time links and teams (#1656, #1666, #1667) add 3.4 KB to every signed-in page: the English of their server messages and their notifications. Their screens load when they open - no library slipped in: measured settings 1008.4, instance 1007.8, monitoring 1028.1 KB.
// 2026-12-23: push status at 1019.4 KB, 1.4 KB over its budget, and home at 973.6, 0.4 KB under. Both values were still those of 2026-12-16, from before Next.js 16.5.3 and the booking pages, which the other settings pages were measured again with (above). Folders (#1658) and file versions (#1659) add 3.2 KB to every settings page (settings 1008.4 to 1011.6): the English of their server messages, the page kind, the live content marks and the same-name check. Their dialogs load when they open - no library slipped in: measured home 973.6, push status 1019.4 KB.
// 2026-12-24: a document at 1547.3 KB, 0.3 KB over its budget; main was at 1541.9. The calmer start, writing and search (the calm list of features, the text menu's whole formatting set, the search options with their tag field, related pages by the words of their titles) add 3.6 to 6.6 KB to the signed-in pages, after 3 KB of search words moved out of the shell (lib/settings-search.ts) - no library slipped in: measured document 1547.3 KB.
// 2026-12-25: the workflow page at 1265.9 KB, 2.9 KB over its budget; main was at 1261.6. The screen "All calendars" (#1738) loads when it opens and adds one module to the start, its loader; sharing the month and week with it, the bundler cuts the same code into more, smaller files, which compress less well (about 4 KB on every signed-in page) - no library slipped in, compared module by module with main: measured workflow 1265.9, settings 1028.3, instance 1027.7 KB.
// 2026-12-25: the monitoring page at 1049.5 KB, 0.5 KB over its budget; main was at 1048.0. The way to the phone app's own settings (its entries in the settings search and the functions that open them, #1756) adds 1.4 to 1.5 KB to every signed-in page - no library slipped in: measured monitoring 1049.5, database 1214.9 KB.
// 2026-12-26: push status at 1040.0 KB, a few bytes over its budget; main was at 1039.3. Its value was still that of 2026-12-23, from before the calmer start and search, "All calendars" and the phone app's settings, which the other settings pages were measured again with (above); the charts' formats and folding value table (#1813, #1814) add 0.7 KB: measured push status 1040.0 KB.
// 2026-12-27: home at 994.1 KB, 0.1 KB over its budget; main was at 990.9. Its value was still that of an earlier state. New in the shell: buttons that confirm their click (components/confirm-button.tsx, #1844) and the small changes of the same batch (reading mode, toggle headings, column layouts, list properties); every signed-in page grew by 2 to 4 KB, no library slipped in. The sign-in page loads the button on demand and stays at 266.5 KB.
// 2026-12-27: a document at 1579.8 KB, 0.8 KB over its budget; main was at 1574.0. Its value was still that of 2026-12-24. The phone fixes add 5 to 8 KB to the signed-in pages, spread over some 70 components: one place for closing layers with Back, the room of popovers, long press, resizing windows, and chat drafts on the device - no library slipped in: measured document 1579.8, database 1237.3, workflow 1288.1, settings 1047.6, instance 1047.0 KB.
// 2026-12-28: monitoring at 1071.4 KB, 0.4 KB over its budget; main was at 1068.6. The fixes of the last check before 0.17.1 add 2.8 KB to every signed-in page: one loader for the parts that come on demand (components/load-view.tsx), the chat's unsent messages, creating once, link texts without access and the empty title - no library slipped in, compared module by module with main. Home and push status still had values from before the phone fixes: measured home 1010.2, monitoring 1071.4, push status 1059.5 KB.
// 2026-12-30: a settings section at 1094.1 KB, 0.1 KB over its budget; main was at 1093.4. Its value was still that of 2026-12-16. The third test round adds 0.7 KB to every signed-in page (whose encryption keys these are, known from the start; the start of the quiet hours' report to the phone app, which loads only there; the language of dates in the inbox) - no library slipped in. Measured settings section 1094.1 KB.
// 2026-12-31: a document at 1613.9 KB, 1.9 KB over its budget; main was at 1609.1. Its value was still that of 2026-12-27. Of the nine changes of #2005, columns inside columns (#1955), icons and colours of tabs (#1954), conditions of required properties (#1953) and the tab sets' start (#1961) add 4.8 KB to a document and 2.6 to 3.5 KB to the other pages; the tab sets' menu, the icon choice and the graph's options load when they open - no library slipped in.
// 2026-12-31: a database at 1264.0 KB, settings at 1069.1 and the instance at 1068.5 KB, up to 1 KB over their budgets; the last merged state was at 1254.1, 1061.6 and 1061.0. Their values were still those of 2026-12-27. The changes of 0.18.0 add 7 to 10 KB to the signed-in pages, spread over some 28 of them (rollups of records, relations and record templates in the database); no new library. The workflow moves with them (1313.3).
// 2026-12-31: home at 1031.3 KB, 0.3 KB over its budget, monitoring and push status 0.5 KB under theirs; main was at 1027.7. Their values were still those of 2026-12-28, before 0.18.0. Menus and toolbars by keyboard (#2023) add 3.5 KB to every signed-in page together with the focus going back after a dialog (components/dialog-focus.ts): the arrow keys of the shared menus and toolbars, Escape for what floats over a dialog, the menu of a favourite record. No library slipped in. Measured home 1031.3, monitoring 1092.5, push status 1080.5 KB.
// 2026-12-31: home at 1032.6 KB, monitoring at 1093.9 and push status at 1081.9 KB, up to 1.6 KB over their budgets; main was at 1027.7, 1089.0 and 1077.0. Their values were still those of 2026-12-26 to 28, from before 0.18.0. Asking before typed input is lost (#2021) adds about 5 KB to the signed-in pages, spread over some 60 components (components/use-leave-guard.ts, settings-draft.tsx, use-changed.ts); no new library.
// 2026-12-31: home at 1035.1, monitoring at 1096.4 and push status at 1084.4 KB, 3 to 4 KB over their budgets; main was at 1027.7, 1089.0 and 1077.0. Their values were still those of 2026-12-28, from before the nine changes of #2005 and the other changes of 0.18.0, which the other pages were measured again with (above). The lists of related pages (#2011), the journal's overview (#2013), spaces shown as a library and moved in their settings (#2014) and linked sub-pages (#2015) add 7 to 8 KB to every signed-in page, spread over some 20 components; the journal's year view, the space settings and the linked records' pages load when they open - no new library.
// 2026-12-31: home at 1031.1 KB, 0.1 KB over its budget, monitoring and push status within 1 KB of theirs; main was at 1027.7, 1089.0 and 1077.0. Their values were still those of 2026-12-28. The shared controls (#2024) add 3.4 KB to every signed-in page: the arrow keys of choices and tabs (components/choice-keys.ts), the upload button, the choice field's announcement and the names of buttons in rows; the colours' names load with the views that show them - no library slipped in: measured home 1031.1, monitoring 1092.5, push status 1080.4 KB.
// 2027-01-01: a settings section at 1117.6 KB, 1.6 KB over its budget; its value was still that of 2026-12-30. The combined interface changes (#2060, #2063, #2069: one sheet for every menu on phones, menus with a second level, focus that returns to what opened a menu, warnings before typed input is lost) add 15 to 20 KB to the signed-in pages, spread over more than 200 components; no library came in. The sign-in pages had grown by 10 KB with them, because the PDF host of the root layout carried the menus: those load with the first menu now (components/pdf-viewer.tsx), and the two pages are back at 269.4 KB.
// 2027-01-01: document 1652.9, database 1293.1, workflow 1341.5, settings 1095.4 and instance 1094.8 KB, 2 to 6 KB over their budgets; main was at 1637.3, 1277.9, 1327.0, 1081.4 and 1080.9. The same combined changes with the keyboard, names and states of every control (#2024 to #2027, #2033) add about 15 KB (1 %) to every signed-in page; no library came in. Every signed-in page was measured again: home 1053.0, settings section 1127.4, monitoring 1115.9, push status 1103.8 KB. Sign-in is at 270.1 KB (main: 273.0).
// 2027-01-01: every signed-in page about 5 KB smaller, the budgets lowered with it: moving a page (components/move-page-dialog.tsx), comparing versions (version-changes.tsx) and a record over the page (related-record.tsx) load when they first open.
// 2027-01-01: sign-in and sign-up at 235.5 KB (280.4 before): reading and drawing a PDF (components/pdf-document.tsx) and with it the schema library were in the root layout through the PDF host; they load where a PDF is drawn. Radix dialog 1.3.8 and menu 2.3.3 add 7.5 KB to every page: the signed-in ones were at 2 % over their last values, a shared document at 489.6 KB (491.5 now, the PDF part is a file of its own). Measured again: document 1683.1, workflow 1362.4, home 1072.4, settings 1114.9, settings section 1147.1, instance 1114.3, monitoring 1135.5, push status 1123.3 KB.
// 2027-01-02: a workflow 27.1 KB bigger (1378.7 KB; main was at 1351.6 then and is at 1362.4 now). @xyflow/react 13 (from 12.12) is 26 KB bigger by itself (bundled alone 85.7 KB instead of 59.7 KB): it ships compiled by the React compiler. It is there once and loads only with the workflow's canvas; no other page grew by it.
// 2026-12-05: the budgets became measured value + 2 % (JS_HEADROOM, see the
// header) instead of a hand-set value 0-1 KB above the measurement, which
// turned CI red with every feature: measured login/register 255.1, document
// 1387.2, database 1035.4, workflow 1123.4, home 875.1, settings 909.2,
// settings section 997.7, instance 908.7, monitoring 942.4, push status
// 917.6 KB; budgets 261, 1415, 1057, 1146, 893, 928, 1018, 927, 962, 936 KB.
// 2026-12-04: text size (#857: the preference and its style element), sub-space icons and cards (#858) and opening pages in the middle (#859: the preference, the menu, ?center) on every signed-in page: document 1381.5, database 1029.9, workflow 1117.5, home 870.2, settings 904.3, settings section 992.8, instance 903.8, monitoring 937.5, push status 912.8 KB; each budget about 3 KB above.
// 2026-12-04: help menu with feedback (#846) on every signed-in page, calendar event text settings (#844), AI title node (#845): document 1373.6, database 1023.8, workflow 1110.8, home 864.7, settings 902.0, settings section 990.5, instance 901.5, monitoring 935.2, push status 910.4 KB.
// 2026-12-12: the template catalog (lib/template-catalogs.ts, about 22 KB) loads with the gallery and the template flows (lib/template-catalog-client.ts), no longer in the shell: database 1108.7, workflow 1177.8, home 918.8, settings 952.9, settings section 1042.0, instance 952.4, monitoring 970.5, push status 961.5 KB.
// 2026-12-03: image library and cover credits (#831), settings overview cards (#832), capture end times (#834): document 1367.7, database 1016.1, workflow 1102.9, home 858.8, settings 896.1, settings section 984.7, instance 895.6, monitoring 931.1, push status 904.5 KB.
// 2026-12-03: settings layout (#824–#826), journal sources (#830), workflow wait (#829): monitoring 928.3, push status 901.7, settings 893.2 KB.
// 2026-12-03: record properties in My tasks (#820), capture fields (#821), timeline (#823): database 1012.6, document 1365.3, home 856.4, settings section 981.1, workflow 1099.8 KB.
// 2026-12-03: sub-spaces in the sidebar (#818) and the public-sharing gate (#819) on every signed-in page: document 1363.4, workflow 1097.9, home 854.5, push status 899.0 KB.
// 2026-12-02: knowledge-base blocks (#807) next to the query block (#808): document measured 1358.4 KB.
// 2026-12-02: list indents, AI title suggestions (#805), archive and content
// upkeep (#806), card actions (#811) and image crop/rotate (#804) together:
// measured document 1355.1, database 1008.7, settings 890.3, settings
// section 978.2, instance 890.3, monitoring 925.3 KB; each raised to about
// 3 KB above.
// The mark the app sets when it loads code ahead while idle (components/
// workspace-app.tsx EDITOR_IDLE_MARK).
const IDLE_PRELOAD_MARK = "flowplan:editor-idle-preload";
const PAGES = [
  { path: "/login", measuredKb: 235.5, budgetKb: 238 },
  { path: "/register", measuredKb: 235.5, budgetKb: 238 },
  { path: (ids) => `/#page=${ids.documentId}`, name: "document", signedIn: true, measuredKb: 1683.1 },
  // The signed-in pages were raised on 2026-11-19 by 7-15 KB (under 1.5 %):
  // offline creation (#370: the queue of new pages and uploads, the "not yet
  // synced" marks), the library (#329), passkeys from the apps and the
  // automation tasks (#380) sit in the shell. Before that, the offline page
  // data, the ink model and the database setups were moved out of it
  // (loaded on demand; the offline copy holds every chunk). Measured:
  // database/home 958.5, workflow 1194.5, settings 974.6, settings section
  // 1046.7, administration 982.2, monitoring 1010.4, push 990.9 KB.
  // Raised again the same day: the builder of pages made offline
  // (components/offline-local-data.ts) has to be in the shell – loaded on
  // demand its chunk is missing once the connection is gone
  // (offline-create.spec) – and the features switch (#378) reads in every
  // view. Measured: document 1494.5, database/home 970.0, workflow 1206.0,
  // settings 985.9, settings section 1058.0, administration 993.7,
  // monitoring 1021.9, push 1002.4 KB.
  // 2026-11-19 again, +1-5 KB in the shell: public page navigation (#393),
  // the library's book/chapter addresses and create dialog hook (#329) and
  // the timeline's shared scale code (#390) – the timeline frame, drawing
  // viewer (#384) and public timeline load on demand. Measured: database/
  // home 976.0, workflow 1212.5, settings 992.0, settings section 1064.2,
  // administration 999.8, monitoring 1028.0, push 1008.5 KB.
  // 2026-11-23, 0.11.3: the design batch (the date range menu as an option
  // list, the group chip with one-tap choices, the kind of a new database
  // as a select) and the limits notice in the shell. Measured: database
  // 920.3, settings section 884.3 KB; both budgets are about 3 % above.
  // 1317.2 on 2027-01-01 (0.18.0): changes shown before the server answers,
  // records in windows, the button property and colours in the calendar.
  { path: (ids) => `/#page=${ids.databaseId}`, name: "database", signedIn: true, measuredKb: 1317.2 },
  // A workflow page with its canvas (@xyflow/react, components/workflow):
  // at most a database page + 120 KB (docs/specs/workflows.md §10.1);
  // 1830 since 0.9.6: measured 1818.7 KB with tabs and frames (#279) and
  // the inactivity message (#282) in the workspace bundle; 1860 since 0.9.7;
  // 1175 since the trimming of 2026-11-16 (the canvas is now about 180 KB
  // more than a database page, the shared part shrank); 1185 since
  // 2026-11-18 (flashcards phase 5: 1175.2 KB after the offline sending
  // moved out of the shell; that is 3 % above the 1153.2 KB of 2026-11-17,
  // the margin the other pages have).
  { path: (ids) => `/#page=${ids.workflowId}`, name: "workflow", signedIn: true, measuredKb: 1389.5, ready: ".react-flow__node, .wf-list-node" },
  // The landing pages of the settings and the administration (tiles), and a
  // settings section on a phone (components/settings/shell.tsx).
  // The start page with its widgets; customizing loads on demand
  // (components/home/home-editor.tsx).
  { path: "/#home", name: "home", signedIn: true, measuredKb: 1072.4, ready: ".home-grid" },
  { path: "/#settings", name: "settings", signedIn: true, measuredKb: 1114.9, ready: ".sv-side-home a:visible" },
  { path: "/#settings/account", name: "settings section", signedIn: true, measuredKb: 1147.1, ready: ".settings-detail .setting-group" },
  // The start page of an admin: the instance at a glance (#532, the former
  // administration landing page).
  { path: "/#settings/instance", name: "settings: instance", signedIn: true, measuredKb: 1114.3, ready: ".sv-glance-grid:not(.placeholder)" },
  // The live dashboard with every chart (components/settings/admin/monitoring.tsx).
  { path: "/#settings/instance/monitoring", name: "monitoring", signedIn: true, measuredKb: 1135.5, ready: ".mon-health" },
  // The push relay's state (components/settings/admin/push.tsx).
  { path: "/#settings/instance/push", name: "push status", signedIn: true, measuredKb: 1123.3, ready: "#relay" },
  // The same document for a reader with a link, last as it publishes the
  // page: no editor, board or form (tests/lazy-parts.test.ts).
  { path: sharedDocument, name: "shared document", measuredKb: 491.5 },
];
// cssKb: measured 2027-01-01, 278.2 KB on the public pages and 284.6 KB
// signed in, without KaTeX's sheet (20 KB) and those of the monitoring and
// the import (6 KB), which were on every page before.
const BUDGET = { jsKb: 255, cssKb: 290, lcpMs: 2500 };
// Budget = last measured value + 2 %, rounded up; a warning within 1 KB of it.
const JS_HEADROOM = 0.02;
const JS_WARN_KB = 1;
// `budgetKb`: a limit set by hand, tighter than the headroom (sign-in and
// sign-up, 2027-01-01).
const jsBudgetOf = (entry) => entry.budgetKb ?? (entry.measuredKb ? Math.ceil(entry.measuredKb * (1 + JS_HEADROOM)) : undefined);
const LOCALE = "de-DE";
// --------------------------------------------------------------------------

const VIEWPORTS = [
  { name: "1280", viewport: { width: 1280, height: 800 } },
  { name: "390", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];
const require = createRequire(import.meta.url);
const AXE = require.resolve("axe-core/axe.min.js");
// WCAG 2.x A/AA plus axe's best practices; only serious and critical
// findings fail the check (color-contrast is one of them).
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function launch() {
  const { browser, error } = await launchChromium();
  if (browser) return browser;
  const message = `quality: no Chromium available (${error}). Install it with "npx playwright install chromium" or set QUALITY_CHROMIUM.`;
  if (process.env.QUALITY_OPTIONAL === "1") {
    console.log(`${message}\nquality: skipped (QUALITY_OPTIONAL=1).`);
    process.exit(0);
  }
  console.error(message);
  process.exit(1);
}

async function sharedDocument(ids, api, origin) {
  const answer = await api.post("/api/command", { headers: { origin }, data: { action: "page.publish", pageId: ids.documentId, enabled: true } });
  if (!answer.ok()) throw new Error(`quality: could not publish the document (${answer.status()})`);
  return `/share/${(await (await api.get(`/api/pages/${ids.documentId}`)).json()).page.public_token}`;
}

async function checkPage(browser, base, path, vp, options = {}) {
  const context = await browser.newContext({
    viewport: vp.viewport,
    isMobile: vp.isMobile,
    hasTouch: vp.hasTouch,
    deviceScaleFactor: 1,
    locale: options.locale || LOCALE,
    // axe is injected as an inline script; a strict CSP would block it.
    bypassCSP: true,
    // Reveal and scroll animations would be caught half-way (text at 30 %
    // opacity); with reduced motion the page shows its settled state.
    reducedMotion: "reduce",
    storageState: options.storageState,
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__qualityLcp = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__qualityLcp = Math.max(window.__qualityLcp, entry.startTime);
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
  });
  const sizes = [];
  const styles = [];
  page.on("requestfinished", (request) => {
    const list = { script: sizes, stylesheet: styles }[request.resourceType()];
    if (list) list.push(request.sizes().then((s) => ({ url: request.url(), size: s.responseBodySize })).catch(() => ({ url: request.url(), size: 0 })));
  });
  const response = await page.goto(base + path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  if (options.ready) await options.ready(page);
  // Paint once more before reading LCP.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const lcp = await page.evaluate(() => window.__qualityLcp);
  // Code loaded ahead while the page is idle (the editor on the start page,
  // components/workspace-app.tsx EDITOR_IDLE_MARK) is not the page's own.
  const ahead = new Set(
    await page.evaluate((mark) => {
      const at = performance.getEntriesByName(mark)[0]?.startTime;
      if (at === undefined) return [];
      return performance
        .getEntriesByType("resource")
        .filter((entry) => entry.startTime >= at)
        .map((entry) => entry.name);
    }, IDLE_PRELOAD_MARK),
  );
  const html = (await response?.text().catch(() => "")) ?? "";
  const cssBytes = (await Promise.all(styles)).filter((s) => html.includes(new URL(s.url).pathname)).reduce((a, b) => a + b.size, 0);
  const jsBytes = (await Promise.all(sizes)).filter((s) => !ahead.has(s.url)).reduce((a, b) => a + b.size, 0);

  const overflow = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    if (scrollWidth <= width) return null;
    const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.classList.length ? "." + [...el.classList].slice(0, 3).join(".") : ""}`;
    const offenders = [...document.body.querySelectorAll("*")]
      .filter((el) => el.getBoundingClientRect().right > width + 1 && el.getBoundingClientRect().width > 0)
      .slice(0, 5)
      .map(describe);
    return { width, scrollWidth, offenders };
  });

  const hiddenFocus = await page.evaluate(() => {
    const focusable =
      'a[href],area[href],button,input,select,textarea,iframe,summary,[tabindex],[contenteditable=""],[contenteditable="true"],audio[controls],video[controls]';
    const describe = (el) => el.outerHTML.slice(0, 120);
    const out = [];
    for (const root of document.querySelectorAll('[aria-hidden="true"]'))
      for (const el of [root, ...root.querySelectorAll(focusable)]) {
        if (!el.matches(focusable) || el.closest("[inert]") || el.disabled) continue;
        const tabindex = el.getAttribute("tabindex");
        if (tabindex !== null && Number(tabindex) < 0) continue;
        if (el.type === "hidden" || !el.checkVisibility({ visibilityProperty: true })) continue;
        out.push(describe(el));
      }
    return [...new Set(out)];
  });

  await page.addScriptTag({ path: AXE });
  const violations = await page.evaluate(async (tags) => {
    const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return result.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.slice(0, 5).map((n) => `${n.target.join(" ")}${n.failureSummary ? " – " + n.failureSummary.split("\n").slice(1, 2).join("").trim() : ""}`),
        count: v.nodes.length,
      }));
  }, AXE_TAGS);

  await context.close();
  return { status: response?.status() ?? 0, jsKb: jsBytes / 1024, cssKb: cssBytes / 1024, lcp, overflow, hiddenFocus, violations };
}

function report(rows, budget) {
  const failures = [];
  const warnings = [];
  console.log(`\n${"page".padEnd(34)} ${"width".padStart(5)} ${"JS KB".padStart(7)} ${"CSS KB".padStart(7)} ${"LCP ms".padStart(7)}  axe  aria-hidden  overflow`);
  for (const { path, vp, r, jsBudget } of rows) {
    const limit = jsBudget ?? budget.jsKb;
    console.log(
      `${path.padEnd(34)} ${vp.name.padStart(5)} ${r.jsKb.toFixed(1).padStart(7)} ${r.cssKb.toFixed(1).padStart(7)} ${Math.round(r.lcp).toString().padStart(7)}  ${String(r.violations.length).padStart(3)}  ${String(r.hiddenFocus.length).padStart(11)}  ${r.overflow ? r.overflow.scrollWidth + "px" : "–"}`,
    );
    const where = `${path} @ ${vp.name}px`;
    if (r.status >= 400) failures.push(`${where}: HTTP ${r.status}`);
    if (r.jsKb > limit) failures.push(`${where}: ${r.jsKb.toFixed(1)} KB JavaScript (gzip), budget ${limit} KB`);
    else if (r.jsKb > limit - JS_WARN_KB) warnings.push(`${where}: ${r.jsKb.toFixed(1)} KB JavaScript (gzip), within ${JS_WARN_KB} KB of the budget ${limit} KB – trim, or move its measuredKb in scripts/quality-check.mjs`);
    if (r.cssKb > budget.cssKb) failures.push(`${where}: ${r.cssKb.toFixed(1)} KB style sheets before the first paint (gzip), budget ${budget.cssKb} KB`);
    if (!(r.lcp > 0)) failures.push(`${where}: no largest-contentful-paint entry`);
    else if (r.lcp > budget.lcpMs) failures.push(`${where}: LCP ${Math.round(r.lcp)} ms, budget ${budget.lcpMs} ms`);
    if (r.overflow) failures.push(`${where}: page is ${r.overflow.scrollWidth}px wide in a ${r.overflow.width}px viewport (${r.overflow.offenders.join(", ")})`);
    for (const el of r.hiddenFocus) failures.push(`${where}: focusable inside aria-hidden: ${el}`);
    for (const v of r.violations) failures.push(`${where}: axe ${v.impact} ${v.id} (${v.count}×) – ${v.help}\n      ${v.nodes.join("\n      ")}`);
  }
  if (warnings.length) console.warn(`\nquality: ${warnings.length} warning(s)\n  - ${warnings.join("\n  - ")}`);
  if (failures.length) {
    console.error(`\nquality: ${failures.length} problem(s)\n  - ${failures.join("\n  - ")}`);
    return false;
  }
  console.log(`\nquality: all ${rows.length} checks within budget (JavaScript within each page's budget, style sheets ≤ ${budget.cssKb} KB, LCP ≤ ${budget.lcpMs} ms, no serious axe findings).`);
  return true;
}

async function main() {
  if (!hasBuild()) {
    console.error("quality: no production build – run `npm run build` first.");
    process.exit(1);
  }
  const browser = await launch();
  const server = await startProductionServer();
  const rows = [];
  try {
    const api = await playwrightRequest.newContext({ baseURL: server.origin, extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" } });
    const ids = await seedAccount(api, server.origin);
    const storageState = await api.storageState();
    for (const entry of PAGES) {
      const path = typeof entry.path === "function" ? await entry.path(ids, api, server.origin) : entry.path;
      const options = {
        storageState: entry.signedIn ? storageState : undefined,
        // The workspace renders on the client: wait for the page tree.
        ready: entry.signedIn
          ? async (page) => {
              await page.locator(".sidebar").first().waitFor({ state: "attached", timeout: 30000 });
              if (entry.ready) await page.locator(entry.ready).first().waitFor({ state: "visible", timeout: 30000 });
            }
          : undefined,
      };
      for (const vp of VIEWPORTS) {
        // A first visit warms the server (rendering, file cache); the
        // numbers come from the second.
        if (vp === VIEWPORTS[0]) await checkPage(browser, server.origin, path, vp, options).catch(() => {});
        rows.push({ path: entry.name ? `${entry.name} (${path.slice(0, 18)}…)` : path, vp, jsBudget: jsBudgetOf(entry), r: await checkPage(browser, server.origin, path, vp, options) });
      }
    }
    await api.dispose();
  } finally {
    await browser.close();
    await server.stop();
  }
  process.exit(report(rows, BUDGET) ? 0 : 1);
}

await main();
