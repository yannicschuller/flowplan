// Quality budgets for the production build: accessibility (axe-core), focus
// inside aria-hidden, horizontal overflow, JavaScript sent per page and the
// largest contentful paint. The sign-in page and pages of a seeded workspace
// are opened at 1280 and 390 px wide in Chromium; the script fails when one
// of them breaks a rule or a budget.
//
//   NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES=de pnpm run build
//   NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES=de pnpm run quality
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
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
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
// JavaScript (2026-10-31, modules/i18n/i18n-catalogs.ts) sign-in and registration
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
// for visitors (modules/auth/ui/sign-in-entry.tsx, -15 KB). Measured: document
// 1227.8, database 883.9, workflow 998.2, home 764.7, settings 777.7,
// settings section 854.1, administration 785.3, monitoring 812.8, push
// 793.7 KB (before: 1497.8, 977.4, 1214.2, 977.4, 993.5, 1065.8, 1001.3,
// 1029.6, 1010.1). The offline copy still holds every chunk; what stays in
// the shell for offline use (modules/offline/ui/offline-local-data.ts, the new-page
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
// puts modules/appearance/workspace-theme into the shared start chunk: measured workflow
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
// blocks' dependency graph and names (modules/feature-modules/feature-block-graph.ts), the
// three levels instance/workspace/person (modules/feature-modules/feature-levels.ts, the
// workspace's switches in modules/feature-modules/feature-modules-client.ts), the opening of
// a #setup link (modules/app-shell/ui/workspace-app.tsx), the new settings search
// entries and the checks at the new entry points (about 3 KB). Measured
// document 1378.5, database 1028.0, workflow 1115.9, home 868.6 KB (main:
// 1375.5, 1024.9, 1112.2, 865.5); these four budgets +3-5 KB, the settings pages
// stayed within theirs.
// 2026-12-05: pages of every kind and dropped files into a database (#905, its dialogs load when they open: modules/databases/ui/page-to-record.tsx) and the upload limit message (#907) leave in the shell the drop and undo handling of files on a database, the upload panel's record texts and the English of the new server messages (modules/i18n/i18n-errors.ts, loaded while idle after the start of a page not in German): document 1387.2, database 1035.4, workflow 1123.4, home 875.1, settings 909.2, settings section 997.7, instance 908.7, monitoring 942.4, push status 917.6 KB (before #905: 1385.2, 1033.0, 1121.1, 873.1, 907.2, 995.7, 906.7, 940.5, 915.7); each budget about 1 KB above.
// 2026-12-07: chat, calls and meetings (#956: the chat and call entries in the sidebar, presence, the incoming-call banner and the call panel's shell part) on every signed-in page: database 1061.5, workflow 1152.0, home 895.6, settings 929.7, settings section 1018.3, instance 929.2, monitoring 963.6, push status 938.2 KB (from 1035.4, 1123.4, 875.1, 909.2, 997.7, 908.7, 942.4, 917.6).
// 2026-12-08: menus and dialogs on Base UI instead of Radix (modules/ui/ui/dropdown-menu.tsx, Modal and the confirm dialog on @base-ui/react 1.9.0, with Floating UI) in every page's shell, the sign-in pages too (their language menu): about +24.5 KB on each, measured on the same machine against the build before the change (b84ac2b88): login/register 282.0 (257.6), document 1439.8 (1417.0), database 1100.8 (1076.1), workflow 1173.6 (1149.5), home 915.8 (891.2), settings 950.0 (925.3), settings section 1039.4 (1014.5), instance 950.0 (925.3), monitoring 984.4 (959.7), push status 959.0 (934.4) KB. Base UI's menu and dialog are larger than Radix's (bundlephobia: menu 56.3 vs 31.0 KB, dialog 20.9 vs 14.2 KB gzip, before their shared parts); the parts the app does not use (viewport, filtering) are left out of the build.
// 2026-12-08: databases on phones (#992: cards, the full-screen record,
// swipes, quick add, the date sheet – modules/databases/ui/database-phone*.tsx, part of
// the database view) and the calls package's shell parts: database 1090.7 KB
// (from 1061.5); the other pages grew about 14 KB and stay within budget.
// The phone parts are a candidate for loading only on phones.
// 2026-12-09: both of the above together (upstream c3d05772 merged into the
// fork): database 1108.8 KB; the other pages stay within budget (document
// 1446.8, workflow 1176.8, home 918.3, settings 952.4, settings section
// 1042.4, monitoring 987.0, push status 961.5, login 284.1).
// 2026-12-09, 0.14.1: settings and monitoring tabs, the document list (#1010), numbered favourites and digit chords, discovery panels per account (#1015), phone databases (#1013), large databases' windows and deltas (#383), the wizards' entry points (each wizard itself loads when it opens) – no library slipped in, the growth is spread over these features: measured login/register 260.3, document 1446.9, workflow 1176.4, home 918.4, settings 952.5, settings section 1041.6, instance 952.0, push status 961.0 KB.
// 2026-12-17: upstream's batch merged from ae7c54eb (Hindi, chat webhooks,
// the desktop notification test, the sharing overview): upstream measured
// document +8.5, database +23.2, workflow +12.6, home +15.1, settings +15.6,
// settings section +7.7, instance, monitoring and push status +15.6 KB;
// added to the fork's pending fresh Start measurements.
// 2026-12-16: upstream's batch merged from a4c83ac4: it measured sign-in
// 260.3 → 267.9 KB (+7.6, #1139: the expand viewers load when an image
// opens, the expand host reads an image's view) and workflow 1202.1 KB;
// added to the fork's pending fresh Start measurements (login/register
// 285.4 → 293.0).
// 2026-12-16: upstream's shared date picker (#1137) and file renaming
// (#1138) merged from 938851a6: upstream measured document +30.6, workflow
// +24.4 and settings section +22.5 KB (1446.9 → 1477.5, 1177.8 → 1202.2,
// 1042.0 → 1064.5); added to the fork's pending fresh Start measurements.
// 2026-12-15: upstream's My tasks batch since 0.14.2 (merged from 5ccd4679:
// select sorting by the options' order, the person's day, times in the
// person's clock, quick capture's lists, the chips' type icons; upstream
// measured database +14.1, home and the settings pages +12.1 KB at 4293a898
// against 805b2372). Its baseline changes since cca7948e are added to the
// fork's pending fresh Start measurements: database +31.4, home +20.7,
// settings +20.7, instance +20.6, monitoring +20.7, push status +20.6 KB.
// 2026-12-12: upstream loads the template catalog on demand
// (modules/templates/template-catalog-client.ts). Apply its reductions to
// the fork's baselines pending fresh Start measurements: database −11.3,
// monitoring −11.7, workflow and push status −22.1, home and all three
// settings pages −22.2 KB. Upstream has no Japanese measurements.
// 2026-12-11: the fork's untangle and Tailwind units since cca7948e used up
// the 2 % (home 937.4 → 958.9). The step that crossed it (f8dbaf50f, the
// study untangle: home 954.5 → 957.7) adds no code to the shell: the home
// page loads the same modules (raw size −0.4 KB), but Turbopack cut them
// into 43 chunks instead of 41, and smaller chunks compress worse. The
// comments and pdf untangles moved the shell +1.4 and −2.0 KB the same way.
// Tailwind units add their class strings to the settings' JavaScript
// (settings 993.0 → 997.6). Measured on de420f198: login/register 285.4,
// login (ja) 504.6, document 1499.1, database 1158.5, workflow 1224.4,
// home 958.9, settings 997.6, settings section 1089.0, instance 997.6,
// monitoring 1016.2, push status 1006.7 KB; in Japanese document 1933.4,
// database 1600.9, workflow 1581.6, home 1362.6, settings 1511.0,
// settings section 1603.1 KB.
// 2026-12-10: that upstream release (cca7948e) merged into the fork: measured
// login/register 286.0, login (ja) 507.0, document 1471.6, database 1135.4,
// workflow 1197.2, home 937.4, settings 972.6, settings section 1064.0,
// instance 972.6, monitoring 991.2, push status 981.7 KB; in Japanese
// document 1907.5, database 1575.2, workflow 1556.0, home 1342.7, settings
// 1485.6, settings section 1577.6 KB.
// 2026-12-21: main had grown to 1516.0 of 1516 KB on a document. The journal views (overview, day bar, PIN lock with its passkey code), the inbox screen, the shortcut overlay and the command palette left the workspace shell; each loads when it opens (modules/app-shell/ui/workspace-app.tsx), the palette with its first opening, keeping a wish to open until its handle attaches. Measured: document 1460.3, database 1122.2, workflow 1172.4, home 907.1, settings 943.3, settings section 1035.7 KB (main: 1516.0, 1177.9, 1227.8, 963.8, 998.8, 1082.0 KB). The measured values stay, so the shell has room again.
// 2026-12-23: a document at 1516.3 KB, 0.3 KB over its budget; main was at 1515.5. Since 0.16.0 (1503.6 at 4a123b4c5) the fixes of the test rounds (#1559-#1615, about 9 KB over two batches), the administrators' server warnings in the inbox (#1558: their words, modules/shared/ops-warnings.ts, about 3 KB) and Back for file viewers (#1639), tidying only after own edits (#1633, 0.8 KB) - no library slipped in: measured document 1516.3 KB.
// 2026-12-23: Next.js 16.5.3 (security fixes, from 16.4.6) with the same code of ours: sign-in +2.7 KB, the signed-in pages +10 to 15 KB, spread over all of them, LCP no slower: measured database 1190.4, workflow 1237.3 KB (main: 1178.1, 1226.7).
// 2026-12-23: monitoring at 1028.1 KB, 1.1 KB over its budget; main was at 1024.7 since Next.js 16.5.3 (above). The booking pages for calendars, one-time links and teams (#1656, #1666, #1667) add 3.4 KB to every signed-in page: the English of their server messages and their notifications. Their screens load when they open - no library slipped in: measured settings 1008.4, instance 1007.8, monitoring 1028.1 KB.
// 2026-12-23: push status at 1019.4 KB, 1.4 KB over its budget, and home at 973.6, 0.4 KB under. Both values were still those of 2026-12-16, from before Next.js 16.5.3 and the booking pages, which the other settings pages were measured again with (above). Folders (#1658) and file versions (#1659) add 3.2 KB to every settings page (settings 1008.4 to 1011.6): the English of their server messages, the page kind, the live content marks and the same-name check. Their dialogs load when they open - no library slipped in: measured home 973.6, push status 1019.4 KB.
// 2026-12-24: a document at 1547.3 KB, 0.3 KB over its budget; main was at 1541.9. The calmer start, writing and search (the calm list of features, the text menu's whole formatting set, the search options with their tag field, related pages by the words of their titles) add 3.6 to 6.6 KB to the signed-in pages, after 3 KB of search words moved out of the shell (modules/settings/settings-search.ts) - no library slipped in: measured document 1547.3 KB.
// 2026-12-25: the workflow page at 1265.9 KB, 2.9 KB over its budget; main was at 1261.6. The screen "All calendars" (#1738) loads when it opens and adds one module to the start, its loader; sharing the month and week with it, the bundler cuts the same code into more, smaller files, which compress less well (about 4 KB on every signed-in page) - no library slipped in, compared module by module with main: measured workflow 1265.9, settings 1028.3, instance 1027.7 KB.
// 2026-12-25: the monitoring page at 1049.5 KB, 0.5 KB over its budget; main was at 1048.0. The way to the phone app's own settings (its entries in the settings search and the functions that open them, #1756) adds 1.4 to 1.5 KB to every signed-in page - no library slipped in: measured monitoring 1049.5, database 1214.9 KB.
// 2026-12-26: push status at 1040.0 KB, a few bytes over its budget; main was at 1039.3. Its value was still that of 2026-12-23, from before the calmer start and search, "All calendars" and the phone app's settings, which the other settings pages were measured again with (above); the charts' formats and folding value table (#1813, #1814) add 0.7 KB: measured push status 1040.0 KB.
// 2026-12-27: home at 994.1 KB, 0.1 KB over its budget; main was at 990.9. Its value was still that of an earlier state. New in the shell: buttons that confirm their click (modules/ui/ui/confirm-button.tsx, #1844) and the small changes of the same batch (reading mode, toggle headings, column layouts, list properties); every signed-in page grew by 2 to 4 KB, no library slipped in. The sign-in page loads the button on demand and stays at 266.5 KB.
// 2026-12-05: the budgets became measured value + 2 % (JS_HEADROOM, see the
// header) instead of a hand-set value 0-1 KB above the measurement, which
// turned CI red with every feature: measured login/register 255.1, document
// 1387.2, database 1035.4, workflow 1123.4, home 875.1, settings 909.2,
// settings section 997.7, instance 908.7, monitoring 942.4, push status
// 917.6 KB; budgets 261, 1415, 1057, 1146, 893, 928, 1018, 927, 962, 936 KB.
// 2026-12-04: text size (#857: the preference and its style element), sub-space icons and cards (#858) and opening pages in the middle (#859: the preference, the menu, ?center) on every signed-in page: document 1381.5, database 1029.9, workflow 1117.5, home 870.2, settings 904.3, settings section 992.8, instance 903.8, monitoring 937.5, push status 912.8 KB; each budget about 3 KB above.
// 2026-12-04: help menu with feedback (#846) on every signed-in page, calendar event text settings (#844), AI title node (#845): document 1373.6, database 1023.8, workflow 1110.8, home 864.7, settings 902.0, settings section 990.5, instance 901.5, monitoring 935.2, push status 910.4 KB.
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
// 2026-12-17: the first measurement of the TanStack Start build (be968523f,
// Vite instead of Next.js) with the client compiled by the React Compiler
// (efd8ab631); the build job stopped before this check from 2026-12-12 on,
// so the values above were still Next.js's. Every signed-in page grew by the
// same 280-380 KB in every language – the shell, not the catalogue: the
// workspace chunk alone is 628 KB (gzip) of the app's own code, plus the
// router and query runtime. The Japanese pages add 450-570 KB over German
// (2026-12-09 with Next.js: 390-505 KB): the catalogue parts the loaded
// modules await (about 30 per page, modules/i18n/catalog-parts.json, as
// designed) and the English server messages (i18n-errors, loaded while idle).
// Measured: document 1817.5, database 1583.8, workflow 1589.8, home 1279.5,
// settings 1351.6, settings section 1418.6, instance 1351.5, monitoring
// 1385.5, push status 1370.3 KB; in Japanese document 2279.4, database 2060.1,
// workflow 1988.7, home 1729.8, settings 1920.3, settings section 1987.9 KB.
// 2026-12-18: the Notion-style sidebar (top row, section menus, anchored
// add popovers, PR #9) on every signed-in page, about 2 KB; main was
// already within 1 KB of most budgets. Measured: document 1845.6, database
// 1616.3, workflow 1619.2, home 1307.6, settings 1379.8, settings section
// 1446.7, instance 1379.6, monitoring 1413.6, push status 1398.4 KB; in
// Japanese document 2311.2, database 2097.8, workflow 2021.1, home 1761.5,
// settings 1952.6, settings section 2020.2 KB.
// 2026-12-26: the upstream syncs since 2026-12-19, and the measurement itself:
// the browser kept only the first 250 loaded files, so the code loaded ahead
// while idle was not recognised on a page with more and counted into home
// (1950 instead of 1380 KB, see checkPage). Compared module by module with
// 6f6484052 (2026-12-19), no large library slipped in: the 60-100 KB of the
// signed-in pages are spread over many features. The 28 KB of the sign-in
// page: the class merging engine and its tables 13, new route entries about 5,
// image placeholders 3, motion 2, heading folds 1, the rest spread. Measured:
// login 321.7, login in Japanese 571.5, document 1950.9, database 1688.1,
// workflow 1713.4, home 1380.3, settings 1462.3, settings section 1508.5,
// instance 1462.2, monitoring 1498.9, push status 1480.2 KB; in Japanese
// document 2483.6, database 2215.9, workflow 2158.0, home 1886.3, settings
// 2104.2, settings section 2151.2 KB.
// The mark the app sets when it loads code ahead while idle (modules/app-shell/ui/
// workspace-app.tsx EDITOR_IDLE_MARK).
const IDLE_PRELOAD_MARK = "flowplan:editor-idle-preload";
const PAGES = [
  { path: "/login", measuredKb: 321.7 },
  // The sign-in page in Japanese, the default language: the shell, the
  // catalogue parts of its route (modules/i18n/catalog-parts-server.ts) and
  // the English server messages (modules/i18n/server-message.ts, loaded
  // while idle) with their part. 2026-12-09: 878.1 KB with the whole
  // catalogue (shell 285.3, catalogue 524.2, server messages 65.4, a few
  // small chunks); 505.1 KB with the parts (149.8 KB of them: base with the
  // server's data texts, the route's part and those the lazily loaded
  // sign-in code awaits – auth, shared, the server messages' i18n). A German page measures the shell
  // alone.
  { path: "/login", name: "login (ja)", locale: "ja-JP", measuredKb: 571.5 },
  { path: "/register", measuredKb: 321.7 },
  { path: (ids) => `/#page=${ids.documentId}`, name: "document", signedIn: true, measuredKb: 1950.9 },
  // The signed-in pages were raised on 2026-11-19 by 7-15 KB (under 1.5 %):
  // offline creation (#370: the queue of new pages and uploads, the "not yet
  // synced" marks), the library (#329), passkeys from the apps and the
  // automation tasks (#380) sit in the shell. Before that, the offline page
  // data, the ink model and the database setups were moved out of it
  // (loaded on demand; the offline copy holds every chunk). Measured:
  // database/home 958.5, workflow 1194.5, settings 974.6, settings section
  // 1046.7, administration 982.2, monitoring 1010.4, push 990.9 KB.
  // Raised again the same day: the builder of pages made offline
  // (modules/offline/ui/offline-local-data.ts) has to be in the shell – loaded on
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
  { path: (ids) => `/#page=${ids.databaseId}`, name: "database", signedIn: true, measuredKb: 1688.1 },
  // A workflow page with its canvas (@xyflow/react, modules/workflows/ui):
  // at most a database page + 120 KB (docs/specs/workflows.md §10.1);
  // 1830 since 0.9.6: measured 1818.7 KB with tabs and frames (#279) and
  // the inactivity message (#282) in the workspace bundle; 1860 since 0.9.7;
  // 1175 since the trimming of 2026-11-16 (the canvas is now about 180 KB
  // more than a database page, the shared part shrank); 1185 since
  // 2026-11-18 (flashcards phase 5: 1175.2 KB after the offline sending
  // moved out of the shell; that is 3 % above the 1153.2 KB of 2026-11-17,
  // the margin the other pages have).
  { path: (ids) => `/#page=${ids.workflowId}`, name: "workflow", signedIn: true, measuredKb: 1713.4, ready: ".react-flow__node, .wf-list-node" },
  // The landing pages of the settings and the administration (tiles), and a
  // settings section on a phone (modules/settings/ui/shell.tsx).
  // The start page with its widgets; customizing loads on demand
  // (modules/home/ui/home-editor.tsx).
  { path: "/#home", name: "home", signedIn: true, measuredKb: 1380.3, ready: ".home-grid" },
  { path: "/#settings/overview", name: "settings", signedIn: true, measuredKb: 1462.3, ready: ".sv-start .sv-start-ring, .sv-start .sv-start-setup a" },
  { path: "/#settings/account", name: "settings section", signedIn: true, measuredKb: 1508.5, ready: ".settings-detail .setting-group" },
  // The start page of an admin: the instance at a glance (#532, the former
  // administration landing page).
  { path: "/#settings/instance", name: "settings: instance", signedIn: true, measuredKb: 1462.2, ready: ".sv-glance-grid:not(.placeholder)" },
  // The live dashboard with every chart (modules/settings/ui/admin/monitoring.tsx).
  { path: "/#settings/instance/monitoring", name: "monitoring", signedIn: true, measuredKb: 1498.9, ready: ".mon-health" },
  // The push relay's state (modules/settings/ui/admin/push.tsx).
  { path: "/#settings/instance/push", name: "push status", signedIn: true, measuredKb: 1480.2, ready: "#relay" },
];
// The signed-in pages in Japanese: the shell, the head parts of "/" and
// the catalogue parts each screen's code awaits (one per module it loads,
// modules/i18n/catalog-parts.json; 29-36 requests). 2026-12-09, with the whole catalogue:
// document 2037.6, database 1699.6, workflow 1702.2, home 1509.0, settings
// 1543.2, settings section 1633.2 KB.
const JAPANESE = { document: 2483.6, database: 2215.9, workflow: 2158.0, home: 1886.3, settings: 2104.2, "settings section": 2151.2 };
for (const [name, measuredKb] of Object.entries(JAPANESE))
  PAGES.push({ ...PAGES.find((entry) => entry.name === name), name: `${name} (ja)`, locale: "ja-JP", measuredKb });
const BUDGET = { jsKb: 255, lcpMs: 2500 };
// Budget = last measured value + 2 %, rounded up; a warning within 1 KB of it.
const JS_HEADROOM = 0.02;
const JS_WARN_KB = 1;
const jsBudgetOf = (entry) => (entry.measuredKb ? Math.ceil(entry.measuredKb * (1 + JS_HEADROOM)) : undefined);
// German, the source language: no catalogue, no server messages to load –
// the shell alone. The fork offers only Japanese and English, so the build
// that is measured recognises German through the test switch
// (NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES=de, .github/workflows/ci.yml, job
// "build"); without it every page here is a Japanese one.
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
  const message = `quality: no Chromium available (${error}). Install it with "pnpm exec playwright install chromium" or set QUALITY_CHROMIUM.`;
  if (process.env.QUALITY_OPTIONAL === "1") {
    console.log(`${message}\nquality: skipped (QUALITY_OPTIONAL=1).`);
    process.exit(0);
  }
  console.error(message);
  process.exit(1);
}

// Keep the historical gzip budget comparable on a local Start server and a
// deployment with compression. Playwright returns the decoded response body.
async function gzipSize(request) {
  const response = await request.response();
  if (!response || response.status() === 304) return 0;
  if (response.headers()["content-encoding"] === "gzip") return (await request.sizes()).responseBodySize;
  return gzipSync(await response.body()).length;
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
    // The browser keeps 250 entries by default; a signed-in page loads about
    // 300 to 450 chunks, and the code loaded ahead (below) is recognised by
    // its entry.
    performance.setResourceTimingBufferSize(5000);
    window.__qualityLcp = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__qualityLcp = Math.max(window.__qualityLcp, entry.startTime);
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
  });
  const sizes = [];
  page.on("requestfinished", (request) => {
    // Scripts, and the catalogue parts screens fetch (/i18n/<code>/<part>.json).
    if (request.resourceType() === "script" || new URL(request.url()).pathname.startsWith("/i18n/"))
      sizes.push(
        gzipSize(request)
          .catch(() => request.sizes().then((s) => s.responseBodySize))
          .then((size) => ({ url: request.url(), size })),
      );
  });
  const response = await page.goto(base + path, { waitUntil: "load" });
  await Promise.allSettled([page.waitForLoadState("networkidle", { timeout: 15000 })]);
  if (options.ready) await options.ready(page);
  // Paint once more before reading LCP.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const lcp = await page.evaluate(() => window.__qualityLcp);
  // Code loaded ahead while the page is idle (the editor on the start page,
  // modules/app-shell/ui/workspace-app.tsx EDITOR_IDLE_MARK) is not the page's own.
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
        if (el.matches('span[data-base-ui-focus-guard][data-type="inside"]:empty')) continue;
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

  const lang = await page.evaluate(() => document.documentElement.lang);
  await context.close();
  return { status: response?.status() ?? 0, lang, jsKb: jsBytes / 1024, lcp, overflow, hiddenFocus, violations };
}

function report(rows, budget) {
  const failures = [];
  const warnings = [];
  console.log(`\n${"page".padEnd(34)} ${"width".padStart(5)} ${"JS KB".padStart(7)} ${"LCP ms".padStart(7)}  axe  aria-hidden  overflow`);
  for (const { path, vp, r, jsBudget, lang } of rows) {
    const limit = jsBudget ?? budget.jsKb;
    console.log(
      `${path.padEnd(34)} ${vp.name.padStart(5)} ${r.jsKb.toFixed(1).padStart(7)} ${Math.round(r.lcp).toString().padStart(7)}  ${String(r.violations.length).padStart(3)}  ${String(r.hiddenFocus.length).padStart(11)}  ${r.overflow ? r.overflow.scrollWidth + "px" : "–"}`,
    );
    const where = `${path} @ ${vp.name}px`;
    if (r.status >= 400) failures.push(`${where}: HTTP ${r.status}`);
    if (r.lang !== lang) failures.push(`${where}: the page is in "${r.lang}", not "${lang}" – a build without NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES=de measures German pages as Japanese ones`);
    if (r.jsKb > limit) failures.push(`${where}: ${r.jsKb.toFixed(1)} KB JavaScript (gzip), budget ${limit} KB`);
    else if (r.jsKb > limit - JS_WARN_KB) warnings.push(`${where}: ${r.jsKb.toFixed(1)} KB JavaScript (gzip), within ${JS_WARN_KB} KB of the budget ${limit} KB – trim, or move its measuredKb in scripts/quality-check.mjs`);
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
  console.log(`\nquality: all ${rows.length} checks within budget (JavaScript within each page's budget, LCP ≤ ${budget.lcpMs} ms, no serious axe findings).`);
  return true;
}

async function main() {
  const distDir = process.env.FLOWPLAN_START_DIST || "dist";
  if (!hasBuild(distDir)) {
    console.error("quality: no production build – run `pnpm run build` first.");
    process.exit(1);
  }
  const browser = await launch();
  const server = await startProductionServer({ distDir });
  const rows = [];
  try {
    const api = await playwrightRequest.newContext({ baseURL: server.origin, extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" } });
    const ids = await seedAccount(api, server.origin);
    const storageState = await api.storageState();
    await api.dispose();
    for (const entry of PAGES) {
      const path = typeof entry.path === "function" ? entry.path(ids) : entry.path;
      const options = {
        storageState: entry.signedIn ? storageState : undefined,
        locale: entry.locale,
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
        if (vp === VIEWPORTS[0]) await Promise.allSettled([checkPage(browser, server.origin, path, vp, options)]);
        rows.push({ path: entry.name ? `${entry.name} (${path.slice(0, 18)}…)` : path, vp, jsBudget: jsBudgetOf(entry), lang: (entry.locale || LOCALE).slice(0, 2), r: await checkPage(browser, server.origin, path, vp, options) });
      }
    }
  } finally {
    await browser.close();
    await server.stop();
  }
  process.exit(report(rows, BUDGET) ? 0 : 1);
}

await main();
