# Changelog

All releases of Flowplan, newest first. Written by the release workflow: the curated notes of release-notes/ where a release has them, and its commits.

## v0.16.1 – 2026-12-23

### Breaking changes

- API: row.create and rows.import with an API token now refuse invalid values and unknown properties with 400 and name the property instead of storing them. Scripts that send text in numbers, impossible dates or fields that do not exist need to be adjusted ([#1563](https://github.com/yannicschuller/flowplan/issues/1563)).

### Security

- Next.js 16.5.3 with several security fixes, among them against crashes caused by crafted requests. Updating is recommended.

### New

- AI for pictures: use AI on an image in a document, a lasso selection in a notebook or drawing block, or a selection on a whiteboard – recognise its text or give your own instruction, e.g. to redraw a sketch as a diagram. Nothing is inserted until you have checked it ([#1536](https://github.com/yannicschuller/flowplan/issues/1536)).
- You can now submit themes, templates and everything else to the marketplace straight from Flowplan: connect once, choose the licence, done ([#1542](https://github.com/yannicschuller/flowplan/issues/1542)).
- Server warnings: administrators hear in good time when memory, disk space or CPU run low, many errors occur, a queue is stuck, or the S3 storage or database fails, with an all-clear at the end. Thresholds under Settings → Instance → Monitoring → Operations ([#1558](https://github.com/yannicschuller/flowplan/issues/1558)).

### Improved

- Empty lists in Settings (such as "No display yet") sit calmly in their card, without a dashed frame right at the card's edge ([#1539](https://github.com/yannicschuller/flowplan/issues/1539)).
- When you share a published page without a cover image in a messenger, the preview now shows a drawn image with its title and the start of its text. Pages behind a password, expired and private links still show nothing of the page, and a logo or icon of your own comes first ([#1547](https://github.com/yannicschuller/flowplan/issues/1547)).
- In the apps, the text of pages, records and comments follows the system's text size, up to 150 % (with the next app version) ([#1570](https://github.com/yannicschuller/flowplan/issues/1570)).
- Charts that count records show whole numbers on their axis ([#1609](https://github.com/yannicschuller/flowplan/issues/1609)).
- On phones the timeline opens with today in view ([#1610](https://github.com/yannicschuller/flowplan/issues/1610)).
- An empty table on a phone shows one notice instead of two ([#1601](https://github.com/yannicschuller/flowplan/issues/1601)).
- In checklists and narrow lists, titles sit on the left instead of in the middle ([#1602](https://github.com/yannicschuller/flowplan/issues/1602)).
- On phones every database view has the same slim tools row, and the **+** in the bar at the bottom adds a record without covering anything ([#1605](https://github.com/yannicschuller/flowplan/issues/1605), [#1606](https://github.com/yannicschuller/flowplan/issues/1606)).
- On tablets, page titles in the sidebar are easier to read: the handle and **+** appear after a long press ([#1607](https://github.com/yannicschuller/flowplan/issues/1607)).
- Switches and info buttons in Settings and in the share dialog are easier to hit on touch screens ([#1612](https://github.com/yannicschuller/flowplan/issues/1612)).
- On touch devices keyboard hints show only once a keyboard is used ([#1603](https://github.com/yannicschuller/flowplan/issues/1603), [#1604](https://github.com/yannicschuller/flowplan/issues/1604)).
- The offline conflict dialog no longer puts the focus on the close button ([#1611](https://github.com/yannicschuller/flowplan/issues/1611)).
- E-mails for confirming an address or resetting a password go out at once instead of up to a minute later ([#1648](https://github.com/yannicschuller/flowplan/issues/1648)).
- Home page: what you write on the scratchpad or change on the home page shows up on your other open devices within a few seconds ([#1651](https://github.com/yannicschuller/flowplan/issues/1651)).

### Bug fixes

- Sidebar: drag pages onto the name of a space or sub-space, even when it is still empty ([#1534](https://github.com/yannicschuller/flowplan/issues/1534)).
- Sidebar: Shift+click now selects everything from the open page to the one clicked, including the open page ([#1535](https://github.com/yannicschuller/flowplan/issues/1535)).
- The demo's example database "Projects" now also calculates the cost in Chinese, Hindi and Portuguese.
- Desktop app on the Mac: the close, minimise and zoom buttons no longer cover the logo and page title ([#1543](https://github.com/yannicschuller/flowplan/issues/1543)).
- Whiteboard: clicking the percentage resets the zoom without the view sliding to the side ([#1544](https://github.com/yannicschuller/flowplan/issues/1544))
- With unread chat messages, the page was sometimes built a second time after opening, and a click at that moment was lost ([#1543](https://github.com/yannicschuller/flowplan/issues/1543))
- Dragging a card in “My tasks” now shows only that card at the pointer, not a piece of the next one too ([#1556](https://github.com/yannicschuller/flowplan/issues/1556)).
- A single offline change that is waiting is now shown in the singular ([#1583](https://github.com/yannicschuller/flowplan/issues/1583)).
- When displays are switched off on the instance, /display says so instead of asking for a code ([#1588](https://github.com/yannicschuller/flowplan/issues/1588)).
- In a browser, the account settings no longer ask for watches in vain ([#1580](https://github.com/yannicschuller/flowplan/issues/1580)).
- In the “/” menu, a name typed exactly now comes first: “/Quote” and Enter inserts a quote ([#1587](https://github.com/yannicschuller/flowplan/issues/1587)).
- The open trash shows at once what is deleted or restored elsewhere ([#1571](https://github.com/yannicschuller/flowplan/issues/1571)).
- Citations can also be inserted on pages that were only just created elsewhere ([#1582](https://github.com/yannicschuller/flowplan/issues/1582)).
- Translations: the Polish interface now uses the right words for switches, tables, records, passkeys and much more and no longer translates “Flowplan”. Single wrong words in the other languages are corrected too ([#1565](https://github.com/yannicschuller/flowplan/issues/1565)).
- Android app: while you write, the navigation bar steps aside and the formatting bar sits right above the keyboard ([#1567](https://github.com/yannicschuller/flowplan/issues/1567)).
- On phones, the inbox tab in the bottom bar stays on one line in Spanish, French, Polish and Portuguese too ([#1574](https://github.com/yannicschuller/flowplan/issues/1574)).
- iPhone and iPad app: the sign-in page and "Page not found" no longer run under the status bar ([#1575](https://github.com/yannicschuller/flowplan/issues/1575)).
- In the navigation, the dot for unread messages sits right on the chat icon ([#1576](https://github.com/yannicschuller/flowplan/issues/1576)).
- Without HTTPS, the sign-in page offers e-mail and password first instead of the passkey ([#1591](https://github.com/yannicschuller/flowplan/issues/1591)).
- Calendar in portrait (iPad): all seven days of the month fit and names are readable. Hold an entry briefly to move it ([#1569](https://github.com/yannicschuller/flowplan/issues/1569)).
- Phones: short weekday names in the calendar in every language, and long labels in Notifications and the calendar are no longer cut off ([#1573](https://github.com/yannicschuller/flowplan/issues/1573)).
- Monitoring on phones: long names stay inside their card ([#1584](https://github.com/yannicschuller/flowplan/issues/1584)).
- Whiteboard: on opening and with “Show everything”, nothing lies under the toolbar any more ([#1585](https://github.com/yannicschuller/flowplan/issues/1585)).
- Templates and new databases: views have the same names as in the view picker, in every language ([#1590](https://github.com/yannicschuller/flowplan/issues/1590)).
- Inbox on phones: grouped notifications have the same ⋯ menu as single ones ([#1594](https://github.com/yannicschuller/flowplan/issues/1594)).
- Chat, Study and Meetings have the same page header as the other pages ([#1595](https://github.com/yannicschuller/flowplan/issues/1595)).
- Databases without an icon of their own show the database icon everywhere, also on the home page and in lists ([#1577](https://github.com/yannicschuller/flowplan/issues/1577)).
- Flashcards: just before the end of the study day, the overview counts a card you have just repeated again, as the session does.
- When you create an account as an administrator, you can confirm its address yourself; also in the table of users. Waiting invitations then take effect right away ([#1600](https://github.com/yannicschuller/flowplan/issues/1600)).
- Search finds several words in any order; exact matches rank higher, and quotes search for the exact phrase ([#1608](https://github.com/yannicschuller/flowplan/issues/1608)).
- Workflows: the check now warns about placeholders that point to nothing and therefore stay empty ([#1614](https://github.com/yannicschuller/flowplan/issues/1614)).
- When the mail client is switched off, the mail page explains it and takes administrators straight to the switch ([#1615](https://github.com/yannicschuller/flowplan/issues/1615)).
- Offline & devices mentions displays only when you can have some ([#1598](https://github.com/yannicschuller/flowplan/issues/1598)).
- Pairing a display preselects the workspace you have open ([#1599](https://github.com/yannicschuller/flowplan/issues/1599)).
- In the app, going to another instance is called “Switch profile” everywhere ([#1589](https://github.com/yannicschuller/flowplan/issues/1589)).
- Introduction on phones: language and appearance no longer reach past the edge in any language.
- What you write offline is sent as soon as the instance answers again, also while the page is closed and after a restart. Until then “Not sent” shows at the top ([#1561](https://github.com/yannicschuller/flowplan/issues/1561)).
- Forms no longer accept completely empty answers and kindly ask to fill in at least one field ([#1564](https://github.com/yannicschuller/flowplan/issues/1564)).
- API: changing the role of an unknown person, disabling or signing out an unknown account or resolving an unknown comment now answers 404 instead of reporting success ([#1579](https://github.com/yannicschuller/flowplan/issues/1579)).
- After too many registrations, password links, e-mail changes or restores, the message names the real wait of one hour ([#1578](https://github.com/yannicschuller/flowplan/issues/1578)).
- An unknown or switched-off form link shows the same designed "not found" page as an unknown share link ([#1581](https://github.com/yannicschuller/flowplan/issues/1581)).
- Just opening a whiteboard no longer counts as editing it: followers are not notified and it does not show up as recently edited ([#1562](https://github.com/yannicschuller/flowplan/issues/1562)).
- Security notices about accounts name the person, in your language, instead of showing an ID ([#1586](https://github.com/yannicschuller/flowplan/issues/1586)).
- MCP: all error messages now come in English ([#1597](https://github.com/yannicschuller/flowplan/issues/1597)).
- Calls: people joining on a slow connection were sometimes left without the others' sound and video – the connection now comes about then too ([#1626](https://github.com/yannicschuller/flowplan/issues/1626))
- Own settings such as folded lists below pages sometimes jumped back right after a change – they stay now
- Sidebar on computers: sub-pages and sub-spaces unfold again with their arrow on every level ([#1630](https://github.com/yannicschuller/flowplan/issues/1630)).
- When several people open a page at the same moment, list items and table cells no longer appear twice ([#1633](https://github.com/yannicschuller/flowplan/issues/1633)).
- Back in the browser closes an open file preview instead of changing the page behind it ([#1639](https://github.com/yannicschuller/flowplan/issues/1639)).
- Transcripts of calls and clips: without a set language, the spoken one is detected instead of always assuming German ([#1632](https://github.com/yannicschuller/flowplan/issues/1632)).
- Workflows: an invalid date in one record no longer stops the date triggers of other records and workflows ([#1635](https://github.com/yannicschuller/flowplan/issues/1635)).
- Importing Markdown files as pages: numbered lists, tasks and tables arrive correctly ([#1636](https://github.com/yannicschuller/flowplan/issues/1636)).
- SSO: when the provider does not verify the e-mail address and an account already uses it, no second account is created any more. A message explains how to connect SSO ([#1638](https://github.com/yannicschuller/flowplan/issues/1638)).
- SLA: when the working hours end before they begin, the dialog now says so instead of only “Invalid input.” ([#1640](https://github.com/yannicschuller/flowplan/issues/1640))
- API: calendar sync answers wrong input with 400 instead of a server error ([#1641](https://github.com/yannicschuller/flowplan/issues/1641)).
- Databases: numbers from formulas and dates from rollups use the same format as other cells, without rounding noise ([#1643](https://github.com/yannicschuller/flowplan/issues/1643)).
- Query block: without a condition the settings and the block say the same, and “0 matches” is gone ([#1646](https://github.com/yannicschuller/flowplan/issues/1646)).

<details>
<summary>All commits</summary>

- Server warnings test: random ids do not count as names ([d6323c6](https://github.com/yannicschuller/flowplan/commit/d6323c613b48f6082c6b0b83023944b39d6a8a0d))
- Quality: database and workflow page measured with Next.js 16.5.3 ([78fcc37](https://github.com/yannicschuller/flowplan/commit/78fcc378a87adc12c23eaf293ce359d3232a087d))
- HTML viewer test: wait for the page title before remembering it ([5c35353](https://github.com/yannicschuller/flowplan/commit/5c35353c795b28bcbda4b8e45cab34631a11cf47))
- Next.js 16.5.3 (security fixes of 16.5.2) ([7bd2df2](https://github.com/yannicschuller/flowplan/commit/7bd2df2644f5a599c0f76e9aabfaa75adae19420))
- Scratchpad and start page: changes reach the other open devices at once (#1651) ([912c8ff](https://github.com/yannicschuller/flowplan/commit/912c8ff804648150c9671e7885d9fe856722d2ae))
- Import test: the official Flowlets signed as the marketplace does, unsigned ones refused ([cca2346](https://github.com/yannicschuller/flowplan/commit/cca2346235e6987e5f2973335fb6eb9488982084))
- Texts of the official Flowlets stay out of the language catalogues ([003c139](https://github.com/yannicschuller/flowplan/commit/003c1398dc10c2c8bdb31b963ee4fd5af642fd30))
- Flowlet spec: use the retro board and the decision matrix for real ([acb1ba2](https://github.com/yannicschuller/flowplan/commit/acb1ba2bb7655767acbc187c2c194cc43059c832))
- Regenerate generated files (npm run regen) ([09478a7](https://github.com/yannicschuller/flowplan/commit/09478a729fec1c0087f1054181789879cbde9666))
- Browser spec: the six official Flowlets in the real frame of a page ([83ef6e0](https://github.com/yannicschuller/flowplan/commit/83ef6e04a81622d3ea8059ecbada8f5827eec7fe))
- Quality: the document page measured at 1516.3 KB ([5b96360](https://github.com/yannicschuller/flowplan/commit/5b96360564763774de8dbcad666cbd80574dce41))
- Markdown import: a line without end stays text, so large files are read within the budget ([06ee63a](https://github.com/yannicschuller/flowplan/commit/06ee63ae5033eac17b190a0752d39870fb9f8fcc))
- Docs: shorter note on WHISPER_LANGUAGE, regenerated help ([adfe764](https://github.com/yannicschuller/flowplan/commit/adfe7644c83248d300104763570eee356cb400ac))
- Fix the findings of the second test round on the server ([bc1cdb9](https://github.com/yannicschuller/flowplan/commit/bc1cdb97bd4dd5eac30293f2e8199e8dbf8b6204))
- File previews: Back closes the open viewer ([3fc06c2](https://github.com/yannicschuller/flowplan/commit/3fc06c28c2888fb0345f567ed0247335057eeeab))
- Editor: opening a page together no longer doubles list items and table cells ([05a4a55](https://github.com/yannicschuller/flowplan/commit/05a4a5505953d68289dd0738c246c19a45d5b408))
- Sidebar: the carets of deeper levels take clicks again ([ca585c2](https://github.com/yannicschuller/flowplan/commit/ca585c2d63c9656d4bce1bde214d993194a9d317))
- Regenerate generated files (npm run regen) (#1548) ([5ecc1f1](https://github.com/yannicschuller/flowplan/commit/5ecc1f164b467f3dfabb1bd1c3a384fc73b05f7f))
- Citation spec: wait until the app has hydrated ([5b8f5ed](https://github.com/yannicschuller/flowplan/commit/5b8f5edc671e71b30d2294f406343a6155ea6246))
- Docs: pages and spaces a little shorter (English) ([4131074](https://github.com/yannicschuller/flowplan/commit/41310745fdea3f8b97eeb1e6bee744a318f1141b))
- Docs: pages and spaces a little shorter ([f1fee1c](https://github.com/yannicschuller/flowplan/commit/f1fee1c8637c32637756b0aa664cc687c744ede8))
- Docs: pages and spaces a little shorter ([6643ad5](https://github.com/yannicschuller/flowplan/commit/6643ad55f1d62ec09019a223a587db628e76fab9))
- Docs: pages and spaces a little shorter ([feb424c](https://github.com/yannicschuller/flowplan/commit/feb424c671364f501f7b0281a21168ebd2717307))
- Calendar: "Weekends" stands in line with the other options ([d409ceb](https://github.com/yannicschuller/flowplan/commit/d409cebd0b035018f7af08bb449800e9179edc6b))
- Regenerate generated files after combining #1620, #1621, #1622, #1623, #1628 ([e2ba719](https://github.com/yannicschuller/flowplan/commit/e2ba719385efde0f870f5f1f4c8e0a1e7e8ee678))
- Citation spec: the page list waits instead of answering with an old one ([e9ef60c](https://github.com/yannicschuller/flowplan/commit/e9ef60c230d959aa29637a357cf1c207316669de))
- A timeline that is not laid out yet does not count as a narrow one (#1610) ([204eebd](https://github.com/yannicschuller/flowplan/commit/204eebdf474e771ce32af6389e9d5503125f1c05))
- Own settings do not jump back after a save ([9f7eb48](https://github.com/yannicschuller/flowplan/commit/9f7eb4887e53dc1f2ed8e5008ef03d5f8ca1a139))
- The offline conflict dialog takes the focus itself, not its close button (#1611) ([cfd309a](https://github.com/yannicschuller/flowplan/commit/cfd309a820032b967fe5497c3e7bdb0854d8a9eb))
- Keyboard hints only where a keyboard is used (#1603, #1604) ([dd4f047](https://github.com/yannicschuller/flowplan/commit/dd4f047565d02178cb6c5a3dfc672fadd14e1546))
- Switches and info buttons can be hit in 44 × 44 px on touch screens (#1612) ([2a516b7](https://github.com/yannicschuller/flowplan/commit/2a516b7c9c6d27e9ea71c5b292aa3adc46daee59))
- Remove an unused import ([5b61c1c](https://github.com/yannicschuller/flowplan/commit/5b61c1ce87ff32fe1cb6898c381d4fd9cc3e7dca))
- The list of what is not sent opens without a connection (#1561) ([50f079b](https://github.com/yannicschuller/flowplan/commit/50f079bb1cd81f89a86449ad0c9ccb4524289d45))
- Browser spec: the row itself, not its menu button of the same name ([8501229](https://github.com/yannicschuller/flowplan/commit/8501229d02aa70bf3bacae0cba6df07ef474a815))
- On tablets a page's title has the row; its handle and + come with a long press (#1607) ([7e47aac](https://github.com/yannicschuller/flowplan/commit/7e47aac46857cfbcff367f0b791d2052fe66909a))
- Titles start on the left in the list and the checklist (#1602) ([b877317](https://github.com/yannicschuller/flowplan/commit/b877317b7bfb834b3199c5b70fe5527ce894b66a))
- On phones every database view has the compact tools, one + and one empty state (#1601, #1603, #1605, #1606) ([8a67dd7](https://github.com/yannicschuller/flowplan/commit/8a67dd7b174ebe839854ee6adb5de3a4ff2f8960))
- The timeline opens with today in view on phones (#1610) ([6230a61](https://github.com/yannicschuller/flowplan/commit/6230a61efd4f1f077d3aa455fdfa8949c8dd0c9f))
- Charts that count records have whole steps on their axis (#1609) ([4aba306](https://github.com/yannicschuller/flowplan/commit/4aba306ed83e5135a6162172c1a80f07df89ebd0))
- Browser spec: the refusal names the property (#1563) ([fd48d9e](https://github.com/yannicschuller/flowplan/commit/fd48d9e82761f4134fbf99696b257a5496763cd9))
- Server warnings: the queue title reads right in English (#1558) ([7075a90](https://github.com/yannicschuller/flowplan/commit/7075a90781d0b370afe94c2e4b1b945f1db34e57))
- Polish: the marketplace is called Marketplace in the new texts too ([39320ef](https://github.com/yannicschuller/flowplan/commit/39320efbbd94aafbe71bbf7236615fe6c5ec1d15))
- Load the background sender and its list only when something waits (#1561) ([6ddd9ae](https://github.com/yannicschuller/flowplan/commit/6ddd9aed3b9f6d53e303ea6b8489edcf95588534))
- Release note: name the issue (#1626) ([c4149ea](https://github.com/yannicschuller/flowplan/commit/c4149eacf724158bd4560832ebd2266277dc40c4))
- Calls: an offer that got lost is sent again, so both sides connect (#1249) ([94a1bca](https://github.com/yannicschuller/flowplan/commit/94a1bca8246576dfd86b829c39a3f099281edbc1))
- Regenerate generated files after combining #1552, #1553, #1555, #1557, #1538, #1545, #1551, #1554, #1617, #1624 ([fe96dbc](https://github.com/yannicschuller/flowplan/commit/fe96dbc371cf4023d45284955be2bb39fee1f695))
- Tests: wait for the security events instead of 10 ms ([6fa737e](https://github.com/yannicschuller/flowplan/commit/6fa737e4ae4e085af36625c20fd7b83c25150c88))
- Document every MCP tool, with a test that keeps it so (#1596) ([64b65ec](https://github.com/yannicschuller/flowplan/commit/64b65ecca6e40d39334c7adfb30fd21fb4dc474b))
- MCP errors always in English (#1597) ([90d6038](https://github.com/yannicschuller/flowplan/commit/90d603890b016731a51ee81f2df339d1d88faf13))
- Security incidents about accounts name the person, in the reader's language (#1586) ([3794ab6](https://github.com/yannicschuller/flowplan/commit/3794ab60aadc99e8ce39f9f6d1327c8135649528))
- Opening a whiteboard or document is no edit (#1562) ([a689839](https://github.com/yannicschuller/flowplan/commit/a6898399befaceca2275206b255fac9c8dece7c0))
- Unknown form links show the designed 404 page (#1581) ([ff41db1](https://github.com/yannicschuller/flowplan/commit/ff41db1c26c692e92701bf8f73a87cf8e3b316f1))
- One-hour limits say one hour (#1578) ([01274d6](https://github.com/yannicschuller/flowplan/commit/01274d656a2991e7852330acea8c949961cb2113))
- Answer 404 for unknown members, accounts and comments (#1579) ([c51c8e7](https://github.com/yannicschuller/flowplan/commit/c51c8e7ec5670510bc30e471d2c2738193eda4e3))
- Forms take no completely empty answers (#1564) ([bca64e4](https://github.com/yannicschuller/flowplan/commit/bca64e492ebe79a9b4726fb0dc6d20aa2a699da1))
- API tokens: refuse invalid record values and unknown properties, naming the property (#1563) ([2c8de1d](https://github.com/yannicschuller/flowplan/commit/2c8de1d52a62a5d9c7cb23c58e6a48108c8b8aa5))
- Offline text is sent while its page is closed and after a restart (#1561) ([f6a63db](https://github.com/yannicschuller/flowplan/commit/f6a63db9b2c3a1e8bfa60ba3145e07a5c1f8f74a))
- Introduction on phones: language and appearance stay inside the dialog ([928398e](https://github.com/yannicschuller/flowplan/commit/928398eec1dcc5e417024d95ad657d51be534ff9))
- One word for switching to another instance: profile (#1589) ([dc774b7](https://github.com/yannicschuller/flowplan/commit/dc774b7054d34bb8a1f5d22c3022d24cc2e27135))
- Displays in the settings: only where there are some, in the open workspace (#1598, #1599) ([168083d](https://github.com/yannicschuller/flowplan/commit/168083df8431e03a8b4b6720a6818b2240bbee27))
- The mail page explains a switched-off mail client (#1615) ([518e344](https://github.com/yannicschuller/flowplan/commit/518e344f69ae05900472c74c8c50c55605c31232))
- The workflow check warns about placeholders that point to nothing (#1614) ([652cc10](https://github.com/yannicschuller/flowplan/commit/652cc106a58ae5662cd7ba82dc21f78a359ca1dc))
- Search finds several words in any order (#1608) ([15e4b80](https://github.com/yannicschuller/flowplan/commit/15e4b80b8ff91d28a287aa026d602d98c6570016))
- Administrators can confirm the address of an account themselves (#1600) ([b44b45b](https://github.com/yannicschuller/flowplan/commit/b44b45b0033416e45bfe84401fa0ac74f0ee4381))
- Marketplace: the licence choice uses the accent colour ([7b06c65](https://github.com/yannicschuller/flowplan/commit/7b06c65287dee001635b18d97b67f58a460103a1))
- Flashcards: the overview counts learning cards near the day's end as the session does ([3c9a02d](https://github.com/yannicschuller/flowplan/commit/3c9a02dbbdd795c34e4f6fd038e9b2b3abf87fbf))
- French: the advice of the server warnings speaks to "vous" ([d822514](https://github.com/yannicschuller/flowplan/commit/d8225143866ecf6941176b1b772d271ce12b7c20))
- Regenerate generated files (npm run regen) ([3daa193](https://github.com/yannicschuller/flowplan/commit/3daa19398499838fd554dba6bb21f46b3767bdd6))
- Lists show the database symbol for databases without an icon (#1577) ([c314384](https://github.com/yannicschuller/flowplan/commit/c3143847472d17f0aed6916c38bcb0c369e0c31a))
- Chat, Study and Meetings use the shared page header (#1595) ([82c995d](https://github.com/yannicschuller/flowplan/commit/82c995dc15690dc1e904654bf63fee3dda77fa04))
- Inbox by touch: grouped notifications have the same menu as single ones (#1594) ([acbf95f](https://github.com/yannicschuller/flowplan/commit/acbf95f1a10193cac182bde5a8848ab6f802dc01))
- Templates and new databases name views as the view picker does (#1590) ([51e05a6](https://github.com/yannicschuller/flowplan/commit/51e05a67a5f5dbe8ffcb367b361daec5c5795dbe))
- Whiteboard: the first view leaves room for the tool bar (#1585) ([612b332](https://github.com/yannicschuller/flowplan/commit/612b332372f49e496e85adb4a07a8d330e412213))
- Monitoring: long names stay inside their tile on phones (#1584) ([d20f2cf](https://github.com/yannicschuller/flowplan/commit/d20f2cfad67f96280c7548e6386339c4687ada57))
- Phones: short weekday names, wrapping channel tabs, the calendar options stay in their row (#1573) ([e24ac40](https://github.com/yannicschuller/flowplan/commit/e24ac40224c5fc0effdd7d9d0c92ea990718afa3))
- The month calendar fits a tablet in portrait, with readable names (#1569) ([86e1532](https://github.com/yannicschuller/flowplan/commit/86e15323551cc0f4b95dc3dffb7d4cd08623e70c))
- Pages follow the system text size in the apps, up to 150 % (#1570) ([a506e15](https://github.com/yannicschuller/flowplan/commit/a506e1566f51baf303b6cb35c1f34f09c93d9683))
- Without HTTPS the sign-in page offers e-mail and password first, not the passkey (#1591) ([c1b8076](https://github.com/yannicschuller/flowplan/commit/c1b8076a1ed2be6252345e708b2884c11520c36e))
- The 404 and sign-in pages stay out of the status bar, also while they scroll (#1575) ([5cf8de6](https://github.com/yannicschuller/flowplan/commit/5cf8de65cf4e2c0d9fd394cc50a2fb0c5adf2f4d))
- The inbox tab fits one line in every language, and unread dots sit on the tab's icon (#1574, #1576) ([e671710](https://github.com/yannicschuller/flowplan/commit/e6717102de3be75e5eeb827022f2b23d6c134f79))
- App: the navigation bar steps aside for the keyboard when Android names another pointer first (#1567) ([22a5742](https://github.com/yannicschuller/flowplan/commit/22a5742f02e7839adf73bf3b3e0df926c579db4d))
- Warn administrators before memory, disk or services give out (#1558) ([0d24d70](https://github.com/yannicschuller/flowplan/commit/0d24d700a40ecb0b6ae97cb15a3b2af57660d729))
- Correct wrong Polish translations and ambiguous words in all languages (#1565) ([489ecf7](https://github.com/yannicschuller/flowplan/commit/489ecf7ecc221e500e751787d87881e0eaf68c7d))
- Citations and synced blocks take the workspace from the open page (#1582) ([4911ceb](https://github.com/yannicschuller/flowplan/commit/4911ceb1ccda203f5bb2c96221f55c6a7f9a1eb4))
- The open trash follows what is deleted or restored elsewhere (#1571) ([f4d02b4](https://github.com/yannicschuller/flowplan/commit/f4d02b425fb02260319d48662b3bd4af5905b75d))
- Slash menu: an exact name comes first, /Zitat is the quote (#1587) ([e7cb1dd](https://github.com/yannicschuller/flowplan/commit/e7cb1ddefeac4a29ff21306dd41392f62591dbdd))
- Account settings ask for watches in the iPhone app only (#1580) ([9fc2c9c](https://github.com/yannicschuller/flowplan/commit/9fc2c9c34597b131c89f1d47510878d5772e2b45))
- /display says that displays are switched off instead of asking for a code (#1588) ([0d5725c](https://github.com/yannicschuller/flowplan/commit/0d5725c6b68740dcb69332984482b526113090c8))
- One waiting offline change reads in the singular (#1583) ([d4652a0](https://github.com/yannicschuller/flowplan/commit/d4652a0c930d0526beadbe81143c1e4abbfe398a))
- Workflow message spec: press End until the caret stays there (#1249) ([dc5a4fb](https://github.com/yannicschuller/flowplan/commit/dc5a4fbf4c3900f314fc410b13927ac374845f57))
- Whiteboard zoom spec: a real shape, and wait until the camera has settled (#1544) ([d0a7f68](https://github.com/yannicschuller/flowplan/commit/d0a7f68bd44457ecc77858e61e12a13946eabf0a))
- Dragging: only the dragged element is in the picture at the pointer (#1556) ([f35a635](https://github.com/yannicschuller/flowplan/commit/f35a63577fa59e795563095aca028a44557cf855))
- The close test trusts the fake server's own CA ([ea711f5](https://github.com/yannicschuller/flowplan/commit/ea711f5c1df85b6c4695761fa1654b19ef4a032f))
- Mail specs: the fake server closes connections still in their handshake ([0c957f2](https://github.com/yannicschuller/flowplan/commit/0c957f20aaaee359a2a6779d3de0bc320955d3ef))
- README: the maintainer's website ([f8f0bd0](https://github.com/yannicschuller/flowplan/commit/f8f0bd094a13158c7c3a2905f6612ef6b7e58c82))
- Chat: an already loaded list waits until React has taken over the page (#1543) ([cbdbc88](https://github.com/yannicschuller/flowplan/commit/cbdbc88972f9f2e429e4e425e30a4af75ca2e524))
- Docs: Ask Flo can point to marketplace entries (#1549) ([ea17c57](https://github.com/yannicschuller/flowplan/commit/ea17c57bf3b86c3e97286c880c5f2b1f1ff21418))
- Share images: a drawn preview for published pages without a cover (#1547) ([4b5859c](https://github.com/yannicschuller/flowplan/commit/4b5859cd24891ce1c68c5d2b51fa1d892c3dd4ad))
- Whiteboard: 100 % keeps the middle of the canvas (#1544) ([011f736](https://github.com/yannicschuller/flowplan/commit/011f736f590fca8c88be7e8e02743e0be3c3e6a0))
- French: "par ex." in the texts for pictures ([0fb756f](https://github.com/yannicschuller/flowplan/commit/0fb756fe6a5f8abd40369b6e606962f6a1dc4f20))
- Marketplace: a blocked connect window saves the file at once (#1542) ([c60012d](https://github.com/yannicschuller/flowplan/commit/c60012da3c4a488b6c2f536381b508a78d62639e))
- Submit to the marketplace straight from the publish dialog (#1542) ([d4000cd](https://github.com/yannicschuller/flowplan/commit/d4000cde4b776a10a533b69676e47375f5c2918c))
- Retro board: green for what went well, amber for what did not ([1f8a8d7](https://github.com/yannicschuller/flowplan/commit/1f8a8d75fab8bdd60989961df7d2d566ad578069))
- Keep the apps' attributes on <html> when React rebuilds the page (#1543) ([cde16e8](https://github.com/yannicschuller/flowplan/commit/cde16e8efc60add2d7338ed6e27c943bec4a3665))
- AI for pictures: recognise text or give an own instruction (#1536) ([c3f6920](https://github.com/yannicschuller/flowplan/commit/c3f69204e969d2bd5706be69167134f93baa8b5d))
- Six official Flowlets for the marketplace ([f9c33d5](https://github.com/yannicschuller/flowplan/commit/f9c33d5cb1bed5d4998652150e8a83bfb55239da))
- Demo: the cost formula names its fields as they are called in every language ([9bd83e3](https://github.com/yannicschuller/flowplan/commit/9bd83e3deacf76abc28547719a8e24fee16f2e4a))
- Rules: keep the wording the merge script reads for the next release ([96959d8](https://github.com/yannicschuller/flowplan/commit/96959d8ebf7d420a9eb90a1db84feb6cfdde59f5))
- Settings: no dashed frame around an empty list inside a card (#1539) ([3a344f0](https://github.com/yannicschuller/flowplan/commit/3a344f0bbbc64e83ea7d441f35e0c51c030e51ba))
- Sidebar: drop pages into an empty space, Shift-click selects from the open page (#1534, #1535) ([0dc9115](https://github.com/yannicschuller/flowplan/commit/0dc9115f1dcdbbfd7dafae4d4435e815d4962e8c))
- Announce skill: only the first message carries the title ([60951c7](https://github.com/yannicschuller/flowplan/commit/60951c75c035527da67d816d57c6a8c42321f67b))
- Release: the text stays within the limit of GitHub, a stopped release can be finished ([f63f350](https://github.com/yannicschuller/flowplan/commit/f63f350a18a57e992e88eaf86e3d126b850a0257))
- Browser spec: the view-switch click holds the cross-fade until the press ([802875b](https://github.com/yannicschuller/flowplan/commit/802875b6073338e4793bba64bfa22d3debaf38e5))
- Visual baselines from ubuntu-latest ([d99c308](https://github.com/yannicschuller/flowplan/commit/d99c308a1cf20df26f715ab636b85b6d3af49ed1))
- Visual baselines: take home and phone pages again ([06b657a](https://github.com/yannicschuller/flowplan/commit/06b657ad215963e9c1b4766f670dba2ff7a0d2d7))
- Feature check: README – Flowlets, CRM, displays, rooms, mail, themes and SLA ([3043dc6](https://github.com/yannicschuller/flowplan/commit/3043dc6610cbf2d0d380cfe427ef17d62a158ece))

</details>

## v0.16.0 – 2026-12-22

### Security

- Litestream in the image is built with Go 1.27.5, golang.org/x/net 0.64.0 and klauspost/compress 1.20.2 (fixes the reported Go vulnerabilities).
- Security log: what was typed as the address in a failed sign-in and belongs to no account, such as a password in the wrong field, is no longer in the log.
- Extremely deeply nested HTML, e.g. from a crafted page in the web clipper or an import, no longer slows the server down: only its text is kept.

### New

- Import tickets through the API: records are updated by a key property instead of duplicated; API tokens with write access keep the creation time, ticket numbers (PRJ-17) and comments with their time and author (“Jane Doe (imported)”) without notifying anyone ([#1263](https://github.com/yannicschuller/flowplan/issues/1263)).
- Forms: long text questions take formatting and pictures – bold, italic, lists, links, code and pasted pictures. The answer goes into the record's document or the property; existing forms stay as they are ([#1269](https://github.com/yannicschuller/flowplan/issues/1269), [#1261](https://github.com/yannicschuller/flowplan/issues/1261)).
- SLA for tickets (… → SLA): deadlines for the first response and the resolution in working time, by priority, paused while “Waiting for customer”. A traffic light in table, board and record shows the time left; “at risk” and “missed” notify and trigger automations and workflows ([#1264](https://github.com/yannicschuller/flowplan/issues/1264)).
- Nextcloud embeds: share links of the Nextcloud servers the administrators list become a card. “Load from Nextcloud” fetches the file through Flowplan and shows it in Flowplan's own viewers (PDF, image, Office, text), with no frame; protected shares ask for their password ([#1274](https://github.com/yannicschuller/flowplan/issues/1274), [#1095](https://github.com/yannicschuller/flowplan/issues/1095)).
- Create dashboards with AI: describe what you want to see, and the AI proposes metrics, charts and views. Follow-up instructions refine it, nothing is saved before “Apply”. The AI only sees names, no contents; its own AI feature “AI dashboards” ([#1277](https://github.com/yannicschuller/flowplan/issues/1277)).
- Page comments above the text: under Settings → Appearance & language → Editor a page's comments can sit below its properties, as wide as the text, with replies, reactions and editing as in the panel on the right; with many, as one line to expand ([#1282](https://github.com/yannicschuller/flowplan/issues/1282)).
- Sub-page list: under Settings → Appearance & language you choose whether the list below pages and records shows all sub-pages, only those the text does not already link, mention or embed (the new default), or none. The page tree keeps them all ([#1283](https://github.com/yannicschuller/flowplan/issues/1283)).
- Ticket import through the API with history: each imported record brings its notes (Markdown, time, author); a re-run skips known ones. Internal notes carry “Internal” and stay hidden from guests, system lines of the other tool show muted ([#1285](https://github.com/yannicschuller/flowplan/issues/1285)).
- Tables: “Alternate row shading” under “Configure view” gives every other row a subtle background, in the light and dark theme. Per view, off at first.
- Mind maps: “+” → “Mind map” on a whiteboard. Tab adds a subtopic, Enter a topic below, Flowplan arranges everything itself. Branches collapse and expand, a right-click on a topic shows every action, “Shortcuts” at the bottom right all keys. Tab branches on shapes keep working.
- AI assistants can duplicate over MCP: a page with its sub-pages and records, or a whole space with its sub-spaces, for example to make new spaces from a template. The same rights apply as when duplicating in Flowplan ([#1304](https://github.com/yannicschuller/flowplan/issues/1304)).
- Results from meetings, recordings, voice notes and pages: tasks, decisions, records, follow-ups and pages as cards to edit and accept – with their place in the source, a target database you can remember, dates counted from the meeting's day and no duplicates. Nothing is written before “Accept” ([#1317](https://github.com/yannicschuller/flowplan/issues/1317)).
- Flowlets: your own blocks whose code Flowplan hosts itself. Upload a ZIP, insert it with `/Flowlet`, approve its permissions and bind it to a database – it reads, changes and creates records with the reader's rights, isolated in a frame ([#1318](https://github.com/yannicschuller/flowplan/issues/1318)).
- “Minimal” table style: under “Configure view” you choose per table between “Classic” (as before) and “Minimal”, without a frame, column lines or shaded header and group rows. “Collapse/Expand all groups” are now small icons on the tab row ([#1347](https://github.com/yannicschuller/flowplan/issues/1347)).
- Mail client (admins switch it on; hide it per workspace or for yourself): read, write and search your own IMAP/SMTP mailboxes in the “Mail” tab, turn mail into tasks or pages. TLS in the browser, sign-in data in a vault with its own passphrase – the server reads nothing. AI only on a click.
- Formulas with a date result: “Format” now offers “Date”. The result then shows like a date property (times in the reader's 12- or 24-hour setting), and a calendar can place records by it; there they can't be moved. Exports and the API keep the ISO value ([#1385](https://github.com/yannicschuller/flowplan/issues/1385)).
- Device calendars: the app for iPhone, iPad and Android and the Mac app bring calendars on the device – also “On my iPhone”, local and Exchange calendars – read-only into a calendar database and keep it up to date. Overview and disconnecting under Settings → Calendars & issues.
- Chat: the status now also comes from calendars – “In a meeting until 3 pm” during a meeting and “Away until …” when out of office, only the state and its end, never a title. A status you set yourself wins.
- Meetings: “Find a time” shows a scheduling grid as in Outlook – one row per person, busy times as grey blocks without titles, the meeting to drag, overlaps in red and “Next free time”.
- Storage & backup now opens with an overview of the backup and lists the existing backups in the data folder, the bucket and on the SFTP server – each can be verified and restored directly ([#1390](https://github.com/yannicschuller/flowplan/issues/1390)).
- Mail cards in pages: “Insert into a page …” puts a mail's subject, sender and date into a document as a card, a short excerpt only if you want. People who have the mailbox open the whole mail from it; the Markdown export makes it a quote.
- Mail client: share mailboxes – with people or a whole workspace, end-to-end encrypted. Everyone with access reads and sends as this address; the server never sees the sign-in data. Whoever is removed loses the key, and Flowplan reminds you to change the password.
- Published pages with sub-pages get a side bar like a website: the tree of the published pages on the left with a search over titles and text, “On this page” still on the right; on phones it opens from the menu button. Can be switched off per publication in the “Web” tab.
- Publish whole spaces on the web: “Publish on the web …” in a space's menu turns all its pages into one website with a start page and side bar; new pages join by themselves. Password, expiry, look and custom domain as for a page.
- Mail client: right-click a mail (long press on phones) for the menu with reply, move, archive, as a task or page and more. Saved drafts open for writing again, with recipients, text and attachments ([#1409](https://github.com/yannicschuller/flowplan/issues/1409)).
- Your own themes: “Duplicate and edit” opens an editor with a live preview in light and dark; nothing changes before “Save and apply”. Themes can be shared as a file, published to the marketplace and installed from there, with preview pictures drawn from the theme.
- Themes under Settings → Appearance & language: a theme sets colours for light and dark, typefaces, sizes, corners and the layout – for you or as the workspace's default. New: “Clear” (calm, plain sidebar), “Lagoon” and “Atelier”; Flowplan stays the default.
- Journal with a PIN: whoever set the PIN now also unlocks it with their passkey – Face ID, Touch ID, Windows Hello or the device PIN, as with protected pages. Everyone else still enters the PIN.
- iPhone, iPad and Android app: journals with a PIN, protected pages and the mail vault now unlock with Face ID, Touch ID or the fingerprint – unlock once with the PIN, password or passphrase and tick “Unlock with Face ID in this app from now on”.
- Mail client: conversations as one row with count and participants, opened one below the other with older mails folded and quotes behind “…”. While writing: a signature per account as text or HTML, text snippets with “/”, recipients from a contacts database – encrypted in the mail vault.
- Mail client: send later, snooze, remind when no answer came, filter rules, search in all folders, “Unsubscribe” for newsletters and invitations as a card with “Add to calendar”. It all runs in the browser: due only while a device has Flowplan open and Mail unlocked.
- Mail in the desktop app: announce new mail even when Flowplan is closed or mail is locked – per account in the mail settings. The sign-in goes only to the app on this computer and is kept encrypted there; the server never sees it.
- Galleries can be grouped, like tables and lists: “Group” in the toolbar puts the cards into groups by a property that you can collapse, with sub-groups if you like. Dragging a card into another group changes its value.
- New template “CRM”: contacts, companies and deals as linked databases, the pipeline as a board by stage, the weighted value as a formula and a sales dashboard with the pipeline value per stage, the forecast per month, won and lost ([#1443](https://github.com/yannicschuller/flowplan/issues/1443)).
- Mail client: when you add an invitation to a calendar, its organizer and attendees are matched with your contacts database by email address and linked to the event; unknown people become a contact with one click ([#1445](https://github.com/yannicschuller/flowplan/issues/1445)).
- CRM: a record with an email property shows "Mail" – the mails with its addresses, searched live in your unlocked mailboxes, without the server reading any of it. "Write" starts a mail, "Attach" stores a mail on purpose with the record, like a mail card ([#1439](https://github.com/yannicschuller/flowplan/issues/1439)).
- Contacts: a CSV from Google, Outlook or Thunderbird lands in the matching properties, “Find duplicates” merges records with the same e-mail, phone number or a similar name (keeping comments, history and relations), and CardDAV shows only the properties you tick ([#1444](https://github.com/yannicschuller/flowplan/issues/1444)).
- Team inbox in shared mailboxes: assign conversations, the status Open, Waiting or Done, internal notes and views such as Mine and Unassigned – encrypted with the mailbox's key ([#1442](https://github.com/yannicschuller/flowplan/issues/1442)).
- Mail templates and text snippets with placeholders from a record ({First name}, {Company|there}). Serial mail to a database view: one mail per record from one's own account, a preview, at most 200 per run, a pause and an unsubscribe link. Admins can switch it off ([#1441](https://github.com/yannicschuller/flowplan/issues/1441)).
- CRM: the "History" tab on every record shows mails, calls, meetings, notes, linked appointments and tasks, comments and changes in time order. New properties "Last contact" and "Next step" are filled by Flowplan, to filter and sort by ([#1440](https://github.com/yannicschuller/flowplan/issues/1440)).
- Custom AI instructions: plain text for the whole instance (Settings → Instance → AI, also as an environment variable) and “My instructions” per person (Settings → AI), e.g. for language or spelling. They come after Flowplan's instructions and do not lift its protection rules ([#1457](https://github.com/yannicschuller/flowplan/issues/1457)).
- Apple Watch: with a narrow token of its own from the iPhone app, the watch ticks off tasks, captures, runs timers and focus, replies in the chat, decides approvals and changes pinned properties, even without the iPhone. Watches are listed under Settings → Account ([#1471](https://github.com/yannicschuller/flowplan/issues/1471)).
- Start page: the Agenda widget has a “Month” display – a month grid with dots on days with events, month forward and back, and a click on a day shows its events. “Recently edited” and “Recently viewed” come as a “Row”: one line of up to 24 cards that scrolls sideways ([#1495](https://github.com/yannicschuller/flowplan/issues/1495)).
- Flowlets on the home page: every Flowlet block is in the widget gallery under “Flowlets”. It runs isolated as in documents, with the same approval and only your rights. If the Flowlet is missing or switched off, the widget shows a note and keeps its settings ([#1496](https://github.com/yannicschuller/flowplan/issues/1496)).
- Rooms: administrators add meeting rooms with seats and equipment, and meetings and calendar records book them. Each room is given out only once at a time, the booking follows its event, and a room nobody checks in to can be released again ([#1472](https://github.com/yannicschuller/flowplan/issues/1472)).
- Displays: pair the TVs and tablets in your office with a code (Settings → Instance → Displays) and set what they show and when, with a schedule, playlists by time of day and messages. A display is a device, not a person: it only sees what is assigned to it ([#1473](https://github.com/yannicschuller/flowplan/issues/1473)).
- Databases with a URL property: “⋯ → Check links …” shows for the current view which links still work, have moved or are broken. New addresses are taken over one by one or all at once, and the result and the date can be written into properties ([#1176](https://github.com/yannicschuller/flowplan/issues/1176)).
- Meeting rooms in calls: with a media server, the room joins its booking's call at the display and is listed as a participant of its own. Laptops share their screen to the display with a short code, without an account (switched on per display) ([#1475](https://github.com/yannicschuller/flowplan/issues/1475), [#1477](https://github.com/yannicschuller/flowplan/issues/1477)).
- Live notes in the room: if the organizer wants it, the room display shows the running meeting's agenda, notes, tasks and decisions. When a meeting is being transcribed, the display always says so ([#1478](https://github.com/yannicschuller/flowplan/issues/1478)).
- Show on a display: present documents and whiteboards on a TV in the office, with your laptop or phone as the remote, including pointer, zoom and speaker notes. Your own displays work right away; administrators open any other one individually ([#1479](https://github.com/yannicschuller/flowplan/issues/1479)).
- Captions in calls are ready for devices that recognise speech themselves: then only text instead of sound goes to the others, end-to-end encrypted in encrypted spaces. This needs an app version that supports it; without one your own server keeps recognising ([#1481](https://github.com/yannicschuller/flowplan/issues/1481)).
- Room calendars from elsewhere: a room can be connected to a CalDAV calendar or an iCal link and counts as taken whenever it is given out there. Flowplan enters its own bookings in CalDAV calendars. When both overlap, the external calendar comes first, and everyone affected is told ([#1472](https://github.com/yannicschuller/flowplan/issues/1472)).
- Mail client: if you like, unlock mail with Touch ID, Face ID or Windows Hello instead of the passphrase. Flowplan offers it once after unlocking. In the desktop app on a Mac it works with Touch ID from version 1.6.0.
- Flowlets on published pages, in links, exports and printouts: a Flowlet now shows a still picture there that you see and confirm first. Copies and templates keep their Flowlets, and databases copied along stay connected ([#1318](https://github.com/yannicschuller/flowplan/issues/1318)).
- Write Flowlets in the built-in editor, with a live preview and, if you like, with AI. Your draft stays yours until you publish it as a version with a note. You can go back to older versions and pin a block to one ([#1318](https://github.com/yannicschuller/flowplan/issues/1318)).
- Flowlets on dashboards too, as a view of a database (with its filter, sort and search) and on whiteboards. New for Flowlets: short messages between everyone who has the same block open ([#1318](https://github.com/yannicschuller/flowplan/issues/1318)).
- Flowlets in workflows: the step “Flowlet action” runs a Flowlet's actions, also for AI assistants through MCP; the trigger “Flowlet event” starts a workflow when a Flowlet reports something. Plus a command line tool to build, check and publish them ([#1318](https://github.com/yannicschuller/flowplan/issues/1318)).
- Flowlets in the marketplace: publish your own and install reviewed ones by others. Flowplan installs them only with a valid signature, shows who published them and what they ask for, and loads new versions only once you activate them ([#1318](https://github.com/yannicschuller/flowplan/issues/1318)).
- Displays of your own: every member pairs their own TV, Apple TV or tablet under Settings → Offline & devices and shows content they may read themselves. Administrators see whose display it is and can switch pairing off for members ([#1516](https://github.com/yannicschuller/flowplan/issues/1516)).
- Send a running call to a display: “More → Send to a display” books a free room with one click, and it joins by itself. Only somebody in the room switches the microphone and the camera on. Your own displays watch and listen. Administrators can exclude room displays ([#1518](https://github.com/yannicschuller/flowplan/issues/1518)).

### Improved

- Quick capture and “Add a task” in My tasks understand times from now: “in 30 min”, “in 2 hours”, “in einer Stunde”, “dans 2 heures” set the day and time that long from now, in your time zone ([#1266](https://github.com/yannicschuller/flowplan/issues/1266)).
- CSV and Excel import: a relation column can find its records by another property of the related database, such as contacts by e-mail address or user name. The preview names values that match no record or several; they stay empty ([#1268](https://github.com/yannicschuller/flowplan/issues/1268)).
- “Text comments (n)” below pages and records appears with the first open text comment and goes with the last; new ones start from the selection as before, resolved ones are in the page comments under “Resolved” ([#1284](https://github.com/yannicschuller/flowplan/issues/1284)).
- Tables with pages or loading while scrolling: the checkbox in the header selects only the records of the page (or those loaded), no longer hidden ones as well. The selection bar then offers “Select all 501”.
- Compare images in tables: with “Wrap cells”, a Files column shows its images as larger thumbnails side by side that follow the column width. A click opens the image viewer, where you page through all of the record’s images. Also in published tables ([#1311](https://github.com/yannicschuller/flowplan/issues/1311)).
- Live captions arrive much faster: cuts at pauses, their own queue ahead of recordings and transcripts, stale pieces skipped, and their own smaller model (faster-whisper base). The Whisper service of Compose and Helm downloads its models itself and computes in int8 ([#1316](https://github.com/yannicschuller/flowplan/issues/1316)).
- Moving blocks on a phone: faint handles on every block, a tap opens the menu without the keyboard. “Move up/down” keep it open, “Move to …” knows every place, “Arrange blocks” shows rows to drag. Dragging scrolls smoothly above tab bar and keyboard; the iPhone app keeps the handle ([#1315](https://github.com/yannicschuller/flowplan/issues/1315)).
- Comments above the text: only the page's own, text comments in the margin. You write in one line (Enter sends), also replies in the margin after “Reply”; without comments, “Add a comment” sits beside “Add cover”. The speech bubble shows all threads with filters ([#1332](https://github.com/yannicschuller/flowplan/issues/1332)).
- Quieter database views: linked databases lose the “Remove” button and gain “No border”; the formatting toolbar steps back there. Reading mode leaves out Group, Properties and settings instead of greying them out. Group totals without the repeated column name, counts once in the footer, bolder ticks ([#1347](https://github.com/yannicschuller/flowplan/issues/1347)).
- Reading mode: records of linked databases stay editable (rename, tick off, fields, move cards) while the views stay as saved. Add your own filters to a view, only for you and on all devices. Filter, sort and search as plain icons beside the views ([#1347](https://github.com/yannicschuller/flowplan/issues/1347)).
- Loading pages show their own shape right where they appear: documents their column with title and text, databases views and table, whiteboards canvas and tool rail, settings sidebar and cards. When switching, the previous page no longer shows through ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- The sidebar has a new look: “New page” with ⌘N and a search field with ⌘K at the top, section titles in small capitals with + and … on hover, counts right-aligned and muted, the open page in a calm grey instead of blue, and thin guide lines for the levels of the page tree ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- Phones: every dialog and menu opens as a sheet from the bottom with a handle and swipe to close, also after a long press. The keyboard no longer covers fields and buttons. Pull to refresh in the inbox, My tasks and databases, a short slide between pages, haptics when ticking and deleting ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- Calmer on the go: the offline icon appears only after a few seconds without a connection, a short drop (a tunnel) shows nothing. On phones the buttons of the inbox and of an incoming call can be hit in 44 px; the incoming call sits above the tab bar ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- The toolbars of the page header, editor, databases and whiteboard now share the same sizes, spacing, dividers and corners ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- More consistent settings: empty lists, subheadings, buttons in cards and rows and danger zones look the same in every section ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- More consistent menus and dialogs: the language and sidebar menus as a sheet on phones, “Cancel” always before the main action, long dialog titles on one line, unread counts easy to see in the light theme, Inbox and Meetings as wide as the other lists ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- Phones: the formatting toolbar above the keyboard starts with undo, bold, italic, link, text style, task list and list. A date in the table opens as a sheet from the bottom, the table ends above the round +, and quick add, done and delete give a short vibration ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- Empty lists and views (trash, inbox, My tasks, tags, media, library, collections, databases, comments) look the same everywhere and offer the next step, such as “Reset filters”. Error messages say what you can do ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- More consistent: keyboard focus is a clearly visible ring in the accent colour everywhere, disabled buttons dim alike, transitions follow the “Animations” setting and tooltips show shortcuts in one form. The same words for the same things, such as “e-mail” and “sub-page” ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- Reworked introduction: choose AI right at the start (“Without AI” switches it off for you), “Next question” with progress per question, “Skip introduction” asks first, a shorter overview of what makes Flowplan different, and the terms for switchers any time in Settings ([#1374](https://github.com/yannicschuller/flowplan/issues/1374)).
- Choose your corners: sharp, medium or round, the same everywhere. The workspace menu is reordered, with a create button and a red sign-out. Account actions gather 2FA, devices and sign-out. In the browser a closable card points to the apps ([#1374](https://github.com/yannicschuller/flowplan/issues/1374)).
- Desktop app on Windows and Linux: the top bar is now the window's title bar. Minimise, maximise and close sit at its right, and the system's extra bar with icon and title is gone (from desktop app 1.6.0 on, can be switched off in its settings) ([#1374](https://github.com/yannicschuller/flowplan/issues/1374)).
- “Theme” instead of “Appearance” with “Follow device”; the whiteboard canvas can stay dark too. AI off hides everything AI, settings included. No tagline at the top, the Ctrl+K hint can be dismissed, page filter behind a button, document list only on request ([#1374](https://github.com/yannicschuller/flowplan/issues/1374)).
- Sidebar: the Chat, Calendar, Mail and Tasks tabs load faster. As soon as the pointer rests on a tab or it is tapped, its content starts loading ahead, and while something still loads the tab shows placeholder rows instead of an empty area.
- Phones: the sidebar slides in at once and without stutter when opened. What else the app prepares for the open sidebar follows only once it is fully in.
- Calendar in the sidebar: the week at the top, an agenda of the next days with events and meetings below, “Join now” included. Settings → Calendars & issues: every connected calendar in one list with its status and a menu; “On iPhone, iPad and Mac” folded, with a filter.
- Sidebar tabs: when not every name fits, the tabs show only their icon and the chosen tab its full name. Nothing is cut to "Pag…" or "Cal…" any more, also not in the phone's menu or a narrow sidebar.
- New lock screen for journals with a PIN and protected pages: the journal's name, one box per digit that unlocks by itself once the PIN is complete, a passkey or Face ID as the main button and “Forgot PIN?” as a quiet link – on phones and computers alike.
- Settings and the administration open faster: a section loads its code while the pointer rests on its link, opened again it shows what was loaded last at once, and the instance's overview no longer waits for the push relay and GitHub checks.
- Faster: pages open faster in large instances, progress and rollups compute many times faster in large databases, relations load about half as much data, and the calendar widget reads only the entries of its days.
- Documents open faster: pictures load when they come into view, unchanged ones come from the browser's cache. Opening a page loads it only once, linked databases load along with it, and the start page loads the editor ahead while idle.
- Documents show their text at once: while the editor is still loading, the stored text is already there, and the editor takes over in the same place.
- Large databases: tables show their records at once, the column calculations follow. Editing in databases with formulas and rollups recomputes only the changed records.
- Administration: a section loads only the data it shows. The list of every account with its usage and sign-ins comes only with Users, Sign-in and Storage; on large instances the other sections open much faster.
- Apps: chat messages and mentions show up as conversations with the sender's name and initials, on Android also as a bubble. In end-to-end encrypted spaces they stay a plain notification ([#1468](https://github.com/yannicschuller/flowplan/issues/1468)).
- iPhone and Android app: notifications stack per workspace, chat messages per conversation (with a new app version) ([#1467](https://github.com/yannicschuller/flowplan/issues/1467)).
- Android app: handwriting is recognised on the device on Android too (search, “Convert to text”), and on devices with Gemini Nano the writing assistant and summaries run on the device. The AI settings name the device's model (with the next Android app) ([#1470](https://github.com/yannicschuller/flowplan/issues/1470)).
- Whiteboards on iPhone and iPad: the system's undo and redo gestures (three-finger swipe or tap, shake, the iPad keyboard's key) now work on the board too, as they already did in documents ([#1465](https://github.com/yannicschuller/flowplan/issues/1465)).
- Updating existing records with a CSV import is much faster, above all with PostgreSQL.
- The offline copy updates quietly: the note at the bottom left of the sidebar is gone. It only shows when something is wrong, for example too little storage on the device. The progress is still in Settings under “Offline & devices” ([#1514](https://github.com/yannicschuller/flowplan/issues/1514)).
- When the record you want to link does not exist yet, create it right in the relation picker: type its title, choose “Create … in Customers” and it is linked. You stay in the record you are editing ([#1517](https://github.com/yannicschuller/flowplan/issues/1517)).
- Two instances can share a media server: a prefix for the rooms keeps their calls apart, so neither removes the other's participants.
- A more even look: text sizes, rounded corners and colours follow the same scale everywhere. Small text is easier to read on phones, and warnings and errors look the same everywhere ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).

### Bug fixes

- Settings on phones: the search field has room after the overview, “Collapse all” sits on its line instead of alone below it, and folded the list keeps the screen's width.
- Forms: long text questions are as wide as the other fields instead of half as wide ([#1269](https://github.com/yannicschuller/flowplan/issues/1269)).
- Times follow your time format everywhere: date properties without a format of their own, meetings, Live Activities, versions and texts like “Tomorrow at 9:00”. On “Automatic”, e-mails, push notifications and chat apps use the format your device reported last instead of the language ([#1276](https://github.com/yannicschuller/flowplan/issues/1276), [#1267](https://github.com/yannicschuller/flowplan/issues/1267)).
- Spanish: 51 short words with two meanings now get the right translation, such as the back of a flashcard and “on” for switches ([#1244](https://github.com/yannicschuller/flowplan/issues/1244)).
- Calendar day and week view: short entries (under 45 minutes) show their title and time on one line, so the title stays readable; the handles that change the duration sit on the border instead of on the text ([#1293](https://github.com/yannicschuller/flowplan/issues/1293)).
- Text and background colours in the editor are now named in the interface language (“Blue” instead of “Blau” in English) ([#1294](https://github.com/yannicschuller/flowplan/issues/1294)).
- A database record planned as a range (a calendar or timeline view with an end) is due at its end in My tasks, the widgets and the reminders instead of overdue from the day after it starts, when the due date is picked automatically ([#1295](https://github.com/yannicschuller/flowplan/issues/1295)).
- The app's Tasks widget with the “Today” filter also shows overdue tasks, at the top, instead of “All done” while something is still overdue ([#1296](https://github.com/yannicschuller/flowplan/issues/1296)).
- Large tables loading while scrolling: the footer and the sideways scrollbar stay in view at the bottom again, also after the table was shorter before (with pages, for example).
- Phones and the iOS app: the navigation now slides in with the tap on “Navigation” instead of stuttering first, and the page beside it fades out and back in smoothly. The open document is no longer rebuilt for it ([#1314](https://github.com/yannicschuller/flowplan/issues/1314)).
- Workflows: “Create record” and “Update record” no longer fail in live runs on relations with a back relation; the other side is written with the rights of the person the workflow runs as. Relation values given as a list now fill in their placeholders ([#1342](https://github.com/yannicschuller/flowplan/issues/1342)).
- Query block: the Heading field in its settings is a compact single line again and keeps the spaces between words ([#1344](https://github.com/yannicschuller/flowplan/issues/1344)).
- iPad: tools that appear on a computer only when you point at them (a page's “+” in the sidebar, “+” and “…” on spaces, buttons on cards and rows) stay visible on touch screens, with a trackpad too ([#1354](https://github.com/yannicschuller/flowplan/issues/1354)).
- Times captured into a task database showed one hour off in the calendar subscription (Webcal/ICS); they are now saved in your own time zone ([#1379](https://github.com/yannicschuller/flowplan/issues/1379)).
- MCP: assistants also read very long pages instead of failing with an error 500 (a background thread ran out of memory). Long texts come in parts, databases with 50 records per call.
- iPhone and Android app: when the app sends its widgets' or a Live Activity's push token while it renews its registration, the server answers "please sign in" instead of an error 500; the app then sends it with the new registration.
- Very long documents open much faster and typing stays smooth: block handles exist only near the visible area, a keystroke measures only the blocks it changed, and collapsed code blocks no longer force a new layout while loading ([#1415](https://github.com/yannicschuller/flowplan/issues/1415), [#1416](https://github.com/yannicschuller/flowplan/issues/1416), [#1418](https://github.com/yannicschuller/flowplan/issues/1418)).
- Tables with 1,000 records or more: the table now draws only the rows in and near the visible part. Even 10,000 records scroll smoothly, and the end (End key or scrollbar) is reached at once ([#1417](https://github.com/yannicschuller/flowplan/issues/1417)).
- A page's title is now saved while you type, and also when you close or reload the tab. Before, a new title was lost when the field still had the focus on reload, although the top bar said “Saved” ([#1408](https://github.com/yannicschuller/flowplan/issues/1408)).
- “Publish on the web” now asks before switching off, since links already sent stop working. Switched on again, the same publication comes back – with the same address, password, expiry, sub-pages and settings – instead of a new one without protection ([#1413](https://github.com/yannicschuller/flowplan/issues/1413)).
- A publication with whiteboards or notebooks can be copied into your own workspace again. Kinds of pages that can't be copied are left out and named afterwards instead of the whole copy failing with an error ([#1414](https://github.com/yannicschuller/flowplan/issues/1414)).
- Databases: when a text property becomes a select or multi-select, its current values become options (shown in the dialog already). Cards then move between the board's columns instead of failing with “Unknown option” ([#1410](https://github.com/yannicschuller/flowplan/issues/1410)).
- Numbers in cells, forms, filters and default values take a decimal comma in an English browser too: “25000,50” becomes 25,000.5 instead of 2,500,050. What is not a number is marked and not saved ([#1411](https://github.com/yannicschuller/flowplan/issues/1411)).
- Offline conflict: “Create as a new record” brings back a record deleted in the meantime with its title and all properties, not only the fields changed offline ([#1412](https://github.com/yannicschuller/flowplan/issues/1412)).
- Monitoring: long values in the System card no longer overlap their labels; in Errors in detail the buttons sit side by side and an empty list shows a single divider.
- Calendar and list widgets show every entry in the view's order also in databases with more than 5,000 entries.
- Security: after "Block address" or "Block network", an incident now shows "Address blocked" or "Network blocked" with its end and "Unblock" in place of the button, with a short confirmation. Before, the card looked unchanged afterwards although the block was in place.
- Documents with pictures without alternative text (from imports or the API, for example) froze the browser tab when they opened. They open normally now.
- Imported pages and pages made from templates are stored the way the editor saves them from the start. Until now the first save already changed their structure, e.g. a highlight across several lines was split into several ([#1106](https://github.com/yannicschuller/flowplan/issues/1106)).
- Sidebar: showing or hiding several tabs in quick succession no longer loses a choice ([#1082](https://github.com/yannicschuller/flowplan/issues/1082)).
- Studying shortly before the new study day starts (4 am): a card rated “Again” comes back in the same session.
- Voice notes in pages keep their recording when the text is inserted below it. Until now the text could replace the audio ([#1481](https://github.com/yannicschuller/flowplan/issues/1481)).
- Dialogs: fields no longer show through below the bar with "Save" while scrolling, for example when editing a meeting on a phone.
- API tokens with read access now also open pages their person may edit. Until now, these were refused.

<details>
<summary>All commits</summary>

- Regenerate generated files (npm run regen) (#1532) ([d6228ea](https://github.com/yannicschuller/flowplan/commit/d6228ea77c82deaf69a158fc852820790188f4a0))
- Displays: the contract says that standby ends a sent call ([4f471cf](https://github.com/yannicschuller/flowplan/commit/4f471cf23c10977b6d667f6b99b01d2f5c70e491))
- Style sheets: pastel surfaces keep their colour, captions stay small on phones ([bea4448](https://github.com/yannicschuller/flowplan/commit/bea4448f4f79ca0f2a0d80e6ab995289e263252b))
- Visual baselines from ubuntu-latest ([a14372b](https://github.com/yannicschuller/flowplan/commit/a14372bdd8b8a4ec2a841f24909c538ca85ea30c))
- Displays: members present on displays they paired themselves ([890e6df](https://github.com/yannicschuller/flowplan/commit/890e6dfffe0be0803426d0bc3e3534ea972391c7))
- Style sheets: the phone breakpoint of the meeting line without a gap ([29152d6](https://github.com/yannicschuller/flowplan/commit/29152d6c86abde7d6fbb0334339049b6b4eef7f4))
- Limit how deep untrusted HTML may be nested ([b516e1f](https://github.com/yannicschuller/flowplan/commit/b516e1f5a8ab17f87df696a12344a8a32108f3af))
- Phones: four places keep their layout with the larger text ([bbf15ed](https://github.com/yannicschuller/flowplan/commit/bbf15edc10d117578501288e73dfb99cb35b136b))
- Bump domutils from 4.0.2 to 4.1.2 ([ff2e468](https://github.com/yannicschuller/flowplan/commit/ff2e468c2577173ebe13db7f7fd0a8b5383fc988))
- Bump es-toolkit from 1.52.0 to 1.54.0 ([3138ed2](https://github.com/yannicschuller/flowplan/commit/3138ed228cf9c94e71262752bddb59ced2d648d3))
- Gallery: the calls sent to a display show their displays ([809bb67](https://github.com/yannicschuller/flowplan/commit/809bb67979956d02e52d36a1f4b11e15e555d29e))
- Style sheets: the rest of the scale (#1354) ([3090baf](https://github.com/yannicschuller/flowplan/commit/3090bafbb4528c538eccc3b2683a708a3622caac))
- Calls: what registers twice counts once (a guest was shown twice) ([64bb12b](https://github.com/yannicschuller/flowplan/commit/64bb12bf33fc460b0dbad668c3c25bc8b0f44c8f))
- Display specs: the two findings of CodeQL in test code ([8c890bc](https://github.com/yannicschuller/flowplan/commit/8c890bc914f4c1c571f4344d50563382db1ea54c))
- Server start: one import() into the core instead of forty ([abae7c4](https://github.com/yannicschuller/flowplan/commit/abae7c4ba590cd9370bd6481b86d98cf3a7f4b08))
- Separate React roots speak the reader's language ([4f6b01b](https://github.com/yannicschuller/flowplan/commit/4f6b01ba6593a9cec0c2ad35539e97fd855ac217))
- Calls: instances can share a LiveKit (LIVEKIT_ROOM_PREFIX) ([783892e](https://github.com/yannicschuller/flowplan/commit/783892e93c62274a90ce53e6f0d91ecb893b5006))
- Flowlets: no black frame on boards, published still pictures in the reader's language (#1318) ([8f58c36](https://github.com/yannicschuller/flowplan/commit/8f58c362a98fea0cd670b0506475c9628d6ce2b4))
- Flowlets test: list the tables on Postgres too ([fbca0d7](https://github.com/yannicschuller/flowplan/commit/fbca0d70e29b782f070c687d2f55a7a3edd649fd))
- Send to a display: its browser spec signs in (#1518) ([642866c](https://github.com/yannicschuller/flowplan/commit/642866cd4614d26c0dfee5cdf6f45a6af9f1a7d5))
- Regenerate generated files (npm run regen) (#1507) ([c931ac6](https://github.com/yannicschuller/flowplan/commit/c931ac67c8f04ec205108ca83fb65306fbcce15f))
- Flowlet CLI: read comments and script end tags the way browsers do ([2effe17](https://github.com/yannicschuller/flowplan/commit/2effe17b854b2cda4e38410cfccaa537ff25c0b3))
- Database view: load the Flowlet and editor code only when a Flowlet is there ([a622da4](https://github.com/yannicschuller/flowplan/commit/a622da47fc17dbc176044d006914c459105d42a1))
- Docs: first steps in French and Chinese up to date ([ff39bb4](https://github.com/yannicschuller/flowplan/commit/ff39bb481cbde32f620e35d505e4a77ed4bb64aa))
- Displays contract: who sent a call may be empty (#1518) ([934cf15](https://github.com/yannicschuller/flowplan/commit/934cf156fd705c22ca8cd4b36ca34a83c556e785))
- Send a running call to a display: dialog, switch, docs and contract (#1518) ([d800b11](https://github.com/yannicschuller/flowplan/commit/d800b11981eaea98c98432c5547f491e835dd420))
- Flowlet live messages: the sender's id comes from the frame's random id alone ([348b3d0](https://github.com/yannicschuller/flowplan/commit/348b3d046075cb45bdb13caecdfed5c102da8d17))
- Send a running call to a display: server and display page (#1518) ([bd71b57](https://github.com/yannicschuller/flowplan/commit/bd71b575a00848ce6037af89d08d977c6477b3d0))
- Flowlet AI: knows the surfaces and live messages ([089cdf3](https://github.com/yannicschuller/flowplan/commit/089cdf30416c9a59bd1f0ae6e7ad1a97e777d52f))
- Version plan: desktop and mobile apps are 1.6.0 with server 0.16.0 ([52ea391](https://github.com/yannicschuller/flowplan/commit/52ea39154649ecd4169a0223128d072e64562126))
- Flowlet live messages: a block in a record is only for who may read it (#1318) ([8d4ae16](https://github.com/yannicschuller/flowplan/commit/8d4ae163d1e265613f320c2d3c9d559e8f597938))
- Display specs: pictures of the displays a member paired ([ca37d2e](https://github.com/yannicschuller/flowplan/commit/ca37d2e827d16f7108a6f4ed005a74807bb6da69))
- Display specs: wait for the renamed display, an address of its own per screen ([e79a4f2](https://github.com/yannicschuller/flowplan/commit/e79a4f23789f494cec3d65861b6a8dc5f387cba7))
- Flowlet block: the version choice waits for the list (#1318) ([bcd5d88](https://github.com/yannicschuller/flowplan/commit/bcd5d88d7e27bd4b7958813764b4a05b99f22040))
- Pages open for people who may read but not share them ([c0d2eea](https://github.com/yannicschuller/flowplan/commit/c0d2eea7e83553b1a76aafaf96a77b0f03515c3c))
- Release note: wording (#1517) ([3504649](https://github.com/yannicschuller/flowplan/commit/35046491d289b6ba1bbf28552217173f9eb9ae32))
- Relation picker: create the missing record and link it (#1517) ([4147509](https://github.com/yannicschuller/flowplan/commit/4147509d85b39bb963dd84d6c6ea31f5e1b69e03))
- Grouped galleries: like tables and lists, with tests and docs ([52ff228](https://github.com/yannicschuller/flowplan/commit/52ff2283b68eb670a3589a291487e9d7a19736c7))
- Display specs: wait until both parts are saved, clean up after a failure ([265cce1](https://github.com/yannicschuller/flowplan/commit/265cce14536347d855368d7ad38da2983dcdca0e))
- Flowlet surfaces spec: a title that says what it checks (#1318) ([f6373f3](https://github.com/yannicschuller/flowplan/commit/f6373f388693e89500efc8887c2711806f8cefe4))
- Flowlets: the Marketplace's public key is built in (#1318) ([833df47](https://github.com/yannicschuller/flowplan/commit/833df476c37268af244b3beae028b23265caa6d0))
- Gallery: the old offline copy is old by the gallery clock ([986caae](https://github.com/yannicschuller/flowplan/commit/986caaef032bdfe205a5631d2ca00047de0a1dfb))
- Findings of the app session: sign-in log, watch agenda, registration, contracts ([b0ad65c](https://github.com/yannicschuller/flowplan/commit/b0ad65c13a9aee937440cb95b6a633c48d5ee5f8))
- Displays: members pair their own TV or Apple TV (#1516) ([ee0bf4b](https://github.com/yannicschuller/flowplan/commit/ee0bf4b9b03626eee952af5b365ca255faf129f1))
- Unpublished Flowlets are not counted for others (#1318) ([7b34036](https://github.com/yannicschuller/flowplan/commit/7b340361ce583d37e51fe8d086a6aca095ed70c0))
- Browser spec: fill in the required fields before publishing a Flowlet (#1318) ([c8a7aa4](https://github.com/yannicschuller/flowplan/commit/c8a7aa45203f87db518c7c1351c3e397b5b3782f))
- Browser spec: a person of the same name from the first run (#1249) ([ec9b62d](https://github.com/yannicschuller/flowplan/commit/ec9b62d0ea1d83b3bd1abb2d04ce3d1ae7a33d64))
- Flowlet settings: the versions take the row's width (#1318) ([ca05299](https://github.com/yannicschuller/flowplan/commit/ca05299a747d7d517d4c639bedc8afe7a9f4110b))
- Offline copy: quiet while it updates, a word only when something is wrong (#1514) ([adbddaf](https://github.com/yannicschuller/flowplan/commit/adbddaf72e2507ef54b6db1f0dc0043f32bc10ff))
- Browser spec: the Flowlet settings need the expert level ([3abc079](https://github.com/yannicschuller/flowplan/commit/3abc0799580944cbe4553b2b36597169d927b99d))
- Flowlet settings: the button "Neues Flowlet" keeps its own name for screen readers (#1318) ([c416a5e](https://github.com/yannicschuller/flowplan/commit/c416a5e3fc1cbb01829b0e7d1afa043b223876f6))
- Browser specs: four that failed in the nightly run stand on their own ([cf4335f](https://github.com/yannicschuller/flowplan/commit/cf4335f1c94ab146722f10c15a78723d7c9607cd))
- Flowlet editor: layout fixes, no member names for guests (#1318) ([258c7a2](https://github.com/yannicschuller/flowplan/commit/258c7a2f1252aaa25e4bb0246c9a3ed6689f0053))
- Flowlet surfaces spec: find selects by their label's text (#1318) ([06dc516](https://github.com/yannicschuller/flowplan/commit/06dc5164712872af6a4883d24c96f14578d04eb2))
- Flowlets from the marketplace: install dialog, publisher and updates in the settings, docs (#1318) ([96b15e0](https://github.com/yannicschuller/flowplan/commit/96b15e0550e82a1ae3f3a110e4ea0189b0b6a993))
- Flowlets from the marketplace: signed packages, install and updates (#1318) ([78ffcc3](https://github.com/yannicschuller/flowplan/commit/78ffcc3fb79c79bac1f483cc45bc254d76712ef0))
- Flowlets: checkboxes of a still picture without a second marker, screenshots in its spec (#1318) ([5cc98e3](https://github.com/yannicschuller/flowplan/commit/5cc98e3316d962ddbb4d4461ecf599dbe22b2062))
- Flowlets: release note without formatting (#1318) ([532b774](https://github.com/yannicschuller/flowplan/commit/532b774424a31c12aae40c7329975e0063af2e30))
- Flowlets: shorter release note, node page within its length (#1318) ([97d7610](https://github.com/yannicschuller/flowplan/commit/97d761028cdf46e1ecad25fb82ee9ada96330ab2))
- Flowlets: documentation, contract, browser spec and gallery scenes of actions, events and the CLI (#1318) ([051a51a](https://github.com/yannicschuller/flowplan/commit/051a51a42d9cf5a1531d801b2b07f01132367e8c))
- Flowlet surfaces: tests, docs, translations and gallery scenes (#1318) ([2d0ac41](https://github.com/yannicschuller/flowplan/commit/2d0ac418e2ca8d4b28921937c97f6b79f631b573))
- Flowlets: the in-app editor with preview, AI and publishing, pinned blocks (#1318) ([1758564](https://github.com/yannicschuller/flowplan/commit/1758564befda308af61b819a71cbf40c24a4c0eb))
- Flowlets: still pictures, and bindings in copies, templates and imports (#1318) ([6150ab5](https://github.com/yannicschuller/flowplan/commit/6150ab58066b54fa0cf19dd8930b3bd4c8400fb3))
- Flowlets: command line tool (init, dev, check, pack, publish) on the server's own rules (#1318) ([d722ff5](https://github.com/yannicschuller/flowplan/commit/d722ff578a4a7787c42c4ba0d2b8233bb145f3a2))
- Flowlets: declared actions as a workflow step and MCP tools, events as a workflow trigger (#1318) ([94ea348](https://github.com/yannicschuller/flowplan/commit/94ea34850b7686147f25b3619c819df75430a409))
- Flowlets on dashboards, in database views and on whiteboards, with live messages (#1318) ([08bb6e2](https://github.com/yannicschuller/flowplan/commit/08bb6e2e14967a324b8b01f0404e30c3971facfe))
- Flowlets: drafts, publishing, pinned versions and the AI builder on the server (#1318) ([c01351f](https://github.com/yannicschuller/flowplan/commit/c01351f4d6574b7b8bc387cb71b9a37cb48a993a))
- CI: failed tests' pages in the log without the page tree ([f1e67ad](https://github.com/yannicschuller/flowplan/commit/f1e67add5748cb9c4be5d10686c3758b63f415a8))
- Flowlets: manifest, columns and contract for the later phases (#1318) ([15e99c4](https://github.com/yannicschuller/flowplan/commit/15e99c4738c8feadd108e8c19f3d50474d61a12d))
- Browser specs: the failed tests' pages in the log, repeats by hand ([908dd76](https://github.com/yannicschuller/flowplan/commit/908dd76eb41480a64bf242506d934dce3efbce53))
- Gallery: the scenes with sticky footers cover their styles ([072bc8a](https://github.com/yannicschuller/flowplan/commit/072bc8a7e5ebf61ea7de7a35be622c3c7dfed6f2))
- Dialogs: nothing shows through below a sticky footer ([93a2c21](https://github.com/yannicschuller/flowplan/commit/93a2c2101bb1632c61bed218078f4fa53892e073))
- Mail: Touch ID opens the vault in the Mac app, passkeys are not offered there ([d7d9c29](https://github.com/yannicschuller/flowplan/commit/d7d9c29de49f48a5749c0ecad2d1e04b25891021))
- A running call keeps encrypted spaces open; calendar form posts ([b9f0c28](https://github.com/yannicschuller/flowplan/commit/b9f0c28c878053d292c2adf0880ce5d35fe2a3e7))
- Records open offline again: the room row waits for the connection ([6117605](https://github.com/yannicschuller/flowplan/commit/6117605c42b5876999be6134b208f776f24c85ab))
- Rooms: tests, texts, docs and gallery of the external calendars (#1472) ([dc738cd](https://github.com/yannicschuller/flowplan/commit/dc738cd4875d9333ec3e29e4ab1263c0be5ed571))
- Displays: a table of contents covers spoilers, read in linear time ([867d845](https://github.com/yannicschuller/flowplan/commit/867d845eff8c73191b669d4b3cf7b1d77dc3e920))
- Image build: swap for the amd64 runner, which ran out of memory ([9cb38bb](https://github.com/yannicschuller/flowplan/commit/9cb38bb2218363959b625d42c439fa4a2dc44563))
- Rooms: external calendars through CalDAV and ICS (#1472) ([8c85479](https://github.com/yannicschuller/flowplan/commit/8c85479fbc60545ee314ed107dd5e2842ee7d8ee))
- Displays: close what the security review found ([80d1b42](https://github.com/yannicschuller/flowplan/commit/80d1b425beefac671bcb02dcb5325b2b49f973d0))
- Display specs: wait for answers in real time ([590e6c2](https://github.com/yannicschuller/flowplan/commit/590e6c294dbc4f09e8161a3ef3d99eb234eb112f))
- Calls: captions become possible for who joins last with a device that recognises speech (#1481) ([b0dbf78](https://github.com/yannicschuller/flowplan/commit/b0dbf7880c62ab3f973aa2bb895162f536f3c384))
- Displays: one way in from the calls, so the build stays quick (#1475, #1477) ([2af7f7e](https://github.com/yannicschuller/flowplan/commit/2af7f7ea7027f6b94ca4a61fcfd2e3c2ecc413c4))
- Gallery: the captions scene has its bridge and a call of its own (#1481) ([1466c8e](https://github.com/yannicschuller/flowplan/commit/1466c8e5bf6ec7580056e0a958f0c7dbddd3eae7))
- Rooms: the check-in time has a name that is not a person (#1472) ([29dcffb](https://github.com/yannicschuller/flowplan/commit/29dcffbc7bbae6c07cd29abf200f78609dfcb6f3))
- Displays: the gallery's call scenes, and scenes the screenshots of a pull request find (#1480) ([7f42525](https://github.com/yannicschuller/flowplan/commit/7f4252541e67323f4423515247107800341929b0))
- Device captions spec and gallery: the checkbox follows the server's state (#1481) ([7215e25](https://github.com/yannicschuller/flowplan/commit/7215e25c5a8de503f90e0b23ddcff6dea58e5848))
- Voice notes: the text goes below the recording, not in its place (#1481) ([8d5bb6a](https://github.com/yannicschuller/flowplan/commit/8d5bb6abddd379fe0ed29e41b462728017b2b8db))
- Record activity spec: the order within one second, oldest first ([2788b1f](https://github.com/yannicschuller/flowplan/commit/2788b1f917db7771f1a2d5e6e384ab6c74ff4eb4))
- Calls: live captions recognised on the device, also in encrypted spaces (#1481) ([3976ff3](https://github.com/yannicschuller/flowplan/commit/3976ff3461d5289f69a20ee01d4128d20cadc44d))
- Gallery workflow: time for all its pictures ([b9a0036](https://github.com/yannicschuller/flowplan/commit/b9a00366a4d7c3883430cbd444676f707b2419c5))
- Displays: gallery scenes, whiteboards presented in a browser, the phone code above the remote (#1480) ([fa4036f](https://github.com/yannicschuller/flowplan/commit/fa4036f347a4ec4c7d2bf53d3663f556daee7ce9))
- One order for a record's history: creation first, then as written ([3e5dc2e](https://github.com/yannicschuller/flowplan/commit/3e5dc2e33df0a57fed944bec4e9c715dcec795e1))
- Record activity keeps the order within a second; two gallery scenes find their buttons again ([e3bb9f8](https://github.com/yannicschuller/flowplan/commit/e3bb9f87fd2be6ebda1f49d4f9895eee3a69b973))
- Study day edge, and tab choices kept while they are saved ([eb492a1](https://github.com/yannicschuller/flowplan/commit/eb492a1bb01a71634df05db9776d958c78425204))
- Displays in the browser: join calls, agree to recordings, show a laptop (#1475, #1477) ([d06d019](https://github.com/yannicschuller/flowplan/commit/d06d019f53f1a062763e43e5d89e614e2066d1c1))
- Changes in a record's activity are one row again ([9e0f478](https://github.com/yannicschuller/flowplan/commit/9e0f478dabb7a0db9bda65e08a256859547ef910))
- French examples in the neutral form ([bc19f58](https://github.com/yannicschuller/flowplan/commit/bc19f5832810433f8cd608fc89ca00cfc5fd3a74))
- Translations complete in every language; beta wording and cleanup rule ([3b4952d](https://github.com/yannicschuller/flowplan/commit/3b4952db8bcf23f3db69e7aa4ff67988664ddf56))
- Displays: the presenting spec points with a real touch on the phone (#1479) ([9305fcb](https://github.com/yannicschuller/flowplan/commit/9305fcb46c03ceb7f0e0b5d8fca79a1b02e5adcd))
- Document preview: load its pictures lazily, as the editor does ([e86393f](https://github.com/yannicschuller/flowplan/commit/e86393f2f4f618244bb474f3ab4c4bcc649f93ed))
- Rooms: a plain hint above the QR codes instead of a grey band (#1472) ([0cd760b](https://github.com/yannicschuller/flowplan/commit/0cd760bb58334071460ea74b976c1471aa59ecde))
- Displays: presenting and live notes on the web display, tests, docs (#1479, #1478) ([315601c](https://github.com/yannicschuller/flowplan/commit/315601cde8013f92cf420649f47adc12f280bf1f))
- Document preview spec: open the document without the editor loaded ahead ([b807e80](https://github.com/yannicschuller/flowplan/commit/b807e80f9bb1f6f3f90d397545643d865c528cda))
- Occlusion cards: no empty line where the picture was (#1106) ([4596817](https://github.com/yannicschuller/flowplan/commit/4596817c665bec55a21a18f82ef23fce55a0f3a4))
- Share page: a code typed with a space into the address (#1477) ([341ed2f](https://github.com/yannicschuller/flowplan/commit/341ed2fa2510242591a00f7847139e8388460ffb))
- Themes: tests follow the layout's name ([a418ecd](https://github.com/yannicschuller/flowplan/commit/a418ecd55665a9fce0db650367e771308e9b5abf))
- Displays: present pages and whiteboards, live meeting notes in the room (#1479, #1478) ([4ef6ba3](https://github.com/yannicschuller/flowplan/commit/4ef6ba3a5ed150a54d0f4b69f26926689ecc013c))
- Themes: name the plain sidebar layout by what it is ([f6a61a4](https://github.com/yannicschuller/flowplan/commit/f6a61a4ec43ce700d8fd2308d5d86c8310e65175))
- Test: compare the blank page's content, not its byte length (#1106) ([1f3f31d](https://github.com/yannicschuller/flowplan/commit/1f3f31d9e7a4e72758d4bc7438a01ab1ad9846d3))
- Settings: the code of Displays and Rooms can be loaded ahead (#1472, #1473) ([239aff4](https://github.com/yannicschuller/flowplan/commit/239aff4ff6fb40a0bb224bb963f51110fe365b1b))
- Call roster: a room's mark as large as the people's pictures (#1475) ([bffdf89](https://github.com/yannicschuller/flowplan/commit/bffdf894ab9d257b74cf4a3f88ad6eed8b044a9c))
- Imports store the HTML their first save would write (#1106) ([15553f6](https://github.com/yannicschuller/flowplan/commit/15553f6926d8f2f667b3b6c75425a5059d4b1248))
- Displays: a room joins its booking's call, laptops share their screen (#1475, #1477) ([6374a4f](https://github.com/yannicschuller/flowplan/commit/6374a4f1c1f0041e847eda7b8c6e26eee9448885))
- Displays and rooms work together (#1472, #1473, #1474) ([a9ee9a4](https://github.com/yannicschuller/flowplan/commit/a9ee9a44484b9b4de7653dab09c330c145ee1c8e))
- Gallery: the nightly run no longer ends at the workbook scene ([0c2f06f](https://github.com/yannicschuller/flowplan/commit/0c2f06f719a5ef026c0ded062e64e14adc2d416a))
- Last contact counts no notes; scenes show the CRM columns and the mail hint ([f331423](https://github.com/yannicschuller/flowplan/commit/f331423163f1305226bc8d00a6148ac1e3947c9a))
- Rooms: room for the list's buttons on phones, space between the form's groups (#1472) ([709f0fe](https://github.com/yannicschuller/flowplan/commit/709f0fea4cd1ebc617cb67a7e13937646328c721))
- Link check: new address beside its arrow, spec picks the properties (#1176) ([41a91b5](https://github.com/yannicschuller/flowplan/commit/41a91b52095a549d3b777a7a316b989fbcb97f26))
- Displays in the browser: the spec looks at the scene that stands ([daf04c8](https://github.com/yannicschuller/flowplan/commit/daf04c89bed6f42b2596175355641766ab10a439))
- Displays in the browser: read the state once the event stream stands ([6d62609](https://github.com/yannicschuller/flowplan/commit/6d6260951d3b27bf4684af9f75e8ff775e2dba9a))
- Long tables spec: the copied text ends with a line break ([6f95cc1](https://github.com/yannicschuller/flowplan/commit/6f95cc1a0c78aab8069bffbe5e37e5370e873453))
- Themes: specs follow the minified print palette and the desktop identity's accent ([bf916d9](https://github.com/yannicschuller/flowplan/commit/bf916d9d845a996a28fec056c49e83d24423acdb))
- Displays in the browser: a message takes its room from the content ([ce6decd](https://github.com/yannicschuller/flowplan/commit/ce6decdf7de46edee2c588bcfe4f9403a7ac475d))
- Displays: a picture on the welcome screen, a device's previous entry suggested (#1473) ([d5a7ca8](https://github.com/yannicschuller/flowplan/commit/d5a7ca846023b6e8384c54fbad59932a502c15d1))
- Rooms spec: screenshots in the report (#1472) ([b4e8919](https://github.com/yannicschuller/flowplan/commit/b4e8919389d3d736f963f06ccd513344e62d9577))
- Tables: only the visible rows from 1,000 records on, below it unchanged (#1417) ([05d7e64](https://github.com/yannicschuller/flowplan/commit/05d7e641198e03fa41727467fcc81fdfd0d5407d))
- Databases: check the links of a URL property (#1176) ([de650f7](https://github.com/yannicschuller/flowplan/commit/de650f7fc234ee19c32c9832c77a137e704c011f))
- Displays: the display mode in the browser, /display (#1474) ([e36e2ea](https://github.com/yannicschuller/flowplan/commit/e36e2ea2119dac4ce14760e2e3369c6a0bab975d))
- Spec: answers to the Apple TV app's questions (flowplan-app#46) ([104e0a2](https://github.com/yannicschuller/flowplan/commit/104e0a218bdcc62392c4879bbaf3679f920ae814))
- Spec: displays switched off, codes, the browser's cookie (#1473) ([8c3312b](https://github.com/yannicschuller/flowplan/commit/8c3312bda3d9e4d06a0aca708f6b3b20cdc02589))
- Long tables: keep the rows in view in place in every browser (#1417) ([b17687b](https://github.com/yannicschuller/flowplan/commit/b17687b7a363ededa59b91ceb5563c74bda4cb75))
- Displays: ordered lists keep their numbers, formulas arrive as code (#1474) ([88d756e](https://github.com/yannicschuller/flowplan/commit/88d756e8ba87ee1ece2f5aa3b1304fac5a1b0e32))
- Themes: the open place is grey in Clear's tabs and in the editor's preview ([85fa63a](https://github.com/yannicschuller/flowplan/commit/85fa63a5b46b52daa36e345adf15a74709e39417))
- Spec: what the content rendering settled (#1474) ([f4608a5](https://github.com/yannicschuller/flowplan/commit/f4608a5cc7ef76c175558fa034ddd2ab3aaedce4))
- Displays: render models and pictures of what a display shows (#1474) ([0f919e5](https://github.com/yannicschuller/flowplan/commit/0f919e5992e4cff75eb67b521603dae297408b6c))
- SVG pictures: use the fonts Flowplan ships ([f59a565](https://github.com/yannicschuller/flowplan/commit/f59a56501bc0d0ecfa9de9bfb225343863ed2d3f))
- Gallery: the rooms' list beside the section's own scene (#1472) ([74537a8](https://github.com/yannicschuller/flowplan/commit/74537a8b7f86256a1b2c79f2ac0c6b9dd357ed82))
- Displays: pairing, token, state, events and administration (#1473) ([61ed58d](https://github.com/yannicschuller/flowplan/commit/61ed58da712f90a02618ab7a88732bca4ad5d289))
- Meeting rooms: administration, booking and docs (#1472) ([9036fa1](https://github.com/yannicschuller/flowplan/commit/9036fa1853bc33cb31dd74db63028af265dca11b))
- Themes: print, readability and small fixes from the review ([007aa34](https://github.com/yannicschuller/flowplan/commit/007aa34aada77889912ea132bdd5bdb4b402d532))
- Docs: shorten the AI configuration page (word limit) ([20afdec](https://github.com/yannicschuller/flowplan/commit/20afdec9c7791474c30896d4a7563b633bd55cdf))
- Docs: shorten the AI page (word limit) ([8e3a1e8](https://github.com/yannicschuller/flowplan/commit/8e3a1e888ffb6b65d2499bc9769ca33bbbab2d08))
- Meeting rooms, server side (#1472, #1475) ([ddf1e61](https://github.com/yannicschuller/flowplan/commit/ddf1e616734c66fa9dc7243e785df53d059edf7a))
- Regenerate generated files after combining #1502, #1461, #1462, #1463 ([31b083f](https://github.com/yannicschuller/flowplan/commit/31b083f9fa95847f696f9fd5d2bf1c8fc444e9eb))
- Import updates: ask what is the same for all records once per batch ([3045540](https://github.com/yannicschuller/flowplan/commit/3045540352293bd567c7675e0f61e1dbbb055a16))
- Spec: contract for displays, rooms and the Apple TV app (#1480) ([5801340](https://github.com/yannicschuller/flowplan/commit/58013400a2b0effc00feef14d30cb1af32ff2140))
- Docs: drop outdated version notes from the capture page ([56e6a8d](https://github.com/yannicschuller/flowplan/commit/56e6a8d869b251b79410fb99e76afa5ae2135490))
- Regenerate generated files after combining #1497, #1498, #1499, #1490, #1483, #1484, #1487, #1488, #1485 ([2debf3f](https://github.com/yannicschuller/flowplan/commit/2debf3f27e431b1d33ff7da204cdd4093d4e2178))
- Add a gallery scene for the API documentation page ([c1a3e26](https://github.com/yannicschuller/flowplan/commit/c1a3e2626ac83aa58403a502c49c8071df3a1bf1))
- Shrink the OpenAPI document by 16 % with shared components ([4085f1b](https://github.com/yannicschuller/flowplan/commit/4085f1bba267a8e24f0a815da3e7d25d2be6389d))
- Regenerate generated files (npm run regen) (#1482) ([2778fd2](https://github.com/yannicschuller/flowplan/commit/2778fd2c2766a725b2869317ac304e947f490bb2))
- Flowlets as home page widgets (#1496, part of #1318) ([d87481a](https://github.com/yannicschuller/flowplan/commit/d87481af3df694fa0b7ce6d674bb8ce81eafc242))
- Send a title typed just before leaving already on beforeunload (#1408) ([fd133fc](https://github.com/yannicschuller/flowplan/commit/fd133fc66e047ccfa1d273c0357f3034b82610e3))
- Home page: Agenda as a month, Recently edited as a row (#1495) ([7ecd51e](https://github.com/yannicschuller/flowplan/commit/7ecd51ee83141bfe3b13317bb58be40f0f1abf37))
- Watch audio helpers in a leaf module (build memory) ([4653d21](https://github.com/yannicschuller/flowplan/commit/4653d21584edee0f9bbacc8acaae95a58e859b62))
- Update papaparse to 5.7.2 (quadratic-time quoted CSV parsing) ([11ad04e](https://github.com/yannicschuller/flowplan/commit/11ad04e6479cb5ffb88c8e1af27f5f8a0c8fce56))
- CI: swap before the Next.js build, so a memory peak doesn't take the runner down ([ea30d80](https://github.com/yannicschuller/flowplan/commit/ea30d809f1270689f11928a0c943198811c90a51))
- Regenerate generated files (npm run regen) ([3f56635](https://github.com/yannicschuller/flowplan/commit/3f56635fc1ce562366eaf4a5e0d4c8461df98faa))
- Document preview: without the editor view's .tiptap class either ([fb5ef81](https://github.com/yannicschuller/flowplan/commit/fb5ef8190591916d03a09075f7330854095aa655))
- Live catch-up only for documents opened from the server's state ([f20d4b7](https://github.com/yannicschuller/flowplan/commit/f20d4b7dc6de428fae64e0ebcaca790d1b1bd1dc))
- Document preview: not a .ProseMirror, so nothing takes it for the editor ([0c085ba](https://github.com/yannicschuller/flowplan/commit/0c085ba2299b3d203084953136093345becad513))
- Image crop spec: sample the reset picture below its bar ([7146476](https://github.com/yannicschuller/flowplan/commit/7146476d9a534371c3a81c1e00aebd27442a2b45))
- Temporary probe spec (removed again) ([e710198](https://github.com/yannicschuller/flowplan/commit/e7101983c1314ba76b4b0b2535e071daf9781553))
- Whiteboard: system undo and redo gestures on iPhone and iPad (#1465) ([8f9149a](https://github.com/yannicschuller/flowplan/commit/8f9149aecc4f43c9ced579969729959a92c6395f))
- Watch API review fixes (#1471): audio limits, cleanup, sign-out, access ([90b9b95](https://github.com/yannicschuller/flowplan/commit/90b9b9534eb9e7744457bdbc7ebd14d15f27b397))
- Block handles: measured anew when a lazy picture loads; the closed-toggle spec opens the toggle ([04c4937](https://github.com/yannicschuller/flowplan/commit/04c4937c806b012bb8300fae7f59a32b4ad6303d))
- Apple Watch API (#1471): watch token, snapshot, actions, pins ([5968432](https://github.com/yannicschuller/flowplan/commit/5968432924f36517a9eb9f92176bb1c0a7bda086))
- Scripts: bring main into a pull request branch ([fd8e9f2](https://github.com/yannicschuller/flowplan/commit/fd8e9f205d473e8c1cf8e5b8b91c77653d83d353))
- Docs: Android tablets and Chromebooks, windows and the shortcut list (flowplan#1469) ([d0064ff](https://github.com/yannicschuller/flowplan/commit/d0064ffa6d1232cc9629870791dd5fd340fb9c98))
- Name the device's model for on-device AI on Android (#1470) ([029ade0](https://github.com/yannicschuller/flowplan/commit/029ade07cfbbd3ee0ac2e1f46d548dc5d81d82de))
- Push group: keep the whole group within the app's 64 characters ([9cc037e](https://github.com/yannicschuller/flowplan/commit/9cc037e22a2ff361bc175eb019c25feb893f70b2))
- Push: tell the app which conversation or workspace a notification belongs to ([81ffee7](https://github.com/yannicschuller/flowplan/commit/81ffee79ba6d989f66d1cd6dfc39cf9357f2ec74))
- Remove the temporary probe spec ([7adc170](https://github.com/yannicschuller/flowplan/commit/7adc1702b523791a0c8c8962901e8d1fddec1889))
- Heading folds: draw the arrows anew when the mapping lost them ([24c82dd](https://github.com/yannicschuller/flowplan/commit/24c82dd4df411ca39cda3b2f805ffb075f6439aa))
- Chat messages and mentions as conversations in the apps' push (#1468) ([2364d3d](https://github.com/yannicschuller/flowplan/commit/2364d3df564678967912dee1fc6761be4bd767cd))
- Watch API contract (#1471): token, snapshot, actions, pins ([2552bb6](https://github.com/yannicschuller/flowplan/commit/2552bb6deab63af8b5f1beee310b2d9d89499452))
- Temporary probe spec (removed again) ([62fc043](https://github.com/yannicschuller/flowplan/commit/62fc043e71d56ce68f2cb65d983d37a0ddead41c))
- Fix the tab freezing on documents with pictures without alternative text ([44f7509](https://github.com/yannicschuller/flowplan/commit/44f75096f3d181a1389036ec18d659cd82cc78d4))
- Temporary probe spec (removed again) ([8f29edd](https://github.com/yannicschuller/flowplan/commit/8f29edd280cf9f3408dff148ee599ece4242bbca))
- Image-without-width spec: record the editor's DOM mutations when the tab hangs (diagnosis) ([3541da7](https://github.com/yannicschuller/flowplan/commit/3541da7a8b9b263c7c2e6805b7ef3b722c2ba798))
- Browser spec: a document with a stored picture without a width opens ([ed6bb61](https://github.com/yannicschuller/flowplan/commit/ed6bb6107c700d6081c26e8e08d1cccdf214703b))
- Document preview: a gallery scene, and a default room for the first document ([9ae55b8](https://github.com/yannicschuller/flowplan/commit/9ae55b83d42083b43787235f2b88eee474a089df))
- Files keep no-cache: a header rule after /api's no-store ([f1e8733](https://github.com/yannicschuller/flowplan/commit/f1e8733415665c38911137f3c96eb829d0ad32a1))
- Remove the temporary probe spec ([d62091b](https://github.com/yannicschuller/flowplan/commit/d62091be3152c4e12e8e4117231d7f9ad49c7638))
- Remove the temporary probe spec ([5addf20](https://github.com/yannicschuller/flowplan/commit/5addf20006143f3ed10223418badd51520506e43))
- Document-open spec: pictures with a width, as the editor stores them ([cabfced](https://github.com/yannicschuller/flowplan/commit/cabfcedee111d6d65ee8dbc964be521a64263a63))
- Temporary probe spec (removed again) ([543dc35](https://github.com/yannicschuller/flowplan/commit/543dc35138deaf64c4018ec53e40f5849feec478))
- Mail: Edit and Snooze for the mails of a conversation; fix three mail scenes ([d350b7f](https://github.com/yannicschuller/flowplan/commit/d350b7f9626490ce55868eb765ad2b16e91e841e))
- Document preview: the editor's content holder, so the page's block room applies ([242f391](https://github.com/yannicschuller/flowplan/commit/242f391509ad65e64ceff8df69309e2bdfb6c571))
- Document preview: task items as tall as in the editor ([635c144](https://github.com/yannicschuller/flowplan/commit/635c1441200dc6cb7b206bc6016d9a628282c38b))
- AI: custom instructions for the instance and per person (#1457) ([56d6b9a](https://github.com/yannicschuller/flowplan/commit/56d6b9afa1d0bcecfa0fc1b5ec3c434a9747089f))
- Document-preview spec: load the app anew before the held open ([e9362df](https://github.com/yannicschuller/flowplan/commit/e9362dff64423394343e942860fc35745e8c5aae))
- Temporary probe spec (removed again) ([bf72bdf](https://github.com/yannicschuller/flowplan/commit/bf72bdfd75b5c76eb018e6dcd70ca29b2364d4d1))
- Serial mail: the unlock form posts, like the other mail unlock forms ([159c2e9](https://github.com/yannicschuller/flowplan/commit/159c2e92523cba0525ffd1490d036fc1df40c31f))
- Document-open spec: the first picture below a paragraph ([ceb2192](https://github.com/yannicschuller/flowplan/commit/ceb219259f7d09fea77f6368effc9b630f3329b3))
- Combined mail PRs: restore the catalogues, fit the mail docs page ([62f0604](https://github.com/yannicschuller/flowplan/commit/62f06047e6ad037d85e87b035b7be0b6dce47308))
- Document preview: keep the room above the text as the editor last had it ([d5be357](https://github.com/yannicschuller/flowplan/commit/d5be3577fe09499c86fcc2b521f48bce8dce7733))
- Admin views spec: wait a moment instead of network idle ([019728e](https://github.com/yannicschuller/flowplan/commit/019728ea7a6dd7fcb736500ad12ff1a6fe43c74a))
- Settings: specs without network idle; no hash preload in the app's loader ([bad41c7](https://github.com/yannicschuller/flowplan/commit/bad41c7cc2dd31d0e26462783d8efba3872cd914))
- Show on the security incident when its address or network is blocked ([4952ae9](https://github.com/yannicschuller/flowplan/commit/4952ae9e9f53199a8f825bb85b5e7cfb45db5aa8))
- Regenerate generated files after combining #1430, #1435, #1432, #1431, #1450, #1452, #1453 ([9fcc759](https://github.com/yannicschuller/flowplan/commit/9fcc759987a04dd63de0e173559f78ab1a83de99))
- Lazy pictures through the image extension's attributes, not set by the view ([0fa0789](https://github.com/yannicschuller/flowplan/commit/0fa0789da516cf9496fdae80ed284048d07054d5))
- Document-preview spec: start page without networkidle on phones, say what moved ([affe74b](https://github.com/yannicschuller/flowplan/commit/affe74b5da431386c3daafc35dec95b0166fc323))
- Docs: version markers for 0.16.0 ([a82a3c2](https://github.com/yannicschuller/flowplan/commit/a82a3c221d2630626ed4d016945e7617c5a0a4ed))
- Regenerate generated files after combining #1421, #1427, #1424 ([727e2a6](https://github.com/yannicschuller/flowplan/commit/727e2a6f7383627f017561019175d8e072fb3ae9))
- Administration: load /api/admin in parts, per section ([eb5210d](https://github.com/yannicschuller/flowplan/commit/eb5210d272b6de6df38ef43f319655741826d77b))
- Large tables: footer calculations by their own request, queryRows cache kept across edits ([94535ff](https://github.com/yannicschuller/flowplan/commit/94535ff7df160a89083857066d0f17e7a2ef3d6b))
- Document-open spec: say what the page shows when the editor is missing ([be29c1a](https://github.com/yannicschuller/flowplan/commit/be29c1a75371bf4f5fec32eef8bea4b399756538))
- Show a document's stored text while the editor loads ([7ab7489](https://github.com/yannicschuller/flowplan/commit/7ab7489d110f3b1609b22484c8f6be2f45e7a2a8))
- Open documents faster: one page load, lazy pictures, cached files ([51ad5cd](https://github.com/yannicschuller/flowplan/commit/51ad5cd42aa4fe34a2f9cdf6c6ab0f8da243ae8c))
- Faster lookups: indexes, rollup and progress by id, widgets and related records ([c9872e6](https://github.com/yannicschuller/flowplan/commit/c9872e66afd24d95ba4f2e5fbc53667f9d5e974b))
- Settings: preload sections, keep their data, answer without waiting ([eb62119](https://github.com/yannicschuller/flowplan/commit/eb621192812e096ae54d9ba6d5a549bcd1c475d2))
- Monitoring: System card values stay right-aligned on phones ([25db30f](https://github.com/yannicschuller/flowplan/commit/25db30f9260c2f660fba2eb32ea4fb942a24c8ac))
- Contacts: duplicate options keep their text beside the radio (#1444) ([bc8acd9](https://github.com/yannicschuller/flowplan/commit/bc8acd98828b43711e534104c383104410fff4c7))
- Settings: an empty state straight in a card keeps the card's side padding ([0751dcf](https://github.com/yannicschuller/flowplan/commit/0751dcfe5227842abcc09e9c2a8d40c3a6c20d5c))
- Monitoring: errors card buttons side by side, one divider above the summary ([2e3e65e](https://github.com/yannicschuller/flowplan/commit/2e3e65eb3df8dbc92c3cae6ce8d585bfcf0ac03d))
- Invitation contacts: strip tags from a cell in one pass ([d9aa4f4](https://github.com/yannicschuller/flowplan/commit/d9aa4f4f41ede40a8045921779a4037eb0b4bbc1))
- Serial mail: strip tags from a record title in one pass ([9ae6f1f](https://github.com/yannicschuller/flowplan/commit/9ae6f1f83a08786855981f355a5fd9e40c608c28))
- Monitoring: long values in the System card wrap next to their label ([e019118](https://github.com/yannicschuller/flowplan/commit/e019118be33e17e52fc19fe9b9e0cbaa30550c59))
- Contacts: duplicates as rows of options instead of a table (#1444) ([148fb8f](https://github.com/yannicschuller/flowplan/commit/148fb8fba4269dae79062b1e3ad6312ec51b3a0c))
- Serial mail spec: without the diagnostic output ([c61865b](https://github.com/yannicschuller/flowplan/commit/c61865b2c65ec4d4058c3659d3828f8660c4ba60))
- Invite contacts spec and scene: match the database picker by its label's start ([f0bedad](https://github.com/yannicschuller/flowplan/commit/f0bedad33f20ec58bcfc25998ba8da6f292e9e7c))
- Serial mail spec: the text field by its test id ([4cf39c3](https://github.com/yannicschuller/flowplan/commit/4cf39c3646dd107f0785194001f1af180cab1993))
- Serial mail spec: timings and the dialog's text when a step fails ([c6d1ce6](https://github.com/yannicschuller/flowplan/commit/c6d1ce61491d42f49c74ede71a17914e9abd2a62))
- Serial mail spec: reload the page so mail is locked ([2172ecb](https://github.com/yannicschuller/flowplan/commit/2172ecbe5618e997da93354244d8d270f4b18092))
- Gallery: open the contacts dialogs, also on phones (#1444) ([5f00a03](https://github.com/yannicschuller/flowplan/commit/5f00a03cf0e332c21e07a44864f4674132934621))
- Serial mail spec: show the dialogs and page errors when unlocking fails ([95729e9](https://github.com/yannicschuller/flowplan/commit/95729e942bd71230bab09f848c869b5069331f7f))
- CRM spec: the answer to Lena in Sent counts too ([0dfda5a](https://github.com/yannicschuller/flowplan/commit/0dfda5a21e6a95b318691c59c8bab455e4645ec6))
- CRM: one mail search for both record sections, guarded value writes ([8aa7021](https://github.com/yannicschuller/flowplan/commit/8aa70216b4919c241ec343b68608e3d9e9651dfe))
- CRM: history tab on every record, last contact and next step (#1440) ([3c7823c](https://github.com/yannicschuller/flowplan/commit/3c7823c10cd5345286f8a4b9d2c8e94a4c9a453a))
- Team inbox: no endless retry without a document; spec unlocks on the mail screen ([5b2b1a6](https://github.com/yannicschuller/flowplan/commit/5b2b1a6cb405a717582e879cfa78292481979dc4))
- Mail: templates with placeholders and serial mail to a database view (#1441) ([ee4d2f4](https://github.com/yannicschuller/flowplan/commit/ee4d2f4428dde5bfb3f256b4a7efc5fb04119ae9))
- Mail: team inbox in shared mailboxes (#1442) ([9f11f96](https://github.com/yannicschuller/flowplan/commit/9f11f96967ec1287618b9b8c623e14b9b8ed56f4))
- Contacts: CSV columns of address books, duplicates, CardDAV properties (#1444) ([28c76fc](https://github.com/yannicschuller/flowplan/commit/28c76fc3b3221c2b658c85b480d0577ab4711adf))
- CRM: mails with a person or company on its record (#1439) ([d77c413](https://github.com/yannicschuller/flowplan/commit/d77c4130a1be8c2cafc458181788bc8c7723c5bd))
- Mail: link an invitation's attendees to contacts (#1445) ([16596e5](https://github.com/yannicschuller/flowplan/commit/16596e5b231ac63f067a661271f3e856330532e0))
- Add the template "CRM": contacts, companies, deals and a sales dashboard (#1443) ([0e8a5c9](https://github.com/yannicschuller/flowplan/commit/0e8a5c9a45333a1922d9cc25193cd2236424d7c5))
- Next server release is 0.16.0: version markers and API notes ([54bcd55](https://github.com/yannicschuller/flowplan/commit/54bcd55d9b74113ec1625254232528fa1f1f82c9))
- Footer scroll spec: measure the end after the last window of rows came in ([ef46f72](https://github.com/yannicschuller/flowplan/commit/ef46f723aacd364c1934c899c93be47c0dde7037))
- Adapt the app's Face ID spec to the new lock screen ([899a758](https://github.com/yannicschuller/flowplan/commit/899a758075eff92d51733ea510e2cc0c78f5d665))
- Mail clip: Chromium in the clip's language, so native fields match it ([a0480bb](https://github.com/yannicschuller/flowplan/commit/a0480bbe6b5272b70b6ac20c65de8c3fbd040fc7))
- Site media: hand an earlier run's mail clip to the branch site-media/mail ([0b81940](https://github.com/yannicschuller/flowplan/commit/0b81940e5f8f91f98ffda274aaa6f47ae6390c51))
- docs(gallery): document gallery view grouping and regenerate help-docs ([5fa87f1](https://github.com/yannicschuller/flowplan/commit/5fa87f1616402c894ce12c5329b7e5e75fad6116))
- fix(gallery): allow gallery view in subgroupingField and grouped row moves ([bbd7338](https://github.com/yannicschuller/flowplan/commit/bbd7338c63dd26ca58b5485e54527bc5c3d93550))
- feat(gallery): support grouping with colored status pills and collapsible headers ([8badb17](https://github.com/yannicschuller/flowplan/commit/8badb17da5cdc63141f509ccc5492815672337fd))
- Regenerate generated files (npm run regen) (#1402) ([816d49b](https://github.com/yannicschuller/flowplan/commit/816d49b1dd93c26e605864da4bb65e8d29bcc25e))
- Feature assistant spec: ten questions; document page JS budget measured anew ([f905c7b](https://github.com/yannicschuller/flowplan/commit/f905c7beb008d36a7512770e0204054e1636205d))
- Study occlusion spec: run the focus mode test around noon in the browser's zone ([9aa350d](https://github.com/yannicschuller/flowplan/commit/9aa350d96ea6b791bea6aa91a089871371c8d541))
- Site media: ffmpeg for the mail clip ([323bb48](https://github.com/yannicschuller/flowplan/commit/323bb48fd6aac9da716a7fe2cec4240e58a35ddd))
- Keep what is typed while the command palette's code loads ([4a0b925](https://github.com/yannicschuller/flowplan/commit/4a0b92579fd6015f4bce3edb3253a15048a287c8))
- Takedowns end a publication without a sharing right on the page ([28f22f2](https://github.com/yannicschuller/flowplan/commit/28f22f271c1b1a8530748bb3672c7f851e4d716d))
- MCP test: a PIN journal stays closed to AI clients after the PIN ([8930d81](https://github.com/yannicschuller/flowplan/commit/8930d810b6b50a60b956ec3ca21517998367e8f5))
- Publish again: an end date that has passed is not brought back ([1241eef](https://github.com/yannicschuller/flowplan/commit/1241eef13ce9a5007ba25f55ce4257cdc58a63f0))
- Mail clip: the send button by the start of its name (it carries the shortcut) ([bb690bb](https://github.com/yannicschuller/flowplan/commit/bb690bb251cd0608833f7ea5e28f0b5dd66d2c7a))
- Docs: move the mail client's privacy and relay sections to their own page ([872cb95](https://github.com/yannicschuller/flowplan/commit/872cb9573de76db6e9a6830b03a6099fdd46fa1b))
- Visual baselines from ubuntu-latest ([13efa02](https://github.com/yannicschuller/flowplan/commit/13efa02cee6bf493a5e9588b76739abce0c5860e))
- Mail clip: an account id the vault accepts (letters and digits only) ([e7f6ba0](https://github.com/yannicschuller/flowplan/commit/e7f6ba09f5f9958d8df83589cf88a3c9f81ea886))
- Mail spec: find the mail sent later by its text (the subject is encoded) ([878ca07](https://github.com/yannicschuller/flowplan/commit/878ca0746416cbff18aeefd7cec2108b1ed7d64d))
- Mail contacts: strip tags from a record's name in one pass ([103b396](https://github.com/yannicschuller/flowplan/commit/103b3960310c34f35700a91cc85e53074be9dadd))
- Mail conversations spec: own fake-server ports (25001/25002) ([4b2ed4f](https://github.com/yannicschuller/flowplan/commit/4b2ed4f8ab867b00dc2ab94a8219b006f015ec56))
- Load journals, inbox, shortcut overlay and command palette on demand ([3c96420](https://github.com/yannicschuller/flowplan/commit/3c96420555d53a7e6016e170fb926d26024aec30))
- Gallery: fake the app's Face ID bridge as script text ([43d0f88](https://github.com/yannicschuller/flowplan/commit/43d0f885f7ca34113859ac8b886a5a392a600e4a))
- Mail contacts: no angle brackets left in a name taken from a record ([593aee7](https://github.com/yannicschuller/flowplan/commit/593aee784870e9a90e3e52320a49755631b86c4a))
- Consent embed cards: escape the attribute values ([01cbb57](https://github.com/yannicschuller/flowplan/commit/01cbb572597a2b55036d5bdcb9e34f7cd83bc78b))
- Themes: starters right under the placeholder on phones too ([63fba64](https://github.com/yannicschuller/flowplan/commit/63fba6457b179f3749c73cec4829e5d85c7c1be4))
- Mail clip: say in the log what the screen showed when a clip fails ([2784eba](https://github.com/yannicschuller/flowplan/commit/2784eba327f156ee0f6ce5a41b54544ea664812f))
- Mail draft spec: own fake-server ports (24991/24992) ([6eee787](https://github.com/yannicschuller/flowplan/commit/6eee787480a37ad168ac1c6befc148794bbb46da))
- Mail draft spec: open Drafts by its address, not the side bar ([696ab8b](https://github.com/yannicschuller/flowplan/commit/696ab8b6187f693761da2f553b71f68e47155250))
- Site media: the website's mail clip (scripts/site-media/mail-clips.ts) ([b96c6cf](https://github.com/yannicschuller/flowplan/commit/b96c6cfb6702ef99f0547ca255336c365b91d36e))
- Mail client as a building block, in the feature assistant and the catalogue; mail docs ([788f067](https://github.com/yannicschuller/flowplan/commit/788f0677790a48f8ec8f238f1eb810bb5e5a89d2))
- Mail: hand an account to the desktop app for new mail while Flowplan is closed ([17de36e](https://github.com/yannicschuller/flowplan/commit/17de36e7b07858e6b86d2042f72d3bbb2eae9910))
- Tests: the mail spec opens the list's own Mail settings button ([59b4114](https://github.com/yannicschuller/flowplan/commit/59b411444b27212a4ed7d7fb9428316bbcadb885))
- Setup token: a short token still protects the setup, with a warning ([a31208c](https://github.com/yannicschuller/flowplan/commit/a31208c19f3ce7df8ff9330bf9b65a211379e4bf))
- Themes: Clear's footer name, starters under the placeholder, sans greeting, full-size preview ([ba7f8e3](https://github.com/yannicschuller/flowplan/commit/ba7f8e3a4536eae5c0474c8f380c8ddb73a778a9))
- Sidebar tabs spec: the person with the mail client as a member of the demo's workspace ([4fd740f](https://github.com/yannicschuller/flowplan/commit/4fd740fd27a8c75352f48e9d0e4031e8bb1e3fcd))
- Regenerate generated files (npm run regen) ([906344a](https://github.com/yannicschuller/flowplan/commit/906344a45fa2734adb14718289082a11ede14d86))
- Lock screen: the PIN's input above its boxes, so a tap on them focuses it ([41676be](https://github.com/yannicschuller/flowplan/commit/41676bee097832ae3c61d340670154429ec3a6ac))
- Lock screens of PIN journals and protected pages: PIN boxes, phone look ([2e25a77](https://github.com/yannicschuller/flowplan/commit/2e25a77a9088fd3060be639ce15a68bb6ef021d1))
- Count workspace archive imports against the importer's limits ([bdb6b16](https://github.com/yannicschuller/flowplan/commit/bdb6b16a3955f1f86c951f1970c140288c86843b))
- Make each person's PDFs one after the other ([ff04d54](https://github.com/yannicschuller/flowplan/commit/ff04d54c28220c5ffb4ccaf404daa548fd9c500b))
- Draw picture views in one pass, a few at a time ([a9992bb](https://github.com/yannicschuller/flowplan/commit/a9992bb804a020893718a39aa71071b95224e45b))
- Bound the scans of the HTML and CSS checks ([fceaa1f](https://github.com/yannicschuller/flowplan/commit/fceaa1f506706f2b5a5ff216b39cbafee5f86004))
- Mail: send later, snooze, follow-up reminders, filter rules, all-folder search, unsubscribe, invitations ([4a26dc5](https://github.com/yannicschuller/flowplan/commit/4a26dc542ade72942cab645520f8f98bfa6b021d))
- Browser spec for decimal commas in number fields and text-to-select options ([fb560a5](https://github.com/yannicschuller/flowplan/commit/fb560a5df2eeef5ff69b534d9b07a20a15bd9fb2))
- Fix text-to-select options, decimal commas in numbers, offline record recreation ([d9a246b](https://github.com/yannicschuller/flowplan/commit/d9a246bd93acdc7c54831edfe5cdb46ca2b3316f))
- Translate the new texts; regenerate the in-app help ([c60a53e](https://github.com/yannicschuller/flowplan/commit/c60a53edffdc74f4c85e6d6e2862037b0c289aab))
- PIN journals stay locked for API tokens and AI clients ([e58b331](https://github.com/yannicschuller/flowplan/commit/e58b3312bca949934fc8a907cbcb82c2b71ed59f))
- Passkeys without user verification count as a first factor ([bed9460](https://github.com/yannicschuller/flowplan/commit/bed9460a24f46c1bbcb2b382d2647fae065c259e))
- Encrypted spaces: key renewal by role, key pair changes confirmed once more ([4498ea4](https://github.com/yannicschuller/flowplan/commit/4498ea45a7854d12a4f60c9ff900d4f333837e1b))
- Keep print and export of encrypted pages out of the command palette ([f714f8c](https://github.com/yannicschuller/flowplan/commit/f714f8cdce6a1e011aee237326b954721ef470b1))
- Sidebar tabs: icons and the chosen tab's whole name instead of cut names ([17fe380](https://github.com/yannicschuller/flowplan/commit/17fe380c00867912cbb01646b123c41e8fc12c9f))
- HTML preview: scripts only inside the viewer's frame ([7ff9219](https://github.com/yannicschuller/flowplan/commit/7ff92197549ecc2c44aa2a0c7e537904e5f86827))
- Guest comments stay with the link they were written through ([635a7d0](https://github.com/yannicschuller/flowplan/commit/635a7d0d5d8e5f895aaaa43c86d1c9eec908be2a))
- Setup token: short values and placeholders count as unset ([14a5968](https://github.com/yannicschuller/flowplan/commit/14a5968fdb4d7247869cf41addc17cc047dd49d2))
- Call grants don't extend to sharing ([9523770](https://github.com/yannicschuller/flowplan/commit/9523770317a5b14c13f46439411470ca8cb7abee))
- Shared boards: the still picture shows what the link's projection shows ([0108eba](https://github.com/yannicschuller/flowplan/commit/0108ebae79ef855224b3629f45c97ff3480c500a))
- AI: the workflow budget and model only for runs the server starts ([039473a](https://github.com/yannicschuller/flowplan/commit/039473afdc99eb39813ef5441165b2ca707a855f))
- Mail: conversations, signatures, text snippets and contacts ([2587583](https://github.com/yannicschuller/flowplan/commit/25875836dac2e4a2d90e7ec04b780017e101994f))
- Publishing: ask before switching off, bring the same publication back; copy whiteboards and notebooks (#1413, #1414) ([4d9acdb](https://github.com/yannicschuller/flowplan/commit/4d9acdbdc63b1a48bf1700947bf3155c8d9c18c0))
- Save the page title while typing, flush it when the page goes (#1408) ([8b30c6d](https://github.com/yannicschuller/flowplan/commit/8b30c6ddce4aa07f80216ea626a25a0d85ae0219))
- Docs: the setup script at flowplan.org/install ([f901116](https://github.com/yannicschuller/flowplan/commit/f901116bf3cafcf677376d738a65eb4a4e66e9c5))
- App unlock: load the Face ID part of the lock screens only in the app ([a4bc939](https://github.com/yannicschuller/flowplan/commit/a4bc939ec4d25e73d7ee7d85fbc12eefcef57b3a))
- Draw only the visible rows of long tables (#1417) ([1428d7c](https://github.com/yannicschuller/flowplan/commit/1428d7c728de60e0b4464ae2d21b78812c17fcce))
- Long documents: handles near the screen only, typing measures what changed ([603e9a6](https://github.com/yannicschuller/flowplan/commit/603e9a64fa4256971a626a5c193818f3be72ea1e))
- Mail: open a saved draft in the editor again (#1409) ([d2346c7](https://github.com/yannicschuller/flowplan/commit/d2346c7dd369857c302979610aa10e7d7ce6cd0c))
- Mail lock screen on phones: tidy links and full-width buttons ([7015582](https://github.com/yannicschuller/flowplan/commit/701558240986a24c207754346f8ca53aeaaaa8e5))
- Gallery: unroute before closing a scene's context ([7ce798f](https://github.com/yannicschuller/flowplan/commit/7ce798f13cf608bd92db9a043c211baa2845ba52))
- Unlock journals, protected pages and mail with Face ID in the app ([727661a](https://github.com/yannicschuller/flowplan/commit/727661af5f551dc3ad19e6cc6a4229978c3d5203))
- Sidebar tabs spec: wait for the row instead of reading it at once ([1cea4a2](https://github.com/yannicschuller/flowplan/commit/1cea4a226a1dfd45da2178d20c802415b70e3b0f))
- Themes: keep calc() for the starters' title (the scale check counts round(…, 1px) as a raw size) ([dd8ee2f](https://github.com/yannicschuller/flowplan/commit/dd8ee2f679c1ded5c1b2d33982c15eae6bc00048))
- Themes: round the derived title sizes to whole pixels ([a163c68](https://github.com/yannicschuller/flowplan/commit/a163c6895663bed14f84281720b204841736a262))
- Mail: a flag changed during a folder sync stays ([7fbf984](https://github.com/yannicschuller/flowplan/commit/7fbf984f82bad231fcbc306d875d43db12af7d6d))
- Themes spec: create the page in the demo workspace ([e5e474b](https://github.com/yannicschuller/flowplan/commit/e5e474b97e1b060709d27d5cd594147005d74cba))
- Journal PIN: unlock with a passkey for whoever set the PIN ([f4b9ded](https://github.com/yannicschuller/flowplan/commit/f4b9dedda4a9bd885b291d98e9238c5d85e31bad))
- Mail: no passkey offer in the iPhone/Android app's web view ([5d34d05](https://github.com/yannicschuller/flowplan/commit/5d34d053d77673fa71a4e84c37cf135273348390))
- Mail: offer Touch ID / passkey unlock after a passphrase unlock ([d1ee141](https://github.com/yannicschuller/flowplan/commit/d1ee14186599dda85b97485afd02888071465fa0))
- Themes: the theme's style element in a chunk of its own ([155f43a](https://github.com/yannicschuller/flowplan/commit/155f43a83d06720c1024c794d54dea4f1ce345b7))
- Themes: switches and CSS in modules of their own, out of the app bundle ([4a36a73](https://github.com/yannicschuller/flowplan/commit/4a36a73e8cc7646023de0590918a0fb20543c4dc))
- Themes: gallery scenes and browser specs ([712768f](https://github.com/yannicschuller/flowplan/commit/712768f7eee2c06dd5319c885c5d0836eee9d7ab))
- Themes: docs, translations, release notes, generated files ([718074f](https://github.com/yannicschuller/flowplan/commit/718074f3066b7cc2bd483ec1d3d62b7b2af84aff))
- Tests: fake mail servers on ports below the ephemeral range ([47fbc1a](https://github.com/yannicschuller/flowplan/commit/47fbc1aa7477e75e3e62b08dea8031bf8546f2e4))
- Tests: only processes 2 … n crash on /crash ([b0825bc](https://github.com/yannicschuller/flowplan/commit/b0825bce78301ab4481a308096ff752da6acff94))
- Published pages: one focus ring around the side bar's search ([fe82770](https://github.com/yannicschuller/flowplan/commit/fe827702b908d40b6e0a39a9431fd4cc2d2d3cd4))
- Published pages: the current page starts opened in the side bar ([d8df6ab](https://github.com/yannicschuller/flowplan/commit/d8df6ab8dab83e16d32ee39db5d263709370c264))
- Published pages: embedded tables keep to the column beside the side bar ([6bb9391](https://github.com/yannicschuller/flowplan/commit/6bb939127b364b1cc913b6ca7e60321c460a5490))
- Themes: customizer with live preview, marketplace package kind "theme" ([2822af0](https://github.com/yannicschuller/flowplan/commit/2822af0f0d91c0f11e9c294f3b74f9f87308d2fe))
- Public site spec: the current page has no sub-pages, so no list ([078bb15](https://github.com/yannicschuller/flowplan/commit/078bb15b454751a842c65467b2d975765254f287))
- Themes: token format, storage, choice and layout switches ([70a10ea](https://github.com/yannicschuller/flowplan/commit/70a10ea11808df719d7e7ebe2651aa2edb9f52ae))
- Regenerate generated files after combining #1399, #1400 ([455ff56](https://github.com/yannicschuller/flowplan/commit/455ff56165f34336ea0828ce91141ef9f5877f6a))
- Public site spec: the sub-page list on phones, the side bar on wide windows ([6e7888e](https://github.com/yannicschuller/flowplan/commit/6e7888ea5762e4cc02417b54ecdabe639d94be65))
- Published pages: the sub-page list stays on phones ([a7641d8](https://github.com/yannicschuller/flowplan/commit/a7641d875a0c5d587077ca7178ea8a0271c41610))
- Mail AI test: look for a word of the mail, not its number ([b5236af](https://github.com/yannicschuller/flowplan/commit/b5236afb5ea733a22f2cbcf32f1442302d416a65))
- Open mails faster: linear IMAP reader, large mails without attachments, open first ([8640afb](https://github.com/yannicschuller/flowplan/commit/8640afb8f7dcb6b24937c4d18048c1fea1e7e6ff))
- Publication search: the page text from the app's search text ([ef15592](https://github.com/yannicschuller/flowplan/commit/ef15592545208fd3fd13c46bec69dada63d5ab2a))
- Mail: own context menu on a row of the message list ([4fb59bb](https://github.com/yannicschuller/flowplan/commit/4fb59bb5104661b0127946d19c373e5746d49644))
- Docs, translations and release notes for the publication side bar and space publishing ([a0b2d03](https://github.com/yannicschuller/flowplan/commit/a0b2d039795637d10a1a8087627e17015ee72f57))
- Publications: side bar with tree and search, publish a whole space ([550e22f](https://github.com/yannicschuller/flowplan/commit/550e22f8164a330844c7ca80e8ed645a5585e1e6))
- Regenerate generated files after combining #1395, #1396 ([c7c2b15](https://github.com/yannicschuller/flowplan/commit/c7c2b15f646900a341c50f64e27eb564f5faaeb3))
- Mail share spec: wait for the share's deletion after stopping ([484cb3f](https://github.com/yannicschuller/flowplan/commit/484cb3f05b8e57581a665ba42da89790e2c8c5c4))
- Pages-to-records spec: drag at the rows' places in one task ([8294767](https://github.com/yannicschuller/flowplan/commit/82947675996544e36b149617241b750d582ecfda))
- Mail share spec: type the name before choosing the person ([d13dd53](https://github.com/yannicschuller/flowplan/commit/d13dd5389e7e2ba8df54f398be9e031a0a1f7118))
- CalDAV profile: the private-space check in portable SQL ([c2e0332](https://github.com/yannicschuller/flowplan/commit/c2e0332e4ecfa3e902b6e03445acc14354fc46f4))
- Mail: end an IDLE aborted before the server's "+", tidy the share and card dialogs ([474f74a](https://github.com/yannicschuller/flowplan/commit/474f74a23141b6f2e886948660a68270452f69ba))
- CI: the drawer's timing spec runs on its own, in the e2ee job ([48d0d1c](https://github.com/yannicschuller/flowplan/commit/48d0d1c581043ebd8386ee92810f88d364d59e13))
- CalDAV specs: find the account in the settings' list of calendars ([1c7096f](https://github.com/yannicschuller/flowplan/commit/1c7096ffe72102270716b994e4394b13721a8b88))
- Regenerate generated files (npm run regen) (#1397) ([10a8df5](https://github.com/yannicschuller/flowplan/commit/10a8df551b1e1cf91706032eb1329fc1054448e8))
- Gallery: the mail card scene does not claim app/globals.css ([1ea24e9](https://github.com/yannicschuller/flowplan/commit/1ea24e9c88183791df1852dea661b0faf7d82f33))
- Drawer spec: hand the long-task limit to the page ([87bbca7](https://github.com/yannicschuller/flowplan/commit/87bbca7f9206df45483e3f127c59ba871b0d6910))
- Share mailboxes end-to-end encrypted and insert mail cards into pages ([e087f9d](https://github.com/yannicschuller/flowplan/commit/e087f9de8fa0349b25716909b2be02954819fa0a))
- Drawer spec: a long task is one over 100 ms under the slowed CPU ([e3c30e9](https://github.com/yannicschuller/flowplan/commit/e3c30e9095b4b41fd4744a883479e19925e13dfc))
- Calendar: the sync status and profile install in modules of their own ([3c82e62](https://github.com/yannicschuller/flowplan/commit/3c82e628b2258b4f7c40e48f165af536685bb7d0))
- Calendar tab as week strip and agenda; calendar settings as one list ([4dbea20](https://github.com/yannicschuller/flowplan/commit/4dbea20fa8a877a47e10d2c3f00ca36edb2e9c8a))
- Calendars on iPhone, iPad and Mac: each calendar's checkbox beside its name ([5b8a1a7](https://github.com/yannicschuller/flowplan/commit/5b8a1a760ff894f23e8ab13f346ea250a35d093d))
- Backup check: one workspace, one page, one account in the singular ([6957c60](https://github.com/yannicschuller/flowplan/commit/6957c605c777cb915276bb60af2b9489100c4e06))
- Drawer spec: the best of up to three openings ([f25e7d7](https://github.com/yannicschuller/flowplan/commit/f25e7d79b29ef5c3730ea9172dbcf2febe8671b1))
- Scheduling grid spec: a clashing time names who is busy ([b80730c](https://github.com/yannicschuller/flowplan/commit/b80730c03842ae0d32ad917a7f731cc0c2979c08))
- Backups: overview, list of kept backups, verify and restore from a target (#1390) ([038a580](https://github.com/yannicschuller/flowplan/commit/038a58033ed927cd7e5e0253fc4fd855fd951131))
- Restore the translations lost while combining, regenerate ([6506cfc](https://github.com/yannicschuller/flowplan/commit/6506cfc72cb3bf8acb31a3ffc7cc46563dd2fd9d))
- Regenerate generated files after combining #1388, #1389, #1391, #1392 ([6dcc084](https://github.com/yannicschuller/flowplan/commit/6dcc08411f3fd61d68e42bb0bf9203d2d27eebae))
- Settings sections test: the device calendars group is a target of its search entry ([35da85d](https://github.com/yannicschuller/flowplan/commit/35da85d78687eca75f0c7baace76124f2f756c97))
- Fix widget push token FK error while the app renews its registration ([03438df](https://github.com/yannicschuller/flowplan/commit/03438dfa31e528abe092c346c03060e2e9760a93))
- Fix MCP read_page running a worker thread out of memory on large pages ([6bef150](https://github.com/yannicschuller/flowplan/commit/6bef150e3e6b033593f5b4364a6e98b45efdfacf))
- Meetings: scheduling grid in "Find a time", calendar status in the chat ([19fa635](https://github.com/yannicschuller/flowplan/commit/19fa635e1a727e8f96dde766f2079d529c735622))
- Drawer spec: measure the slide on a phone-speed CPU ([347df08](https://github.com/yannicschuller/flowplan/commit/347df0808df31613664506085a02f1324204cc88))
- Device calendars: remove only events starting in the range, http(s) links only ([ab9ea99](https://github.com/yannicschuller/flowplan/commit/ab9ea9981164dea50b517acf7487a601813a749a))
- Device calendars: bring phone and Mac calendars into a database, read-only ([c6a37dc](https://github.com/yannicschuller/flowplan/commit/c6a37dc8a3456bf9dc740840f3d338aac17684b9))
- Drawer spec: warm the phone chunk with a plain touch ([08b5fdc](https://github.com/yannicschuller/flowplan/commit/08b5fdc88ca146fc325a3ea5f7897825c65bfcf2))
- Phone drawer: slide first, the app's open state after it ([709ce80](https://github.com/yannicschuller/flowplan/commit/709ce805703ccaebd4bd12d9b3d7fc8a3d0854fd))
- Sidebar tabs: placeholder at once, code and data loaded ahead ([a67dd70](https://github.com/yannicschuller/flowplan/commit/a67dd70cbdd942d04dc84fc0fe229ff503c2a1da))
- Formulas: a "Date" format, and calendars placed by it (#1385) ([66c228e](https://github.com/yannicschuller/flowplan/commit/66c228e63fc04230c43f50c8ca0ad252b9ba1d6e))
- Install hint: room between the sidebar's divider and the card (#1374) ([d249554](https://github.com/yannicschuller/flowplan/commit/d24955429ae6f3327236a1e463e1bedfd44ed3fc))
- Regenerate generated files (npm run regen) (#1382) ([fb302da](https://github.com/yannicschuller/flowplan/commit/fb302da37485962dcbddc7661cdc3b46309c7c51))
- Language check: es, fr, hi, pl, pt, ru, zh, zh-Hant – mail client, onboarding, feature catalogue ([7df937a](https://github.com/yannicschuller/flowplan/commit/7df937ae7a2452dc7958cb835c21348ad7c0fbc6))
- Visual baselines from ubuntu-latest ([70bce42](https://github.com/yannicschuller/flowplan/commit/70bce42ee88ef9f537b81a59f984bcce9961df4b))
- Docs: two more redundant sentences off the settings page (word limit) ([c876467](https://github.com/yannicschuller/flowplan/commit/c87646717c8b9694c1bbfdcbe0b6cfdacf804809))
- Docs: settings page under the word limit again (phone section shorter) ([310cb6a](https://github.com/yannicschuller/flowplan/commit/310cb6aee4c2aa95a3859ef218e26f042f562fde))
- Workspace menu spec: compare the split row once the phone's sheet has settled ([d13f0fd](https://github.com/yannicschuller/flowplan/commit/d13f0fd52c8becfd77dc58dc44869b7c5da8ebcb))
- Workspace menu spec: compare the split row once the phone's sheet has settled ([c7a4d63](https://github.com/yannicschuller/flowplan/commit/c7a4d63c0dfba1d8ea5a38a60c37cf722753f60c))
- Sidebar list on touch screens: scroll padding as with the filter field (#1374) ([052d046](https://github.com/yannicschuller/flowplan/commit/052d046b76d8901a58187dba7982206df7d899d0))
- Leerzeichen in Release-Note zum Zeitzonen-Fix entfernen ([d62f16f](https://github.com/yannicschuller/flowplan/commit/d62f16f502f84da3e829b84bb1fa13312fabf8cc))
- Leerzeichen in Release-Note zum Zeitzonen-Fix ergänzen ([01e8609](https://github.com/yannicschuller/flowplan/commit/01e8609f43d79a775f63f70c85b77c7e0f10b23c))
- ci: trigger checks ([d734245](https://github.com/yannicschuller/flowplan/commit/d7342452acfdf4b4ca72725d12c4c6eafc2db223))
- ci: trigger checks ([05db800](https://github.com/yannicschuller/flowplan/commit/05db800292628c1454fce5ff354abda1b35cca49))
- Docs: settings page back under the word limit (install card, previews shorter) ([ce8e705](https://github.com/yannicschuller/flowplan/commit/ce8e705bd158eb91490dc80a8702106f2b896fd7))
- Docs: settings page back under the word limit (install card, previews shorter) ([e70846b](https://github.com/yannicschuller/flowplan/commit/e70846b2ef91a2dc1aa93199f07fe3169c165ad2))
- Sidebar tabs: touch areas end where the list starts (#1374) ([f1aa986](https://github.com/yannicschuller/flowplan/commit/f1aa9863ad388ae88d2124a1ed5b14d72d5329c7))
- Quick capture into a task database: save times as instants in the person's zone (#1379) ([450fed6](https://github.com/yannicschuller/flowplan/commit/450fed608d9c432e2759a0b6bfef7052f9fde01b))
- Gallery: open the introduction scenes on the Editor tab (#1374) ([0982d03](https://github.com/yannicschuller/flowplan/commit/0982d03aeeb900d86d746c3e7927b4ac1180ffc4))
- Fix the #1374 browser failures: scroll padding, touch area, specs ([736c0e2](https://github.com/yannicschuller/flowplan/commit/736c0e21c7463af5b8c121c88f318495aa6fc403))
- Install hint: text wraps inside the card; corner scenes choose their tile without saving it ([4dd4d3c](https://github.com/yannicschuller/flowplan/commit/4dd4d3cf8a5b88f84824642029f52749ceac9ec7))
- Browser spec: env() falls back to no room in a browser ([33a2b3c](https://github.com/yannicschuller/flowplan/commit/33a2b3c3613c98bac033ac219ac5a579d61508d9))
- Onboarding spec: read the step's own heading, not every h2 in the dialog ([9f04849](https://github.com/yannicschuller/flowplan/commit/9f048490df821ce4b071b3ffebfe5fa192417616))
- Browser spec: a visible top bar button ([5694b32](https://github.com/yannicschuller/flowplan/commit/5694b3230f87965fe0abcb7378fa4504bde23d6b))
- Settings, AI switch, fluff texts and document list (#1374) ([9e68957](https://github.com/yannicschuller/flowplan/commit/9e6895779d69c424b399e86b971a40bf1a9d3c5c))
- Mail client: accent focus ring in the list, 767.98px phone breakpoint, mail AI route listed outside the token API ([17d5ea5](https://github.com/yannicschuller/flowplan/commit/17d5ea5f9285c5e6bc3d13dc52915569d0fd554b))
- Desktop app on Windows and Linux: the top bar is the title bar (#1374) ([ed18b89](https://github.com/yannicschuller/flowplan/commit/ed18b89936f24e85fd7a6cabba658e90630fd419))
- Workspace menu, install hint and corner style (#1374) ([abfa80e](https://github.com/yannicschuller/flowplan/commit/abfa80e822db873bf75f108b874f3661f498e4cb))
- Mail client: password forms post to no-script, folder submenu through MenuSubContent ([b487d1b](https://github.com/yannicschuller/flowplan/commit/b487d1b8f920319b8143ef4278cc2b2df9351e3a))
- Rework the introduction: AI choice, per-question progress, skip confirmation (#1374) ([62f22be](https://github.com/yannicschuller/flowplan/commit/62f22be57a5f6ae3a8992d65632f6fbb9adc55ae))
- Mail client: Gmail with an app password only; CodeQL fixes; gallery scoping ([b629073](https://github.com/yannicschuller/flowplan/commit/b6290733ce18b9d1159b2f6641005036360648b5))
- Regenerate generated files (npm run regen) (#1365) ([6973050](https://github.com/yannicschuller/flowplan/commit/6973050d40112209ee02c03200c24805eb58a327))
- Mail client: spec leaves the switch off; tone choice stays compact ([cd55f98](https://github.com/yannicschuller/flowplan/commit/cd55f982bfbfe2f5c6d24c95cb1c197a80cdf6cf))
- Restore tests: the refusal now says "nicht selbst erstellt" ([4a6f87d](https://github.com/yannicschuller/flowplan/commit/4a6f87d167dfecd88aec8c00ad17c15f203017dc))
- Docs: using the mail client ([04a1e4c](https://github.com/yannicschuller/flowplan/commit/04a1e4c27c0b3d7f88263ecd63ff60e67614b3a0))
- Mail client: browser spec and gallery scenes with a fake mail server ([be20d5c](https://github.com/yannicschuller/flowplan/commit/be20d5c8183a3424f07f74cea462c588d73f76b9))
- Mail client: the interface (tab, inbox, reader, editor, setup) ([39dd670](https://github.com/yannicschuller/flowplan/commit/39dd670e44eb61127d9dc231e206a7117fc2c0a5))
- Mail engine: a command never waits behind a starting IDLE ([90ab7b8](https://github.com/yannicschuller/flowplan/commit/90ab7b82c2318ba2fefc55fc4e2050182a955a9c))
- Use "erstellen" instead of "anlegen" in the remaining German texts ([c76ed7e](https://github.com/yannicschuller/flowplan/commit/c76ed7e7417549ee74aefa6a5ba3f07d535f9a8a))
- sidebar-tabs-arrange spec: the saved order keeps the Mail tab's place ([969ab2b](https://github.com/yannicschuller/flowplan/commit/969ab2b7238210fd32c2a08cb3781a41cda955e5))
- Mail client: AI route for summaries, tasks and drafts ([dac9449](https://github.com/yannicschuller/flowplan/commit/dac9449fbba469d3919ebc06ba2ce4e30a475aea))
- Mail client: interface logic in lib/mail-app ([1aaebf4](https://github.com/yannicschuller/flowplan/commit/1aaebf4393a23020d9edc2975a58b96f386e0ee7))
- Mail engine: STATUS, ISPDB in connect-src, test-only fake mail hooks ([f3b0dc2](https://github.com/yannicschuller/flowplan/commit/f3b0dc2ccd3e37e78e89b03229066ffd247ec2a7))
- Mail engine: plain text from HTML with a small scanner instead of regexes (CodeQL) ([e470791](https://github.com/yannicschuller/flowplan/commit/e470791519d5dcdc1660b09fac930dad1e21aadc))
- settings-tabs spec: Name & Version has the Mail tab now ([5b06e99](https://github.com/yannicschuller/flowplan/commit/5b06e99fb3bbf4c8c5bdd007e1fd67944c53050a))
- Mail engine: strip tags and comments until nothing changes (CodeQL) ([a79dfe4](https://github.com/yannicschuller/flowplan/commit/a79dfe4de8ad788e50ff284b50d0af05b9778281))
- Add the browser mail engine (lib/mail): TLS, IMAP, SMTP, MIME, cache ([b611b92](https://github.com/yannicschuller/flowplan/commit/b611b92200fe20dffe38d563b083b54f8b00c7fd))
- Add the mail client's server side: switch, relay and encrypted vault ([b32d846](https://github.com/yannicschuller/flowplan/commit/b32d846c980ef53b896daf8191d35c24abf2784f))
- Specs: follow the "erstellen" texts of the changed UI (#1354) ([18c7857](https://github.com/yannicschuller/flowplan/commit/18c78573a1bdd939e749e545303e3a35473e40c6))
- Phones: the date sheet keeps room for the hide-keyboard button (#1354) ([55d3164](https://github.com/yannicschuller/flowplan/commit/55d3164e3e49b209e20e88c4581f3f423aff0359))
- Words: "Checkbox"/"URL" as property types, "erstellen" for create, delete vs remove (#1354) ([b1f5ea3](https://github.com/yannicschuller/flowplan/commit/b1f5ea33e679bd8526a69cae869b19a93abcf5f2))
- Polish: one look for control states, one motion scale, one shortcut format and the same words (#1354) ([86cfd8c](https://github.com/yannicschuller/flowplan/commit/86cfd8cd9baa7bed5dcb192c1d9003dc8c13d398))
- UI consistency: one empty state with a next step, errors that say what to do (#1354) ([4459930](https://github.com/yannicschuller/flowplan/commit/4459930bcef893a00d2add10f0e4069e3812cf3b))
- Phones: editing documents and databases feels native (#1354) ([85875ad](https://github.com/yannicschuller/flowplan/commit/85875ad98c834fbb74377e8a12f2ee0656cc89bf))
- form-protection test: a too-quick answer stays too quick on a slow runner ([7ff781f](https://github.com/yannicschuller/flowplan/commit/7ff781fe67dd7414ae02904aac14ab40be5b17c9))
- Menus and dialogs: one look everywhere, plus three known misfits (#1354) ([33871de](https://github.com/yannicschuller/flowplan/commit/33871de5612d101bf75299dc774b1b1abf206a71))
- Visual baselines from ubuntu-latest ([1f38a32](https://github.com/yannicschuller/flowplan/commit/1f38a32cdf8f8b4893d3fb600fa1475cbba14ac7))
- hit-areas spec: measure the inbox as the demo account has it ([4e7696d](https://github.com/yannicschuller/flowplan/commit/4e7696defeb9c98eac418860e9221a5c042cd852))
- hit-areas spec: close the new-page dialog, seed the inbox like the inbox spec ([23eb71b](https://github.com/yannicschuller/flowplan/commit/23eb71b6c4228c7abf9352817bba949876cf3c8d))
- Settings: one look for empty lists, subheadings, card buttons and danger tones ([a14a296](https://github.com/yannicschuller/flowplan/commit/a14a29676b742f87cc5ca51e2f3a4eead0ddce08))
- Whiteboard tools: the small button corner like every other button (#1354) ([79b2311](https://github.com/yannicschuller/flowplan/commit/79b2311e3912267637ba4dea71467b6fa62c2205))
- Phones: a dropdown's sheet lists its rows from the left like a context menu's (#1354) ([73502d2](https://github.com/yannicschuller/flowplan/commit/73502d2ca5658b6fa592ec26ca6447332370c266))
- Toolbars: one size, divider and corner per toolbar element (#1354) ([ee3dbf4](https://github.com/yannicschuller/flowplan/commit/ee3dbf416605c5853286f6bed4df4729461afb04))
- hit-areas spec: seed the inbox's notifications now, with their own text ([343f28a](https://github.com/yannicschuller/flowplan/commit/343f28aa60f67f2ddfad781976348953a802866d))
- Phones: fetch the phone chunks at a touch only while online (#1354) ([a0b941f](https://github.com/yannicschuller/flowplan/commit/a0b941f329e11befeb718edd161423688819b781))
- Calm offline icon, inbox touch targets, call ring clear of system bars (#1354) ([80d7027](https://github.com/yannicschuller/flowplan/commit/80d702772504ab865e093e8d6702989d75674ede))
- iPad: hover-only tools stay reachable on touch screens (#1354) ([ceb434d](https://github.com/yannicschuller/flowplan/commit/ceb434ddc0b7291201d2a288e5742f29f250d781))
- Rich-text fields: the format bar stays on screen on phones (#1354) ([5a92369](https://github.com/yannicschuller/flowplan/commit/5a923698abce5596880f74dafa7331277a720f11))
- Phones: phone chunks at the first touch, reveal only a fitting form, swallow only the lift (#1354) ([aad2cff](https://github.com/yannicschuller/flowplan/commit/aad2cff865b27fbba7218b9f165e43c9417f88cf))
- Visual baselines from ubuntu-latest ([34dabd5](https://github.com/yannicschuller/flowplan/commit/34dabd550847ff269036aed88d45e03d4db3d2b2))
- Regenerate generated files (npm run regen) (#1360) ([9ec554a](https://github.com/yannicschuller/flowplan/commit/9ec554ae6bcaa3b3f30b134088c219bff65780cb))
- Load the trash, tag view and saved templates when first shown (#1354) ([97f7bee](https://github.com/yannicschuller/flowplan/commit/97f7bee2dc38b23324703d4a39d0ea6efd845562))
- Phones: sheets with rich-text fields keep their place over the keyboard (#1354) ([366d6e4](https://github.com/yannicschuller/flowplan/commit/366d6e47aaa5a858e309e7b54bbdd18ca0c9b3c8))
- Phones: fetch the phone-only chunks on load and fall back when offline (#1354) ([7f72a91](https://github.com/yannicschuller/flowplan/commit/7f72a9162a43129a0758c8fad295ef9211a52837))
- Phones: bring the reply's form back above the keyboard strip after each resize (#1354) ([5ffa6e2](https://github.com/yannicschuller/flowplan/commit/5ffa6e2a803790f12397e98fa29b72a951edcdbe))
- Phones: the keyboard strip scrolls only the sheet, not the page behind it (#1354) ([3aa956c](https://github.com/yannicschuller/flowplan/commit/3aa956c30f5f28be5fd4e24184479b233c037006))
- Phones: load the menu sheet's parts lazily, for the document budget (#1354) ([f5f2527](https://github.com/yannicschuller/flowplan/commit/f5f25279426388c0fc356ccd6fa938fd9c19ca6b))
- Phones: long-press menus stay open as sheets, one look for menu sheets, spec fixes (#1354) ([dd0735a](https://github.com/yannicschuller/flowplan/commit/dd0735a5449b2c0f09fdd3f117c6afa982e7d192))
- Fix the sidebar head's names, section header areas and space tools (#1354) ([cd22fcb](https://github.com/yannicschuller/flowplan/commit/cd22fcb0b379aca03d5479293fc7530c72d832bb))
- Phones: keep the Modal and pull to refresh out of the shared bundles (#1354) ([1078f1c](https://github.com/yannicschuller/flowplan/commit/1078f1c0b8911438547e3f860014160a65962b00))
- Nextcloud embeds: no 401 for a share password; load the card lazily ([ae2a186](https://github.com/yannicschuller/flowplan/commit/ae2a1864b9c5192c10298b63eb19192cdbb7788b))
- Phones: one sheet for dialogs and menus, keyboard-safe sheets, pull to refresh, page slide, haptics (#1354) ([de5c888](https://github.com/yannicschuller/flowplan/commit/de5c88879422cc5f0c48397c9b2b74ed24688b66))
- Rebuild the sidebar on the shared building blocks (#1354) ([dd33437](https://github.com/yannicschuller/flowplan/commit/dd334377c0276da73f6e433b128563c02c7fa311))
- Nextcloud card styles: use the scale tokens ([561d280](https://github.com/yannicschuller/flowplan/commit/561d2800e9055d9ceb8562af10f02f5d36580a7e))
- Loading placeholders: no page placeholder in the server's guesses; specs wait for the app ([ec36901](https://github.com/yannicschuller/flowplan/commit/ec36901b581aa1ef65ed0a5985ac6bb4e820dc67))
- Loading placeholders: classes of their own, one route placeholder (#1354) ([ca04650](https://github.com/yannicschuller/flowplan/commit/ca0465003f90125b94a4d4d7d14d82421d1cb5af))
- UI kit on the scale tokens: no fallbacks, no own defaults ([b06f962](https://github.com/yannicschuller/flowplan/commit/b06f962a070410e6ecba6071e7a1a921fdc0cdb5))
- Visual baselines from ubuntu-latest ([c06959e](https://github.com/yannicschuller/flowplan/commit/c06959e5e5a16ce90fdea55c94c7a0c58ab325f3))
- Settings-level test: the loading placeholder is no settings card ([a3c92af](https://github.com/yannicschuller/flowplan/commit/a3c92afdad7d6647de0b707f777b0c61d2a5e471))
- Bump @mlightcad/libredwg-web from 0.8.4 to 0.9.12 ([cec327e](https://github.com/yannicschuller/flowplan/commit/cec327e6b5bf0aeb63cb00757698ce99ec60c229))
- Route-pending head script as one fixed string ([0a53ae0](https://github.com/yannicschuller/flowplan/commit/0a53ae0f0d153e92f53f28808988d375a540c038))
- Specs: settings hint is 12px on desktop with the scale ([2a1a315](https://github.com/yannicschuller/flowplan/commit/2a1a3152b103466cc3ba99e7a7af98267344a53e))
- Specs: the half-pixel sizes are whole steps now (12.5px -> 12px) ([ce36343](https://github.com/yannicschuller/flowplan/commit/ce363439cce2ffe40d9922ec21114fc779284545))
- Loading placeholders in the shape and place of the page that comes (#1354) ([8811ae6](https://github.com/yannicschuller/flowplan/commit/8811ae663eb2ecc3e98383819f5de5c001cae7a8))
- Bump @types/react from 19.3.3 to 19.3.4 ([b690498](https://github.com/yannicschuller/flowplan/commit/b690498ed560705b35257efe7859bf0b12117dc2))
- CSS scale tokens and a guard against new raw values (#1354) ([e1657f7](https://github.com/yannicschuller/flowplan/commit/e1657f7df0d2394497ae9bb6ad24bdd065091abb))
- Add the shared UI building blocks (#1354, step 2) ([091089c](https://github.com/yannicschuller/flowplan/commit/091089cc70e681da603a0a3dfa2ca70c8aa920fc))
- Specs that depend on the demo account's state: move dialog and held rows ([4d66a6e](https://github.com/yannicschuller/flowplan/commit/4d66a6e7199c3ef4dbd9db767f10223307294ca4))
- Specs around midnight: users' "Heute aktiv" and the inbox's day groups ([8a52d71](https://github.com/yannicschuller/flowplan/commit/8a52d71f271bb4e978931fd3fa49837da0c67fbc))
- Timeline spec: T checked where it has to scroll, not by the fixtures' date ([105c495](https://github.com/yannicschuller/flowplan/commit/105c49587573f33b6240963012247ba75e5791d2))
- Regenerate generated files (npm run regen) (#1351) ([af9594e](https://github.com/yannicschuller/flowplan/commit/af9594e5f6cdc888a56c714f0ad1c71772e0668d))
- Database toolbar on phones: no dividers where the chips wrap ([a1f5438](https://github.com/yannicschuller/flowplan/commit/a1f543809d3ceffe723a6f8085800dc27cb9d058))
- Table style "Minimal" per view; fold all groups from the tab row (#1347) ([e81faf6](https://github.com/yannicschuller/flowplan/commit/e81faf64aba7cc52f71f501c70ee9ca082d6048f))
- Grouped tables on phones: keep the group's name beside its checkbox ([3cf5d98](https://github.com/yannicschuller/flowplan/commit/3cf5d98ce1a311ff742398f8d96067d4c090eb04))
- Reading mode keeps records editable; personal filters on views (#1347) ([b2271ef](https://github.com/yannicschuller/flowplan/commit/b2271ef27536963a09260eb04829195164f2cac3))
- Calculations spec: only Aufwand calculates for the single-total check ([7c0f158](https://github.com/yannicschuller/flowplan/commit/7c0f158d2968736e476c4b89f2310bec63d3c846))
- Quieter database views, phase 1 (#1347) ([a294f33](https://github.com/yannicschuller/flowplan/commit/a294f332312e4f8a93a917f29b32ed5669695db5))
- Regenerate generated files (npm run regen) (#1346) ([03e9cda](https://github.com/yannicschuller/flowplan/commit/03e9cdad7888cf911e86022c4ee9f8d076068174))
- Query block: a one-line Heading field that keeps spaces (#1344) ([742804b](https://github.com/yannicschuller/flowplan/commit/742804b10609c9045fe8afceb90ab7ebf75019ea))
- Fix workflow record nodes writing two-way relations (#1342) ([acbde55](https://github.com/yannicschuller/flowplan/commit/acbde55f6219bacea8eb48e7dc167a1d81e6183a))
- Gallery: select the whole sentence in text-comment-reply-phone ([22b1493](https://github.com/yannicschuller/flowplan/commit/22b1493e3ee31691dd5f8f90a5abbd69bdb890e2))
- Bump nodemailer from 10.6.4 to 10.6.7 ([fe94972](https://github.com/yannicschuller/flowplan/commit/fe949726a70af1b8b94bae1b9f3d3497705188c0))
- Bump livekit-server-sdk from 2.20.1 to 2.20.2 ([2104bcd](https://github.com/yannicschuller/flowplan/commit/2104bcdaa32a0bf180ef6ad03b031d76d0218ff1))
- Docs: FLOWPLAN_BUILD_CACHE among the image's build arguments ([19b7648](https://github.com/yannicschuller/flowplan/commit/19b764810ea72ba45874b8fcb26c41dbc1671d22))
- Regenerate generated files (npm run regen) ([fc54a73](https://github.com/yannicschuller/flowplan/commit/fc54a73ad44ace5dff47c9ba6779897aa9f0ab6c))
- Image builds without the Turbopack build cache ([90a0cc3](https://github.com/yannicschuller/flowplan/commit/90a0cc33fe4b934a6f55d91f09013bcca2efb3b4))
- Escape in the compact reply field closes it (#1332) ([c231be4](https://github.com/yannicschuller/flowplan/commit/c231be47247bc521d3aa42f02eeeab464b6f72a0))
- Compact replies in margin cards and the passage popover (#1332) ([7905ff0](https://github.com/yannicschuller/flowplan/commit/7905ff01adc2631962f3aab2827d7fae340446b1))
- Comments spec: the colleague also reads text comments below the document ([941e030](https://github.com/yannicschuller/flowplan/commit/941e030a83faa7fc1ed3bd890c3f91cfb0737a02))
- No "Text comments" below the document while the margin shows them (#1332) ([a4c1e87](https://github.com/yannicschuller/flowplan/commit/a4c1e87e4a7fbb08d63eb6034dd8865126297a24))
- Compact page comments above the text (#1332) ([ed3f00d](https://github.com/yannicschuller/flowplan/commit/ed3f00debbbf1753634767d59cab62622ebb7bba))
- Browser specs: measure the markup canvas after the dialog scaled in; select before Bold (#1249) ([bf33b72](https://github.com/yannicschuller/flowplan/commit/bf33b72d45351b9e0b84cc1ffc3cb54ea5bfc428))
- Regenerate generated files (npm run regen) (#1331) ([d43b90a](https://github.com/yannicschuller/flowplan/commit/d43b90af5f334ad800cd1bb773b883b5c60154c7))
- Merge main into ci/pr-flow-1329; browser-spec builds without the build cache ([3f2f6f3](https://github.com/yannicschuller/flowplan/commit/3f2f6f3d4662a8240dd9caa321971f69ff7f6898))
- Drop Turbopack's build cache from the CI builds ([edeeb96](https://github.com/yannicschuller/flowplan/commit/edeeb96eb41c151b315d7f4f2fe1a931c572ae50))
- browser-spec: run on the dispatched branch instead of an input ref ([8a5d238](https://github.com/yannicschuller/flowplan/commit/8a5d238285674a6e9ea25b90d1455420c3645579))
- browser-spec: read-only caches, owner only ([9a2bbac](https://github.com/yannicschuller/flowplan/commit/9a2bbacfb08dd7ff9cc4473d7ba3dba7839846da))
- CI: screenshots before auto-merge, browser specs behind main, cancelled is not failed, agent tools (#1329) ([b5f6e0a](https://github.com/yannicschuller/flowplan/commit/b5f6e0a8118ed91986e810b4cf9235c47c96aef4))
- Phone block handles: no handle over another, checkbox room, fewer box reads (#1315) ([282ddcf](https://github.com/yannicschuller/flowplan/commit/282ddcf77e89ae06f6a3678572e9ec7394251b32))
- Drawer render spec: find the editor's fiber on its nearest React element ([16421f3](https://github.com/yannicschuller/flowplan/commit/16421f3f4b1f221558e5bb02984dbbae07f74fb3))
- Phone drawer spec: the scrim fades in the drawer's 280 ms ([926ac03](https://github.com/yannicschuller/flowplan/commit/926ac0372ff0546eb08e66744d607d182b47c304))
- Results on phones: the text at full width, the source at the end of line two ([fc30f52](https://github.com/yannicschuller/flowplan/commit/fc30f5260735a5d949724784ff7a4ec84f6b6752))
- Results: a calmer card layout, one control height, a short phone sheet ([6e2949e](https://github.com/yannicschuller/flowplan/commit/6e2949ef777c0f29b78d854042aa9b3e251b587a))
- Files thumbnails: scope their styles, show them in the gallery scenes (#1311) ([650fc23](https://github.com/yannicschuller/flowplan/commit/650fc238fd90bd5de340b559d0a07efcce2a5d1c))
- Results: card headers and the remember box in one row ([52bea74](https://github.com/yannicschuller/flowplan/commit/52bea7410551700d00901ced4d4ee5728ca4ba46))
- Regenerate help docs and Postgres schema after combining ([913ca7b](https://github.com/yannicschuller/flowplan/commit/913ca7bc39c9f7cc6e4d495d996d96b0ff10f473))
- Regenerate generated files (npm run regen) (#1326) ([f8abc55](https://github.com/yannicschuller/flowplan/commit/f8abc55a3e004ddc5171dc0076bf6026a5db60f7))
- Flowlets: account merge and accent checks know the new tables and SDK ([96ddbe2](https://github.com/yannicschuller/flowplan/commit/96ddbe2bcd8486b89867f762568ad1200078b949))
- Account merge: move the results tables' person columns ([8a1c08c](https://github.com/yannicschuller/flowplan/commit/8a1c08c12ae85df00b20eb00c99200760b6d42a5))
- Flowlets: name the prototype keys in the state patch guard directly ([900913b](https://github.com/yannicschuller/flowplan/commit/900913bc6502151db4b7755d548792d0e2b0d674))
- Flowlets MVP: hosted custom blocks with bindings and grants (#1318) ([fb0b2cf](https://github.com/yannicschuller/flowplan/commit/fb0b2cff65722d19f64c921601cef49e356582ce))
- Results from transcripts and texts (#1317) ([e37b7ab](https://github.com/yannicschuller/flowplan/commit/e37b7ab8b54dd5ad7068536c67b606174349a5cb))
- Move blocks on a phone without the keyboard (#1315) ([fa7bae3](https://github.com/yannicschuller/flowplan/commit/fa7bae3ae7a4eb05853f85a98ef367ae754b680c))
- Live captions that keep up: own lane, pause cuts, own model (#1316) ([997aeea](https://github.com/yannicschuller/flowplan/commit/997aeeaa3efa4ce1622875e3c4e4165d0c0b57dd))
- Regenerate generated files (npm run regen) (#1313) ([6538d11](https://github.com/yannicschuller/flowplan/commit/6538d11637535c972606c4a87017958938855818))
- Let the phone navigation drawer move with the tap (#1314) ([4d575cb](https://github.com/yannicschuller/flowplan/commit/4d575cbc8df22120bcdf7f2eb42f84986f3446a5))
- Image: build Litestream with Go 1.27.5, x/net 0.64.0 and compress 1.20.2 ([a3ab0e8](https://github.com/yannicschuller/flowplan/commit/a3ab0e833b62a97fcd8ea858af2975e0b622a4e4))
- Show image thumbnails in Files cells with "Wrap cells" (#1311) ([6972612](https://github.com/yannicschuller/flowplan/commit/69726129dbf066efdaaa6974d919c0904f59bd91))
- Regenerate generated files (npm run regen) (#1310) ([8107dcb](https://github.com/yannicschuller/flowplan/commit/8107dcbff38967c4e8a800ebbb9c5724028f0e85))
- Mind maps: right-click menu, two people in the spec, gallery scenes ([fe60868](https://github.com/yannicschuller/flowplan/commit/fe60868c83f457eda4573cceb06252f13dbd497c))
- Mind maps: the workflow page no longer loads the map's code ([722b4c2](https://github.com/yannicschuller/flowplan/commit/722b4c22d463d8caf471c3e9d6bcc5186d1d3025))
- Footer scroll spec: name the measured geometry in its failure messages ([c77d987](https://github.com/yannicschuller/flowplan/commit/c77d98743d5e1a52e5101f7aa69e97716293a43d))
- Timeline specs: place the records from the month's start, not from today ([c534a3a](https://github.com/yannicschuller/flowplan/commit/c534a3a1391d2c324594d83edc075524d61c1206))
- Mind maps: browser spec ([97667b0](https://github.com/yannicschuller/flowplan/commit/97667b056b71cccc500ebe175eaa7b087fe81c4c))
- Gallery: mind map scenes ([9fa0dcf](https://github.com/yannicschuller/flowplan/commit/9fa0dcfb324d387b9dba9717c75bd40716937b4e))
- Mind maps: tests for two people on one map and undo after deleting a branch ([568e8e1](https://github.com/yannicschuller/flowplan/commit/568e8e16aac10eed060cf998d56eef44a43eb3f0))
- Mind maps: deep copies stay linear ([37ecf39](https://github.com/yannicschuller/flowplan/commit/37ecf390a049ff8c71bbeb61ddde66f6f680cd9f))
- Gallery: a mind map scene ([ece4564](https://github.com/yannicschuller/flowplan/commit/ece456460614aecf7874c4dfab5dec231bb88076))
- Mind maps: cheaper renders, Space pans on leaves, undo takes the deletion back ([c0093f4](https://github.com/yannicschuller/flowplan/commit/c0093f4a58c4d244de7e9482edbe3ca15de94cc5))
- Mind maps: deep maps as text, templates keep the tree ([d2fd4f5](https://github.com/yannicschuller/flowplan/commit/d2fd4f59197404fe1ea0de50a3e2e46ec8fc66c1))
- Mind maps: only shapes are topics, unused fields removed ([5af7969](https://github.com/yannicschuller/flowplan/commit/5af796966085ce59908700ef46336a9c91b9a2df))
- Mind maps: Space folds on release and still pans the board ([7b41e29](https://github.com/yannicschuller/flowplan/commit/7b41e2941be0435386233e79492ac396aa715f3c))
- Mind maps: the delete toast's Undo undoes exactly the deletion ([e7882df](https://github.com/yannicschuller/flowplan/commit/e7882df22a5c9a6cb8cd32b636f8884755c967b0))
- Mind maps: cheaper renders on large boards ([d25dd6e](https://github.com/yannicschuller/flowplan/commit/d25dd6ed653544891ee0e29b8fe2c14346387d3f))
- Mind maps: drop the unused mindNote and mindTheme fields ([739e7fa](https://github.com/yannicschuller/flowplan/commit/739e7fa4fea62136242f0fdb8fe1fefa3adb9c1d))
- Mind maps: templates keep their tree; only shapes are topics ([76d27aa](https://github.com/yannicschuller/flowplan/commit/76d27aa095ee6d72940fc3da440e4d961c2d8d52))
- Mind maps: bound the text of deep maps (summary, copy as text) ([f004473](https://github.com/yannicschuller/flowplan/commit/f004473333798114ef35c7caebd560d3d7ec66ff))
- Regenerate generated files (npm run regen) (#1307) ([5b01238](https://github.com/yannicschuller/flowplan/commit/5b0123874e12ce897313d35044d39fa8df422ed4))
- Gallery: the zebra and "select all" scene covers the table view ([30d8694](https://github.com/yannicschuller/flowplan/commit/30d86945a6e6ae0e7353a76b53ae2dc3c4df1663))
- Regenerate generated files (npm run regen) (#1305) ([f4006c8](https://github.com/yannicschuller/flowplan/commit/f4006c8b9fcd698c1c2ee1956f7d054e9d880ac1))
- MCP: duplicate_page and duplicate_space (#1304) ([2c8b03a](https://github.com/yannicschuller/flowplan/commit/2c8b03a700aa456d2e684c6d1d8d490026cb533d))
- Regenerate generated files (npm run regen) (#1302) ([f2799b2](https://github.com/yannicschuller/flowplan/commit/f2799b2d049bda7370541ef56fc12e923cca4152))
- Mind maps: texts in French, Hindi, Polish, Portuguese, Russian and Chinese ([04a6e3c](https://github.com/yannicschuller/flowplan/commit/04a6e3cca238ba9ddc62d4447691e59dd8166b1e))
- Mind maps: release note within 300 characters ([66b8b73](https://github.com/yannicschuller/flowplan/commit/66b8b731e3362495595f2c32b1c18d67b28fc137))
- Mind maps: stay inside the whiteboard, spec in English ([7f85901](https://github.com/yannicschuller/flowplan/commit/7f859010d5262914dc5a0a09522554a7aa2fbcdf))
- Mind maps: framing, phone bar sideways, help column, cheaper renders ([049d0c6](https://github.com/yannicschuller/flowplan/commit/049d0c6a9704cfab328fe002f6cfadd26a59a590))
- Whiteboard: mind maps (phase 1) ([b7fcc2a](https://github.com/yannicschuller/flowplan/commit/b7fcc2ae0d5da66533d0276b605f5488db153a32))
- Comments above the text: open or closed by the current count ([243df38](https://github.com/yannicschuller/flowplan/commit/243df382df158fbf69734c015709d04658f82e7c))
- Test: the clock migration is 211 or later ([2fa893f](https://github.com/yannicschuller/flowplan/commit/2fa893f7ddc0b8e4d0727aa4d57f25862f93152d))
- Spec: put the page layout choices back after each test, fill the comment field ([5bf0ea9](https://github.com/yannicschuller/flowplan/commit/5bf0ea908a38e6744c892fdc5731df969b2b9dc9))
- Spec: reload the page's own address before opening the thread again ([3983ce0](https://github.com/yannicschuller/flowplan/commit/3983ce0e2a0b45d67e02fd9dfd09747a1abe8e43))
- Zebra rows: the stripe colour after the page fonts in globals.css ([7e68154](https://github.com/yannicschuller/flowplan/commit/7e68154dee6cba7f2bd51a6d08e6d3f82ca1a6fc))
- Tables: "Zeilen abwechselnd hinterlegen" – zebra rows per view ([4879d38](https://github.com/yannicschuller/flowplan/commit/4879d38f4a78d07e39dd94cebce6eb6c288dd26b))
- Tables with pages: "select all" takes the page, the bar offers the rest ([265a74f](https://github.com/yannicschuller/flowplan/commit/265a74f9fc4ae6286ac226a914178b4ced18c9d2))
- Tables: keep the footer in view after the table grew (load while scrolling) ([7b7b6ea](https://github.com/yannicschuller/flowplan/commit/7b7b6ea9fb0d881a16789e65b172cc310ac41795))
- Spec: the page reminder's "tomorrow" option in the reader's clock ([6b2fe45](https://github.com/yannicschuller/flowplan/commit/6b2fe45c64fd496021333f371052eae7eb61dbaa))
- Currencies in a module of their own: the sign-in page stays in budget ([c658034](https://github.com/yannicschuller/flowplan/commit/c658034ebca0fe3c7ff5e26fa2d72ef4948ef2e3))
- Regenerate generated files (npm run regen) (#1299) ([1ce6467](https://github.com/yannicschuller/flowplan/commit/1ce6467855c1f4f45a2398ff71d1ae01bd9849e7))
- Gallery: short calendar entries on the gallery's fixed day, scrolled into view ([57e0e83](https://github.com/yannicschuller/flowplan/commit/57e0e83f38bc138fcc867f195e89250f7587285e))
- Due date of ranges at their end; widget "today" with overdue (#1295, #1296) ([b0b649b](https://github.com/yannicschuller/flowplan/commit/b0b649b9d50fef6e0a26358657b1283faf8be9d3))
- Editor: name text and background colours in the interface language (#1294) ([fcd8c5b](https://github.com/yannicschuller/flowplan/commit/fcd8c5bfdf481e2b34e36b19c4a86df031f0be0e))
- Calendar: keep the title of short timed entries readable (#1293) ([6d2261d](https://github.com/yannicschuller/flowplan/commit/6d2261d4a21dd8f166d2e712db1654c82a643a2b))
- Regenerate generated files (npm run regen) (#1292) ([6dfc571](https://github.com/yannicschuller/flowplan/commit/6dfc571397ed816383955b4545b6d69ca976dfef))
- i18n: "Flag" sticker gets its own key, Spanish card flag is "Marcar" ([6d76080](https://github.com/yannicschuller/flowplan/commit/6d76080534483d022f2d4b7bcaad7f2eae30a070))
- Gallery: SLA scenes show the SLA column and open the settings ([66475c3](https://github.com/yannicschuller/flowplan/commit/66475c39c7fc52ffcb1ae0579cb1345402f4fd5a))
- tests: rack export stub translator drops the "||" context like the real one ([9edae5e](https://github.com/yannicschuller/flowplan/commit/9edae5e85de5a10f9fdd369fdf8ca786a51f9896))
- Gallery: SLA scenes replace the new database's status field ([8097aee](https://github.com/yannicschuller/flowplan/commit/8097aeea5e9d70cab43f8ed235995056ca5db7e0))
- i18n script and release-notes test: work on Windows ([2054ab4](https://github.com/yannicschuller/flowplan/commit/2054ab42a5caef2f7d6115ab5f84e415cf236d02))
- Regenerate generated files (npm run regen) (#1290) ([48ad60a](https://github.com/yannicschuller/flowplan/commit/48ad60a7084bf28a4c6bb989fc9bcbb5001aebb6))
- API: notes nested in a ticket import, internal and system flags (#1285) ([0c354e3](https://github.com/yannicschuller/flowplan/commit/0c354e3f13771aba1b6fc6464fef4f7a7ea5703a))
- i18n: contexts for 51 short words with two meanings, Spanish fixed ([d297056](https://github.com/yannicschuller/flowplan/commit/d297056e8e0abe29867c6131df538388e2af8bac))
- Regenerate generated files (npm run regen) (#1286) ([a7ccf00](https://github.com/yannicschuller/flowplan/commit/a7ccf003f48b611368c36e8279fd9175cad6b4f9))
- Page layout options: sub-page list, page comments above the text, text comments button only when needed (#1282, #1283, #1284) ([5c9c2d4](https://github.com/yannicschuller/flowplan/commit/5c9c2d45ddaa12616375ac834dd9a0261db71f7b))
- Times follow the person's 12/24-hour setting everywhere (#1276) ([b0d8a7e](https://github.com/yannicschuller/flowplan/commit/b0d8a7e8b37be44730223bca123b2b167d66dc8a))
- Nextcloud card: the share password form posts (no-script action) ([1d38b2b](https://github.com/yannicschuller/flowplan/commit/1d38b2b2b1b0252ced7a6d140f45373d2717f6d6))
- AI dashboards: strip tags without a regex (CodeQL) ([68e1ee1](https://github.com/yannicschuller/flowplan/commit/68e1ee1cf08626c2648dd0aebe8b0ad368413290))
- Regenerate generated files (npm run regen) (#1280) ([c1365bb](https://github.com/yannicschuller/flowplan/commit/c1365bbe0c911b9c8fd7fe8305e884d6417ca94e))
- AI dashboards: text tiles keep no angle brackets (CodeQL) ([5b5d903](https://github.com/yannicschuller/flowplan/commit/5b5d903992b0e4a517b74e8bb33b5d3190e3f317))
- Dashboards: create with AI (#1277) ([41615aa](https://github.com/yannicschuller/flowplan/commit/41615aad775dfd4b5ff7b5588a44fc231bae534f))
- SLA dialog: the time zone select names itself ([be55564](https://github.com/yannicschuller/flowplan/commit/be55564304e1fa43b138420fddba62cf84994b1c))
- Gallery: rich text form scenes reuse the new database's form view (#1269) ([dbef479](https://github.com/yannicschuller/flowplan/commit/dbef479366d4a57d86c62f36e2000dcffac5e539))
- Nextcloud embeds: share links loaded through Flowplan (#1274) ([b2eee39](https://github.com/yannicschuller/flowplan/commit/b2eee395ee9561287a437a413e58254d4cb1a6ac))
- Test: schema 208 via db.columns(), not PRAGMA (PostgreSQL) ([46d505b](https://github.com/yannicschuller/flowplan/commit/46d505be39e825c1ff1e9434597ccf54ba77cef4))
- SLA tracking for tickets (#1264) ([c61d19b](https://github.com/yannicschuller/flowplan/commit/c61d19b47e1d4b04a0ab9363de6130167020afca))
- Forms: formatted answers read back as plain text everywhere (#1269) ([b4346a0](https://github.com/yannicschuller/flowplan/commit/b4346a0c1b5d5b8083c10632a69f7a93273a4478))
- Forms: long text with formatting and pictures; full-width long text (#1269) ([dd56213](https://github.com/yannicschuller/flowplan/commit/dd56213878ac64af365181e851f46d2ec3b75725))
- Import: e-mail addresses link relations in any letter case; gallery scene (#1268) ([11cb319](https://github.com/yannicschuller/flowplan/commit/11cb319a247a90875f15cdc1be0cda15369bfb56))
- Import: link relation columns by another property of the related database (#1268) ([f79a404](https://github.com/yannicschuller/flowplan/commit/f79a4046163b1cc734d19b3410cbc6a6fb296444))
- API: import tickets from other tools (#1263) ([f230b6f](https://github.com/yannicschuller/flowplan/commit/f230b6f1df11a13f7c306120a3a0e0cff8792075))
- Capture: relative times "in 30 min", "in 2 Stunden" (#1266) ([8e26233](https://github.com/yannicschuller/flowplan/commit/8e262332cc970c4adc6fb465801eddff5ca98d66))
- Gallery: admin-home scrolls the list of sections into view ([2f38fc2](https://github.com/yannicschuller/flowplan/commit/2f38fc241cb76e4919a8f1e48a9f68bf20c19e75))
- Gallery: the instance's start page as a whole page, for settings nav changes ([bac0688](https://github.com/yannicschuller/flowplan/commit/bac0688b20510b0f2ddf09ab79afc5b91753f493))
- Spec: the search line is on the instance's start page ([e9905e1](https://github.com/yannicschuller/flowplan/commit/e9905e1957d7c2f5a4cdec52ca67ddd66b308bc7))
- Settings on phones: search and fold-all on one line, full width when folded ([18d674b](https://github.com/yannicschuller/flowplan/commit/18d674bc6d8be7d5535e52244a3bf4b7cb6c887c))
- README: the features of 0.15.0 ([9e46089](https://github.com/yannicschuller/flowplan/commit/9e46089b2f24f6a2705d17b3cd4097ea107cc42e))

</details>

## v0.15.0 – 2026-12-17

### Security

- Exports leave out whiteboards of other workspaces that are behind a page protection, a journal PIN or encryption there.
- The customer portal shows only the answers to the questions a survey asked.
- “Generate PDF” in workflows uses a PDF template someone else changed after the activation only once the workflow is activated again.
- Adding a passkey and setting up the authenticator app are now confirmed like changing the e-mail address – with the password, a passkey or a code. A signed-in session alone is no longer enough.
- A passkey that is already registered can no longer be registered a second time, not even by another account.
- SCIM links an existing account only by a confirmed e-mail address, as invitations and LDAP do. The addresses of existing admins with e-mail and password count as confirmed.
- Share links and publications: files from a deleted files property with a read rule are no longer shown.
- Databases: members outside a property's read rule no longer see or find its values after the property is deleted; deleted properties take their values with them (Undo and the version history bring them back).

### New

- Domain profiles: when the instance is reachable under several addresses, each address gets its own name, logo, app icon, app name and sign-in page. Permissions and sign-in do not change ([#1127](https://github.com/yannicschuller/flowplan/issues/1127)).
- Logo and icon per workspace (Settings → Appearance): on shared links, publications, link previews and in the browser tab while it is open. “Made with Flowplan” stays in the footer of shared pages ([#1127](https://github.com/yannicschuller/flowplan/issues/1127)).
- Your own branding: under Administration → Name & version → Branding, upload a logo, an app icon (the server draws the favicon and the installed app's icons) and a sign-in picture, and set the app name and a sign-in accent colour ([#1127](https://github.com/yannicschuller/flowplan/issues/1127)).
- Rename files from the file block's menu, Files properties, the preview and Media. The extension stays; downloads, search, exports and file cards show the new name, links and permissions stay. Also through the API and MCP ([#1138](https://github.com/yannicschuller/flowplan/issues/1138)).
- New app widgets: Cockpit with the instance's whole state for administrators, Chat with the unread conversations, Next call with Join, On this day with journal days and pages of earlier years and Progress with today's tasks and their streak ([#1158](https://github.com/yannicschuller/flowplan/issues/1158)).
- Database import: a CSV or Excel file can update existing records by a key column (an order number, say) instead of only adding new ones – with a preview and without guessing: duplicate keys are named and skipped ([#1175](https://github.com/yannicschuller/flowplan/issues/1175)).
- The footer below tables is compact: the count and the calculations share one slim line under their columns, “Calculate” appears when you point at it ([#1174](https://github.com/yannicschuller/flowplan/issues/1174)).
- Tables: freeze columns. “Freeze column” in the column header menu keeps any number of columns at the left while the table scrolls sideways, the title column too if you like; their cells stay directly editable. On a phone the first one stays ([#1172](https://github.com/yannicschuller/flowplan/issues/1172)).
- Tables in pages: “Pages” under “Configure view” shows 20, 50, 100 or 200 records per page instead of loading while scrolling, with page navigation in the footer (“1–50 of 65,904”). Large databases load exactly the page ([#1173](https://github.com/yannicschuller/flowplan/issues/1173)).
- Quick search in databases: the view's search field looks in all columns or in one, filters as you type, Esc clears it and ⌘F or Ctrl+F jumps into it ([#1171](https://github.com/yannicschuller/flowplan/issues/1171)).
- In an open database record, arrows at the top (or ⌥ ↑/↓, K/J) step to the previous and next record of the view – with its sort, filters, groups and search, in the side peek, the dialog and the full page. Opened from somewhere else, “Back to …” leads back there ([#1200](https://github.com/yannicschuller/flowplan/issues/1200)).
- Download PDF: pages, records, selected records, a view's records and whole spaces as a real PDF file from the server – no print dialog, the same everywhere, with the print options and presets, title page, table of contents, page numbers, pictures and formulas ([#1203](https://github.com/yannicschuller/flowplan/issues/1203), [#1205](https://github.com/yannicschuller/flowplan/issues/1205)).
- PDF templates: your own Typst layouts for the workspace and per database – with logo, header and footer, loops and tables from properties, relations, formulas and rollups, resolved with your rights at export time, with a live preview ([#1203](https://github.com/yannicschuller/flowplan/issues/1203), [#1206](https://github.com/yannicschuller/flowplan/issues/1206)).
- PDFs without a click: the workflow step “Generate PDF” stores the PDF of a record, a page or a view in a Files property or a document; POST /api/pdf-files does it for scripts. PDF files now set Chinese text too ([#1203](https://github.com/yannicschuller/flowplan/issues/1203), [#1207](https://github.com/yannicschuller/flowplan/issues/1207)).
- Google Maps and My Maps can be embedded in pages and whiteboards: paste the address or the code from “Share → Embed a map”. Like Google Drive and Docs, they show a card first and load only after a click; administrators control them with “Allow Google embeds” ([#1220](https://github.com/yannicschuller/flowplan/issues/1220)).
- New under Settings → Sharing: everything you shared – web, links, people and groups, invitations, forms – from all workspaces, with search, filters and the share dialog's actions. With “Everyone's” administrators see every share of the instance ([#1232](https://github.com/yannicschuller/flowplan/issues/1232)).
- Incoming webhooks for chat channels, compatible with Slack: channel admins create an address under Channel settings → Webhooks that Alertmanager, Uptime Kuma, build and backup tools post to – with formatting and cards, without real mentions ([#1234](https://github.com/yannicschuller/flowplan/issues/1234)).
- Spanish as an interface language: a neutral Spanish for Spain and Latin America that every Spanish browser gets automatically ([#1244](https://github.com/yannicschuller/flowplan/issues/1244)).
- Hindi as an interface language: standard Hindi in Devanagari script with the polite form of address, which every Hindi browser gets automatically; meetings are summarised in Hindi too, and the server's PDF files set Hindi in Noto Sans Devanagari ([#1251](https://github.com/yannicschuller/flowplan/issues/1251)).

### Improved

- Cover image library: Openverse and Pixabay join Pexels. Without a Pexels key it uses Openverse – openly licensed works, no key needed, with title, creator and licence on the cover. Pixabay works with an API key; choose the provider under “Extensions & domains” ([#1128](https://github.com/yannicschuller/flowplan/issues/1128)).
- Inbox: meetings have a group of their own with a calendar icon; invitations, changes and reminders no longer sit under “Shares and approvals”.
- Meetings: the attendance list sits neatly in its card, with padding, compact time columns, the duration aligned right and a quiet note below.
- Meetings: when the call runs longer than planned, the meeting stays under “Meetings” and in the sidebar calendar with “Live” and “Join” while anyone is in it. When you are in a call on another device, the app shows “Join here” at the top ([#1126](https://github.com/yannicschuller/flowplan/issues/1126)).
- Sidebar → Calendar: tap a day of the month to see its events and meetings instead of today's; “Today” goes back.
- My tasks: clicking a record's people opens “Assign …” right at the row – in the list, on the board and in the Home widget; for the keyboard the button is called “Change assignee”. Only where you may change the assignee ([#1131](https://github.com/yannicschuller/flowplan/issues/1131)).
- My tasks: person chips no longer show a type icon in front of the avatars – avatars or initials say enough. All other chips keep their icon; the same on the board and in the start page's widget ([#1135](https://github.com/yannicschuller/flowplan/issues/1135)).
- One calendar for every date field: properties, date chips, tasks, filters (with start and end for “between”), reminders, the phone's date sheet and the journal's month look the same, start the week as your language does and follow the same keys ([#1137](https://github.com/yannicschuller/flowplan/issues/1137)).
- File cards, images and links that show a file under its name always show its current name after a rename – on shared and published pages, in exports and in search too – without changing the pages. Labels of your own stay ([#1143](https://github.com/yannicschuller/flowplan/issues/1143)).
- App widgets: the instance's branding colour is their default colour, new Inbox and Instance status widgets, "done" in the Deadline widget, instant updates by push on Android too and the same Flowplan blue everywhere ([#1147](https://github.com/yannicschuller/flowplan/issues/1147)).
- Large databases: the search uses an index of their cells and answers within a fraction of a second, even in 65,000 records. “Include in search” can be switched off per property ([#1170](https://github.com/yannicschuller/flowplan/issues/1170)).
- “Sync issues” is laid out like the settings. Missing properties are created right there, open/closed comes prefilled per status, and an already connected repository names and links its database, if you may open it ([#1184](https://github.com/yannicschuller/flowplan/issues/1184)).
- Desktop app: Settings → Offline & devices shows a "Desktop app" card with "Open desktop settings", and the settings search finds the app's own settings (instance rail, icon, launch at login, quick capture, updates) and opens them there ([#1191](https://github.com/yannicschuller/flowplan/issues/1191)).
- “Related pages” and “Linked from” below a page fold like “Unlinked mentions”, with the count in the heading. Flowplan remembers your choice for all pages in your account ([#1201](https://github.com/yannicschuller/flowplan/issues/1201)).
- The MCP server now also speaks protocol versions 2025-11-25 and 2026-07-28, the latter without a handshake and with server/discover; older clients connect as before ([#1230](https://github.com/yannicschuller/flowplan/issues/1230)).
- Kubernetes: every release publishes the Helm chart as an OCI artifact, oci://ghcr.io/yannicschuller/charts/flowplan, with the Flowplan version as the chart version. Install and update without cloning the repository; Argo CD, Flux and Renovate can pin it ([#1235](https://github.com/yannicschuller/flowplan/issues/1235)).
- Desktop app: in Settings → Notifications the test notification says it only reaches phones, tablets and browsers, and “Test notification on this computer” shows one right in the app (desktop app 1.5.1 or newer) ([#1241](https://github.com/yannicschuller/flowplan/issues/1241)).
- Right-click in text: the text menu now has cut, copy and paste as small icons, keeping the formatting like the keyboard does. In the desktop app (1.5.1 and newer) paste inserts directly, in a browser once it allows reading the clipboard.

### Bug fixes

- Calls: with the camera off, the preview before joining shows your profile picture instead of your initials, as in the call itself ([#1125](https://github.com/yannicschuller/flowplan/issues/1125)).
- Inbox: “Open meeting” on a meeting's invitations, changes, reminders and waiting guests opens the meeting again; before, nothing happened.
- My tasks: a record's bell showed a reminder when only a task in the record's document had one. It now shows only the record's own reminder, and the task's bell the task's ([#1132](https://github.com/yannicschuller/flowplan/issues/1132)).
- Images: a cropped, turned or mirrored image also shows in the full-screen view as it does on the page; before, it showed the original file, so a turned photo was sideways again. Zoom and fit follow the turned picture; downloading still gets the original ([#1139](https://github.com/yannicschuller/flowplan/issues/1139)).
- Quick capture: `!`, `!30m`, `!1h` and `!1d` now set a reminder in a database without “As a task” too – on the date property the date fills, like “Reminder (Start)” in the record's properties. The priority shorthand (`!!`, `!1`, `!high`) stays as it was ([#1136](https://github.com/yannicschuller/flowplan/issues/1136)).
- The sidebar no longer jumps to the top while the page loads, and a menu opened there no longer appears off screen.
- Sidebar on phones: scrolling the page list with your finger no longer leaves the row where you started with a grey background. Hover backgrounds now show only with a mouse, in the document list, chats and on the home page too ([#1155](https://github.com/yannicschuller/flowplan/issues/1155)).
- App: when the timer runs on a task or appointment scheduled for now, iPhone and Android show a single ongoing notification or Live Activity, the timer's, instead of a second “Meeting now” for the same entry ([#1156](https://github.com/yannicschuller/flowplan/issues/1156)).
- Quick capture: the reminder chip (“!”) shows its time in your time format (24 or 12 hours) like the due date chip, instead of always in the language's format ([#1134](https://github.com/yannicschuller/flowplan/issues/1134)).
- Reminders of pages, records and tasks (also set with “!”) arrive as push and desktop app notifications in your language instead of always in German ([#1157](https://github.com/yannicschuller/flowplan/issues/1157)).
- Reminders of date properties show the date in your language and time format (push, desktop app, inbox, chat apps and e-mail) instead of always in the German format ([#1157](https://github.com/yannicschuller/flowplan/issues/1157)).
- Inbox: the crossed-out bell (“Turn off notifications for due tasks”) lines up with the buttons beside it again instead of sitting a little too high.
- Large databases: after a change of the filter, sort or order the table or list loads the new result from the server and shows every matching record, as many as counted – no longer only the matches among the records loaded so far until the page was reloaded ([#1169](https://github.com/yannicschuller/flowplan/issues/1169)).
- Offline conflict dialog: the title is quoted with the language's own quotation marks ([#1182](https://github.com/yannicschuller/flowplan/issues/1182)).
- While scrolling through long tables, the footer with the count, the calculations and the scrollbar stays at the bottom of the window and the header row at the top, instead of briefly sliding into the rows ([#1180](https://github.com/yannicschuller/flowplan/issues/1180)).
- While scrolling, menus and popups stay at their place in the text instead of lagging behind or staying put: the “/” menu, suggestions, AI writer, comments, formulas, select lists, date pickers, code block options, table of contents, task and drawing menus ([#1189](https://github.com/yannicschuller/flowplan/issues/1189)).
- A block's menu (⋮⋮) stays with its block while scrolling instead of staying at the same place on the screen ([#1187](https://github.com/yannicschuller/flowplan/issues/1187)).
- While scrolling, the menu over selected text stays with the selection instead of briefly standing still, covering other lines and then jumping after it ([#1186](https://github.com/yannicschuller/flowplan/issues/1186)).
- The sidebar's header adapts to its width: dragged narrow, or in the desktop app on the Mac beside the window buttons, first the instance's name and then the wordmark make room, the logo and the hide button stay fully visible and are no longer cut off ([#1196](https://github.com/yannicschuller/flowplan/issues/1196)).
- PostgreSQL: changes to the page tree, permissions and spaces reliably show up in open tabs right away, instead of sometimes only with the next change.
- Calls: background blur and pictures no longer bog down the page on devices without graphics acceleration or with a slow processor: the blur is cheaper, and where needed Flowplan draws fewer and smaller frames ([#1198](https://github.com/yannicschuller/flowplan/issues/1198)).
- Administration → E-mail: given-up e-mails can be sent again, marked as resolved or discarded – one by one or all at once. Resolved ones no longer count as a problem in the instance's health and stay in the history for 30 days; new failures count again ([#1208](https://github.com/yannicschuller/flowplan/issues/1208)).
- After an outdated page reloads itself, the “?flowplan-fresh” mark now leaves the address on slow devices too ([#1214](https://github.com/yannicschuller/flowplan/issues/1214)).
- Large databases: a changed cell no longer jumps back to its old value for a moment after saving.
- Desktop app on Windows 11: the sidebar no longer looks grey when Flowplan is light and Windows is dark (or the other way round).
- Hindi and other Indic scripts: search on PostgreSQL no longer removes vowel signs like accents (“काम” no longer finds “कम”), and hashtags, mentions and automatic links no longer split words at them ([#1251](https://github.com/yannicschuller/flowplan/issues/1251)).
- Right-clicking selected text on Linux and macOS opens the context menu again instead of the selection bar.
- Translations with names or numbers filled in (such as “The beginning of #channel”) show in full again in French, Chinese, Spanish, Hindi, Russian, Polish and Portuguese instead of half in English; the demo's journal is named in the demo's language.

<details>
<summary>All commits</summary>

- i18n: patterns with more fixed text win; demo journal translated ([af0864a](https://github.com/yannicschuller/flowplan/commit/af0864a30f0aa93a54bced2aeb3c1303e3fce669))
- Regenerate generated files (npm run regen) (#1257) ([1209f7e](https://github.com/yannicschuller/flowplan/commit/1209f7eff5bfe757fadbd222034b4305f7486be6))
- Text menu: a right click on a selection keeps the context menu ([808c081](https://github.com/yannicschuller/flowplan/commit/808c0812aab42b32a672e2ecb00c2bd46e9e2bd4))
- Translations: the texts of today's features in fr, zh, ru, pl, pt and zh-Hant ([3e72264](https://github.com/yannicschuller/flowplan/commit/3e7226415424952cb8f9a42188e61449f39dbe8c))
- Add cut, copy and paste to the editor's right-click text menu ([e0509a9](https://github.com/yannicschuller/flowplan/commit/e0509a9cf9e2ae5a4592863c7d9822433319f145))
- Regenerate generated files (npm run regen) (#1255) ([d5f5bd4](https://github.com/yannicschuller/flowplan/commit/d5f5bd47471c36e6403a97954e18efa4e06a8ce0))
- Regenerate generated files (npm run regen) (#1254) ([02ed75f](https://github.com/yannicschuller/flowplan/commit/02ed75f6e719d7d412b7466f95941e69d4d696ca))
- Mail failures test: wait for the retry's background round before the next test ([8e8ed90](https://github.com/yannicschuller/flowplan/commit/8e8ed90b8eafed2273a94c7ca2cc065d7acb7a05))
- Search: Arabic harakat and Hebrew niqqud still go when folding ([4452e6a](https://github.com/yannicschuller/flowplan/commit/4452e6a7b22b31f65b89c0f8c06f6164be0e7d2a))
- Hindi words keep their vowel signs in word boundaries (#1251) ([4efbc15](https://github.com/yannicschuller/flowplan/commit/4efbc151b65acd83ff0370263814fcd8babdc7eb))
- Search: keep the vowel signs of Hindi when folding (#1251) ([2aa4850](https://github.com/yannicschuller/flowplan/commit/2aa48500834ade8804920143deee91c1071e4ab1))
- Native PDF: Noto Sans Devanagari for Hindi (#1251) ([e8285f8](https://github.com/yannicschuller/flowplan/commit/e8285f83269e695926b48d2935684ca55145edc9))
- Release note: Hindi belongs to #1251 ([b57d92d](https://github.com/yannicschuller/flowplan/commit/b57d92d4cd12d2e02ecb6b5bc359157ea7de3e09))
- Quality budgets: measured sizes after Spanish, chat webhooks, the desktop test and the sharing overview ([38b36e3](https://github.com/yannicschuller/flowplan/commit/38b36e3b146141f0ecc5a4c0518e447047120ade))
- Hindi web catalogue: all 19,743 texts ([1b0b89c](https://github.com/yannicschuller/flowplan/commit/1b0b89ccd00be68df1a367b9b8792e2391301c77))
- Add Hindi (hi) as an interface language ([ca3e94a](https://github.com/yannicschuller/flowplan/commit/ca3e94ad9a6afdb18942015abbdd7ff9518cfa41))
- Regenerate generated files (npm run regen) (#1252) ([5418b96](https://github.com/yannicschuller/flowplan/commit/5418b96f331c5b3189aff959005991b0faff1b17))
- Chat webhooks on the phone: the buttons go below the name and details ([cffdbd4](https://github.com/yannicschuller/flowplan/commit/cffdbd4eb9850416affca85e9e4dd60d9077e8a3))
- Channel settings spec: the Webhooks section for channel admins (#1234) ([146fe43](https://github.com/yannicschuller/flowplan/commit/146fe43f13187879e8be3d308394bcc64a005618))
- Regenerate generated files (npm run regen) (#1250) ([f4c6cd6](https://github.com/yannicschuller/flowplan/commit/f4c6cd60e96fa848e0ea807d3b524ad807c5caf5))
- Regenerate generated files (npm run regen) ([6813817](https://github.com/yannicschuller/flowplan/commit/6813817217cb7bf7309d1e5d3db685b034832e16))
- Regenerate generated files (npm run regen) ([55107b0](https://github.com/yannicschuller/flowplan/commit/55107b0abbc303656a334f892e031e3b7eea268d))
- Regenerate generated files (npm run regen) (#1248) ([4250eed](https://github.com/yannicschuller/flowplan/commit/4250eedca8206ce73cf5be216a74981f03e8710e))
- Chat webhook test: audit order that works on Postgres too ([a2fa52f](https://github.com/yannicschuller/flowplan/commit/a2fa52f84ce1ba4b2c8cf6005ed4d09fe3c99978))
- Desktop on Windows 11: no grey sidebar when Flowplan's look differs from Windows' ([871d890](https://github.com/yannicschuller/flowplan/commit/871d89007e40db59fd1cafcf0b3aaeb987d711b7))
- Regenerate generated files (npm run regen) (#1246) ([2d34008](https://github.com/yannicschuller/flowplan/commit/2d340085f6ab4561dcb6994a317c0ee0043e016a))
- Regenerate generated files (npm run regen) ([ec64cea](https://github.com/yannicschuller/flowplan/commit/ec64cea14e73806873255f79e8d931fc8fe729a0))
- Spanish web catalogue: all 19,708 texts (#1244) ([0d08c6c](https://github.com/yannicschuller/flowplan/commit/0d08c6c1fa857d9149cc457789313d32be450772))
- Add Spanish (es) as an interface language (#1244) ([1308d51](https://github.com/yannicschuller/flowplan/commit/1308d513957d241fae8d31e0556291cf3b1c5980))
- Regenerate generated files (npm run regen) (#1243) ([21948a8](https://github.com/yannicschuller/flowplan/commit/21948a8c80404e5dd4c92815359cceaf9281a92e))
- Desktop app: test notification on this computer (#1241) ([81de7d4](https://github.com/yannicschuller/flowplan/commit/81de7d4cd599a12518d05b07f8c1128879793261))
- Test: check the dropped icon_url without a substring URL match ([26c52f4](https://github.com/yannicschuller/flowplan/commit/26c52f415273274cbcae311c84477bf855a875d1))
- Sharing overview: the rows' column shrinks to the card on phones ([6ac923f](https://github.com/yannicschuller/flowplan/commit/6ac923fc195b8902fe3f2a63bee9755eb117a084))
- Docs: the passkey confirmation sentence no longer pulls 2FA questions ([77dd291](https://github.com/yannicschuller/flowplan/commit/77dd2912f6f8a699f1bef6c12a7449fb2e249afc))
- Chat: Slack-compatible incoming webhooks per channel (#1234) ([e118257](https://github.com/yannicschuller/flowplan/commit/e118257a62ec1ea8fedeee65c8a66b8b9d146d64))
- Drop a removed property's values with it ([5ad156e](https://github.com/yannicschuller/flowplan/commit/5ad156ef1b46ca40f2841e277d7c1f53cdb0d015))
- Confirm existing admins' addresses so SCIM still links them ([adb480d](https://github.com/yannicschuller/flowplan/commit/adb480de7a892164850dcad6fe33e9dc8ad8a6b0))
- Confirm adding sign-in factors; refuse duplicate passkey IDs; SCIM links proven addresses only ([61a99b7](https://github.com/yannicschuller/flowplan/commit/61a99b7fb5daa290706295f80323f0c843d815a6))
- Customer portal: a survey's ticket shows only its asked questions ([54f6028](https://github.com/yannicschuller/flowplan/commit/54f602897cdef65442fc4c88b1a4cdb499f0a3dd))
- Workflows: Generate PDF refuses a template changed by someone else after activation ([20516e4](https://github.com/yannicschuller/flowplan/commit/20516e49a8b48ad4a3f11719661e02a880af8411))
- Exports: check embedded pages against their own workspace's locks ([c3e5129](https://github.com/yannicschuller/flowplan/commit/c3e5129c5db87c20295b1d5b4908e23a74db388f))
- Visual baselines from ubuntu-latest ([182e830](https://github.com/yannicschuller/flowplan/commit/182e830e08ae68d2ffcaf96e9e644a067734fc5b))
- Publish the Helm chart to GHCR as an OCI artifact with every release (#1235) ([4c6e11f](https://github.com/yannicschuller/flowplan/commit/4c6e11f9ecbb1392b4c3c438db024dd768b5c2a9))
- Sharing overview: keep the page within the phone's width ([0380310](https://github.com/yannicschuller/flowplan/commit/03803104c720213f7f1e3e9d31326fed3cef15c7))
- Add Settings → Sharing: everything one shared in one list (#1232) ([5a9b7b8](https://github.com/yannicschuller/flowplan/commit/5a9b7b8bcef3cb5d10619b5e0c9985495dca508e))
- Large databases: a saved change stays in the window until it reloads ([ec59bcf](https://github.com/yannicschuller/flowplan/commit/ec59bcfec871c82e01e864886e8e7eea1cc97f05))
- Browser spec: a slow window, as in a really large database ([c6f9afe](https://github.com/yannicschuller/flowplan/commit/c6f9afe587ab2331c1623a140aff8db4b925c52a))
- MCP: protocol revisions 2025-11-25 and 2026-07-28 (#1230) ([9c603c0](https://github.com/yannicschuller/flowplan/commit/9c603c0d3829d0c6ced2fb681f5ae58da48b067e))
- Large databases: keep a change in the window after saving (WIP: test first) ([cd80ffd](https://github.com/yannicschuller/flowplan/commit/cd80ffdd8d8899d1c24ce5bd179fb762ccfc057d))
- Combine #1179 and #1181 with the other open PRs ([3c0ea57](https://github.com/yannicschuller/flowplan/commit/3c0ea5728c8fd8e961195f026e8050375693d670))
- Touch: only the fold toggle lies above the first related page (#1201) ([1adaf73](https://github.com/yannicschuller/flowplan/commit/1adaf737fb49b53478961741ec47247ce6832ccb))
- Measure live memory in the large-upload streaming test ([0d9587b](https://github.com/yannicschuller/flowplan/commit/0d9587bb129d2c840e40f706690669377a355a7d))
- Google embeds: checkbox beside its text, Maps card in the gallery ([e7d3800](https://github.com/yannicschuller/flowplan/commit/e7d38002fe81e5f7be3acba97b03192e3b156c12))
- Regenerate generated files after combining the PRs ([0923243](https://github.com/yannicschuller/flowplan/commit/0923243ec3afa8b292193092a386c1ae7a57ffb9))
- Rules: Claude merges its own green, finished PRs without asking ([a2fd18d](https://github.com/yannicschuller/flowplan/commit/a2fd18d244079fecdd0cde362946194c1d377510))
- Regenerate generated files (npm run regen) (#1225) ([e9f112b](https://github.com/yannicschuller/flowplan/commit/e9f112b205eb8ed45fb5248ce43eb0d227cb3229))
- Touch: the fold toggle lies above the first related page's area (#1201) ([744a407](https://github.com/yannicschuller/flowplan/commit/744a407e2c33500b53eacbda056c9e5733198342))
- Release note: the reload mark leaves the address on slow devices (#1214) ([5787a69](https://github.com/yannicschuller/flowplan/commit/5787a69140f35202adcd870e41ca9ba75378729c))
- Stale build: drop the reload's mark only once Next.js has hydrated (#1214) ([4dc7c72](https://github.com/yannicschuller/flowplan/commit/4dc7c72ff2420682a3d42a406f6a8f5041265968))
- Touch: the first related page's area stops at the fold toggle (#1201) ([fdd77c7](https://github.com/yannicschuller/flowplan/commit/fdd77c7674ea08d4d67d7cfa57ef0b9dc2bed46f))
- Test: invite link specs open the members settings with a fresh load (#1214) ([c6c2360](https://github.com/yannicschuller/flowplan/commit/c6c2360cd99591f73ba9e951b3d5c0413f25cfaa))
- Test: mention keyboard spec waits for the focus before typing (#1214) ([a6b1d58](https://github.com/yannicschuller/flowplan/commit/a6b1d5838658e975bd126d873a0f0d8839f07227))
- Test: task query block reads a task in a page of its own (#1214) ([529e718](https://github.com/yannicschuller/flowplan/commit/529e718dbd6ccf5cb419fcc482eacf97b6a7f5eb))
- Test: move dialog layout is measured once the phone sheet stands still (#1214) ([5018063](https://github.com/yannicschuller/flowplan/commit/50180636b44d595b2e8f272c43bcb3d2fed8ca01))
- Test: move to today's journal takes the label from the server (#1214) ([f572584](https://github.com/yannicschuller/flowplan/commit/f572584c2528c11bcc97bc88f58f2ea133dc2359))
- Test: wide table measures its cell once the track's paging has ended (#1214) ([c83dcf8](https://github.com/yannicschuller/flowplan/commit/c83dcf86ec3fff9fc4f125f29eef22510b5515bb))
- Regenerate generated files (npm run regen) (#1218) ([3590250](https://github.com/yannicschuller/flowplan/commit/3590250d91bb007527956ba411e74bf729042d2c))
- Browser specs: retype comment edits without racing ProseMirror's focus check ([df5d4e6](https://github.com/yannicschuller/flowplan/commit/df5d4e6b135d8cf71eac0c630b818e077f8ebc71))
- Tests: check the embed hosts as a set (CodeQL #167) ([4410957](https://github.com/yannicschuller/flowplan/commit/4410957f4e0882b02a66f434fec43af83eac5b0f))
- feat(embeds): Google Maps and My Maps as click-to-load embeds (#1220) ([292cba2](https://github.com/yannicschuller/flowplan/commit/292cba2978f6febe0ae6e7c4415a5bb4cb5fb6d1))
- Claude: allow issue comments and labels through gh api; ask interactively ([dbecf56](https://github.com/yannicschuller/flowplan/commit/dbecf564903b2dd6c273a612aa08c6f0a61108ba))
- Tests: share-canvas waits for the security event before reading it ([0dfe6e3](https://github.com/yannicschuller/flowplan/commit/0dfe6e3ccf2e5dc5f499fc634bf3d7e7e6a884af))
- Tests: past quick-add reminder uses yesterday, not today 00:01 ([9ed1173](https://github.com/yannicschuller/flowplan/commit/9ed11735527358813f603504bf943b51d03734d4))
- Docs: mark new sections with 0.15.0 ([33b53a8](https://github.com/yannicschuller/flowplan/commit/33b53a8d075e9796cad22c668313a486332e8433))
- Docs: mark new sections with 0.15.0 ([5991344](https://github.com/yannicschuller/flowplan/commit/5991344f03acef73c788bc5a03635813fdc7566d))
- Docs: mark new sections with 0.15.0 ([30a7168](https://github.com/yannicschuller/flowplan/commit/30a7168cc2b3777c9e18680942087110bf794205))
- Docs: mark new sections with 0.15.0 ([bfe0193](https://github.com/yannicschuller/flowplan/commit/bfe0193afd6e59efaf06c042f351d2c6e76971ca))
- Docs: the next server release is 0.15.0 – version markers moved from 0.14.4 ([7253fcd](https://github.com/yannicschuller/flowplan/commit/7253fcd02b68aabbca0b6fbbb49333746f4a9224))
- PDF template editor on phones: code at 13px without wrapping, a source/preview switch (#1206) ([5d6f244](https://github.com/yannicschuller/flowplan/commit/5d6f2447c3dcbeb31c4ecb4558a9bb87961ee803))
- Browser spec: the "PDF erzeugen" node in the workflow editor (#1207) ([d73d87e](https://github.com/yannicschuller/flowplan/commit/d73d87e48a0d066f110a8c656663c42040c9cd78))
- Docs, OpenAPI and release note: PDFs from workflows and scripts (#1207) ([bee59d8](https://github.com/yannicschuller/flowplan/commit/bee59d83c89e4788b22285ed03833787e42c0558))
- PDF files: Noto Sans CJK SC and TC in the image for Chinese text (#1207) ([8048ef5](https://github.com/yannicschuller/flowplan/commit/8048ef58d79d32fa9ecd80cfb5db42b197837f57))
- Workflows: "PDF erzeugen" step and POST /api/pdf-files (#1207) ([b10be41](https://github.com/yannicschuller/flowplan/commit/b10be4133c12408310948ff2f650377126c625ae))
- PDF templates: plain-string ids for pdfTemplate.get; account merge moves the template authors (#1206) ([3e332dc](https://github.com/yannicschuller/flowplan/commit/3e332dc15b1f4dcbd2671216b1d1e53335f44581))
- Test: a retried e-mail may already have one new attempt (#1208) ([59788b2](https://github.com/yannicschuller/flowplan/commit/59788b2874a4610d37f78c9253fb8582418525b5))
- PDF templates: a wider editor, the default checkbox in its row, the print presets hidden while a template is chosen (#1206) ([8c4a96a](https://github.com/yannicschuller/flowplan/commit/8c4a96a05122a332eaf4fbc63610fd9ffae2bfa0))
- Account merge: move mail_queue.acked_by like the other actor columns (#1208) ([d4f0e3a](https://github.com/yannicschuller/flowplan/commit/d4f0e3a8535587763f4fddced0beedac56f3181f))
- Docs, spec and release note: PDF templates; browser spec for the editor (#1206) ([129b388](https://github.com/yannicschuller/flowplan/commit/129b388482a7884a2fb879d7fb3c7d88c9c12a1c))
- PDF template editor with live preview, and the template choice in Download PDF (#1206) ([850299b](https://github.com/yannicschuller/flowplan/commit/850299ba29be41f360f5508c0723e5bea13a2ec4))
- API: PDF templates in /api/export/pdf-file and POST /api/pdf-templates/preview (#1206) ([6f80c40](https://github.com/yannicschuller/flowplan/commit/6f80c40ed701f9c5ab216725952735613e2a1105))
- PDF templates: storage, rights, data contract and rendering (#1206) ([b451a7b](https://github.com/yannicschuller/flowplan/commit/b451a7b3c19271649552060db7128c538b38c2cd))
- Typst: guard the fork of the child script so Turbopack's build passes ([83224bf](https://github.com/yannicschuller/flowplan/commit/83224bfd7b3b11b9c402db2b69a230aa240358d6))
- Test: htmlJson scaling compares equal work by CPU time ([3530b8f](https://github.com/yannicschuller/flowplan/commit/3530b8f49167b8122b96ba3337142228b5de73c2))
- Given-up e-mails: resolve, send again or discard (#1208) ([3e8b4ac](https://github.com/yannicschuller/flowplan/commit/3e8b4ac0802c5d9cc3c471a5067fd13267769ff2))
- Docs and release note: Download a PDF file (#1205) ([a416fd8](https://github.com/yannicschuller/flowplan/commit/a416fd873204cfd019f6a060ce949ce77c04d67d))
- Download PDF next to Print / PDF in the page, record and database menus (#1205) ([7c911bc](https://github.com/yannicschuller/flowplan/commit/7c911bc2cad558a6320cb3f845a6137be752aa2f))
- API: GET/POST /api/export/pdf-file (#1205) ([60d29d1](https://github.com/yannicschuller/flowplan/commit/60d29d1a63ffd34f59e30d9df18c01a6143569e7))
- PDF file on the server: Typst pipeline in a sandboxed child process (#1205) ([fed0115](https://github.com/yannicschuller/flowplan/commit/fed01153958c15179adcf177a125a5700d6ea212))
- Spec: PDF export on the server with Typst (#1203) ([0ca9b6a](https://github.com/yannicschuller/flowplan/commit/0ca9b6aa8d81816e341c67c45aaa37dcbd30be2d))
- Step to the previous/next record from an open record (#1200) ([8fde30f](https://github.com/yannicschuller/flowplan/commit/8fde30ff412f1a0618d52cf22c176d5e281a6b13))
- Fold "Related pages" and "Linked from" below pages (#1201) ([912addf](https://github.com/yannicschuller/flowplan/commit/912addf2736ef723a6e4b2452e7df5e9506d2007))
- Calls: keep the page answering while camera effects draw on slow devices (#1198) ([a5e9de9](https://github.com/yannicschuller/flowplan/commit/a5e9de96abf0368bc437f301da8c5ee714dbba3d))
- Release note: live signal on PostgreSQL after the write has committed ([65ffe1d](https://github.com/yannicschuller/flowplan/commit/65ffe1d0c9a34d4001f4cb94eff5ae940af22d66))
- PostgreSQL: note a statement's write again once it is done ([df1a0d8](https://github.com/yannicschuller/flowplan/commit/df1a0d8ddfb305d727e4558d1943d079afba19bd))
- Keep the wordmark at the desktop app's default sidebar width (#1196) ([bd89df9](https://github.com/yannicschuller/flowplan/commit/bd89df94f3e4096817f59815621533dd37b8274c))
- Fit the sidebar's head to its width (#1196) ([811bf41](https://github.com/yannicschuller/flowplan/commit/811bf412d90d9247b3053bf69c9ca146e048f2a8))
- Specs: the column menu's "Spalte fixieren" and the compact footer's button height (#1172, #1174) ([9068eef](https://github.com/yannicschuller/flowplan/commit/9068eef43ff73ee2b25969a52fac84531bafffdf))
- Specs: wait only for time-based animations, not the scroll-driven ones ([777aecb](https://github.com/yannicschuller/flowplan/commit/777aecbe33944ac5976cf53350318fee4e9245d1))
- Tables: frozen columns without gaps, footer lines on whole pixels, phone scene (#1172, #1174) ([c67fbe9](https://github.com/yannicschuller/flowplan/commit/c67fbe9edb64b8bc356b453de5d5c24004ccd08b))
- Import mapping: lay out "Kind of import" like the app's other choices ([a36da23](https://github.com/yannicschuller/flowplan/commit/a36da238126d2235be257d61a9505e6169790840))
- Text menu and block menus move with the text while scrolling (#1186, #1187) ([ae74a8d](https://github.com/yannicschuller/flowplan/commit/ae74a8de3ad5aee8fd2a899804e0e2787dba6f84))
- Settings: open the desktop app's own settings from Flowplan (#1191) ([a7ceaad](https://github.com/yannicschuller/flowplan/commit/a7ceaad6593e82a815e3230cbb04040b2104bb6a))
- Test: send the sideways wheel again until a new gesture scrolls the table ([93128c3](https://github.com/yannicschuller/flowplan/commit/93128c37f1af661cb17099304abcc5f44f2c84a0))
- Menus and popovers move with the scrolled content in the same frame (#1189) ([6a95e9a](https://github.com/yannicschuller/flowplan/commit/6a95e9a5a1644b53f43bb6b0868648f9f6c828f0))
- CI: skip the browser and visual specs for pull requests behind main ([5741669](https://github.com/yannicschuller/flowplan/commit/5741669f49268bcfdc353e5cca0d061fc6cb8bc9))
- Issue sync settings: cards, create missing properties, name the linked database (#1184) ([aaaabca](https://github.com/yannicschuller/flowplan/commit/aaaabcacb92799d0d32981a50990e86299206ffc))
- Tables: footer and header move with the scroll itself (#1180) ([5a73713](https://github.com/yannicschuller/flowplan/commit/5a737130385006630a063476392567896a37d374))
- Offline conflict dialog: the opening quote is part of the translated text (#1182) ([e8bcc13](https://github.com/yannicschuller/flowplan/commit/e8bcc13aac00250361587460a7db05720629044d))
- Load a large database's window anew when the view's filter changes (#1169) ([cd0bcf5](https://github.com/yannicschuller/flowplan/commit/cd0bcf558d440ea2daba17daa0ca1656e054fc13))
- Fast search in large databases and a quick search per column (#1170, #1171) ([cd4c070](https://github.com/yannicschuller/flowplan/commit/cd4c070c4e2b9164660f65523a7ab9d68fadb08b))
- Tables: freeze several columns, pages of 20-200 rows, compact footer (#1172, #1173, #1174) ([be244e7](https://github.com/yannicschuller/flowplan/commit/be244e72af6634d32fc0ee80a82d8e9a66073910))
- Database import: update existing records by a key column (#1175) ([29fb0fe](https://github.com/yannicschuller/flowplan/commit/29fb0fefe4352c832393603080aa1127a11cc151))
- Date reminders: the server's formatter in its own module ([6d57251](https://github.com/yannicschuller/flowplan/commit/6d5725139fdbe27e83fa3e1df0036acc430dcd57))
- Date reminders: the browser formats the date with Intl only ([d84bc30](https://github.com/yannicschuller/flowplan/commit/d84bc30e2a673b50baf7d2aa9ddd192f40e375ee))
- Date reminders: the browser's date formatter in its own module ([0548718](https://github.com/yannicschuller/flowplan/commit/0548718746d72762b53b362acab55a4ad8674557))
- Inbox: centre the switch-off bell beside the row's tools (#1164) ([c5992b0](https://github.com/yannicschuller/flowplan/commit/c5992b067e2fb2e1dcde223cd6c8783de8f040fa))
- README: regenerate the translation table ([fc9d23f](https://github.com/yannicschuller/flowplan/commit/fc9d23f2f2d6a35a79e46c05a9b5035161a0c4d2))
- Date reminders: the date in the reader's language and clock (#1157) ([e5b07e9](https://github.com/yannicschuller/flowplan/commit/e5b07e989fcb5b9bdbeafad4d2b28fa7a0ebc5b3))
- Translate the widget option texts (#1147, #1158) ([207066e](https://github.com/yannicschuller/flowplan/commit/207066e6f87173692224fb71fd8c3765196d0e6a))
- App widgets: cockpit, chat, next call, on this day and progress (#1158) ([3197f60](https://github.com/yannicschuller/flowplan/commit/3197f607ca4e80e0d8e77843a6d15a1b5fc771c7))
- Reminder notifications in the reader's language (#1157) ([112376f](https://github.com/yannicschuller/flowplan/commit/112376f14d147cdb77f27f77fb99ac61702ea255))
- Quick capture: reminder chip in the person's clock (#1134) ([978f9cb](https://github.com/yannicschuller/flowplan/commit/978f9cb3bf5b9102fd26f8002eb01241a4f517b9))
- Show a running timer once, not also as the meeting now (#1156) ([81e6335](https://github.com/yannicschuller/flowplan/commit/81e6335981107e58b6c2d5defdd281b71a6f2514))
- Fix grey sidebar row left behind by a touch scroll (#1155) ([18d6ee3](https://github.com/yannicschuller/flowplan/commit/18d6ee36a716fcd5734b097c069b7c942211ca38))
- CI: browser specs and screens skip pull requests that only change unit tests, Markdown or .claude/ ([95be5e0](https://github.com/yannicschuller/flowplan/commit/95be5e0c404e2cd1ec1a20135703eb9df45838a1))
- Specs: the sidebar and toggle colour checks wait for the colour to settle ([0d34ddb](https://github.com/yannicschuller/flowplan/commit/0d34ddb3f4ddd4138210473a770b74b9210269c1))
- Quality: workflow page measured at 1202.1 KB ([60234b3](https://github.com/yannicschuller/flowplan/commit/60234b371fa4e4f8b377fae382da816304a2880b))
- Test: htmlJson timing takes the best of four runs ([162af4b](https://github.com/yannicschuller/flowplan/commit/162af4bdbfbd967d5394c0200b512bf8b66f03c8))
- Quality: document and settings section JavaScript with file renaming and the date picker (#1137, #1138) ([d865d27](https://github.com/yannicschuller/flowplan/commit/d865d272a8643c13c7101d03fc3f54a1012574eb))
- Release note: the sidebar keeps its scroll while the page loads ([0cb2ae1](https://github.com/yannicschuller/flowplan/commit/0cb2ae16b8be618ae4e905b2bffbdcb2057c044f))
- Specs: sign-in specs no longer depend on another spec's account; the sidebar keeps its scroll on hydration ([9d276c1](https://github.com/yannicschuller/flowplan/commit/9d276c124737198495b071822f40fb97fdccee92))
- Quality: sign-in JavaScript with the full-screen viewer's image views (#1139) ([c61396c](https://github.com/yannicschuller/flowplan/commit/c61396c48e16b753920fe2f9f3a8ebd37e557d38))
- Image viewers load with the first image that opens, not with every page (#1139) ([afaeaa8](https://github.com/yannicschuller/flowplan/commit/afaeaa8ea0eed69fc94ab7619d792269f2192d8a))
- Date picker: its own class names (dp-*), not the calendar view's (#1137) ([eb8564c](https://github.com/yannicschuller/flowplan/commit/eb8564c90e7e3bf992bc8ca00529d70ef3f23bc3))
- CI build: skip Next.js's second type check (runner lost on cold builds) ([4c180c9](https://github.com/yannicschuller/flowplan/commit/4c180c97d257b623fadf0915fd41415cabefb545))
- media-library spec: the file menu has "Umbenennen" (#1138) ([3e480bf](https://github.com/yannicschuller/flowplan/commit/3e480bff35a6bee13933d6a88b9729346c40d0b5))
- App widgets, server part: instance colour, inbox and status kinds, Android widget push (#1147) ([6715db1](https://github.com/yannicschuller/flowplan/commit/6715db1fd480597ced635c373b70d107ef6173da))
- Quality: the workflow page's measured JavaScript with the shared date picker (#1137) ([448d2e0](https://github.com/yannicschuller/flowplan/commit/448d2e05472c9dc02dd41df20aa818496fc92471))
- Search takes a renamed file's current name only where nobody could be kept from it (#1143) ([086556f](https://github.com/yannicschuller/flowplan/commit/086556f2f67dff2c7f581a92741fac7984b89498))
- Show renamed files under their current name without changing documents (#1143) ([5f97325](https://github.com/yannicschuller/flowplan/commit/5f97325f7dd537b6040dba53575300611e12f78c))
- Waiting room: guests who knock in the same millisecond keep their order ([e61e910](https://github.com/yannicschuller/flowplan/commit/e61e910993360ba826d770d191f20d41cf9202ac))
- Docs and release note for the shared date picker (#1137) ([ae3ffc2](https://github.com/yannicschuller/flowplan/commit/ae3ffc29babfa8f325e8c5dfc84d6869dded6166))
- Gallery: the shared date picker in a cell and as a popover (#1137) ([32a35cd](https://github.com/yannicschuller/flowplan/commit/32a35cda2b615bb817b5f035ee44727d73abe818))
- Move the small date pickers to the shared one (#1137) ([8e39d8c](https://github.com/yannicschuller/flowplan/commit/8e39d8c2f5de53c4933f3a7dd8899815d3e22d82))
- Shared date picker: month grid, keyboard, ranges and time row (#1137) ([d5f409a](https://github.com/yannicschuller/flowplan/commit/d5f409a55125782a640e1456a7d6af2e3a16e7d8))
- Audit of the date pickers in the web app (#1137) ([5d8854c](https://github.com/yannicschuller/flowplan/commit/5d8854cf845c4409455278ad116239eb01270564))
- Keep the file name rules browser-safe: sanitizeFileName in lib/file-name.ts ([1bb0a29](https://github.com/yannicschuller/flowplan/commit/1bb0a290e86a9f788359bf644b222a705a861774))
- Rename uploaded files, keeping the extension (#1138) ([2e74ffc](https://github.com/yannicschuller/flowplan/commit/2e74ffc9a7f6e5da09965553f361746bda231648))
- My tasks: no type icon on people chips (#1135); quick capture: "!" reminds of a record's date (#1136) ([e8ee5e8](https://github.com/yannicschuller/flowplan/commit/e8ee5e8b19d6fa0d7a2a5666d6edc8072b72a80a))
- Full-screen viewer shows cropped, turned and mirrored images as the page does (#1139) ([7a5185b](https://github.com/yannicschuller/flowplan/commit/7a5185b1ad75cd5c5ebb4d379837694bea5f90df))
- My tasks: the people chip's touch area no longer makes the record row taller ([e20e867](https://github.com/yannicschuller/flowplan/commit/e20e867bd718e06f7ae10402ec4e9a13a5a135b7))
- Specs: the demo spec's return to the sign-in page accepts the first-account heading too ([b69f60a](https://github.com/yannicschuller/flowplan/commit/b69f60ae8fe51c2e68d6bb4ae7f297f21309eedd))
- Specs: the demo spec accepts the first-account sign-in page on a fresh shard server ([680db0c](https://github.com/yannicschuller/flowplan/commit/680db0c644cfbc26bdf3bdb30f12aedbf5b9d456))
- My tasks: people chip opens "Assign …"; a record's bell shows only its own reminder ([0858845](https://github.com/yannicschuller/flowplan/commit/085884527a28bb666351ea2179f46231de29c43d))
- /issue skill: changes go through a pull request with auto-merge ([c671057](https://github.com/yannicschuller/flowplan/commit/c67105762f0a0b2b557f4dfbf5fbf35ed846458a))
- Specs: sidebar tap and My tasks list move independent of the shared demo account ([1019e44](https://github.com/yannicschuller/flowplan/commit/1019e44d834348f75ca81068f863e14cf6790926))
- regen covers the docs reference data and the in-app help; CI's help-docs job reads docs/ ([505479f](https://github.com/yannicschuller/flowplan/commit/505479f9e4136e50c3d111684aef3e0d33a68e5d))
- CONTRIBUTING: the pull request and auto-merge flow ([4e5a336](https://github.com/yannicschuller/flowplan/commit/4e5a336a3db58da425b266f798db002ff7ce6047))
- Beta image three times a day, only with changes and green checks ([e2f1139](https://github.com/yannicschuller/flowplan/commit/e2f11394b8c1d36f7b71303f098d5fc1c7f01ffd))
- Shared workflows: spam guard and infrastructure retry as reusable ones ([b450989](https://github.com/yannicschuller/flowplan/commit/b45098929c0f916a1291178ee2ec4b50dd0ffcbe))
- Required checks on every pull request, sharded browser specs, PR screenshots ([6894f48](https://github.com/yannicschuller/flowplan/commit/6894f48476f04bc9c6c204bba0eaedbc73d39365))
- npm run regen, and a bot that commits stale generated files ([8ddd422](https://github.com/yannicschuller/flowplan/commit/8ddd422da23fb7946faf27a9394044ff0fd402f3))
- Docs content moves into docs/ of this repository ([7819cef](https://github.com/yannicschuller/flowplan/commit/7819cef4ea5aaa57fb835bb27a489ef19c857dda))
- Release notes as fragments in release-notes/unreleased/ ([e71f14c](https://github.com/yannicschuller/flowplan/commit/e71f14c7c187f402bc5ffc55eef0c22450b67dc1))
- Standing rules for Claude in .claude/rules.md, /release-all skill ([a61fed1](https://github.com/yannicschuller/flowplan/commit/a61fed129afdf92274ad9fe64b84176d01f61dbe))
- Specs: Name & Version has the Branding tab (#1127) ([c7ab4da](https://github.com/yannicschuller/flowplan/commit/c7ab4da8aab245aa3248fe0c750f3f5ca6d544a5))
- Help docs and generated files (#1127) ([1fb346d](https://github.com/yannicschuller/flowplan/commit/1fb346d11087196daa75530fee91cacff079d635))
- Branding: instance, workspace and domain profiles (#1127) ([90977f7](https://github.com/yannicschuller/flowplan/commit/90977f725484f958bd1a22ef4efcd1ab8349fae0))
- Help docs and generated files (#1128) ([c56e460](https://github.com/yannicschuller/flowplan/commit/c56e460b9ae922d1dcee7763bfe227e0447a95f3))
- Cover image library: Openverse and Pixabay next to Pexels (#1128) ([99b0273](https://github.com/yannicschuller/flowplan/commit/99b02735a3b236f127d4e59cb664ac3531fc2433))
- Help docs (#1126) ([02967fc](https://github.com/yannicschuller/flowplan/commit/02967fca8fba2940ed47a59a64eb8e7b97298194))
- Meetings: running calls stay joinable past their end, and a bar on other devices ([f4ce09c](https://github.com/yannicschuller/flowplan/commit/f4ce09ccad650262c7031c3cae7657024e818fd1))
- Sidebar calendar: pick a day to see its events and meetings ([f816dce](https://github.com/yannicschuller/flowplan/commit/f816dce016c71bc5d002c063ac916677940b8a56))
- Inbox: meetings get a group of their own ([de61397](https://github.com/yannicschuller/flowplan/commit/de61397c94693ba42b562c12d26f27f687d6dd5c))
- Inbox: "Zum Meeting" opens the meeting ([e2a7a2c](https://github.com/yannicschuller/flowplan/commit/e2a7a2ce4cb2746322314d170bb689612784ff8b))
- Meetings: attendance list padded inside its card, compact time columns ([df2e6a4](https://github.com/yannicschuller/flowplan/commit/df2e6a4141030c1e8a6637ca605e59d85af68213))
- Calls: the preview before joining shows the profile picture (#1125) ([5edffc3](https://github.com/yannicschuller/flowplan/commit/5edffc33e590f89228426c874d9032c5b5e578a3))

</details>

## v0.14.3 – 2026-12-14

### New

- Ticket numbers: when a text or number property becomes the ticket number, Flowplan can keep existing numbers like 17 or PRJ-17, with a preview and a copy of the old values. The CSV import fills the ticket number too, and “Next number” sets where new records continue ([#1087](https://github.com/yannicschuller/flowplan/issues/1087)).
- Locked comments: a database can be set so that comments on its records can't be edited or deleted once sent; corrections are a new comment. Owners of the workspace can still remove a comment; that is logged and stays visible as “Comment removed by …” ([#1090](https://github.com/yannicschuller/flowplan/issues/1090), [#1064](https://github.com/yannicschuller/flowplan/issues/1064)).
- Databases: every record shows its activity next to its comments – who changed which property when (old → new), plus created, duplicated, moved, imported, deleted and restored. Only properties you may see; also through the API and MCP ([#1091](https://github.com/yannicschuller/flowplan/issues/1091), [#1064](https://github.com/yannicschuller/flowplan/issues/1064)).
- Sidebar with tabs: pages, chat and calendar each get a tab with the full height – the calendar with a month, today's events and “Join now” for meetings. Unread messages show on the Chat tab, Alt+1/2/3 switches. Can be switched off under Settings → Appearance ([#1082](https://github.com/yannicschuller/flowplan/issues/1082)).
- Replies to requesters: on a record that came in by e-mail, choose “Internal” or “Reply to requester” in the comment box; the reply goes by e-mail to addresses that already wrote in, and the answer comes back as a comment. Inbound addresses can accept whole domains or everyone, with a review list ([#1093](https://github.com/yannicschuller/flowplan/issues/1093), [#1064](https://github.com/yannicschuller/flowplan/issues/1064)).
- Embed Google Drive and Docs: Drive files and Docs, Sheets, Slides and Forms show in pages and whiteboards as a card first; only “Load from Google” contacts Google. Optionally always load; admins can switch Google embeds off ([#1095](https://github.com/yannicschuller/flowplan/issues/1095)).

### Improved

- Monitoring and start page: the key figure tiles wrap into rows by the space they have, small charts move below the text, and the “Instance status” widget's link sits below its title, so nothing overlaps any more.
- Whiteboards: “Link page” now also finds database records directly by their title, with their database and icon. Mentions in notes and texts show the page's or record's icon, in exports too. “Turn into page” says more clearly that the record leaves its database ([#1086](https://github.com/yannicschuller/flowplan/issues/1086)).
- My tasks: “Assign …” in a task's menu and in the selection gives document tasks and database records to other people – only people who may see them, several where allowed. They are notified as in the editor, and “Undo” brings the old assignee back ([#1089](https://github.com/yannicschuller/flowplan/issues/1089)).
- MCP: AI assistants can now also create synced blocks, query blocks and linked databases – as directives like :::synced, ::query{…} and ::database{source=…}, with the same rights as in the editor. Reading a page returns them exactly as they can be written back ([#920](https://github.com/yannicschuller/flowplan/issues/920)).
- The “Service desk” template is now a small ticket system: ticket numbers, a status with done values, a request form, locked comments, views like “My tickets” (new filter value “Me”) and a workflow that replies to requesters by e-mail on “Resolved” – a draft until you activate it ([#1092](https://github.com/yannicschuller/flowplan/issues/1092), [#1064](https://github.com/yannicschuller/flowplan/issues/1064)).
- Long tables: the record count, the calculations and the horizontal scrollbar stay in view at the bottom while the table goes on below – scrolling sideways no longer needs Shift+wheel. At the end of the table the footer sits below the last row as before ([#1099](https://github.com/yannicschuller/flowplan/issues/1099)).
- Record content in CSV and Excel: an import can put a column into the records' content (Markdown is converted), and the CSV export can add a “Content” column as Markdown. In tables a small mark by the title shows which records have content, with a preview; it can be switched off per view ([#1096](https://github.com/yannicschuller/flowplan/issues/1096)).
- Sorting by select properties: new sorts follow the order of the options, like the board columns; existing sorts stay alphabetical and can be switched in the sort menu. Reorder options in the property by dragging or with Alt+arrow keys ([#1105](https://github.com/yannicschuller/flowplan/issues/1105)).
- Works with the desktop app 1.5.0: room for the window buttons in the top bar (macOS), Mica behind the sidebar (Windows 11), “Available offline” stays in the offline copy, Done, Tomorrow and Reply act right on notifications, and the instance rail shows the workspace's icon and accent.
- My tasks: while searching, every group with hits – Today, Next 7 days, No date and so on – unfolds by itself. Once the search is cleared, the groups are folded as before; what you fold during a search applies to that search only ([#1115](https://github.com/yannicschuller/flowplan/issues/1115)).
- Quick capture: a task captured into a page or today's journal entry joins the task list the page ends with as a new item, instead of starting a list of its own each time. Undo takes back just that item. The apps' capture widget does the same ([#1111](https://github.com/yannicschuller/flowplan/issues/1111)).
- Quick capture: reminders as in “Add a task” – “!” reminds you at the due time, “!30m”, “!1h” or “!1d” that long before. The token leaves the title and shows as a 🔔 chip first; only for tasks with a date, a note keeps its text ([#1116](https://github.com/yannicschuller/flowplan/issues/1116)).
- My tasks: the “×” that removed a date is gone from the rows, so tasks and database records line up. Clicking the date opens “Move to …” with “Remove date”, for database records too ([#1118](https://github.com/yannicschuller/flowplan/issues/1118)).
- Quick capture on phones: the text field is folded under “+ Text”, so you type just the title. Once opened, it stays open next time on this device; while empty, “– Text” folds it again ([#1119](https://github.com/yannicschuller/flowplan/issues/1119)).
- My tasks: every chip shows the icon of its property type, as in the table header – status, people, date, select, number and every other property of database records, also in “Add a task” and the start page's widget. Reminders show a bell ([#1121](https://github.com/yannicschuller/flowplan/issues/1121)).
- Quick capture into pages: #heading puts the task or note at the end of that heading's section, not the page's end, joining a task list there. Case and accents don't count; type spaces as - (“#morning-routines”). The chip shows “Under: …”; with no matching heading # stays text ([#1122](https://github.com/yannicschuller/flowplan/issues/1122)).
- Sidebar tabs: right-click (or long-press) the tabs to show or hide them – new: “Tasks” and “Favourites” – or to stack everything; drag them or press Alt+←/→ to reorder. Dots show a meeting starting soon and @mentions; on phones a swipe switches tabs ([#1082](https://github.com/yannicschuller/flowplan/issues/1082)).
- Phones: the navigation is more compact – no logo header, the workspace in one row, Meetings and My tasks as chips, slim tabs with a magnifier for the filter. A page's handle and “+” show after a long press. The page list starts much higher up ([#1082](https://github.com/yannicschuller/flowplan/issues/1082)).

### Bug fixes

- Widgets: records of a database without a status or done checkbox (such as events with a date and participants) no longer count as tasks, as in My tasks. Yesterday's meeting no longer shows as overdue ([#1085](https://github.com/yannicschuller/flowplan/issues/1085)).
- Import: Anytype exports made on Windows are read; their ZIPs separate folders with backslashes and counted as a “Damaged ZIP archive”. Older Anytype exports are recognised, ZIP errors say what is wrong, and the cancel question no longer has two “Cancel” buttons ([#1088](https://github.com/yannicschuller/flowplan/issues/1088)).
- Move into database: the page's properties, including the list “Turn into page” left, go into the database's properties of the same name, converted where types fit; back in the same database the values are restored exactly. The preview shows what fits; the rest stays as “Other properties” ([#1098](https://github.com/yannicschuller/flowplan/issues/1098)).
- Marketplace: a downloaded template that the browser saved with “.zip” appended (Safari, Firefox) can be imported under Your templates → Import template; before, the recipe collection, for example, ended in “Not a valid Flowplan template” ([#1097](https://github.com/yannicschuller/flowplan/issues/1097)).
- iPhone app: tapping a page in the sidebar no longer moves the list; scrolled a little, it jumped up and down before the page opened. The tap focuses the row without scrolling, and in the whiteboard's frames panel the grip only scrolls the list once it is dragged ([#1100](https://github.com/yannicschuller/flowplan/issues/1100)).
- MCP: text colours and coloured highlights are no longer lost. Reading a page gives them as [text]{.highlight-red} or [text]{color=#rrggbb}, writing reads them back – a page written back unchanged stays as it was. The update warns about formatting Markdown can't carry ([#1101](https://github.com/yannicschuller/flowplan/issues/1101)).
- Writing together: someone typing at the end of a heading now has their cursor right after their last letter. Before, it floated about two characters further right in empty space, because the heading's hidden link symbol sat between the text and the cursor ([#1102](https://github.com/yannicschuller/flowplan/issues/1102)).
- Chat: someone writing in a document or otherwise working in Flowplan now shows as “Online” instead of “Away” in direct messages, even while the sidebar shows the Pages or Calendar tab. Before, only what they did in the chat itself counted ([#1103](https://github.com/yannicschuller/flowplan/issues/1103)).
- Sub-page and “Recently updated” blocks now show only each page's own icon (or its kind's). Before, a grey page symbol in a frame stood in front of it. The same went for query results and the heads of embedded pages and synced blocks ([#1104](https://github.com/yannicschuller/flowplan/issues/1104)).
- Time tracking: starting a timer from the focus widget on the start page (“Track time on…”) now offers “Undo” in its notice too – the new timer goes, and one it stopped runs on as if nothing happened ([#1107](https://github.com/yannicschuller/flowplan/issues/1107)).
- My tasks: the reminder bell of database records now shows like the one of document tasks – on hover, with the keyboard or while a reminder is set. On phones it is as big to tap as a task's ([#1108](https://github.com/yannicschuller/flowplan/issues/1108)).
- Sidebar: the small arrow that folds the navigation now sits centred in the “Search” row on hover instead of at its top corner; folded, it sits centred next to the row of icons ([#1109](https://github.com/yannicschuller/flowplan/issues/1109)).
- The chime when you tick off a task is no longer cut off. When the audio output had to wake up first (for example on laptops saving power), it started late and was stopped before its end; now it waits until the output runs and plays in full ([#1113](https://github.com/yannicschuller/flowplan/issues/1113)).
- My tasks and its start page widget: database records now line up with document tasks – title and source indented alike, due date and person on the source's line instead of below it, the date ending at the same right edge ([#1110](https://github.com/yannicschuller/flowplan/issues/1110)).
- Journal: the small ↻ of carried-over tasks now sits between the checkbox and the text, level with the first line, on phones (also in the app) instead of above and left of the box; the box stays big enough to tap. On computers it sits beside the box too ([#1114](https://github.com/yannicschuller/flowplan/issues/1114)).
- Sidebar: the count next to “My tasks” now goes by your day in your time zone instead of the server's. Its tooltip names both parts, e.g. “1 due today · 2 overdue”, and it turns red while anything is overdue ([#1112](https://github.com/yannicschuller/flowplan/issues/1112)).
- Time format: the preview below “Add a task” in My tasks showed 12 hours in English (“01:00 PM”) even with 24 hours set. It now follows the setting, “Automatic” in a browser follows its regional format (such as en-GB), and 12 hours show without a leading zero (“1:00 PM”) ([#1117](https://github.com/yannicschuller/flowplan/issues/1117)).
- Phone app: the “Meeting now” Live Activity / ongoing notification and the Meeting widget only show timed events within one day – no more all-day or multi-day entries with a countdown like “45:50:35” ([#1124](https://github.com/yannicschuller/flowplan/issues/1124)).

<details>
<summary>All commits</summary>

- Tests: wrong two-factor codes never collide with a valid one ([36d3a1e](https://github.com/yannicschuller/flowplan/commit/36d3a1e2a60c1f4278d4841a15a1e874ff7fdf24))
- Specs: hold a tree row without dropping the offline emulation (#333, #1082) ([5b80973](https://github.com/yannicschuller/flowplan/commit/5b809731a951bed2dc51ec17592da37bd4082546))
- Meeting widget and Live Activity: only timed events within one day (#1124) ([ccaf919](https://github.com/yannicschuller/flowplan/commit/ccaf91977e9fa38d62d764d2492948f8e47746ec))
- Visual baselines from ubuntu-latest ([58cdcba](https://github.com/yannicschuller/flowplan/commit/58cdcbafce64048793bad14ea20eef4c8ecb8ad9))
- Sidebar tabs: on phones swipe on the tab strip, the list's swipe closes (#1082) ([64bd7f1](https://github.com/yannicschuller/flowplan/commit/64bd7f1832e59fb17a93415a85a3d85cf3a0073b))
- Specs: the drawer's last tab for its swipe, handles held, the chat menu by markup ([5e38f4e](https://github.com/yannicschuller/flowplan/commit/5e38f4e2905d4a11ee6c3aad2133b34193e9e38d))
- Page tree: the first tap after a long press goes through (#1082) ([4f4b5a1](https://github.com/yannicschuller/flowplan/commit/4f4b5a1d1698eec5bbb6784e72200039de272652))
- Specs: click the due pill through its locator, the transcript passage at its end ([ffe9d56](https://github.com/yannicschuller/flowplan/commit/ffe9d568592d3970b8c1038cc5f4d5c8ecac2a9d))
- Quick capture: join and undo past the editor's trailing empty paragraph (#1111) ([bfb8034](https://github.com/yannicschuller/flowplan/commit/bfb8034bd38327c28b881cf01bb865065e5cb53a))
- One background bootstrap refresh at a time, the day check's included (#1112) ([948b9db](https://github.com/yannicschuller/flowplan/commit/948b9dbc36c9e50593952623406876fe9141678e))
- Quality budgets: load the new shell parts on demand, budgets at 4293a898's measurements ([bf4e5a9](https://github.com/yannicschuller/flowplan/commit/bf4e5a92e337602f8526e9fe73b4f4e195f04711))
- Chat: the bell's menu (and the chat's other menus) as the app's standard menu ([b28acac](https://github.com/yannicschuller/flowplan/commit/b28acacad4efcce9ae3b644d9ea5447c9d30a575))
- Help docs and generated files (tabs) ([dc9251c](https://github.com/yannicschuller/flowplan/commit/dc9251c73605df44ae36eb54ef6c610769203d97))
- Release notes: arranging the sidebar tabs and the phone's compact drawer (#1082) ([1d6fd7d](https://github.com/yannicschuller/flowplan/commit/1d6fd7dc09ca6118e36382ec4bbfabb405ed0d60))
- Phone: a compact navigation drawer (#1082) ([345c4fc](https://github.com/yannicschuller/flowplan/commit/345c4fc41d37c76ee3d0b8995dc77f5bd881a3ac))
- Sidebar tabs: arrange them, status dots, swipe on phones (#1082) ([b0858a7](https://github.com/yannicschuller/flowplan/commit/b0858a704080bbd137feb7321448f15f6c7526e4))
- Chat tab: "Unread first" as an icon toggle inside the filter field ([898a4be](https://github.com/yannicschuller/flowplan/commit/898a4beeaa88b9da872e4e4d1dc8c1700e67d181))
- Quick capture: say which selects the shorthand takes as tags ([4293a89](https://github.com/yannicschuller/flowplan/commit/4293a898784c727ce3c38010a3b2ccc2313bdb04))
- Help docs and generated files (#1122) ([c7308ea](https://github.com/yannicschuller/flowplan/commit/c7308eaae0a74a7abe5bda250b804b231aeeec11))
- Quick capture into a page: #Heading puts the task under that heading (#1122) ([1cde603](https://github.com/yannicschuller/flowplan/commit/1cde60314a9deef3439ad005593325f4fc964e01))
- My tasks: every chip shows its property type's icon (#1121) ([3f36484](https://github.com/yannicschuller/flowplan/commit/3f364847ec7ecfd18b5c22f7663b41cb2985151f))
- My tasks: date chip menu instead of the row's "×"; phone quick capture folds its text field ([d84e533](https://github.com/yannicschuller/flowplan/commit/d84e5335d57f4258e8c5949b57a792d42adc4fa2))
- Top bar leaves room for the desktop app's update button (desktop 1.5.0) ([264cdc5](https://github.com/yannicschuller/flowplan/commit/264cdc52e6f7356cf5806c17b6d9e0dede1fddea))
- Help docs (#1116) ([a9b25b7](https://github.com/yannicschuller/flowplan/commit/a9b25b7b1466d83d49b31fe0a75623b4934a69f5))
- Help docs and generated files (#1111) ([8bd3f65](https://github.com/yannicschuller/flowplan/commit/8bd3f65d6968d49e22b37ce9a74ffe210fca77c4))
- Help docs and generated files (#1117) ([97e625b](https://github.com/yannicschuller/flowplan/commit/97e625b7c6b7360c70fcae003fd48eadca7249cd))
- Keep the nav caret's touch area off the "Suchen" row (#1109) ([9c45eff](https://github.com/yannicschuller/flowplan/commit/9c45eff5641cb992f6e2a2d7d207b1c4fe2497d9))
- Quick capture: reminders with "!", "!30m" as in My tasks (#1116) ([c9aed50](https://github.com/yannicschuller/flowplan/commit/c9aed50575dcb33fde488bc05c524206bec3bcb3))
- My tasks: chips in the person's clock, automatic follows the browser's region (#1117) ([9bd3582](https://github.com/yannicschuller/flowplan/commit/9bd358291b1c68b564988e3db801c48a5d5234c6))
- Help docs and generated files (#1112) ([562d8a7](https://github.com/yannicschuller/flowplan/commit/562d8a7f650eb9e4716d68c618273436033956ce))
- Count "My tasks" on the person's day, split today and overdue (#1112) ([b09cd69](https://github.com/yannicschuller/flowplan/commit/b09cd69fab054657dcb7504e70df9fd823157274))
- Quick capture: a task joins the task list the page ends with (#1111) ([c756023](https://github.com/yannicschuller/flowplan/commit/c7560234735b3a571b6262c2b62bc9d5ceca8433))
- Delete malware-lure comments and issues automatically ([f934fe5](https://github.com/yannicschuller/flowplan/commit/f934fe526d911fc460022dd4678059779e97505e))
- Carried journal task's ↻ beside the checkbox on phones (#1114) ([3a5e316](https://github.com/yannicschuller/flowplan/commit/3a5e316be689fc8636dc7ba661efbc8a4efd9ed7))
- My tasks: a search unfolds the groups with hits (#1115) ([7e143a7](https://github.com/yannicschuller/flowplan/commit/7e143a7f4156d7eb8bd2256573ba393e6f23a706))
- Line database records up with document tasks in My tasks (#1110) ([b8aae0d](https://github.com/yannicschuller/flowplan/commit/b8aae0dc0675417125bdf77f86924164b68383ab))
- Task-done chime no longer cut off when the audio output wakes up late (#1113) ([5c9a206](https://github.com/yannicschuller/flowplan/commit/5c9a20692462bff552010433294467a2272d7c1f))
- Centre the navigation's fold caret on the "Suchen" row (#1109) ([5828323](https://github.com/yannicschuller/flowplan/commit/5828323b73132fb7c329b65bb0e25f64773a7d01))
- Undo for timers started on the start page; quiet record bells in My tasks (#1107, #1108) ([b87658c](https://github.com/yannicschuller/flowplan/commit/b87658cfd4ebf4994315f660ba10c4292e0d0882))
- Help docs and generated files (#1105) ([88a9a6c](https://github.com/yannicschuller/flowplan/commit/88a9a6ca55a158211da1354f0862255b7803b77b))
- Sort select properties by their options' order (#1105) ([6d6cdb9](https://github.com/yannicschuller/flowplan/commit/6d6cdb9bbf26f66ae66f3581531a9c103928fdb0))
- Desktop rail tiles: report workspace look, call and DND to the app ([7744cc4](https://github.com/yannicschuller/flowplan/commit/7744cc4c66c0bc84144a2d1dc1e9e8df338a603f))
- Show one icon per entry in sub-page lists and other block links (#1104) ([66bb472](https://github.com/yannicschuller/flowplan/commit/66bb4721e40ec7fa7d6beedb0de8efcce935ecd7))
- Offline settings spec: the 500 MB budget choice ([7f12773](https://github.com/yannicschuller/flowplan/commit/7f12773ed1a1d5a4e80019cd64974c103c0b280b))
- Count any use of a workspace tab as active in chat presence (#1103) ([97d6958](https://github.com/yannicschuller/flowplan/commit/97d6958cec8621296aea7408f4151e357d03a5d5))
- Help docs and generated files (desktop150) ([b3ab792](https://github.com/yannicschuller/flowplan/commit/b3ab7928d557a520933b595871f412e17c5a9770))
- Web app side of the desktop app 1.5.0 (window frame, offline, notification buttons) ([56091bc](https://github.com/yannicschuller/flowplan/commit/56091bcb5cb99b7a06cbb0f4d068104460d034d7))
- Collaborators' caret right after their last letter at the end of a heading (#1102) ([806b40e](https://github.com/yannicschuller/flowplan/commit/806b40edbf2b1692acb44f99fb2d98ed00ff8f41))
- Help docs and generated files (#1101) ([3fb6d80](https://github.com/yannicschuller/flowplan/commit/3fb6d80e9b123cba5f3932bcdb9ba49cb13af2a8))
- MCP: text and highlight colours survive read_page/update_page (#1101) ([7bf1545](https://github.com/yannicschuller/flowplan/commit/7bf1545f8ae23040b2375cdcf792ee450dff321c))
- Sidebar: a tap on a page no longer moves the scrolled list (#1100) ([994b081](https://github.com/yannicschuller/flowplan/commit/994b081496a30897460145159232ec926336148c))
- Help docs and generated files (#1096) ([92a0e6e](https://github.com/yannicschuller/flowplan/commit/92a0e6e515ed4bf606bb47d0b393ef0b9a1bd2bc))
- Help docs and generated files (#1099) ([e092b70](https://github.com/yannicschuller/flowplan/commit/e092b706c468ef38466c4f9c392e5eb75e4c48d6))
- Record content in CSV/Excel import and export, content mark in tables (#1096) ([4162de2](https://github.com/yannicschuller/flowplan/commit/4162de27a8e389d42c2d57a3f4c63501546eac57))
- Long tables keep count, calculations and sideways scrollbar in view (#1099) ([5906779](https://github.com/yannicschuller/flowplan/commit/590677930bec774410815c15f7ce12a39fa80680))
- Marketplace packages renamed to .flowplan-template.zip import from the template list (#1097) ([e1cbdc3](https://github.com/yannicschuller/flowplan/commit/e1cbdc363b85bb7f62a9a7d4bf8a6a6455ed52f8))
- Keep property values when moving pages into a database (#1098) ([4bb8ae9](https://github.com/yannicschuller/flowplan/commit/4bb8ae94a26e73e299ec0b177e6be6fb9c2a7688))
- Visual baselines from ubuntu-latest ([a9c15b3](https://github.com/yannicschuller/flowplan/commit/a9c15b3391b4916125410d329f93f337e75a9890))
- Page drag on phones: the list stops scrolling at the last page (#1082) ([8cb34f0](https://github.com/yannicschuller/flowplan/commit/8cb34f094ba438ed3f9ed2cfb8a73620fcf3084e))
- Touch targets and scroll room in the record: feed switch, sidebar tabs (#1091, #1082) ([f282f60](https://github.com/yannicschuller/flowplan/commit/f282f6082a34dd2006fec355b9ca9d373b2b4c54))
- Help docs and generated files (#1093b) ([7af9578](https://github.com/yannicschuller/flowplan/commit/7af95781f03f2084eec36752705854e22e995307))
- Replies to requesters only to known addresses (#1093) ([94aceca](https://github.com/yannicschuller/flowplan/commit/94acecab43ee2187705d8a9e18f1126209e80fcf))
- Tests: Postgres-safe trigger and audit order checks (#1091, #1093) ([63c1752](https://github.com/yannicschuller/flowplan/commit/63c175257b35df03f30ad504515c43d2673e341a))
- i18n: restore 66 translations lost while merging #1082 (#920, #1090, #1091 texts) ([2911369](https://github.com/yannicschuller/flowplan/commit/2911369126cd87197fa80bd1b6b687deaa692ccd))
- Help docs and generated files (#1092) ([25e34f0](https://github.com/yannicschuller/flowplan/commit/25e34f00eafe6e75e46d07d7030d485fcb90fbff))
- Service desk template as a small ticket system (#1092) ([9f2394e](https://github.com/yannicschuller/flowplan/commit/9f2394e9a6f56f7d2ae7d930c5bc86c64c109237))
- Help docs and generated files (#1095) ([d04a11a](https://github.com/yannicschuller/flowplan/commit/d04a11a1a2fecb71d8f6b61e9e9b6a01afe19976))
- Embed Google Drive and Docs with click-to-load (#1095) ([af66aa9](https://github.com/yannicschuller/flowplan/commit/af66aa95d30635022f175515234aabc43ca323be))
- Help docs and generated files (#1093) ([5b5919e](https://github.com/yannicschuller/flowplan/commit/5b5919e7a69c37354acbdeb46f219a630b713d7a))
- Replies to requesters by e-mail: comment box, marks and settings (#1093) ([3339496](https://github.com/yannicschuller/flowplan/commit/3339496c829ff3aa5ea1524a382ba923c6425265))
- Replies to requesters by e-mail: server side (#1093) ([90e935f](https://github.com/yannicschuller/flowplan/commit/90e935f774b7001d296509a109ebaf280614d9f5))
- Help docs and generated files (#1082) ([16bdbd0](https://github.com/yannicschuller/flowplan/commit/16bdbd0b7499a397a413f8688a270d199edc1659))
- Sidebar with tabs: Pages, Chat and Calendar (#1082) ([5eaabd9](https://github.com/yannicschuller/flowplan/commit/5eaabd91d20b263633d30c4375fa4ca8e8ecb360))
- Help docs and generated files (#920) ([4028899](https://github.com/yannicschuller/flowplan/commit/402889983cb07df101f8a25e77e05ea28bef6e8d))
- MCP: create synced, query and linked database blocks (#920, phase 2) ([d178696](https://github.com/yannicschuller/flowplan/commit/d178696289b9212ca79257754ac8ca0cff4e1539))
- Gallery scene of the form designer; help docs skip screenshot directives ([357042f](https://github.com/yannicschuller/flowplan/commit/357042f93010905d8441162ec0c16deac3a0feab))
- Help docs and generated files (#937) ([447eca1](https://github.com/yannicschuller/flowplan/commit/447eca19544f57ca9422c8c429717aeb28fc05ca))
- Browser extension: Firefox package for addons.mozilla.org (#937) ([b1f86f1](https://github.com/yannicschuller/flowplan/commit/b1f86f19b45086e6bb8b1c5e5be9f55977bff5db))
- Help docs and generated files (#1091) ([3c416b0](https://github.com/yannicschuller/flowplan/commit/3c416b079ea1db306a220df5ab475e996be47dfb))
- Help docs and generated files (#1090) ([7c712bf](https://github.com/yannicschuller/flowplan/commit/7c712bf677fb9e777c8bbfd42064cd05b23936bb))
- Tests: the clearer ZIP error (#1088) and the people chip's initials (#1089) ([c7c52e2](https://github.com/yannicschuller/flowplan/commit/c7c52e28f578bdf871a45bdfdc6814ee1514d745))
- Activity timeline on database records (#1091) ([3cbcfc4](https://github.com/yannicschuller/flowplan/commit/3cbcfc41742f842b0a9e338c91940cba54366209))
- Locked comments stay locked wherever their record goes (#1090) ([93aa4e8](https://github.com/yannicschuller/flowplan/commit/93aa4e81f175bd1f43a17153ac5aa5e631cceb6f))
- Comments can't be changed after sending: a database setting (#1090) ([1592110](https://github.com/yannicschuller/flowplan/commit/1592110476336d789cec68e05c1fc0216b94197c))
- Help docs and generated files (#1089) ([6991350](https://github.com/yannicschuller/flowplan/commit/6991350ee2a2a6b518f70d376853f924b99ba556))
- Assign tasks and records from My tasks (#1089) ([fc121db](https://github.com/yannicschuller/flowplan/commit/fc121db15748b8a389cdfb09e548fa8c8bf3fd1f))
- Help docs and generated files (#1088) ([b955da6](https://github.com/yannicschuller/flowplan/commit/b955da64254c8c9ec6a95f6bf47be2bc7655cf80))
- Read ZIPs with backslash paths, name ZIP errors, fix the import's cancel question (#1088) ([04c0edb](https://github.com/yannicschuller/flowplan/commit/04c0edb8efe845018e3d846099063067a106c397))
- Help docs and generated files (#1087) ([6fe3796](https://github.com/yannicschuller/flowplan/commit/6fe37966a50ab43753b6f21ab95e19ddc611db3f))
- Keep existing running numbers as ticket numbers (#1087) ([216fdfc](https://github.com/yannicschuller/flowplan/commit/216fdfc7942732459a6c74f2ccf13fc123124608))
- Help docs and generated files (#1086) ([e41449c](https://github.com/yannicschuller/flowplan/commit/e41449caa709e3fb21967a5432cb4121919a4a98))
- Whiteboards: find records in "Link page", mention icons, clearer "Turn into page" (#1086) ([6f042b1](https://github.com/yannicschuller/flowplan/commit/6f042b184691d4659a5e05be969500140de6f9d1))
- Test: the journal PIN database knows done, so its records are tasks (#1085) ([eb5a1c1](https://github.com/yannicschuller/flowplan/commit/eb5a1c100f108506848d35faa991f5ab902fa169))
- Widgets: only databases that know done hold tasks, as in My tasks (#1085) ([24d9c0e](https://github.com/yannicschuller/flowplan/commit/24d9c0e7dced6d31051a07761a8b666821dcdef9))
- Design review: admin tiles – no overlapping text in the key figures and the instance status widget ([95776b5](https://github.com/yannicschuller/flowplan/commit/95776b5c93eea6a15b46211c6266d20d17f66792))

</details>

## v0.14.2 – 2026-12-12

### New

- Expand images and Mermaid diagrams in documents: ⤢ in the top right corner (or a double click on an image while reading) opens them filling the window – with zoom, pan, “Fit to screen” and 100 %, one after another with ← →. On shared and published pages too ([#1046](https://github.com/yannicschuller/flowplan/issues/1046)).
- Nested tags: write a tag as a path, such as “Health/Skin/Eczema” – it then also counts as “Health/Skin” and “Health”. #Health in the search, the tag overview (now a tree) and filters such as “is any of” find everything below; renaming a tag renames the tags below it ([#1045](https://github.com/yannicschuller/flowplan/issues/1045)).
- New “Checklist” view for task databases: large boxes to tick off, small details such as quantity or due date, groups by a select property. Completed records fold into “Completed (n)”, “+ Add” takes the group’s and filters’ values, “Delete completed” and “Mark all as open” tidy up. Offline too ([#1050](https://github.com/yannicschuller/flowplan/issues/1050)).
- Traditional Chinese (繁體中文) as an interface language of its own, fully translated: browsers set to zh-TW, zh-HK or zh-MO get it automatically, zh-CN stays with Simplified Chinese. Improvements are welcome at translate.flowplan.org ([#1057](https://github.com/yannicschuller/flowplan/issues/1057)).
- Import from Anytype: drop the space export “Any-Block” (JSON as a ZIP) into the import assistant – pages come with their blocks, relations as properties, tags with their colours, sets and collections as databases with their views. Links, images and files are kept ([#1063](https://github.com/yannicschuller/flowplan/issues/1063)).
- Two new templates of linked databases below a start page: “Novel / book project” (scenes, chapters, characters, places & world, research; a plot matrix of chapters and plotlines) and “Service desk” (tickets, contacts, devices; requester and devices in the side panel). With examples ([#1064](https://github.com/yannicschuller/flowplan/issues/1064), [#1065](https://github.com/yannicschuller/flowplan/issues/1065), [#1066](https://github.com/yannicschuller/flowplan/issues/1066), [#1067](https://github.com/yannicschuller/flowplan/issues/1067)).
- Relations as diagram on whiteboards: pick a record, relations such as Parents, Partner or Reports to and up to 5 levels up and down – the records arrive as cards that stay up to date, joined by lines as a tree in a frame. For family trees and org charts, say; “Refresh” adds what is new ([#1073](https://github.com/yannicschuller/flowplan/issues/1073), [#1075](https://github.com/yannicschuller/flowplan/issues/1075), [#1076](https://github.com/yannicschuller/flowplan/issues/1076)).
- Whiteboard notes, texts and shapes: heading lines (“# ”), and under “More” text sizes from small to extra large, emojis and icons in the text and four fonts (standard, serif, mono, handwriting). Sticky notes can have a cover picture on top. Export, search and copying keep it all ([#1084](https://github.com/yannicschuller/flowplan/issues/1084)).

### Improved

- Time tracking: after starting a timer, “Timer started: …” briefly shows with “Undo” (or ⌘Z / Ctrl+Z). It stops the timer, deletes its entry and lets the timer that starting it had stopped run on ([#1030](https://github.com/yannicschuller/flowplan/issues/1030)).
- AI providers: OpenAI-compatible providers take an optional reasoning effort, e.g. none for short workflow tasks. It goes with every request to that provider; left empty, requests stay as before. Also as an environment variable ([#1048](https://github.com/yannicschuller/flowplan/issues/1048)).
- Workflows: the AI tokens per workflow per day are now set under Limits & retention → Workflows – showing the limit in force, with “Reset to server default”. This budget is separate from the personal AI quotas ([#1049](https://github.com/yannicschuller/flowplan/issues/1049)).
- “My tasks” widget in the app: each task now shows what it belongs to (e.g. “Projects › Website relaunch” – the linked record or the record whose document holds it) and up to two tags. Only what you may read; switch it off in the widget with “Show tags and relations” ([#1033](https://github.com/yannicschuller/flowplan/issues/1033)).
- Quick capture in the desktop app: “As a task” makes a task without a date – it only gets one when you write it (“today”, “tomorrow 3pm”), shown as a 📅 chip. So what you capture into a backlog no longer lands among today’s tasks ([#1032](https://github.com/yannicschuller/flowplan/issues/1032)).
- Quick capture on the phone now also understands #tag, @person, !priority and >record like the desktop app – as chips under the title, saved into the database’s properties. Into a document, @person assigns the task ([#1034](https://github.com/yannicschuller/flowplan/issues/1034)).
- My tasks: “Move to …” offers the options you choose under Settings → Appearance & language → Editor – such as later today, this evening, weekend, next week – each with its own time and its target beside it. Plus “Pick a date …” with a calendar ([#1031](https://github.com/yannicschuller/flowplan/issues/1031)).
- CalDAV sync: “Location and attendees” in a calendar view’s settings turns a text property into the event’s location (both ways) and – when switched on – e-mail, person or relation properties into attendees. Your calendar account is the organizer, so the server can send invitations ([#1035](https://github.com/yannicschuller/flowplan/issues/1035)).
- Checklists in documents: “Delete checked items” in the block menu and the right-click menu removes the ticked tasks of one list in one step – after a question with the count, undone with ⌘Z / Ctrl+Z. Open subtasks stay and move up one level ([#1052](https://github.com/yannicschuller/flowplan/issues/1052)).
- Settings → Instance → Users: instead of “Here now”, the filters are “Live” (Flowplan open and in use right now), “Active today” (since midnight) and “Active (30 days)”, with DAU, WAU and MAU next to the number of accounts. Only people who are live get a green dot ([#1056](https://github.com/yannicschuller/flowplan/issues/1056)).
- Coloured mentions: in a database’s ⋯ menu, “Colour mentions by …” picks a select property, such as a status. Mentions of its records in documents, comments and the chat then show the colour of the record’s option and follow every change at once ([#1066](https://github.com/yannicschuller/flowplan/issues/1066)).
- Databases: URL properties and formulas with the “Link” format can show “As icon” – a small icon by file type (PDF, image, Office, archive, audio, video) instead of the long address. A click opens a new tab, the address is in the tooltip. Exports and the API keep the address ([#1079](https://github.com/yannicschuller/flowplan/issues/1079)).
- Databases: “Compact header” (page menu → Appearance) shows the title small in the row of the views, with the toolbar beside it where there is room. Cover, icon and properties are only hidden. For everyone, also in the split view and when published ([#1078](https://github.com/yannicschuller/flowplan/issues/1078)).
- Properties right of the text: under a database’s “Adjust layout”, “Right of the text” shows a record’s properties on wide screens in a column that stays in view while you scroll and can be collapsed. In narrow windows, on phones, in the side panel and when printing they stay on top ([#1070](https://github.com/yannicschuller/flowplan/issues/1070)).
- The browser tab now shows what is open: the title of the page, database, whiteboard, journal day or record (otherwise the view's name), followed by the workspace. In end-to-end encrypted spaces it shows only the space's name ([#1083](https://github.com/yannicschuller/flowplan/issues/1083)).
- Whiteboards: page and record cards can show as a compact pin (toolbar: “Look: Pin”) – icon, title and the colour from “Colour mentions by …”, made for maps and plans. Pages and records list under “On whiteboards” where they appear; a click jumps to the card ([#1071](https://github.com/yannicschuller/flowplan/issues/1071), [#1072](https://github.com/yannicschuller/flowplan/issues/1072)).

### Bug fixes

- Backups: when a scheduled backup is cut off because Flowplan is ended (for example with too little memory), no copy stays behind in tmp/ and the next try waits an hour; before, this could fill the disk.
- Formatted text properties: an underscore inside a word is no longer stored with a backslash in front of it, so the API and MCP read IDs and slugs back unchanged; values already stored are cleaned up once ([#1051](https://github.com/yannicschuller/flowplan/issues/1051)).
- Whiteboard: a connector’s label now sits centred on its line, on a background in the board’s colour, so line and text no longer touch. For straight, elbow and curved connectors, light and dark, at any zoom and in the exports ([#1053](https://github.com/yannicschuller/flowplan/issues/1053)).
- Admin widgets in the app: the instance overview now loads in milliseconds instead of seconds, even with large databases. Storage per workspace is counted once a minute in the background, and the check for new versions no longer holds up the answer ([#1055](https://github.com/yannicschuller/flowplan/issues/1055)).
- Memory: text recognition and reading PDFs for the search now run in a short-lived process of their own that gives its memory back when it ends; before, the main process kept hundreds of MB for good after large photos. The monitoring shows what grew native memory ([#1054](https://github.com/yannicschuller/flowplan/issues/1054)).
- Chat: direct messages in the sidebar show the person’s picture or initials as a whole circle again, with the full status dot at its bottom right. Long names are shortened with …, light and dark, at any sidebar width ([#1081](https://github.com/yannicschuller/flowplan/issues/1081)).

<details>
<summary>All commits</summary>

- Release notes: Traditional Chinese is fully translated (#1057) ([00b9721](https://github.com/yannicschuller/flowplan/commit/00b972160b76f40ee6c1edbc60783958a0be75d2))
- Whiteboard: "More" menu usable while editing a text (#1084) ([bc8ab9d](https://github.com/yannicschuller/flowplan/commit/bc8ab9d2dfc66c419d1e83b82e367a3818fbed76))
- Tests: Traditional Chinese content reference; specs tolerate newer Chromium ([1badbe0](https://github.com/yannicschuller/flowplan/commit/1badbe0a2d00fd3df841725e106144e9c36187f9))
- Load the template catalog on demand, out of the workspace shell ([c1a60c8](https://github.com/yannicschuller/flowplan/commit/c1a60c86ade8dae26397759099188f125993939f))
- Help docs and generated files (#1084) ([c5aa5d5](https://github.com/yannicschuller/flowplan/commit/c5aa5d5ed5c4ac44d01b9693260274f81e322811))
- Browser spec: sticky note heading and More formats (#1084) ([6562bcd](https://github.com/yannicschuller/flowplan/commit/6562bcd2a21f616d3b5b6744d7a8065d3e327979))
- Whiteboard: "More" text formats – sizes, symbols, fonts, sticky covers (#1084) ([6fd6f0e](https://github.com/yannicschuller/flowplan/commit/6fd6f0e26d75cc1e5961172111394df13af1abeb))
- Whiteboard: heading lines in sticky notes, texts and shapes (#1084) ([29b7b6e](https://github.com/yannicschuller/flowplan/commit/29b7b6ec158bc0ae375c0193d7fbf4f2d1a2e7a7))
- i18n: backup messages in every language, Anytype texts in Traditional Chinese ([6278b00](https://github.com/yannicschuller/flowplan/commit/6278b0005428f1aedb8b367303aedd58f537d577))
- Help docs and generated files (#1057b) ([bbf07ff](https://github.com/yannicschuller/flowplan/commit/bbf07ff706c68fe42de2a1db8da2b6f4f28ae6e2))
- Help docs and generated files (#1063b) ([0fa7d93](https://github.com/yannicschuller/flowplan/commit/0fa7d93288c572cc7713823ced24f3193f77be39))
- zh-Hant: instance is 實例 (Taiwan usage), not 例項 ([b385ab6](https://github.com/yannicschuller/flowplan/commit/b385ab6d3abf8a2d2ff8c6b2d903b7f53ea66f38))
- Fill the Traditional Chinese catalogue (#1057) ([203ef9d](https://github.com/yannicschuller/flowplan/commit/203ef9d9797b38a2f6f5f2e5cb8bc0fefa189f74))
- Help docs: interrupted backups ([ee164e9](https://github.com/yannicschuller/flowplan/commit/ee164e9b23886f75adc81cd599e2a0fabfed6b1a))
- Backups: sweep copies of killed runs, pause after a killed run, check free space ([9a3c3b1](https://github.com/yannicschuller/flowplan/commit/9a3c3b156a5f0a866a6a0aa7f98b4df04ce55ad9))
- Help docs and generated files (#1057) ([31e8630](https://github.com/yannicschuller/flowplan/commit/31e8630365dc66c4243c1b213338a6ccc0c55af4))
- Onboarding: offer Anytype in "Woher kommst du?" ([1c83b20](https://github.com/yannicschuller/flowplan/commit/1c83b20a12b161cbaf1d1c76c7508276a7b90d09))
- Keep zh-TW/HK/MO browsers on Simplified Chinese until zh-Hant is translated (#1057) ([efbac4e](https://github.com/yannicschuller/flowplan/commit/efbac4eb8dd043cf49185b7ffb721022a4292817))
- Test: storage refresh may finish before the answer on Postgres (#1055) ([749084a](https://github.com/yannicschuller/flowplan/commit/749084a126d4ac2ea30e9ca3cf0f81668774c46c))
- Browser specs: fix the failures of the 0.14.2 features; hover cards survive a member refresh ([76c1495](https://github.com/yannicschuller/flowplan/commit/76c1495e0fee0bcc88a631ab53278e86178fb88b))
- Quality check: move the JS budgets to the measured values after the 0.14.2 features ([8185acd](https://github.com/yannicschuller/flowplan/commit/8185acd08acf51e93f19514703b648a42cf9e49b))
- Help docs and generated files (#1071) ([f02bbd4](https://github.com/yannicschuller/flowplan/commit/f02bbd4ca9a788e4545fe4a4b9cb78246eb1da6e))
- Help docs and generated files (#1073) ([dd91a8a](https://github.com/yannicschuller/flowplan/commit/dd91a8a9ac69122fe2feb7e00fcf496e862ebae0))
- Number the whiteboard cards index schema 199 (#1072) ([829d06a](https://github.com/yannicschuller/flowplan/commit/829d06af8944e4b09ea95c971bd52e453b669f82))
- Whiteboards: cards as map pins and "On whiteboards" (#1071, #1072) ([0c31d99](https://github.com/yannicschuller/flowplan/commit/0c31d996b18a5d94d10710e3fa5cffe3739cccf0))
- Help docs and generated files (#1083) ([88a094f](https://github.com/yannicschuller/flowplan/commit/88a094f054cf0b9f9bf3847a73c4495677c34f29))
- Relations as diagram on whiteboards (#1073, #1075, #1076) ([a6d001d](https://github.com/yannicschuller/flowplan/commit/a6d001d8eea6cf65a83e52b5b40751b6ebaf5954))
- Help docs and generated files (#1064) ([8d1282f](https://github.com/yannicschuller/flowplan/commit/8d1282fc146b0b2e81b1f3016c1fd5363169ed58))
- Browser tab title shows what is open (#1083) ([88bdebe](https://github.com/yannicschuller/flowplan/commit/88bdebe2814f6f58ab2aa686335cc78fd30c0c76))
- Templates "Novel / book project" and "Service desk" (#1064, #1065, #1066, #1067) ([0095993](https://github.com/yannicschuller/flowplan/commit/00959932af85765aa656701c30a098bd27e1e6e1))
- Help docs and generated files (#1063) ([e3fdfb6](https://github.com/yannicschuller/flowplan/commit/e3fdfb690f4a17d014fe30b78bef6279a92fb406))
- Import from Anytype's native Any-Block export (#1063) ([b0337fd](https://github.com/yannicschuller/flowplan/commit/b0337fd84695072161a8446f7ae2a43804a7557b))
- Help docs and generated files (#1057) ([fb72196](https://github.com/yannicschuller/flowplan/commit/fb72196da84bdbb89c2ffd5582f931f5e102a735))
- Help docs and generated files (#1070) ([90a666d](https://github.com/yannicschuller/flowplan/commit/90a666d221c449ceb3141da36638822b1c930ca5))
- Traditional Chinese (zh-Hant) as an interface language of its own (#1057) ([9cfb780](https://github.com/yannicschuller/flowplan/commit/9cfb780827d57c519a3132e0f799660ad97d3c05))
- Record layout: properties right of the text (#1070) ([bcdf388](https://github.com/yannicschuller/flowplan/commit/bcdf3889f87d911f8805332cc0bfbaf020ed37f2))
- Help docs: compact header (#1078) ([0d4669b](https://github.com/yannicschuller/flowplan/commit/0d4669b1e105c5829f854a1cede98a1739a8ff05))
- Help docs and generated files (#1079) ([7e120c8](https://github.com/yannicschuller/flowplan/commit/7e120c8a1a940dfbbf8a40050e1f6c078b86404b))
- Databases: "Kompakter Kopf" / "Compact header" switch per database page (#1078) ([e3e92fa](https://github.com/yannicschuller/flowplan/commit/e3e92fad84f6830490205bf25ba1d3671ae2856b))
- Help docs and generated files (#1066) ([2caf906](https://github.com/yannicschuller/flowplan/commit/2caf906be2f0efd4bf18453ad260c8857136ac92))
- URL and Link formula properties can show addresses as icons (#1079) ([190fa22](https://github.com/yannicschuller/flowplan/commit/190fa220e3a80783e0965bd21ba5e229b930a8d3))
- Colour mentions of records by a select property (#1066) ([3afe94a](https://github.com/yannicschuller/flowplan/commit/3afe94a8af109072ba9d84faa048d5342a9511de))
- Chat sidebar: whole avatar and presence dot in direct messages (#1081) ([4d542e5](https://github.com/yannicschuller/flowplan/commit/4d542e58b713051dcd96e80ed2ec58885addf925))
- app-release skill: no Android-only changes in the App Store notes ([95a08bb](https://github.com/yannicschuller/flowplan/commit/95a08bb2f3f55312491434dd038caea30da13aea))
- Bump livekit-client from 2.25.0 to 2.26.3 ([79e832a](https://github.com/yannicschuller/flowplan/commit/79e832afcf7fe6c4127767115f22665745de0c5c))
- Bump nodemailer from 10.6.2 to 10.6.4 ([5f2d73b](https://github.com/yannicschuller/flowplan/commit/5f2d73b2720d0989af476a8b806e035f13a8953c))
- Bump @playwright/test from 1.64.1 to 1.65.2 ([ca52396](https://github.com/yannicschuller/flowplan/commit/ca52396ffa1e244b78ff139f5c3a7bd26051ae04))
- Bump prettier from 3.9.10 to 3.10.2 ([b2a0b2a](https://github.com/yannicschuller/flowplan/commit/b2a0b2aebdba32e62ea194c2e2715dd805cfece8))
- Bump the tiptap group with 17 updates ([d5c9e82](https://github.com/yannicschuller/flowplan/commit/d5c9e823c7362503f0803826db8e85697a007cc6))
- OCR: load the LSTM core Tesseract's worker needs; whiteboard label spec fixed (#1054, #1053) ([d456b18](https://github.com/yannicschuller/flowplan/commit/d456b18bbacf15f105ee4d97946628bc4af4d118))
- Help docs: native memory and file text process (#1054) ([91953bf](https://github.com/yannicschuller/flowplan/commit/91953bf4084eb3ab4b46da4e70f64f1e583deac0))
- Native memory: file texts out of process, what grew it in the monitoring (#1054) ([fec25c2](https://github.com/yannicschuller/flowplan/commit/fec25c2ef1abe3ce33c7dde628453304cc70b3ca))
- Index files(page_id) (#1055) ([6057b01](https://github.com/yannicschuller/flowplan/commit/6057b01827067922acfd1b6773d95274e0d5c4df))
- Admin widgets: answer GET /api/mobile/admin-summary in milliseconds (#1055) ([a9cff8a](https://github.com/yannicschuller/flowplan/commit/a9cff8ab061e5f184b3c9a8e7184253969e0b551))
- Whiteboard label spec: measure the room around the letters relative to the zoom (#1053) ([f3d0b85](https://github.com/yannicschuller/flowplan/commit/f3d0b85db1cc83db0680d2168917ab1083aefc14))
- Help docs: users Live, Heute aktiv and DAU / WAU / MAU (#1056) ([eca6857](https://github.com/yannicschuller/flowplan/commit/eca6857ade05a2c3e1c7586ed0c48fb66bcba6a7))
- Users: Live, Heute aktiv, Aktiv (30 Tage) and DAU / WAU / MAU (#1056) ([8cd37b5](https://github.com/yannicschuller/flowplan/commit/8cd37b5f484a41cace19cb22c41f9abc33a0c4c0))
- Whiteboard: connector labels centred on the line on a canvas-coloured pill (#1053) ([f7fddf7](https://github.com/yannicschuller/flowplan/commit/f7fddf7d9983b32ba8840053a06c8f3578966a79))
- Help docs: delete checked items (#1052) ([a3ea20c](https://github.com/yannicschuller/flowplan/commit/a3ea20ca6498d7cfd7ebb1ba9b65733293b3c7bf))
- Checklists: "Delete checked items" next to the bulk actions (#1052) ([c25f1e2](https://github.com/yannicschuller/flowplan/commit/c25f1e2c429b464138b926ede3621c0c166f5831))
- Formatted text: no backslash before an underscore inside a word (#1051) ([1475a22](https://github.com/yannicschuller/flowplan/commit/1475a22c59bff6f2ebe772e8755418e6af4dab7c))
- Fix the red CI of d6d015d4: Postgres test, JS budgets, browser specs ([b99e1ec](https://github.com/yannicschuller/flowplan/commit/b99e1ec218477783fcd09884dd1f80e4f155613c))
- Usage card: the catch-all database group names its largest tables ([d6d015d](https://github.com/yannicschuller/flowplan/commit/d6d015d4e8282da975a2291c4a54af681d5dd248))
- Help docs: checklist view (#1050) ([0428890](https://github.com/yannicschuller/flowplan/commit/04288905af19231a17321f5e8f8bcf13f12550dc))
- Checklist view for task databases (#1050) ([6743b03](https://github.com/yannicschuller/flowplan/commit/6743b03bd32d4420f0773b44405bb5ef475075ae))
- Help docs: nested tags (#1045) ([c7b24d9](https://github.com/yannicschuller/flowplan/commit/c7b24d9ba4bac6e0a8082fc3762418d1759b73c9))
- Help docs: location and attendees in calendar sync (#1035) ([c20748f](https://github.com/yannicschuller/flowplan/commit/c20748f1bb32f2241b71286875b3d4d34814f6f7))
- Hierarchical tags: a tag path counts as its ancestors (#1045) ([69c8f50](https://github.com/yannicschuller/flowplan/commit/69c8f5052cfa57de936e5e9b63376e4544afe6dd))
- CalDAV sync: location and attendees from properties (#1035) ([368e044](https://github.com/yannicschuller/flowplan/commit/368e04438b11403f3b1976d1a17845e2c08f89c6))
- Help docs: postpone options (#1031) ([cfaaa28](https://github.com/yannicschuller/flowplan/commit/cfaaa2829649e10b5456e20cbb9a92ea9aa59156))
- My tasks: choose your own postpone options (#1031) ([76cbcfb](https://github.com/yannicschuller/flowplan/commit/76cbcfb801e03fa6555be7fa763059dbcd6e411d))
- Help docs: capture and widget context (#1032, #1033, #1034) ([1da9dd9](https://github.com/yannicschuller/flowplan/commit/1da9dd9d5609e2ee9f3823da92fb3faa66825ed5))
- Capture: undated desktop tasks (#1032), phone shorthand chips (#1034) ([2941489](https://github.com/yannicschuller/flowplan/commit/29414893ca2139ebf221a4d01f5c66a9cb03da70))
- Mobile widgets: tasks carry their context and tags (#1033) ([daebf35](https://github.com/yannicschuller/flowplan/commit/daebf35e8c8be43f401a54731ea696180eae800c))
- Help docs: expand images and diagrams (#1046) ([64b8219](https://github.com/yannicschuller/flowplan/commit/64b82195f1d46bb0a747f5e78df39f8a38b2c817))
- Help docs: reasoning effort, workflow AI tokens (#1048, #1049) ([b15646f](https://github.com/yannicschuller/flowplan/commit/b15646fe6c4d64dd82321a36e2f8fbeb96deb773))
- Expand images and Mermaid diagrams in documents (#1046) ([69a524b](https://github.com/yannicschuller/flowplan/commit/69a524b19b7c2a8bbde6f1d789bb216f0cb064e3))
- Help docs: undo a started timer (#1030) ([55577e6](https://github.com/yannicschuller/flowplan/commit/55577e6af79ed7f7a5a3cfb603e9c45eff4461be))
- AI reasoning effort for OpenAI-compatible providers; AI tokens per workflow in the administration (#1048, #1049) ([2eefafb](https://github.com/yannicschuller/flowplan/commit/2eefafb3c631fa983d1c238c743cd7605f488b39))
- Undo a started timer: "Timer gestartet · Rückgängig" (#1030) ([c4c42d7](https://github.com/yannicschuller/flowplan/commit/c4c42d7bbb2befeb9514afcb3311b3376218bc7b))

</details>

## v0.14.1 – 2026-12-10

### New

- Document list: an optional column between the page tree and the page lists the pages of the space or page chosen in the tree – with a filter, sorting by title or last update and a line of text per page. It stays put while you open pages from it; on phones a screen of its own ([#1010](https://github.com/yannicschuller/flowplan/issues/1010)).
- Favourites by keyboard: holding ⌥ ⌘ (Ctrl + Alt) shows numbers beside the first nine favourites, ⌥ ⌘ 1 … 9 opens them. The keys held with the digits – for workspaces and the desktop app's tabs too – can be changed in the keyboard shortcut overview.
- Create workspace: a name is still enough – or set it up step by step. The purpose (team, project, knowledge base, personal, empty) fills in features, spaces and look; plus invitations, icon and colour, with a preview of the sidebar.
- Wizards for admins: “Set up SSO / directory” (OIDC with presets for Keycloak, Authentik, Entra ID and Google, LDAP, SCIM), “Set up a backup target” (SFTP, Hetzner Storage Box) and “Custom domain” for publications guide you step by step, with a test and a summary.
- Plan a meeting and Connect a calendar now go step by step: a title or an iCal link is still enough – or choose the time or a poll, invitees, agenda and reminder; for a calendar the account, a connection test, the calendar and the view, with a preview.
- Import as an assistant: drop a file – Flowplan recognises Notion, Obsidian, Markdown, CSV, Excel, PDF, Word, Jira, Trello and more and shows right away what comes in. Or step by step: source, file or connection (Notion, BookStack), preview with notes, target, options and progress.

### Improved

- Related pages, “Linked from” and unlinked mentions each have their own switch and apply to your account on every device – browser, iframe and app. Owners set the default for every member under Workspace → General ([#1015](https://github.com/yannicschuller/flowplan/issues/1015)).
- Favourites show locked and protected pages with their lock, like the page tree ([#1007](https://github.com/yannicschuller/flowplan/issues/1007)).
- Monitoring: in five tabs with their own addresses – Overview, Usage, Errors & security, Chat & calls, Operations. Each tab loads only its own data and code, so the overview opens much faster; cards in two columns, the time range once at the top.
- Calls: the controls sit in one row at the bottom – “React” with raise hand, “More” for background and devices, leave on the right. Below, the tabs “People”, “Chat” and “Tools” count unread messages, people waiting and raised hands. Tiles use the width; only whoever speaks gets a ring.
- Settings: long pages are split into tabs – Instance → Name & version, AI, Threats & incidents and Storage & backup, as well as Notifications and Appearance & language. Every tab has its own address; links and the search open the right one.
- Features: the building blocks are a compact list with icon, sentence and switch – about a third as long as before. The preview picture appears when you open a row.
- SFTP backup: “Back up now” keeps running in the background even when you close the page; the card shows the step, progress, files, megabytes and time so far – after a reload too. Only one backup runs at a time, and the card shows the free space on the target.
- CSV and Excel import into a database: large files with up to 100,000 records split themselves into steps of 5,000. The dialog shows the progress and can be cancelled; if a step fails, it says what was imported. CSV files in a ZIP import may be that large too.
- Board: calmer cards – title first, then fixed lines for project (grey instead of the accent colour), people and date; empty properties are left out. Handle and open icon appear on hover. Columns are lightly tinted in their status colour (“Tint columns”). Active chips are neutral ([#1014](https://github.com/yannicschuller/flowplan/issues/1014)).
- Large databases: filtering, sorting and grouping many records is about three times faster (70,000 records: about 0.15 instead of 0.5 seconds), and opening a database reads its records in order straight from an index.
- Large databases: versions are stored compressed (70,000 records: about 5 instead of 50 MB, older versions follow in the background). The search in a view filters after a short pause in typing and, like sorting by text, is several times faster.
- Whiteboard: text in shapes is no longer cut off – per element the shape grows with the text (the new default), the text shrinks to fit, or the size stays fixed and a mark shows that text is hidden. Font sizes from 6 px ([#1017](https://github.com/yannicschuller/flowplan/issues/1017)).
- Large databases: from 10,000 records, tables and lists load only the records you scroll to – the count, column calculations, “Select all” and the CSV export still cover all of them. When someone changes something, open tabs fetch just the changed records instead of all.
- Databases on phones: a table's view chips now have the view's menu – tap the active chip (⋯) or hold any chip to rename, duplicate, move, set as default or delete the view. The tabs of other views open it with a long press too.
- My tasks: in “Add a task …”, Tab opens the destination search as in quick capture – typing filters, ↑ ↓ choose, Enter or Tab take it, Esc goes back; Alt + ↑/↓ switches the destination directly. Listed in the keyboard shortcut overview too ([#1023](https://github.com/yannicschuller/flowplan/issues/1023)).
- Reminders of done tasks no longer arrive: tick a task off early – in a document, in My tasks or as a record with a status or checkbox – and its reminder is struck through and paused; open again, it applies again. Recurring tasks pass it on to the next one ([#1025](https://github.com/yannicschuller/flowplan/issues/1025)).
- My tasks: below “Add a task …”, a chip now also shows the date it recognised, e.g. “📅 Tomorrow, Fri, Dec 11” – before the repeat and reminder chips. For “every Monday” without a date it shows the first day ([#1024](https://github.com/yannicschuller/flowplan/issues/1024)).
- My tasks: after ticking something off, the message offers “Undo”, and ⌘Z or Ctrl+Z brings back the task or record ticked off last – pressed again, the ones before, with the status they had. While you type in a field the shortcut stays with the text ([#1026](https://github.com/yannicschuller/flowplan/issues/1026)).
- My tasks: tasks from a database record's document show the record next to the database, such as “Projects › Website relaunch”, with its icon – a click opens it. Whoever may not see the record's title sees the database only ([#1027](https://github.com/yannicschuller/flowplan/issues/1027)).
- My tasks and the home page's “My tasks” widget: records with a date and a time are listed within a day in the order of their time (in your time zone), after those without a time – like all-day events in the calendar – instead of alphabetically ([#1028](https://github.com/yannicschuller/flowplan/issues/1028)).
- Home page widget “My tasks”: now a compact My tasks – add tasks in natural language, pick the destination with Tab, filter as there (saved per widget), tick off with undo, and use ⋯ to change the date, reminder or destination, or to delete ([#1029](https://github.com/yannicschuller/flowplan/issues/1029)).
- Formulas: the new format “Link” makes a result such as concat("https://…/", prop("Name"), ".pdf") clickable – in the table, the record, cards and the Markdown export, like a URL property. Anything that isn't an http(s) address stays text ([#1047](https://github.com/yannicschuller/flowplan/issues/1047)).

### Bug fixes

- Home page: a “My tasks”, “Journal” or “Study” widget stays visible even when the workspace hides that place in the sidebar – before, it only showed while editing ([#1005](https://github.com/yannicschuller/flowplan/issues/1005)).
- Calls: guests see a page shared in the call beside the call again instead of an empty white panel – on instances with their own address for public pages too.
- Databases on phones: cards and table look the same – the same view chips, the same compact tools row and the round + button; the same icon in that row switches between them. “Show on phones” lists the properties compactly, one per line ([#1013](https://github.com/yannicschuller/flowplan/issues/1013)).
- Threats & incidents: the details of a “Probing of addresses and IDs” incident, its events and its notifications show in the interface language instead of always in German – also for incidents already stored ([#1016](https://github.com/yannicschuller/flowplan/issues/1016)).
- Tags in the text: a tag put in with “#” shows in its colour instead of always grey ([#984](https://github.com/yannicschuller/flowplan/issues/984)).
- Phone widgets: “My day”, “Today”, “Journal and habits” and other widgets with chosen calendars or databases show their content again instead of “Can’t be reached right now” ([#1018](https://github.com/yannicschuller/flowplan/issues/1018)).
- Home page and dashboards: the “My tasks” widget also lists the records of task databases you are assigned to – as the My tasks page does – instead of “Nothing due – nice!”. So do the tasks in “Agenda” and the open tasks in “This week” ([#1019](https://github.com/yannicschuller/flowplan/issues/1019)).
- Dropdown lists (such as the language in the welcome dialog) no longer run past the edge of the window: a long list is as tall as the room to the edge and scrolls.
- Drawing block on tablets: while drawing, no touch scrolls the page any more – not the resting hand (even when the tablet reports it as small as a fingertip), not a finger, not on the toolbar or the block's edge. Two fingers on the block still scroll ([#441](https://github.com/yannicschuller/flowplan/issues/441)).
- Calls without a media server: if a connection has not come about after 15 seconds, the tile shows a warning instead of “connecting …”, and the call explains that on different networks (such as a phone on mobile data) a TURN server is probably missing ([#1020](https://github.com/yannicschuller/flowplan/issues/1020)).
- Timeline: selects open one list again, not the browser's as well. The period dialog adds a missing end date, the settings a milestone property. Properties can be edited and deleted under “Columns” in the view settings ([#1021](https://github.com/yannicschuller/flowplan/issues/1021)).
- Drawing with an e-ink tablet's stylus: when the tablet reports the stylus as a finger (even only as it touches down), it still draws and isn't taken for the palm; resting your hand while writing keeps the stroke going instead of scrolling the page ([#1022](https://github.com/yannicschuller/flowplan/issues/1022)).
- My tasks: the “Move to page” dialog stays tidy with long task titles – the title takes at most two lines (in full as a tooltip) and the buttons sit in one row below it, on phones too ([#1036](https://github.com/yannicschuller/flowplan/issues/1036)).
- Quick capture and “Add task”: a day without a time in a database whose calendar or timeline uses an end date now fills the end too (or the start, when the due date is the end) with the same day – an all-day record that reaches the synced calendar as an all-day event ([#1038](https://github.com/yannicschuller/flowplan/issues/1038)).
- “Move to page …” in My tasks offers “Today (journal)” at the top: the task goes into today's journal day, created if needed. The list shows only what you can see – no one else's private spaces – and someone else's space sharing a name carries its owner's name ([#1037](https://github.com/yannicschuller/flowplan/issues/1037)).
- Time tracking on boards: dragging a card with a running timer now takes the timer along with the card instead of leaving it behind at the old place – in galleries and boards with swimlanes too ([#1039](https://github.com/yannicschuller/flowplan/issues/1039)).
- “Due today” is no longer a reminder: its own setting “Due tasks”, inbox only by default (changed reminder channels are kept), a calendar icon, a note on why it comes, the record's title and a way to turn it off. The same task in two records now notifies for both ([#1040](https://github.com/yannicschuller/flowplan/issues/1040)).
- My tasks: when editing a title, selected text no longer appears struck through, and the field is only as tall as the title ([#1043](https://github.com/yannicschuller/flowplan/issues/1043)).
- iPhone and Android app: quick capture is the same dialog in the widget and in the app. It understands “tomorrow 3pm”, “every Monday” and “!1h” like “Add task …” and shows them as chips; “Save to” has a search and remembers the last target ([#1042](https://github.com/yannicschuller/flowplan/issues/1042)).
- Home page: “Time tracked” in “This week” counts time added by hand in full again – before, only up to now, so 20 h plus 3 h showed as 22.6 h. Time added by hand lands on the chosen day in your time zone, and the hours read “23h” or “22h 36m” as everywhere else in time tracking ([#1044](https://github.com/yannicschuller/flowplan/issues/1044)).

<details>
<summary>All commits</summary>

- Help docs: EN notifications and desktop capture ([921e50b](https://github.com/yannicschuller/flowplan/commit/921e50b741f2e87559fe32e78312dfe0bfb39058))
- Rows test (#383): run the opening steps to the end before writing synchronously ([2193f54](https://github.com/yannicschuller/flowplan/commit/2193f5428ef686550dbaf3fc03013b2af87dc8e6))
- Rows test (#383): wait for the opening steps before writing synchronously ([4d489b6](https://github.com/yannicschuller/flowplan/commit/4d489b6afbd1255274f14fcca45946dd77467fc2))
- Fix four failing browser specs; Enter right after a link ends the edit ([3bf3de2](https://github.com/yannicschuller/flowplan/commit/3bf3de28bf3252aa37c0495be598739eadb77555))
- Due today: the switch-off link opens the notification kinds (#1040) ([12043f5](https://github.com/yannicschuller/flowplan/commit/12043f54d97f351b2185ed9baa134b4bb51dbc8d))
- Formula format "Link" makes http(s) results clickable (#1047) ([a253bb1](https://github.com/yannicschuller/flowplan/commit/a253bb1a11409cde826ef969670ed7f372f30574))
- Help docs: offline capture queue (#1042) ([c0b5efc](https://github.com/yannicschuller/flowplan/commit/c0b5efcb1a981c50e2763914db72f9e59d007c1c))
- Help docs: capturing in the app (#1042) ([4c5f6ad](https://github.com/yannicschuller/flowplan/commit/4c5f6ad8936631a9fd8b9d83da681e7a2b951751))
- Merge due tasks as their own notification kind, inbox only by default (#1040) ([5f72aba](https://github.com/yannicschuller/flowplan/commit/5f72aba86d2ce13f8e1887f2eb66666a404e6ccf))
- Mobile capture sheet reads the shorthand like My tasks; quick capture in the app opens it (#1042) ([c3c8962](https://github.com/yannicschuller/flowplan/commit/c3c8962b9590364feb95517ce74dac344ba37800))
- Count time added by hand in full in "This week" (#1044) ([e008e9f](https://github.com/yannicschuller/flowplan/commit/e008e9f09addea636010a92558a9fba4436b8621))
- Notifications: "Due today" as its own kind, inbox only by default (#1040) ([bdfeb19](https://github.com/yannicschuller/flowplan/commit/bdfeb1983487fe5dc132a3c252dfaaccb7005f4d))
- Fix struck-through selection and oversized field when editing a title in My tasks (#1043) ([caa55e7](https://github.com/yannicschuller/flowplan/commit/caa55e7991896cd80a5a5fc668e3f0d99979d5f7))
- Inbox: "Due today" says it is no reminder and how to turn it off (#1040) ([8c8ae84](https://github.com/yannicschuller/flowplan/commit/8c8ae8428a57d80617a62e9010e4d9bec31927fb))
- Tests: register the timer copy's custom properties (#1039) ([78ca977](https://github.com/yannicschuller/flowplan/commit/78ca97708f1fef1278543aab33d20d3c46b9bbba))
- Board: the running timer travels with a dragged card (#1039) ([e9eb954](https://github.com/yannicschuller/flowplan/commit/e9eb9549d704d6554bd4e319ce12c4348236aa21))
- My tasks: "Today (journal)" as a move destination (#1037) ([8cf63c1](https://github.com/yannicschuller/flowplan/commit/8cf63c1ccf49fd3dc58c02cab6d4bf7f317f1b90))
- Capture: a day without a time fills both ends of a range (#1038) ([23522fd](https://github.com/yannicschuller/flowplan/commit/23522fdf331095b52147db36d014f7128632fc57))
- My tasks: keep the move dialog tidy with long task titles (#1036) ([f72f86d](https://github.com/yannicschuller/flowplan/commit/f72f86d8a5ef6d15414ae9647092352d7107da4c))
- Help docs: the My tasks home widget (#1029) ([73e09e2](https://github.com/yannicschuller/flowplan/commit/73e09e23b3a8d9f2001c511a0315453d97d690dd))
- Home: the "My tasks" widget becomes a compact My tasks (#1029) ([8ab6f61](https://github.com/yannicschuller/flowplan/commit/8ab6f61172879e8089084d524cbe492b42ae72c4))
- Release notes 0.14.1: close the #1021 entry (broken by the #1022 merge) ([b663267](https://github.com/yannicschuller/flowplan/commit/b6632678d40a7cec843bea7338ac25f0baf000f9))
- Drawing block: an e-ink tablet's stylus reported as a touch draws (#1022) ([50178c7](https://github.com/yannicschuller/flowplan/commit/50178c746529087f0bbeda2e291ee88f59dff78e))
- Help docs: undo, record context and time order in My Tasks ([33b10e0](https://github.com/yannicschuller/flowplan/commit/33b10e013086df046dd84b402658072849db22e8))
- My tasks: undo a tick-off, the record of a task, records by time (#1026, #1027, #1028) ([55db9b3](https://github.com/yannicschuller/flowplan/commit/55db9b3a303c200403664abd7fd75c4b994bb896))
- Help docs: timeline milestones and end date (#1021) ([5d2d4c0](https://github.com/yannicschuller/flowplan/commit/5d2d4c0d2d803d335bdcc902e16d4321d8c8f671))
- Timeline: one list per select, end date and milestones set up in place (#1021) ([96271ad](https://github.com/yannicschuller/flowplan/commit/96271adc3032602c9a1882e7add49c430dfcd85e))
- My tasks: a chip for the due date the new task's text names (#1024) ([6bf1a74](https://github.com/yannicschuller/flowplan/commit/6bf1a7467eac4a3aa2f18db839c7079c6442ae49))
- My tasks: Tab searches the destination; done tasks' reminders pause (#1023, #1025) ([79c0f30](https://github.com/yannicschuller/flowplan/commit/79c0f30af07baf246bcf6b3cd81d6240b2c2fad3))
- Help docs: the view menu on phones ([dffc81d](https://github.com/yannicschuller/flowplan/commit/dffc81db2ccf0c12677eecc408d51736349ed4e9))
- Databases on phones: the view chips get the view's menu ([b4ea8a1](https://github.com/yannicschuller/flowplan/commit/b4ea8a13872adbce53566eea3a4237d672c95002))
- Help docs: calls without TURN ([5bdb48d](https://github.com/yannicschuller/flowplan/commit/5bdb48df0aa3e5b5638e7ff90ab937445ce678b0))
- Calls: say when a peer-to-peer connection does not come about (#1020) ([20d5ffb](https://github.com/yannicschuller/flowplan/commit/20d5ffbcbebd4f494b7a2863f36e2ccf7574c97c))
- Quality check: JavaScript measurements after the 0.14.1 features ([cca7948](https://github.com/yannicschuller/flowplan/commit/cca7948eaee11e4346fecf15d26e9f4e7f64858f))
- Visual baselines from ubuntu-latest ([1fe344f](https://github.com/yannicschuller/flowplan/commit/1fe344ff10e78d7e1edff322257c8114ad8d8ef7))
- Browser specs: phone view chips for forms and workspace, ?rows=window in page routes, settled home drag ([6a36607](https://github.com/yannicschuller/flowplan/commit/6a36607d6a3658bba48af3e2f62b55911d6e27f9))
- Tests: database specs on the phone tools (#1013) and large databases (#383) ([a862f74](https://github.com/yannicschuller/flowplan/commit/a862f7450940c0fabc3d22c07c43b79af78afa2c))
- Phone databases: view chips scroll and are 44 px targets ([e0ada7c](https://github.com/yannicschuller/flowplan/commit/e0ada7c6ae7ea9f288e3da0eba838ea80ff37688))
- Setup wizards: make their browser specs pass; SCIM check shows only new requests ([c7ad1bd](https://github.com/yannicschuller/flowplan/commit/c7ad1bd19463169916e87bb71345dd20fe51af43))
- Settings: load the setup and import wizards when they open ([94711e1](https://github.com/yannicschuller/flowplan/commit/94711e193ef2d33d340bc0d941ba4a5a04cb2c4d))
- Drawing block: a touch beside the block no longer ends drawing (#441) ([7fc4f8f](https://github.com/yannicschuller/flowplan/commit/7fc4f8fc7c71df48c73e5f87523cf362c25be4e1))
- Select: the list is as tall as the room to the window's edge and scrolls ([c50f6b8](https://github.com/yannicschuller/flowplan/commit/c50f6b84def4e139cb795b54023d2312385e7b81))
- Import assistant: labels as rows, without the form label's margin ([e118bf8](https://github.com/yannicschuller/flowplan/commit/e118bf84db3217fe5f8292250e62f89b80ecfa9f))
- Locales: sort after the wizards merge ([c7bfa66](https://github.com/yannicschuller/flowplan/commit/c7bfa669317bb870268cfbbe3b45724aca43be25))
- Home calendar and stats widgets: count my tasks as My tasks does (#1019) ([0890574](https://github.com/yannicschuller/flowplan/commit/0890574db00019a10fecb0000936397ef9e7e410))
- Home and dashboard "My tasks": list task records as My tasks does (#1019) ([a0f8486](https://github.com/yannicschuller/flowplan/commit/a0f8486c10360017ba0ab6213f6539c9728f91ee))
- Widgets: accept the apps' settings keys as widget ids (#1018) ([548e705](https://github.com/yannicschuller/flowplan/commit/548e7056b2fb9f6a09863aff60aa34d574a828e2))
- Wizards: name the calendar pickers, no empty section in the summary ([b208368](https://github.com/yannicschuller/flowplan/commit/b2083689df56920a931b8a22b02b01fabd1dba91))
- Help docs: setup wizards for SSO, backup target and custom domains ([38bf270](https://github.com/yannicschuller/flowplan/commit/38bf2703f64af461589773a6619eafab8d54d4e7))
- Obsidian import: the options also for a vault uploaded to disk ([1c9b67b](https://github.com/yannicschuller/flowplan/commit/1c9b67bcc67fe39913bc238d5dadc495f560fa0c))
- Calendar wizard spec: give the new account its workspace first ([197f382](https://github.com/yannicschuller/flowplan/commit/197f382af22ebf68acd097949ef72724d660bf52))
- Tags in the text: draw the chip in its tag's colour (#984) ([9a2f12a](https://github.com/yannicschuller/flowplan/commit/9a2f12a6d3e1d7904bfd2e207c61540ff04f9552))
- Import as an assistant on the step dialog ([4e35f59](https://github.com/yannicschuller/flowplan/commit/4e35f598da4190641e6ea24a2fefd05d316935ce))
- Plan a meeting and connect a calendar step by step ([c4ff963](https://github.com/yannicschuller/flowplan/commit/c4ff963d5215d7a2dad93368769e293ab64464ab))
- Setup wizards for SSO / directory, the backup target and custom domains ([49b43f9](https://github.com/yannicschuller/flowplan/commit/49b43f9d78f76b223dddb3bb106e2a7091971d0a))
- Help docs: whiteboard text fit (#1017) ([8b36ed8](https://github.com/yannicschuller/flowplan/commit/8b36ed8d3063d86b70daa1d9150d23826b72daa9))
- Feature media: pictures for chat, calls, meetings and guest links ([abe5536](https://github.com/yannicschuller/flowplan/commit/abe55365a7659671b7161fc75da199fab5864fcf))
- Large databases: a window loads anew when what one may see changed ([2a7d3e5](https://github.com/yannicschuller/flowplan/commit/2a7d3e50a0b731e77f6ca2ba60668718616c82c0))
- Offline copy: pages asked for with the app's records ([3a0b86c](https://github.com/yannicschuller/flowplan/commit/3a0b86c7fb65f78c1667241e633225519b20b55e))
- Whiteboard: text fits its shape – grow, shrink or fixed; fonts from 6 px (#1017) ([34d4745](https://github.com/yannicschuller/flowplan/commit/34d4745cbb18eafbf7fa2e433ecf15301ecdc259))
- Large databases: release note, translations of the new messages ([26113b9](https://github.com/yannicschuller/flowplan/commit/26113b9df2bd6c4652617f4d97aa812778dffc81))
- Drawing block: no touch scrolls the page while drawing on a tablet (#441) ([f6e5913](https://github.com/yannicschuller/flowplan/commit/f6e59137e79e43bf864920ba11ca0c215ac15de4))
- Large databases: table and list views load windows from the server ([657275c](https://github.com/yannicschuller/flowplan/commit/657275cabe3c5c49aa8fd08fa230d17d4a5eede4))
- Help docs: compressed database versions ([b82e9ac](https://github.com/yannicschuller/flowplan/commit/b82e9ac3bf3549df943e20ab0082fc1cc74d79ba))
- Large databases: compressed versions, deferred search, cached search texts and sort ranks ([ecbf90f](https://github.com/yannicschuller/flowplan/commit/ecbf90f28d04bd60d8903c74257c8c8079bf1800))
- Large databases: records in windows of a view on the server ([166e022](https://github.com/yannicschuller/flowplan/commit/166e022961d7e655d70249a028fb519d89e7ada7))
- Security: word incident and event details in the reader's language (#1016) ([48495e6](https://github.com/yannicschuller/flowplan/commit/48495e6ae6e00bcb7a413622d62fa5d8646ffad2))
- Large databases: slim records and delta refresh for open tabs ([5ad7679](https://github.com/yannicschuller/flowplan/commit/5ad7679b3550ecd81fab76ed19444ad72b7e0b0d))
- Large databases: faster views, an index for the record order ([bbb8631](https://github.com/yannicschuller/flowplan/commit/bbb8631b619c79cf60553c114de030ebb863c740))
- Help docs: large CSV imports ([6063302](https://github.com/yannicschuller/flowplan/commit/6063302fa606bba26e7de6b1ff6d41f6fc3fc875))
- Board: calmer cards, tinted columns, neutral toolbar chips (#1014) ([61eec4b](https://github.com/yannicschuller/flowplan/commit/61eec4b4b762a2908706b03c0de64f2584cce956))
- Large CSV and Excel imports split themselves into batches ([15ef808](https://github.com/yannicschuller/flowplan/commit/15ef8086a98d9030c34da68862c575ac71fb8629))
- Tests: the workspace wizard runs per colour scheme ([9de635a](https://github.com/yannicschuller/flowplan/commit/9de635ad9f0be79c0e4eccc3d02128eef5b13183))
- Tests: the phone run of the workspace wizard per colour scheme ([2a1103e](https://github.com/yannicschuller/flowplan/commit/2a1103eb2a53b440cb05c97b2c5af5a3ed3bb3bd))
- Help docs: SFTP backup progress ([c7d9c6a](https://github.com/yannicschuller/flowplan/commit/c7d9c6a23c45e18dab997f69771787e60621fd7b))
- Workspace wizard: show the invite link before opening the new workspace ([cfe1e97](https://github.com/yannicschuller/flowplan/commit/cfe1e97f11963827e2d5c61168f5ca93f0d59d28))
- Help docs: discovery panels (#1015) ([e2e3f0d](https://github.com/yannicschuller/flowplan/commit/e2e3f0d654ebf3f60a1d3d7f60dd88172e5ab04d))
- Discovery panels: three switches per account, workspace default (#1015) ([3f18a5e](https://github.com/yannicschuller/flowplan/commit/3f18a5e159eb8176252d6a931c9bacd333f42542))
- Workspace wizard: phones full width, the invite link row in one line ([1663dc1](https://github.com/yannicschuller/flowplan/commit/1663dc152454fc88d9fdc4d361aefc01a00455ea))
- Help docs: phone databases (#1013) ([2c6e430](https://github.com/yannicschuller/flowplan/commit/2c6e430147428a83d6563d94a66f23159ee013a8))
- SFTP backup: one run at a time, in the background, with progress and space ([47c6f55](https://github.com/yannicschuller/flowplan/commit/47c6f55165b9f8d104477036faca71d67745c0c4))
- Step dialog: the configurator's frame as a component of its own ([1996258](https://github.com/yannicschuller/flowplan/commit/1996258aae3408a0f0e880dcc4f7a73624615199))
- Monitoring: "1 Dokument ist" in singular; whole-number axis for small counts ([11ae5b4](https://github.com/yannicschuller/flowplan/commit/11ae5b469ed2b4cc56740a20722c06af7c05b242))
- Tests: the bootstrap names invite links; shorter release note ([0024230](https://github.com/yannicschuller/flowplan/commit/002423006c4ad4fac336e55cb0e374f9590354b8))
- Create workspace: a step-by-step configurator ([040e4fb](https://github.com/yannicschuller/flowplan/commit/040e4fb00b11eb029a15e88784795fc5096ad989))
- Shortcuts: numbered favourites and changeable digit chords ([4e7350c](https://github.com/yannicschuller/flowplan/commit/4e7350cacb520644de7db22c4b3c8be88142f253))
- Help docs: document list ([26f66e8](https://github.com/yannicschuller/flowplan/commit/26f66e869784e4940f02f423ea9081315ff77b7c))
- Document list: an optional column between page tree and page (#1010) ([b8278ea](https://github.com/yannicschuller/flowplan/commit/b8278ea2734c19f196f0921aeeb3301237f5703d))
- Phone databases: one look for cards and table (#1013) ([2989007](https://github.com/yannicschuller/flowplan/commit/29890074c93cdcba68daf1282808598b93cab0de))
- Tests: follow the monitoring tabs and the new call panel ([a93c5d3](https://github.com/yannicschuller/flowplan/commit/a93c5d3c0cb6c797e674580006923b3cdb4f5013))
- Feature list: full-width sentence only in one column ([330417c](https://github.com/yannicschuller/flowplan/commit/330417c24a1567ca3000b5bcb0d48ee59b1c7c3d))
- Feature list: the sentence under the name takes the row's width; spec fixes ([9d76346](https://github.com/yannicschuller/flowplan/commit/9d763469c3ab769083748355ee13b20505c899c8))
- Settings tabs: browser specs, hover only with a pointer, tighter feature rows ([9859823](https://github.com/yannicschuller/flowplan/commit/9859823610f7332b2d51e85e20bfa1ff41126fd6))
- Settings: tabs for long sections, features as a compact list ([216b2d3](https://github.com/yannicschuller/flowplan/commit/216b2d31cc8378d9069b392b40664f49ffe41fc6))
- Help docs: monitoring tabs ([a892abe](https://github.com/yannicschuller/flowplan/commit/a892abe23b0905224a637c86c9453bfd7f9f0aa1))
- Monitoring tabs: read the address again after back and forward ([aa19e6a](https://github.com/yannicschuller/flowplan/commit/aa19e6a550f863218d7b2c82bbaf2f28575f6e9f))
- Monitoring tabs: arrow keys step from the focused tab ([6dcaf8b](https://github.com/yannicschuller/flowplan/commit/6dcaf8be67705a7edf84991be1f989ef16384f4a))
- Notifications: "Chat messages" instead of German "Chatnachrichten" in other languages ([d8a9ac3](https://github.com/yannicschuller/flowplan/commit/d8a9ac346f62d6b73d31b7a667f5a4de3cbe34ef))
- Release notes: monitoring in five tabs ([aa3e46c](https://github.com/yannicschuller/flowplan/commit/aa3e46cc2c16a79ad164e87ad1e4c6ba08dcccd4))
- Monitoring: five tabs that load only their own data and code ([499d33b](https://github.com/yannicschuller/flowplan/commit/499d33b0e98a092f0bb6c84b95d17a4857d377a8))
- Calls: the call column scrolls again before joining ([6edf967](https://github.com/yannicschuller/flowplan/commit/6edf967106247e204725d286402b0e596acf4ae5))
- Calls: bottom bar, People/Chat/Tools tabs and tidier tiles ([af80959](https://github.com/yannicschuller/flowplan/commit/af8095987be1050607eef89214d6787b97c58808))
- Calls: keep the guest's frame of a shared page on the app's address ([0b1e133](https://github.com/yannicschuller/flowplan/commit/0b1e133085fa026ddc21314bf0ef2f5298253722))
- Home widgets of hidden places stay; lock marks in favourites (#1005, #1007) ([eceab86](https://github.com/yannicschuller/flowplan/commit/eceab862c9013f53213bb9593d448a96538c9b5d))
- Monitoring: "1 Raum" instead of "1 Räume" ([1dbeaa5](https://github.com/yannicschuller/flowplan/commit/1dbeaa5c2adb9f7318e979a5bbf6e5fd6fbd964f))

</details>

## v0.14.0 – 2026-12-08

### New

- Calls: blur the background or replace it with a picture – with real person detection, on iPhone and iPad too –, enhanced noise suppression, sharing a screen with its sound and up to three shared screens at once.
- Calls: live captions through the server's own speech recognition (nothing is stored, each person can hide them), polls with live results – anonymous too, guests vote as well; the result goes into the minutes or the conversation.
- Calls: “Share a page” gives everyone in the call – guests too – read, comment or edit rights while they are in it; the page opens beside the call. Plus co-moderation and asking someone to switch on their microphone or camera.
- Calls: an attendance list after a meeting for its organiser and editors, a call log in the chat with missed and declined calls, and a notification for missed calls.
- Calls: the media server can be limited to groups or people (“Media server for calls” in the limits, e.g. for plans). Who starts a call decides: with the right over LiveKit, else peer to peer – recording and webinar then point to the plans.
- Monitoring: a new “Chat & calls” section – running calls, people and guests, peer to peer or media server, recordings, captions and messages live, plus the health of LiveKit, TURN and Whisper and a year of history per day, week or month. Numbers only, never names.

### Improved

- Databases on phones: tables show cards. Records open full screen with a slim bar, a ⋯ menu and the properties as calm rows; the date has a sheet of its own with Today, Tomorrow, a calendar, the time and the reminder. Swiping completes, + adds quickly, filters read as sentences ([#992](https://github.com/yannicschuller/flowplan/issues/992)).
- The shape library stays open: switch to another page and back to the whiteboard and the library is there again – with the chosen category and at the same spot. On phones it stays closed ([#957](https://github.com/yannicschuller/flowplan/issues/957)).
- Connectors show their start: with the connector tool, the whiteboard shows over a shape where the line will attach – fixed on a side or floating in the middle – just as at the end of the line ([#942](https://github.com/yannicschuller/flowplan/issues/942)).
- A sound when ticking off: tick a task off in My tasks or the start page's task widget and a short, quiet chime plays while the box gives a little bounce. Turn the sound off in Settings → Notifications; the animation follows your “Animations” setting ([#960](https://github.com/yannicschuller/flowplan/issues/960)).
- Time tracking in the view: “Show time tracking button” in “Configure view” puts ▶️ on every record of a table, list, board or gallery – one click starts your timer and the button turns into ⏹️ with the running time. Only those who may track time there see it ([#963](https://github.com/yannicschuller/flowplan/issues/963)).
- Track time on…: in the start page’s “Focus & time” widget, start time tracking with one click on a suggestion – scheduled now, next today, tracked recently – or search for the record. A focus session books to the record whose timer runs ([#966](https://github.com/yannicschuller/flowplan/issues/966)).
- Key sequences: G, then T opens My tasks, G, then H the start page and G, then I the inbox – outside text fields, on the Mac as on Windows and Linux. Change them under Keyboard shortcuts like any other shortcut, including sequences of two keys of your own ([#967](https://github.com/yannicschuller/flowplan/issues/967)).
- Open in the app: when you open a page in the browser – from your calendar, say – and use the phone or desktop app, a notice offers to open it there, always if you like. On app.flowplan.org, links to pages open straight in the iPhone and Android app ([#972](https://github.com/yannicschuller/flowplan/issues/972)).
- Unschedule by dragging: drag a timeline bar back into the title column and the record loses its start and end; in the calendar, drop it on the “Without a valid period” list. “Undo” brings the exact dates back. Or: “Unschedule” in the context menu ([#970](https://github.com/yannicschuller/flowplan/issues/970)).
- Fold groups in My tasks: click a heading like “Overdue”, “Today” or “No date” to fold the group and click again to unfold it – the count stays visible. Flowplan remembers which groups are folded for you on all your devices ([#961](https://github.com/yannicschuller/flowplan/issues/961)).
- Edit titles right in My tasks: double-click a task to edit its text – Enter saves, Escape cancels. On phones, use “Edit title” in the task's menu. Tasks from documents change their line in the document, records from databases their title ([#962](https://github.com/yannicschuller/flowplan/issues/962)).
- Move tasks to another page: in My tasks, click a task's page – or use “Move to page …” in its menu – to search documents and task databases. The task moves with its state, date and person; “Undo” brings it back ([#969](https://github.com/yannicschuller/flowplan/issues/969)).
- Several tasks at once: in My tasks, select with Ctrl/⌘-click and Shift-click (on phones, “Select” in the menu). A bar sets the due date, ticks off, moves or deletes them all; dragging takes all along, and one “Undo” reverts everything ([#971](https://github.com/yannicschuller/flowplan/issues/971)).
- Reminders in My tasks: the bell at the end of a row reminds you at the due time, 10 min, 1 hour or 1 day before, or at a time of your own. When adding a task, a “!” sets the reminder right away: “Meeting tomorrow 9am !” – or “!30m”, “!1h”, “!1d” before ([#973](https://github.com/yannicschuller/flowplan/issues/973)).
- Recurring tasks in My tasks: “Repeat …” in a task's menu sets, changes or removes its rule – daily, every weekday, on chosen days, monthly, yearly, every N …; records repeat on their due date. When adding a task, a 🔁 chip shows “every Monday” while you type ([#978](https://github.com/yannicschuller/flowplan/issues/978)).
- Change other people's names: admins change an account's display name in Instance → Users, owners under Members – only for people in no one else's workspace. The person is notified and can change it back at any time. Names from SSO, LDAP or SCIM stay locked ([#975](https://github.com/yannicschuller/flowplan/issues/975)).
- Scale several elements at once: any selection of two or more elements on the whiteboard now has handles at its corners – drag to make everything bigger or smaller together, keeping the layout. New too: “Ungroup all” dissolves nested groups in one go ([#985](https://github.com/yannicschuller/flowplan/issues/985)).
- Feed view: collapse any record with the arrow at its top right – it then shows only its title and properties. “Collapse all” and “Expand all” above the feed apply to new records too. Flowplan remembers this per person and view, on all devices ([#981](https://github.com/yannicschuller/flowplan/issues/981)).
- Gallery: the new image source “Cover, else first image” shows a record's cover and, when it has none, the first image in its content. New gallery views start with it; existing ones keep their setting ([#982](https://github.com/yannicschuller/flowplan/issues/982)).
- Tags in the text: type # in a page and Flowplan suggests matching tags; the chosen one sits in the text as a chip in its colour and opens all pages with that tag when clicked. A new name creates the tag. The chip doesn't add the tag to the page's properties ([#984](https://github.com/yannicschuller/flowplan/issues/984)).
- Dates in the text: type @tomorrow, @next friday 2pm or @nächsten Freitag 14 Uhr and pick “Insert date” – the date becomes a chip everyone sees in their own format and time zone. Click it to change it or open the journal day ([#983](https://github.com/yannicschuller/flowplan/issues/983)).
- Workspaces in your order: drag them into place in the workspace menu (Alt/⌥ + ↑/↓, “Arrange” on phones) – on all your devices. Ctrl/⌘ + Shift + 1 … 9 open the 1st … 9th; hold the keys to see the numbers, and in the desktop app hold ⌘/Ctrl to see them on the tabs ([#991](https://github.com/yannicschuller/flowplan/issues/991)).
- Calls and meetings: before joining you check camera, microphone and speaker and choose whether to join with microphone or camera. Waiting guests show in a coloured banner with “Admit”, with a soft notice sound. The meeting view and the guest page are new and tidier ([#952](https://github.com/yannicschuller/flowplan/issues/952), [#953](https://github.com/yannicschuller/flowplan/issues/953)).
- Voice rooms: a channel can be a voice room – its call is always open, one click in the sidebar and you are in, without ringing or an announcement. Who is in it shows under the channel; the channel keeps its chat.
- Video clips: record your camera, screen or both (up to 5 minutes) in the chat or with “/Clip” on a page, with a preview. Play at 1×–2×; with a local Whisper the clip gets a searchable transcript.
- Calls: speaker or gallery view, pin a tile for yourself or, as a moderator, spotlight it for everyone. Shared screens large with the people beside them; full screen by double-click, zoom and landscape on phones. “Show large” lays the call over everything, F goes full screen.
- Calls: picture-in-picture when you switch tabs. Each person shows how good the connection is; on a weak network your video gets smaller, then Flowplan suggests “Audio only”. ⌘/Ctrl+D microphone, ⌘/Ctrl+E camera, hold Space to talk.
- Calls: others now point at your shared screen only once you switch on “Others may point” – then they point and draw, the strokes fade after a few seconds, and you see them in your preview.
- Split view: up to four views – drag a tab to an edge of a view to split just that view left, right, top or bottom, for example the right view top and bottom. Move the dividers with the mouse or the arrow keys; a double-click makes them the same size ([#993](https://github.com/yannicschuller/flowplan/issues/993)).
- New collection: name and emoji in one row, then “What should it contain?” with quick filters for tag, space, type, last changed and created by as chips. The full filter (AND/OR, NOT, groups) and the query as text sit under “Advanced”; the footer counts the matches.
- Dates right in the task: type “Report tomorrow”, “every Monday” or “in 3 days” at the end of a task in a document and a chip offers the date – Enter, Tab or a click set it as the due date and take the words out of the text, Esc keeps the text ([#996](https://github.com/yannicschuller/flowplan/issues/996)).
- Assigning tasks in documents: “@” in a task lists people first, with you at the top. The person you pick gets the task and shows as a profile picture next to the date, as in databases, instead of a name in the text; remove them again from the picture ([#997](https://github.com/yannicschuller/flowplan/issues/997), [#998](https://github.com/yannicschuller/flowplan/issues/998)).
- Whiteboards: the rotate handle of a shape now shows a curved double arrow instead of a grabbing hand, so it's clear that it turns the shape ([#999](https://github.com/yannicschuller/flowplan/issues/999)).
- Whiteboard pages: the board fills the whole area below the top bar – no frame, no scrolling. Title, icon, tags and properties sit in a small card at the board's top left that you can collapse to the title; on phones it starts collapsed ([#994](https://github.com/yannicschuller/flowplan/issues/994)).
- Calmer pages: new files such as PDFs, presentations or spreadsheets take the full width – a PDF with its pages and “3 of 12” to page through; “Compact” in the block menu brings back the small card. Page links can show as a full-width card ([#1000](https://github.com/yannicschuller/flowplan/issues/1000)).
- Time tracking: durations read the same short way, “1h 30m”, “30m” or “3h” (was “1 h 30 min”). Adding time also takes “45m” and “1h 30m” ([#1004](https://github.com/yannicschuller/flowplan/issues/1004)).

### Bug fixes

- Protected pages: a locked protected database shows the password field again instead of “Something went wrong.” and opens right from there – in the split view and for records opened from a relation too ([#950](https://github.com/yannicschuller/flowplan/issues/950)).
- “Something went wrong.” now also offers “Go to the start page”: it opens the start page without the kept tabs, so the desktop app no longer gets stuck on the same page at every start ([#950](https://github.com/yannicschuller/flowplan/issues/950)).
- My tasks on phones: in the list, the task takes the whole first line, with its page, date and buttons flush right below – the page no longer hangs centred on a line of its own, and long page names are shortened ([#958](https://github.com/yannicschuller/flowplan/issues/958)).
- Calendar sync: the dialog shows every sync of the database with its state, “Sync now” and “Stop syncing”, whichever view is picked. When the calendar is already connected to another view, it names that view and offers “Move here”. Errors no longer cover the line ([#964](https://github.com/yannicschuller/flowplan/issues/964)).
- Calendar sync: records where only the start or the end has a time go to the calendar as an all-day event over their days; when it comes back unchanged, the record keeps its time. An end before the start is ignored. Whatever still does not fit is named in the sync status ([#965](https://github.com/yannicschuller/flowplan/issues/965)).
- CalDAV sync (e.g. Strato): the message “The calendar server keeps refusing changes to events” appeared although the changes got through. Servers with weak or ever-changing ETags now take changes; the message only shows when a change really does not reach the calendar ([#968](https://github.com/yannicschuller/flowplan/issues/968)).
- CalDAV sync: when you remove a record's dates, its event now also leaves the calendar when the server stores events its own way or the event was changed in the calendar before. It sometimes stayed, e.g. as an all-day event ([#977](https://github.com/yannicschuller/flowplan/issues/977)).
- My tasks: the number in the sidebar now counts the same as My tasks with “Due: Today” – open tasks due today or overdue from documents, and records from databases you are assigned to as well. The records used to be missing ([#976](https://github.com/yannicschuller/flowplan/issues/976)).
- Calendar sync: a description changed in the calendar (CalDAV, Google, Outlook) no longer overwrites the record's document with its formatting and tasks – the content now only goes from Flowplan to the calendar. Title and dates still sync both ways ([#979](https://github.com/yannicschuller/flowplan/issues/979)).
- Split view: dragging a selection rectangle in one page, or something across a whiteboard, no longer selects blocks in the document beside it too, and its block handles no longer follow the pointer ([#988](https://github.com/yannicschuller/flowplan/issues/988)).
- Browser extension 0.5.2: “Whole page” saves the article with its lazy-loaded pictures – on Wikipedia too, not only the references. Tags become the page’s tags, highlights go into the page already saved for that web page, and “Saving …” shows at once ([#990](https://github.com/yannicschuller/flowplan/issues/990)).
- Calls with coturn from the Compose profile “calls”: when .env names the server's public IPv4 and IPv6 addresses, coturn relays only on those instead of also on Docker bridges such as 172.17.0.1, where calls failed. Without them, the log says so at startup.
- Times in 24 or 12 hours: under Settings → Appearance & language, “Time format” offers Automatic, 24 hours or 12 hours. Automatic follows your phone's setting in the iPhone, iPad and Android app – “Completed this day” in the journal no longer shows AM/PM there ([#986](https://github.com/yannicschuller/flowplan/issues/986)).
- Links in text are left out of the spellchecker: its red squiggle made links look inconsistently coloured ([#1001](https://github.com/yannicschuller/flowplan/issues/1001)).
- Timeline: the handles to drag and resize a bar no longer show on top of the title column when the timeline is scrolled sideways ([#995](https://github.com/yannicschuller/flowplan/issues/995)).
- A meeting of another workspace (say, opened from an invitation) shows “Join” again, even when calls are off in the workspace you have open.

<details>
<summary>All commits</summary>

- Compose: Valkey 8.1.12 for LiveKit ([39b5f10](https://github.com/yannicschuller/flowplan/commit/39b5f1054fc19cf684952b10c9c5bc2d2679cf33))
- Release notes: 0.13.5 becomes 0.14.0 (minor release with the calls package) ([a3b8d8f](https://github.com/yannicschuller/flowplan/commit/a3b8d8f4695b87215adb9bcfc7cd83258b579b7b))
- Time tracking: "1h 30m" – hours and minutes as one letter each (#1004) ([382c549](https://github.com/yannicschuller/flowplan/commit/382c5494188a217c6db9d0fdab6ae62b7f4c329a))
- Help docs: Ctrl/⌘+Enter in the desktop's quick capture (#1003) ([2e4587c](https://github.com/yannicschuller/flowplan/commit/2e4587cffe01dfa96c35be6df6d664f10577c464))
- Chat & calls statistics: "MIN(day) AS day" for Postgres ([952a4a4](https://github.com/yannicschuller/flowplan/commit/952a4a48e17c734dd018f97b81c7a6777795d8b0))
- Spec: each run's Aaron has his own name and is picked by it ([784787b](https://github.com/yannicschuller/flowplan/commit/784787b0007e3b884ac9e11c5f24656f1ec8e1a1))
- Help docs: the media server per plan, statistics of chat and calls ([d239fd6](https://github.com/yannicschuller/flowplan/commit/d239fd6bcb3ca5870d9a23d6f6c68daa843bd29e))
- CI: the captions test lists tables on both backends; Aaron may be offered twice ([d9867ab](https://github.com/yannicschuller/flowplan/commit/d9867ab7aab5380fbefad75a0beb71f8eb2521a6))
- Databases on phones: no chip for a filter condition without a value (#992) ([e65ec85](https://github.com/yannicschuller/flowplan/commit/e65ec854a01fc6a2df0f031bfecd03b5d45d9012))
- Monitoring: live and historical statistics of chat and calls ([c58a853](https://github.com/yannicschuller/flowplan/commit/c58a853b9382d153fb997dc1dd1c5ed5dee10031))
- CI: audit order on Postgres in the calls test; people-first spec with the shared workspace ([eb738a3](https://github.com/yannicschuller/flowplan/commit/eb738a378e1c3882c9bb6e670e0ebc6076014ee2))
- Calls: the media server as a per-person limit, decided per call ([562a36a](https://github.com/yannicschuller/flowplan/commit/562a36a64a53f2d1c1e9dd89076fca8c2f63d082))
- CI: call tables in the account merge, PDF blocks of imports at full width, help ranking, budgets ([c8fbd1d](https://github.com/yannicschuller/flowplan/commit/c8fbd1db0a8075bbbf39d6176871c928b44e119f))
- Calls: a page search picks its first hit; browser specs follow the UI ([917992e](https://github.com/yannicschuller/flowplan/commit/917992e54bf7941a95244239f4d63de793be404f))
- Meetings: Join follows the meeting's workspace, not the open one ([db8591b](https://github.com/yannicschuller/flowplan/commit/db8591bc4bf258988503a9b3244e61ca5f72a2c2))
- Site media: the thread reply composer is a combobox ([c204dda](https://github.com/yannicschuller/flowplan/commit/c204dda64f180a3e2df0e092d805d8f97f743e90))
- Help docs for #1000; keep the build from tracing the data dir in call recordings ([337ac1d](https://github.com/yannicschuller/flowplan/commit/337ac1d3d6c467eded6510f1fc6343a8a9c70bca))
- Page link cards: no empty lines around a card; spec screenshots in both themes (#1000) ([a9f53cb](https://github.com/yannicschuller/flowplan/commit/a9f53cb63df7a486d111e6d9f8e14f1747991e97))
- Help docs: whiteboard title card (#994) ([d815f9f](https://github.com/yannicschuller/flowplan/commit/d815f9fd877e76acb26d7a42b1eecefaac2150b3))
- Whiteboard pages fill the page with a title card; timeline handles stay below the title column (#994, #995) ([e57e3fc](https://github.com/yannicschuller/flowplan/commit/e57e3fc35b022223d95e62c923f6a80ea5a4c552))
- Blocks at the content's width: file blocks full width, PDF inline viewer, page links as cards (#1000) ([8a23802](https://github.com/yannicschuller/flowplan/commit/8a2380212f986a27ac7b7f07ac73134a0e70ac2c))
- Editor: leave links out of the spellchecker (#1001) ([bb76b99](https://github.com/yannicschuller/flowplan/commit/bb76b99d85ac7e7663acc17127262d2faa9d2cbe))
- Whiteboards: a rotation cursor on the rotate handle (#999) ([c1cdd13](https://github.com/yannicschuller/flowplan/commit/c1cdd1336538e0e14fb4f70526cfb1246a0ceaf9))
- Help docs: document tasks, phone databases ([881f34b](https://github.com/yannicschuller/flowplan/commit/881f34b695bf68c4462df2b17370d317d3d06b6b))
- Databases on phones: a typographic apostrophe in French (#992) ([b23b970](https://github.com/yannicschuller/flowplan/commit/b23b970fa66bbbfdb996f506b4314263568911b9))
- Help docs: in-call features ([36db589](https://github.com/yannicschuller/flowplan/commit/36db589b90a0b2e5ff0fa18682118e5db2f0e931))
- Tests: schema 190 after the in-call features ([ea969de](https://github.com/yannicschuller/flowplan/commit/ea969de223b7789ec409b6fbc9eb6e7e574450ae))
- Databases on phones: the date sheet's component, and quick add focuses its title (#992) ([9292b64](https://github.com/yannicschuller/flowplan/commit/9292b64d9ba1e94043745c5c12032cc2d534a26f))
- Help docs: the view in a call ([414bcc4](https://github.com/yannicschuller/flowplan/commit/414bcc4d4a78c8e0383a195b426bbe8fb4df2bc7))
- Calls: captions keep going with the call as a small bar; browser spec for polls, asking and page sharing ([9dc5f2b](https://github.com/yannicschuller/flowplan/commit/9dc5f2b84f75fd1a4da672e933fc08d66a93709f))
- Document tasks: dates while typing, people first on @, assignee as avatar (#996, #997, #998) ([b5ebe34](https://github.com/yannicschuller/flowplan/commit/b5ebe34528b8919ea641e790be1f74a839ca1a32))
- Databases on phones: a calmer record, a date sheet, nicer quick add and filters (#992) ([5a463c1](https://github.com/yannicschuller/flowplan/commit/5a463c1a9b3832af2b20ebc4516e0ed40dacefe0))
- Calls: views, spotlight, full view, picture-in-picture, quality, shortcuts, pointers ([0e09ee4](https://github.com/yannicschuller/flowplan/commit/0e09ee48d3f29142529d18338efcd45003333df2))
- Calls: captions, polls, roles, attendance, call log and page sharing in calls ([aeec402](https://github.com/yannicschuller/flowplan/commit/aeec40274bbc587eb8a24c2ea28c1ecbeed390bf))
- Workspaces: created at the same moment, keep the order they were made in ([f20f2e4](https://github.com/yannicschuller/flowplan/commit/f20f2e4d7b2f7e313ca39c9acc4fe181e09a07c6))
- Browser specs: green again after today's merges ([4f9fe2a](https://github.com/yannicschuller/flowplan/commit/4f9fe2a3a478d03b4d8256fe707e210715aab99b))
- CI: SDKs regenerated after the merges; clip claim without "IS ?" (Postgres) ([6be9fb1](https://github.com/yannicschuller/flowplan/commit/6be9fb1b84fa0d66b11a8aacc8f10d0a2b9a7faa))
- Help docs: simpler collection editor ([d94caf9](https://github.com/yannicschuller/flowplan/commit/d94caf9cc7aa6117e3281ea53e26f3c7df021553))
- New collection: short picker labels for "Last changed", gallery scene with a type chip ([9a15d38](https://github.com/yannicschuller/flowplan/commit/9a15d380e866b8a47cfc4d11016cae22052e7a3b))
- Help docs: nested split views (#993) ([1f9b9bb](https://github.com/yannicschuller/flowplan/commit/1f9b9bb2fd7da251b6f2bc98b7827c5a7c629c6b))
- Help docs: databases on phones (#992) ([f144aa4](https://github.com/yannicschuller/flowplan/commit/f144aa4fc241e69fa68f346383ad06e0f8804607))
- Databases on phones: wider actions behind a swiped card (#992) ([f519b3d](https://github.com/yannicschuller/flowplan/commit/f519b3d7f201d6fb034741c478abe9a202c033e1))
- Site media: recorder for the website's chat and meeting clips ([f2517be](https://github.com/yannicschuller/flowplan/commit/f2517be3e2fa84022b47fabc23cd2199824459fb))
- Databases on phones: cards, full-screen record, swipes, quick add (#992) ([427915d](https://github.com/yannicschuller/flowplan/commit/427915dd29f143da4ab2315da707cfc7a9b70f54))
- Help docs: time format ([3da6673](https://github.com/yannicschuller/flowplan/commit/3da667364047412c9962d61f2c41e0537a7bac70))
- Help docs: voice rooms, video clips, the calls page split ([8eb2b48](https://github.com/yannicschuller/flowplan/commit/8eb2b48e1b99123d677d4e347a80b8ff2e8a7757))
- Split view: nested splits, up to four frames (#993) ([bc985d3](https://github.com/yannicschuller/flowplan/commit/bc985d343958751ef48f735116ac096e203afc8e))
- Time format per person: automatic, 24 or 12 hours (#986) ([83c28c1](https://github.com/yannicschuller/flowplan/commit/83c28c12d111ca7463d4bc97bef935604fd69eba))
- Help docs: device check, meeting view, waiting room ([e469504](https://github.com/yannicschuller/flowplan/commit/e469504793102d0a4acbc40d7acaf54ebecb5d54))
- New collection: simpler editor – quick condition chips, Advanced, sharing row ([6984935](https://github.com/yannicschuller/flowplan/commit/698493597b2a6d8be784829de9c393e70b8c1c64))
- Help docs: call effects, noise suppression, screen sound ([cb3dd8f](https://github.com/yannicschuller/flowplan/commit/cb3dd8fe0c609c1646c7ef61b074ee9d07e91825))
- Device check: level and test sound on one line, devices folded away; toggles keep their colours under the pointer ([44ff13a](https://github.com/yannicschuller/flowplan/commit/44ff13a65e2fa97204a4f476c3cff6e96a10199f))
- Help docs: web clipper, TURN_RELAY_IP, workspace order (#990 #991) ([bd8224a](https://github.com/yannicschuller/flowplan/commit/bd8224ac474df8e2ffbb352ffd9e7cd6debb3c08))
- Skills: status "awaiting release" for fixes that wait for an app, desktop or server release ([954674f](https://github.com/yannicschuller/flowplan/commit/954674f78e020feb769a24572c299ec367409dca))
- Empty states: button icons in the button's colour ([4d224c6](https://github.com/yannicschuller/flowplan/commit/4d224c6779bfb56849da55502aeab13819d91495))
- Locales: the two new texts in the place npm run i18n sorts them, German reference ([1abf13e](https://github.com/yannicschuller/flowplan/commit/1abf13efd908f5bc03065c9d4502549ea6b54a2e))
- Chat: an empty state for a new direct message, "Jemandem direkt schreiben" as a sidebar row ([d984676](https://github.com/yannicschuller/flowplan/commit/d984676efcf9fc99cd6413ccae6962406cbd5a30))
- Chat: "Senden am" and "Auch in den Kanal senden" side by side with their controls ([7b1ed65](https://github.com/yannicschuller/flowplan/commit/7b1ed65c2c2c3761badff6e2e04f857e2ec0959b))
- Chat: message menu beside its button, thread option on its own line, one check in the notify menu ([e798ddd](https://github.com/yannicschuller/flowplan/commit/e798dddc108809104162637dd938865a6daa42ea))
- Workspaces in your own order, Ctrl/⌘+Shift+1…9 and numbers while holding the keys (#991) ([cc2b805](https://github.com/yannicschuller/flowplan/commit/cc2b8057303a71a13be34a8146516a9f2e9a5159))
- Calls: voice rooms and video clips (A5) ([2d1f450](https://github.com/yannicschuller/flowplan/commit/2d1f450c2283e249319694a03b70dd1d1a7026eb))
- Calls: background effects with person segmentation, RNNoise, screen sound, three shares ([e6a8c88](https://github.com/yannicschuller/flowplan/commit/e6a8c882870fc63def4aaf18f6fbd3d0b1cbe962))
- Calls: device check before joining, waiting-room banner, meeting view and guest page rebuilt ([4060fa0](https://github.com/yannicschuller/flowplan/commit/4060fa06348040669786cc6f73ef8e3565c9b852))
- Web clipper: the article over citations, lazy pictures, page tags, highlights into the saved page (#990) ([d9f9763](https://github.com/yannicschuller/flowplan/commit/d9f97633de77af2e6caf3fc7f3ace4395c1a2b17))
- Compose: TURN_RELAY_IP pins coturn's relay and listening addresses ([44c215b](https://github.com/yannicschuller/flowplan/commit/44c215bec1d7e0cad79fdae36cd326baa678c175))
- Tag chips: the tag store apart from the node view, so TipTap stays out of the shell (#984) ([8400729](https://github.com/yannicschuller/flowplan/commit/8400729f22433f2bdabca3ccc25ca2487a5b5dcf))
- CI fixes: date chips without the Temporal polyfill, chip dialog stays open, specs ([c6907ba](https://github.com/yannicschuller/flowplan/commit/c6907bac16d99a5d9a8111adbcf611a4f9d123be))
- Help docs: dates in the text (#983) ([c6dedeb](https://github.com/yannicschuller/flowplan/commit/c6dedeb54b36f0077a5aa264b1fae4b302993d21))
- @heute keeps the journal link first (#983) ([833d7f1](https://github.com/yannicschuller/flowplan/commit/833d7f1562522fde6fe1c3dd7229eae622864420))
- Help docs: tags in the text, whiteboard scaling, feed folding, gallery cover, desktop spelling (#981 #982 #984 #985 #989) ([0ca52ae](https://github.com/yannicschuller/flowplan/commit/0ca52ae78b3d2ce0e1b7bebd17a49915b17d86d6))
- Split view: block selection stays in its own frame (#988) ([02fc421](https://github.com/yannicschuller/flowplan/commit/02fc421e77c4442feca4b0ac8ef6aed11afe6658))
- Whiteboard #985 spec: type the touch helper's event names ([5871d22](https://github.com/yannicschuller/flowplan/commit/5871d222d9dea3d2d41f3157958236ed6d4ff27c))
- Editor: the # list offers the tags of the editor's own page's space (#984) ([60af367](https://github.com/yannicschuller/flowplan/commit/60af367864bb13e87d665e6bea2bae6c3d5bcdbf))
- Date chips: guards for Android keyboards (#983) ([b07c123](https://github.com/yannicschuller/flowplan/commit/b07c1238128e8706209f14417e7e159dd9c4e143))
- Feed: collapse records one by one or all at once; gallery: cover, else first image (#981, #982) ([8408133](https://github.com/yannicschuller/flowplan/commit/8408133490b99bcb84c5b80111223f3e6ce97aff))
- Dates in the text as chips after @ (#983) ([5fb0cf6](https://github.com/yannicschuller/flowplan/commit/5fb0cf6c890ca2b5ac228882e76bec687be85713))
- Editor: mention tags in the text with # (#984) ([c873ac5](https://github.com/yannicschuller/flowplan/commit/c873ac5e6eb64ed863123b6e587250442d13b266))
- Whiteboard: scale any multi-selection as a whole; ungroup all (#985) ([79bd70e](https://github.com/yannicschuller/flowplan/commit/79bd70edb857e380d59fbf10843768acb6d0d9cb))
- Help docs: repeat in My tasks (#978) ([f8987df](https://github.com/yannicschuller/flowplan/commit/f8987df08c4800fd5e4e4b667c47f6cb58f67c25))
- My tasks: set, change and remove a task's repeat (#978) ([5eb5fe9](https://github.com/yannicschuller/flowplan/commit/5eb5fe93e62b65eb0a3fdabf55213e5ac1a7acfe))
- CalDAV sync: a record's removed dates take its event out of the calendar (#977) ([440bb46](https://github.com/yannicschuller/flowplan/commit/440bb4649402926f9d37b8064f1f19485d94b59f))
- Help docs: calendar sync description one way (#979) ([f5c530c](https://github.com/yannicschuller/flowplan/commit/f5c530cd3af786060dea2b059543191f774f31c3))
- Calendar sync: the description goes only to the calendar (#979) ([dd3d186](https://github.com/yannicschuller/flowplan/commit/dd3d1865c55b98529326398baf15a720d45eb193))
- Design review: specs – chart target and Anki note type locators ([5062893](https://github.com/yannicschuller/flowplan/commit/5062893a3f9e73e2b08d3684534a6852eeddfcbb))
- Design review: dialogs – gallery scenes and catalogues ([4bd2548](https://github.com/yannicschuller/flowplan/commit/4bd2548475bd9c370f5b27ae047b26a7c04f7a47))
- Design review: phones – dialogs as bottom sheets ([9e0c96f](https://github.com/yannicschuller/flowplan/commit/9e0c96f04e5c65ece2fc18bd1124b53a45f43a7c))
- Design review: workflow and admin dialogs – settings groups, key rotation, create account ([2026908](https://github.com/yannicschuller/flowplan/commit/2026908cf740090c81874afa9913c2a6f88f01da))
- Design review: meetings and chat – the app's selects, labelled lines, private as a switch ([4b23d38](https://github.com/yannicschuller/flowplan/commit/4b23d382a565b36de724c9c03fdc161bb5497da7))
- Design review: whiteboard dialogs – export, images and icons, import diagram, embed ([95302fc](https://github.com/yannicschuller/flowplan/commit/95302fc5544a5afa408ee7619e0899da1d82475d))
- Design review: page dialogs – review, aliases, versions, cover, print, citation, embed, collection, journal ([8bea4cb](https://github.com/yannicschuller/flowplan/commit/8bea4cb482ffc8923ce00807ef113ea8208b8185))
- Design review: flashcards – optimise footer and disclosure, Anki import in groups ([e005072](https://github.com/yannicschuller/flowplan/commit/e005072c6c0367aeaa83b77eed757d94e628e1ff))
- Design review: database dialogs – property, chart, rules, QR labels, add view ([b40371c](https://github.com/yannicschuller/flowplan/commit/b40371ce6965907948d3b605c401c06efa1b600f))
- Design review: native confirm and prompt – the app's own dialogs ([3595b8c](https://github.com/yannicschuller/flowplan/commit/3595b8cca150ab23dd08b26004ba5c3043347d4d))
- Design review: dialogs – disclosure, sticky footer, empty state ([5fcc72c](https://github.com/yannicschuller/flowplan/commit/5fcc72c8d62d4024dba48bbbf0bdfb4eadfb8f3e))
- Design review: set up journal – sections and choice cards ([e30d55b](https://github.com/yannicschuller/flowplan/commit/e30d55bd546312f1092103b4d4549c58decdfa5a))
- Design review: configure view – sections Allgemein, Datum, Spalten ([e830226](https://github.com/yannicschuller/flowplan/commit/e830226ff46e5d4830c77286269287b07c30a840))
- Design review: set up cards – sections instead of a wall of selects ([b68f6ca](https://github.com/yannicschuller/flowplan/commit/b68f6caced01065072da1cabf0c7675306808c58))
- Design review: manage space – sections and danger zone ([6bcfb2d](https://github.com/yannicschuller/flowplan/commit/6bcfb2d602b2b45ec32fd97c8f979d2308dae625))
- Design review: content upkeep – settings dialog layout ([acb701a](https://github.com/yannicschuller/flowplan/commit/acb701a7daa934c5bef7156a4a1acae963131376))
- Design review: channel settings – shared settings dialog blocks ([0b86b5d](https://github.com/yannicschuller/flowplan/commit/0b86b5d809bbfcbf359c0dd4adc0b7ad8559885d))
- Help docs: zoom in the desktop app (#980) ([804d945](https://github.com/yannicschuller/flowplan/commit/804d94554d81675624f210d8a19923f1f30e1d7b))
- Tests: the query-plan check of the task badges runs on SQLite only (EXPLAIN QUERY PLAN) ([caadd3d](https://github.com/yannicschuller/flowplan/commit/caadd3d5503414ba5b0da1ddb592ead38ff8d219))
- CI: call tokens without LIMIT -1 (Postgres), the error screen's tab store without imports, assistant specs with the new questions ([309509e](https://github.com/yannicschuller/flowplan/commit/309509e2e2b00f2553ccc611d1555e2c3c9454bb))
- Error screen: "Go to the start page" forgets the kept tabs (#950) ([2a43b34](https://github.com/yannicschuller/flowplan/commit/2a43b3460d22b58b3b6a84ce5894f6e94c2a110c))
- Browser spec: My tasks moves from the keyboard wait for the saved row ([8087127](https://github.com/yannicschuller/flowplan/commit/8087127d0854e0e343c82452b9deb1a84668e108))
- Browser spec: the reader's page of the unschedule spec asks without its ETag ([7d70b7a](https://github.com/yannicschuller/flowplan/commit/7d70b7ae97bd709470181f2c29153d15947f1dde))
- Browser specs: follow intended changes of calls, meetings, My tasks and whiteboards ([1ba6933](https://github.com/yannicschuller/flowplan/commit/1ba69332c361c73f1b77fb91e9f01d4330841269))
- My tasks: the focus returns to "Verschieben nach …" after a move (#864) ([4101e17](https://github.com/yannicschuller/flowplan/commit/4101e17603f263e0fdbcd4a71cfb62e151cd2b0f))
- Chat and meetings: a reload or a direct link stays on the conversation (#951, #953) ([bc20296](https://github.com/yannicschuller/flowplan/commit/bc202965ca80f224ce2546278e2d468b4b476e78))
- Protected pages: an open database locks with the space; ?split= opens beside a kept layout (#950) ([f324523](https://github.com/yannicschuller/flowplan/commit/f324523ee179709ffdf79b0b05d92d8b379fb016))
- OpenAPI: member.changeName (#975) in the command list, SDK regenerated; help docs for the channel settings ([10d127d](https://github.com/yannicschuller/flowplan/commit/10d127df51b1e9b8f2ea1ae0f584de1911a98ad1))
- Feature assistant: questions about chat, calls and guests ([f0a5759](https://github.com/yannicschuller/flowplan/commit/f0a575959731f95c880a55997658c23104056587))
- Chat: channel settings dialog with sections (#951, epic #956) ([289e84c](https://github.com/yannicschuller/flowplan/commit/289e84cc29c81fe43ea4190018f3703685f6c667))
- Skills: /language-check and /feature-check ([77e4262](https://github.com/yannicschuller/flowplan/commit/77e4262d78ccea7e2edcba683a84477827ae2ba0))
- CI: shortcut cards with the G sequences, guest links in the account merge, JS budgets after #956 ([2be04c7](https://github.com/yannicschuller/flowplan/commit/2be04c705b1a188a749e459bb2a8ff37fbc5ea24))
- Design review: meeting dialog – compact one-column form and people picker ([e7c5971](https://github.com/yannicschuller/flowplan/commit/e7c59710e8887596b2da6760e6263899cfcaf1a8))
- Database view: the row-move dialog and "Show more" as whole sentences in every language ([b7573b0](https://github.com/yannicschuller/flowplan/commit/b7573b06360e0a20be9d3ac8df4cb8cc27825237))
- Help docs: member rename ([f77554a](https://github.com/yannicschuller/flowplan/commit/f77554a7861fc6b9e46dfe56bed97f77dd45d3f8))
- Admins and workspace owners change a member's display name (#975) ([cc5e2ae](https://github.com/yannicschuller/flowplan/commit/cc5e2aebc32aa98175c35115c5f70aabcaa680f7))
- Sidebar My tasks badge counts records like My tasks (#976) ([97367f7](https://github.com/yannicschuller/flowplan/commit/97367f77a16f8cff259cf9c12e3541972dc979e6))
- Chat: channel settings – rules, admins, snooze, retention, export (server, #951) ([f971a04](https://github.com/yannicschuller/flowplan/commit/f971a044c11e515a78ba9edfe779c6a66ddc4b0f))
- Issue skill: fetch GitHub issue images through their signed URLs ([43c3fc8](https://github.com/yannicschuller/flowplan/commit/43c3fc83b333912d410ea175e4604f98cd1877c8))
- Help docs: call guest link, media server ([59622d9](https://github.com/yannicschuller/flowplan/commit/59622d97949aeceadf966ca919308cb3c73bffc2))
- Help docs: My tasks ([a4fe68f](https://github.com/yannicschuller/flowplan/commit/a4fe68f64edd79c16ae3dd301c28499451c6568d))
- Design review: meetings page – page header, one empty state, list by day ([d69cb74](https://github.com/yannicschuller/flowplan/commit/d69cb74cd77a7f70bc261360376c76858542828f))
- Help docs: open in the app, unschedule, calls ([6864f77](https://github.com/yannicschuller/flowplan/commit/6864f770013adf071d4c4d73aed4a9c274115319))
- My tasks: the selection bar uses the shadow token; move dialog listed for the gallery (#969, #971) ([fdf84a7](https://github.com/yannicschuller/flowplan/commit/fdf84a75b2572a37165a6f055af3dd28a91cec6f))
- My tasks: reminder bell per task, "!" in the add bar (#973) ([7801d29](https://github.com/yannicschuller/flowplan/commit/7801d29e371007da95584926186ae07675aab4fc))
- Unschedule spec: wait for the lazily loaded views (#970) ([024561b](https://github.com/yannicschuller/flowplan/commit/024561b97278f88b59a5ba0c7c278c8f9c57250a))
- Calls: breakout rooms get their own whiteboard area ([bcfa7ad](https://github.com/yannicschuller/flowplan/commit/bcfa7ad806abb5c0cf6d62400d992b4fce88d426))
- Calls: guest link for a running call (#974) ([782a9fe](https://github.com/yannicschuller/flowplan/commit/782a9fed59f0102c64586c357db9a1abe7797d01))
- My tasks: select several tasks, change them at once (#971) ([5bad7fd](https://github.com/yannicschuller/flowplan/commit/5bad7fd644a9f5ddb0df22d89166a090612c11bb))
- Help docs: chat typing and Slack import ([6485d0f](https://github.com/yannicschuller/flowplan/commit/6485d0f08d6540ca05ea582bdd9f377999f9be75))
- Chat: typing indicator and Slack import (#951, epic #956) ([ae106ac](https://github.com/yannicschuller/flowplan/commit/ae106aca44f4a45fc914e3451562c1ef0d9da4ee))
- Mobile share route listed outside the token API; help docs ([ec41bdb](https://github.com/yannicschuller/flowplan/commit/ec41bdb16136e736c418106c2d3e371e4eb06ddb))
- Design review: chat dialogs – people picker for direct messages and channels ([b116c15](https://github.com/yannicschuller/flowplan/commit/b116c157752ba8b7e4e3e1da18103aa01a7b4d26))
- Open in the app: decide again when the effect reruns (dev strict mode dropped the answer) (#972) ([c84b327](https://github.com/yannicschuller/flowplan/commit/c84b327cd5fb150155e59f209cc0df04247c0bb6))
- My tasks: move a task to another page or database (#969) ([c5a4a5a](https://github.com/yannicschuller/flowplan/commit/c5a4a5a57a3b758dff2aa509bf8a1c5344136c70))
- Help docs: calendar sync ([8246c6e](https://github.com/yannicschuller/flowplan/commit/8246c6e5db362377b9a646855b7a11111f7425a5))
- Timeline and calendar: unschedule by dragging, with undo (#970) ([152afcd](https://github.com/yannicschuller/flowplan/commit/152afcd22eb418dce3ad868a8f22d096e3363f06))
- Open in the app: browser banner, automatic opening, Universal and App Links (#972) ([b43deac](https://github.com/yannicschuller/flowplan/commit/b43deaca63c738857b4c834e649d1b2f1ce661f6))
- Calls: an added device takes over when the main device leaves ([42b0cb8](https://github.com/yannicschuller/flowplan/commit/42b0cb8a6276b211e693599cc310ebb33d37e608))
- Focus widget: track time on suggestions or a search (#966); G-key sequences (#967) ([8c2a5a2](https://github.com/yannicschuller/flowplan/commit/8c2a5a27da14ef8ff8b3be9ce3fc35435594c725))
- My tasks: fold due groups, edit titles in place (#961, #962) ([c66a5d9](https://github.com/yannicschuller/flowplan/commit/c66a5d96ea8ccf49ed157ff7b6d8436d1d65114c))
- CalDAV sync: no false "keeps refusing changes" with weak or changing etags (#968) ([47b2b93](https://github.com/yannicschuller/flowplan/commit/47b2b931c53881dd44f5c62e57b29e488ee9167d))
- Help docs: time tracking button ([c1c710c](https://github.com/yannicschuller/flowplan/commit/c1c710c4a247226206c6403c83223706a9fb2ebe))
- CalDAV sync: records with a time on only start or end go out all-day (#965) ([b1f984d](https://github.com/yannicschuller/flowplan/commit/b1f984db90eca14c8c43c4d294397ee165939723))
- Time tracking button in database views (#963) ([f262538](https://github.com/yannicschuller/flowplan/commit/f2625385f1b94796984623d3c67c103e18074328))
- Calendar sync: the dialog shows every sync of the database with its controls (#964) ([2285896](https://github.com/yannicschuller/flowplan/commit/22858965d1c595d4d3074fb3e9b9393a3fc48865))
- Help docs: done sound ([e2dd61b](https://github.com/yannicschuller/flowplan/commit/e2dd61b876f01b0b2c394076283de4d28f2f299b))
- Help docs: apps and calls ([9d7da61](https://github.com/yannicschuller/flowplan/commit/9d7da61196c7a0d0c355b098452be2e6d6232ee0))
- Chime and short animation when ticking a task off in My tasks (#960) ([8276b16](https://github.com/yannicschuller/flowplan/commit/8276b16304b28292a5e30612fc2bce377ea4dc7e))
- Calls docs link to the media server page; ring push test uses a random unknown conversation (it matched the real one when the id ended in 0) ([396ffc2](https://github.com/yannicschuller/flowplan/commit/396ffc2118769162d04073eb1243f43f59a9a9e2))
- Lay out My tasks rows on narrow screens with the meta flush right (#958) ([b4c5766](https://github.com/yannicschuller/flowplan/commit/b4c5766f6691861419edbd6a40fbe617c00cfea2))
- Browser spec: one account on several devices adds or transfers a call (#956) ([7257a4d](https://github.com/yannicschuller/flowplan/commit/7257a4d19a9e444e68489b293fd330f531b3cd0d))
- Help docs: whiteboard library and connector start ([9bb42d7](https://github.com/yannicschuller/flowplan/commit/9bb42d7b1d4999fca59119a6271796754f44070b))
- Design review: chat call start – a compact card, and helpful media errors ([79b6c7e](https://github.com/yannicschuller/flowplan/commit/79b6c7e8bdf8e339ce4fe81feb4150c4a02261a8))
- Calls on more than one device (#956): add this device or transfer here ([f8edc3b](https://github.com/yannicschuller/flowplan/commit/f8edc3bbc7216cc91177746094a813b719a38a4d))
- Whiteboard: shape library stays open, connector tool shows where the start attaches (#957, #942) ([b169138](https://github.com/yannicschuller/flowplan/commit/b169138cb6367d79687958930d18695d50d8c308))
- Help docs: calls privacy and recording rules ([a464ca9](https://github.com/yannicschuller/flowplan/commit/a464ca95a30daf4cf1b1889a6414ad64f80cc5ef))
- Calls in the apps, follow-ups (#955, epic #956): call tokens, answer tickets, ring-end pushes, share into chat ([4223367](https://github.com/yannicschuller/flowplan/commit/42233672a6aacd3e81910c89b0904a53d1e044a1))
- Calls: Google STUN hint, guest consent for recordings, moderators record ([8229975](https://github.com/yannicschuller/flowplan/commit/8229975288db7601de7c9b1d851a464c4c8065a1))
- Protected pages: a locked database shows the lock screen, not the error screen (#950) ([8f07b5d](https://github.com/yannicschuller/flowplan/commit/8f07b5d087d1a54c779be42128474520c535ff46))
- Calls and chat for the apps (#955): ring pushes with call data, reply from notifications, me.id in join, app and desktop hand-over ([ffa8436](https://github.com/yannicschuller/flowplan/commit/ffa843613daf909d3024c8e4da167a8a21e48137))
- Browser specs: status in the people picker, settings link, features reset ([7039818](https://github.com/yannicschuller/flowplan/commit/7039818773d67e62699ddf31ed5fff7be73cfac6))
- Help docs: media server ([6dedf77](https://github.com/yannicschuller/flowplan/commit/6dedf777bde5b7e1c01b178c65a72f86461cbf73))
- Calls: the LiveKit webhook in the API description's list of undocumented routes (#954) ([b8cf227](https://github.com/yannicschuller/flowplan/commit/b8cf227cfa41c0b823af0cfd0c24c1aca9ab2eaa))
- Calls: settings search entry and wording for the media server (#954) ([4742e56](https://github.com/yannicschuller/flowplan/commit/4742e5621072fcf13ac44b4fed5f6efcfd4746c2))
- Calls: LiveKit, Egress and Whisper for self-hosting (#954) ([d1e4b4f](https://github.com/yannicschuller/flowplan/commit/d1e4b4fa853ab48c0ebdd1e0a699d5d75be6b09a))
- Calls: LiveKit transport and the large-call screen (#954) ([bec3b50](https://github.com/yannicschuller/flowplan/commit/bec3b50cdac3b0cd5a6343af7253166b11c757b4))
- Calls: optional LiveKit media server on the server side (#954) ([99c450e](https://github.com/yannicschuller/flowplan/commit/99c450e0cbce5316eeb8f6fc6a955db22c1675e7))
- Browser specs: the opt-in blocks from OPT_IN_MODULES, not a fixed list ([384877e](https://github.com/yannicschuller/flowplan/commit/384877ebe78c1afbf7f4e7c2d2d984fe1a6ab61d))
- Scheduling tests: drain the mail queue instead of dropping what was sent ([4d2d4f0](https://github.com/yannicschuller/flowplan/commit/4d2d4f070918900741396c3bffdc72438a824a3a))
- Help docs: scheduled meetings ([1d151db](https://github.com/yannicschuller/flowplan/commit/1d151dbda334afa859e03ea231859e4ea59141e3))
- Chat presence: schema test reads columns through tableColumns ([2d09a0d](https://github.com/yannicschuller/flowplan/commit/2d09a0d35d146c1eaf8d100c8d90492531b85687))
- Meetings (#953): browser spec for planning and the guest link; no invitations by mail or guest links in the demo ([f9fec41](https://github.com/yannicschuller/flowplan/commit/f9fec4194cc95d75db2b87610f46475fcaf7bc15))
- Browser specs: 22 feature blocks, chat and calls opt-in, pictures pending ([e231e9f](https://github.com/yannicschuller/flowplan/commit/e231e9ffaa48125be7ff8d78e39ce8b7b4902487))
- Help docs: chat uploads, status, calls in conversations ([67f6a06](https://github.com/yannicschuller/flowplan/commit/67f6a068289b7bfe988083f18959c8731b729acd))
- Chat: browser specs for uploads, status and a direct message's call (#951, #952) ([52793ff](https://github.com/yannicschuller/flowplan/commit/52793ff0ef220d4daabf431007a71d74fdf13f72))
- Meetings (#953): feature catalogue and assistant know the two new blocks ([e7c102b](https://github.com/yannicschuller/flowplan/commit/e7c102be2c98786f4649e73904580b9a50ce954a))
- Meetings (#953): texts in every catalogue, CSS with the design tokens ([0367736](https://github.com/yannicschuller/flowplan/commit/036773625ee070710f15fea8e4c5c929f98238e3))
- Chat extras: account merge and deletion; schema tests through tableColumns ([9dc7b32](https://github.com/yannicschuller/flowplan/commit/9dc7b32d5ab57394c19b9a3a5aef3cfdf8be8c52))
- Meetings (#953): MCP tools and OpenAPI entries ([6838de0](https://github.com/yannicschuller/flowplan/commit/6838de0074785155ee81fab04d10b02a4ba7941e))
- Meetings (#953): scheduled meetings with invitations, minutes, series, polls and guest links ([70bf920](https://github.com/yannicschuller/flowplan/commit/70bf9201b2729418a9dfe28cb69a8ae376f28161))
- Chat UI: uploads, presence and status, calls in conversations, retention (#951, #952) ([8ed1b67](https://github.com/yannicschuller/flowplan/commit/8ed1b6705c4bfbd9f2f038df5886977a0363671d))
- Chat: uploads into conversations, presence and status, calls in conversations (#951, #952) ([634e400](https://github.com/yannicschuller/flowplan/commit/634e400b965bd70615e1d4668bb3d84a388ff97f))
- Help docs: chat and calls ([de0bf7e](https://github.com/yannicschuller/flowplan/commit/de0bf7e2dd4e2bf8bae1f8d286fd7d9af0c0aec2))
- Feature media: calls pictures pending like chat until the build can record them ([67a8b87](https://github.com/yannicschuller/flowplan/commit/67a8b8782030ae19ac240d8f993b995a68eeb135))
- Chat: a linked message's conversation loads once its place is known (#951) ([fa0258d](https://github.com/yannicschuller/flowplan/commit/fa0258df93d71898b4b887533291a5ebf3091211))
- Calls (#952): listen before connecting; offer again when an answer never comes ([a8e44ec](https://github.com/yannicschuller/flowplan/commit/a8e44ec0b9cdd470df18d9b2fe76f83693a7344b))
- Chat: browser spec with two members, the feature pictures' demo (#951) ([50ee906](https://github.com/yannicschuller/flowplan/commit/50ee906c026e05eec2bdf0fedbd4ced97f940961))
- Chat: texts in every catalogue, gallery scenes (#951) ([1f93ca1](https://github.com/yannicschuller/flowplan/commit/1f93ca141ba0e08e97835d79b4aa77bd57de3ab8))
- Chat: administrators switch it on for new workspaces or everywhere (#951) ([827e40f](https://github.com/yannicschuller/flowplan/commit/827e40f70e615b8e72bdaf3bc65d1c91f992040a))
- Chat: pins, sending later, reminders, read receipts, encrypted channel names (#951) ([f0a029f](https://github.com/yannicschuller/flowplan/commit/f0a029ffde25b346fd5ef170c0ba23b908d4d866))
- Chat: the interface in the sidebar, the main area and the split view (#951) ([e04be4a](https://github.com/yannicschuller/flowplan/commit/e04be4a923e8608385ac7ec9489fed09eb9a7a48))
- Calls (#952): failed connections without TURN become an admin recommendation ([56c78a5](https://github.com/yannicschuller/flowplan/commit/56c78a5cb97263c5af7acb3c36cbce4ebd0f644c))
- Calls (#952): quality follows the call's size after negotiation; mesh tests ([e11fdb1](https://github.com/yannicschuller/flowplan/commit/e11fdb1474ef6c232d2d9ec949a6161fe56eaf59))
- Calls (#952): fewer writes per keepalive, a feature-media demo for calls ([a2bff7f](https://github.com/yannicschuller/flowplan/commit/a2bff7f2ecdc27722e49fd7432f1e9132a46758c))
- Calls (#952): call screen, WebRTC mesh transport, Compose profile with coturn ([676c04a](https://github.com/yannicschuller/flowplan/commit/676c04a9d2f87bf05d13f6b2623e70825bb1d99e))
- Chat: channels, direct messages and threads on the server (#951) ([c5423db](https://github.com/yannicschuller/flowplan/commit/c5423db25eb758d163cae310db960d8c979a1003))
- Chat: a feature switch that stays off until a workspace turns it on (#951) ([6ded200](https://github.com/yannicschuller/flowplan/commit/6ded2001a071ce7828ee641b5c19c4a4b388cd2f))
- Chat: schema 169 – channels, direct conversations, messages (#951) ([cf6df7b](https://github.com/yannicschuller/flowplan/commit/cf6df7b04eb0c7b3e65fa20364ef6662a1598b8f))
- Calls (#952): server side – feature switch, rights, signalling relay, TURN ([24f4eb3](https://github.com/yannicschuller/flowplan/commit/24f4eb327f7a271cd01f45aa200e1bf368e71928))

</details>

## v0.13.4 – 2026-12-07

### New

- From the media library: insert images and files that are already there with /media, in the cover dialog or by @ into any page, without a copy. In the media library a file becomes a record of a database or goes at the end of a page ([#947](https://github.com/yannicschuller/flowplan/issues/947)).
- Sort the inbox: in your capture inbox, “Sort” shows one item at a time with a suggested destination – from your rules, like last time or by AI, which can also tidy up title and text. Accept, change the destination, skip or delete, also by keyboard ([#940](https://github.com/yannicschuller/flowplan/issues/940)).
- Protected pages: with a protection password per space, pages marked “Protected” open only with the password or a passkey such as Face ID, for 15 minutes. Their content stays out of search, exports, AI and the API. Not encryption. Open tabs lock right along with it ([#950](https://github.com/yannicschuller/flowplan/issues/950)).

### Improved

- Duplicates in the media library: a hint shows files that are there twice, split into identical content and maybe the same. Merge keeps one file, updates every place and moves the others to the trash. The same file uploaded again is not stored twice ([#947](https://github.com/yannicschuller/flowplan/issues/947)).
- Duplicates with annotations: if one of identical PDFs has annotations, merging keeps that one. If several have some, they can't be merged – the group lists the pages that show them ([#947](https://github.com/yannicschuller/flowplan/issues/947)).
- Feed view: Compact shows a record's content formatted like Full – code blocks with their lines and copy button, tables and lists – cut to a fixed height with a fade. “Show full content” expands it ([#939](https://github.com/yannicschuller/flowplan/issues/939)).
- Open pages for reading: under Appearance you choose whether documents and records open for editing or in reading mode – on all devices. A space can set it for everyone, such as a wiki. New pages open for editing ([#938](https://github.com/yannicschuller/flowplan/issues/938)).
- Whiteboard: “Snapping” in the view menu turns aligning to other elements on and off, ⌥ while dragging turns it off for a moment. Resizing snaps too, connectors show where they will attach while you draw them, and the dot grid stays visible when zoomed out ([#942](https://github.com/yannicschuller/flowplan/issues/942)).
- Whiteboard: arrows around a selected shape add a connected shape next to it with one click (also ⌥ + arrow key). Dragging connects to another shape or, on empty space, offers suitable shapes ([#942](https://github.com/yannicschuller/flowplan/issues/942)).
- Whiteboard: connectors attach to a fixed point on a side and keep it when shapes move; let go in the middle they float. “Attach: Fixed / Floating” switches it, and flowchart and BPMN connectors attach fixed ([#942](https://github.com/yannicschuller/flowplan/issues/942)).
- Tags: choose the colour when creating a tag and later under “Colour and icon”, plus an optional emoji or icon in the tag. Tags named like a colour, such as “blue” or “Rot”, get that colour, also on import; chosen colours stay ([#948](https://github.com/yannicschuller/flowplan/issues/948)).
- Files you drop onto a database or pick with Import → Files (one record each) now also show in the new record's text: pictures as an image, PDFs, videos and Office files as their card – the same file, no copy ([#949](https://github.com/yannicschuller/flowplan/issues/949)).

### Bug fixes

- Whiteboard: BPMN lanes snap to the pool's inner edge and fill it, new lanes appear in front of the pool instead of behind it, and elbow connectors start on the outline of circles and meet shapes at right angles, the arrow pointing into the shape ([#942](https://github.com/yannicschuller/flowplan/issues/942)).
- Browser extension: pages with expandable sections (such as FAQs) are saved again – the sections arrive as toggles with their title and content instead of the save failing with a server error.
- Cursors when editing together: when a record is deleted or a session ends while its editor is still open, the editor gets a clear answer instead of a server error in the error log.
- Settings in several tabs: an open tab no longer reverts changes made in another tab or the app – colours, features, bars, shortcuts, notifications. Your other tabs pick them up at once, and an accent colour you just picked is no longer lost when closing ([#945](https://github.com/yannicschuller/flowplan/issues/945)).
- Versions: Flowplan asks before restoring and keeps the current state as a version first. What another device had not sent yet is merged, or kept as a version of its own, “Unsent changes” ([#943](https://github.com/yannicschuller/flowplan/issues/943)).
- Trash: when a page is deleted for good, its images and files that other pages, records or whiteboards still show are kept – they then belong to one of those pages ([#944](https://github.com/yannicschuller/flowplan/issues/944)).
- Whiteboard facilitation: the settings of vote, timer, private mode and estimate fit their panel without scrolling sideways. Only one is open at a time, and running tools are stacked at the top instead of on top of each other.

<details>
<summary>All commits</summary>

- Browser specs: exact timer button, protection password set twice on the shared demo account ([231d548](https://github.com/yannicschuller/flowplan/commit/231d5488774592ee1e141a3c7051ec6daa000493))
- Whiteboard moderation: one setup panel at a time, panels that fit ([4383162](https://github.com/yannicschuller/flowplan/commit/4383162f25adad5febe2efca8530974cd2049652))
- Protected pages and journal PINs: Git settings need the unlock; open tabs lock without a reload (#950) ([cbd4b74](https://github.com/yannicschuller/flowplan/commit/cbd4b748b3134a8e48c6354941acc3d37f940022))
- Help docs: protected pages ([2b780de](https://github.com/yannicschuller/flowplan/commit/2b780de7385376d2a9100a86eca7c695139fa216))
- Protected pages: second security review (#950, #947) ([2e6da6b](https://github.com/yannicschuller/flowplan/commit/2e6da6b1457e866bb73a2e7a5038694ff2fc8751))
- Trash: a page behind a protection or a journal PIN is purged only unlocked (#950) ([9c23974](https://github.com/yannicschuller/flowplan/commit/9c239745bebff0289332f23a0434f09198be15fb))
- Translations: the two new refusals of protected pages and media reuse ([26d30cc](https://github.com/yannicschuller/flowplan/commit/26d30cc7f4ba8e564affb7854e399eb15288cafc))
- Offline copy: keep nothing the server marks as protected (#950) ([71ffc41](https://github.com/yannicschuller/flowplan/commit/71ffc41bbc5e94e2c78e0d776c6fbaefc5d3c9f7))
- Protected pages: no unprotected copies, no moves past the password (#950) ([dc93d16](https://github.com/yannicschuller/flowplan/commit/dc93d16c93489745788b9e324b125a1122293e72))
- Protected pages and media reuse: close what a security review found (#950, #947) ([e55fdd0](https://github.com/yannicschuller/flowplan/commit/e55fdd03353da1d1798878fa086ce1c4bd545d83))
- Protected pages: a protection password per space (#950) ([db345ce](https://github.com/yannicschuller/flowplan/commit/db345ce83c8cca7057b5d41a4c9c3289a9426e25))
- Help docs: duplicates with annotations ([186de4a](https://github.com/yannicschuller/flowplan/commit/186de4ae59f3b73f5a6097ea2c4c0118bf9670e3))
- Media library duplicates: keep annotated PDFs, never merge two (#947) ([211f7a3](https://github.com/yannicschuller/flowplan/commit/211f7a3e1c9870a008bf93a45d701500d3ad6bd5))
- Help docs: media library reuse rules ([275c6ce](https://github.com/yannicschuller/flowplan/commit/275c6ced4d9c10c6bde919648bd951b7106994fd))
- Fix main after #947: shared files on links, PDFs not reused, merge order, deep input ([5f8e58e](https://github.com/yannicschuller/flowplan/commit/5f8e58e4368bdbc1281d6caea70d8a79a25f8c1b))
- Help docs: media library ([e9fa4a1](https://github.com/yannicschuller/flowplan/commit/e9fa4a13e47778f35128ccac7f75f505f24c25e2))
- Reuse files from the media library; find and merge duplicates (#947) ([2aa7d38](https://github.com/yannicschuller/flowplan/commit/2aa7d38ce806850f65f93414034d8fffba6485f9))
- Help docs: files into a database ([12f4c56](https://github.com/yannicschuller/flowplan/commit/12f4c563214697f9776dd3669f4605b51b7ea80c))
- Translations: tag icon message ([d172acd](https://github.com/yannicschuller/flowplan/commit/d172acdcb4e5091362ebf2460fcdaa671d144203))
- Help docs: tag colour and icon ([1ab538f](https://github.com/yannicschuller/flowplan/commit/1ab538f73bcbf2700657181e2ed2674f4f4425e8))
- Show dropped and imported files in the record's document (#949) ([d06a41a](https://github.com/yannicschuller/flowplan/commit/d06a41a47b262544cff6fd3c528bbdf7fdc80608))
- Tag colours and icons (#948) ([ad383c6](https://github.com/yannicschuller/flowplan/commit/ad383c6efd1d514c7ccddddcd530046a89e7164d))
- Help docs: what fits Flowplan ([78c2fe4](https://github.com/yannicschuller/flowplan/commit/78c2fe4cca73d1e0ba9d5e274accaf6055b5bcf2))
- Document page JS back under budget; connect spec clicks the task again ([71d0f1a](https://github.com/yannicschuller/flowplan/commit/71d0f1acc24b3a1d8dea401bbf2d0d95f4029534))
- Help docs and catalogues after #943/#944 ([1cb9589](https://github.com/yannicschuller/flowplan/commit/1cb9589e4468b0502eec4bb0165513cc3f7b9e52))
- Keep unsent edits on restore, keep files other pages use on purge (#943, #944) ([433877d](https://github.com/yannicschuller/flowplan/commit/433877d69f2d656db3d7c59a0530b361203d9d65))
- Settings: no lost updates from stale tabs, live profile signal (#945) ([615de6e](https://github.com/yannicschuller/flowplan/commit/615de6e58bd3250f497ca1608ad516b9d2544b60))
- Help docs: connected shapes, connector ends ([2fce06f](https://github.com/yannicschuller/flowplan/commit/2fce06f2c6131f12b69e09114653455958b19c67))
- Whiteboard: connected shapes from arrow handles, fixed and floating connector ends (#942) ([1a2fa3c](https://github.com/yannicschuller/flowplan/commit/1a2fa3c0da5ed9e54a58725593e27c14e9cfa948))
- Help docs: whiteboard snapping and grid ([bb9cfd8](https://github.com/yannicschuller/flowplan/commit/bb9cfd81f0a80f13e7ab3a822f795c1c36e2c597))
- Whiteboard: snapping toggle, resize snapping, BPMN lanes, connector anchors, zoomed-out grid (#942) ([826125b](https://github.com/yannicschuller/flowplan/commit/826125bfbbdfb6c9257e585560590ed85e6dcf3c))
- Fix two 5xx: clips with <details>, cursor heartbeats racing a deletion ([f3fb28f](https://github.com/yannicschuller/flowplan/commit/f3fb28f51ec04fbd167a1491dcb3e86b1ae0f5ea))
- Inbox sort: shortcuts work wherever the focus fell, fixed item order ([e910634](https://github.com/yannicschuller/flowplan/commit/e910634790fae8e901dcad8e7087f521770d5ab0))
- Block links: readers no longer write block ids into documents ([d8ecbff](https://github.com/yannicschuller/flowplan/commit/d8ecbff957c979dc3437c173ecd788f835e043f2))
- Help docs: sort the inbox, voice recording kept ([d7ce7ab](https://github.com/yannicschuller/flowplan/commit/d7ce7aba2816ff67ad5fe689b8566161cdbd65b6))
- Sort the capture inbox with suggested destinations (#940) ([c88bb3c](https://github.com/yannicschuller/flowplan/commit/c88bb3c9484a94ef3d9d97a8f06eda97f10df0f7))
- Suggestions: the bar follows accepting and rejecting where the caret stays ([4ee0efb](https://github.com/yannicschuller/flowplan/commit/4ee0efb7db92cbffb7fabf01d031877bac2d3055))
- Browser specs: page-mode spec restores the shared demo account (#938) ([4e822bb](https://github.com/yannicschuller/flowplan/commit/4e822bbc84e065c4995d9c078e2c791b5edf3e33))
- Web clipper: install from the Chrome Web Store (settings button, READMEs) ([39ff53b](https://github.com/yannicschuller/flowplan/commit/39ff53ba2a03d25ffffe89da7900dcefa656e752))
- Help docs: open for reading by default ([a1304e8](https://github.com/yannicschuller/flowplan/commit/a1304e822bbae50529c4640ea32e011eefc47122))
- Open pages for reading by default, per person and per space (#938) ([17db956](https://github.com/yannicschuller/flowplan/commit/17db9560fb3a729b6ccd9fa58fbe1136869f859f))
- Help docs: compact feed ([fb87d75](https://github.com/yannicschuller/flowplan/commit/fb87d75c900004973729cd71608e79b53bfbed07))
- Feed view: render the compact content instead of plain text (#939) ([a05824d](https://github.com/yannicschuller/flowplan/commit/a05824d30af3cc0fccbd31f0fbb87a94b0da182e))

</details>

## v0.13.3 – 2026-12-06

### Security

- Security update: the limit on unfinished large uploads also holds when many start at once, unfinished uploads count towards your storage, and the web clipper only reports “already there” for records and bookmarks you may see. Updating is recommended.
- Security update: flashcard views with filters treat properties you may not read as empty, like the regular database view, and new filters on such properties are not saved. Updating is recommended.
- Security update: very large imported documents no longer slow the server down for everyone – they are converted faster, long texts in the background, and documents of more than 50,000 elements are refused with a clear message. Updating is recommended.
- Security update: transcription minutes also hold for audio formats whose length Flowplan cannot read from the file – what the file can contain at most is reserved, not what the browser says. Updating is recommended.

### Improved

- Move page: a search field finds spaces, sub-spaces, pages and databases by name and path, and Enter moves right away. The destinations used last are at the top ([#929](https://github.com/yannicschuller/flowplan/issues/929)).
- MCP: AI assistants can upload pictures and files – as base64 or from a public https address – with the same limits and checks as in the browser, and get the ready Markdown for the page back ([#924](https://github.com/yannicschuller/flowplan/issues/924)).
- Admins can check for a new version right away with “Check now” under Name & version and see when it was last checked. The update hint shows the matching command for Docker Compose or Helm.
- MCP: assistants create, change and delete the views of a database – layout, grouping, date property, filters, sorts, visible properties – with the same rights as in Flowplan. Reading a database shows its views with all their settings ([#921](https://github.com/yannicschuller/flowplan/issues/921)).
- MCP: assistants create spaces and sub-spaces (name, icon, library, private) and change their name, icon and library – with the same rights as in Flowplan. Encrypted spaces are still created in Flowplan only ([#922](https://github.com/yannicschuller/flowplan/issues/922)).
- MCP: assistants replace a single section of a database record's document, and a change based on an outdated read is refused – as for pages ([#925](https://github.com/yannicschuller/flowplan/issues/925)).
- MCP: assistants write and read mentions, status badges, spoilers, link cards, columns, embedded pages, tables of contents and sub-page lists in Markdown. Reading a section, editing it and writing it back keeps every block – synced blocks and queries too ([#920](https://github.com/yannicschuller/flowplan/issues/920)).
- MCP: assistants create whiteboards from Mermaid or an Obsidian canvas, read their elements and add, change or remove sticky notes, text, shapes, connectors, frames and link cards ([#923](https://github.com/yannicschuller/flowplan/issues/923)).
- When a file page with a picture becomes a database record, the record's document shows the picture too – the same file as in the Files property, no copy. PDFs and other shown files stay visible as well ([#930](https://github.com/yannicschuller/flowplan/issues/930)).
- A database's Import button offers “Files (one record each)”: pick several files and each becomes a record – as when dropping them, also on phones and in the app ([#931](https://github.com/yannicschuller/flowplan/issues/931)).
- List: drag the edge of the titles to set their width – the properties then follow right after them instead of sitting at the far right. The width is saved with the view; a double-click goes back to automatic ([#932](https://github.com/yannicschuller/flowplan/issues/932)).
- Board without a select property: “Add group” creates a “Status” property, groups the board by it and shows the new group as a column. A hint explains where the columns come from and opens “Group by” ([#933](https://github.com/yannicschuller/flowplan/issues/933)).
- Obsidian import: drawings of the Excalidraw plugin (.excalidraw.md) become whiteboards – compressed ones too, with their pictures – and links to them lead to the whiteboard. A drawing that cannot be read stays a page and is listed in the import report. The ZIP import does the same ([#935](https://github.com/yannicschuller/flowplan/issues/935)).

### Bug fixes

- Android: typing with Gboard right after a page chip, a mention or a status no longer repeats its text (“GlossaryGlossary…”), and Backspace deletes in the right place there again ([#916](https://github.com/yannicschuller/flowplan/issues/916)).
- Phones: a long press in the text selects the word with its handles again. The text menu appears only once the selection is made – below it instead of right over the text ([#917](https://github.com/yannicschuller/flowplan/issues/917)).
- Android: Markdown shortcuts for bold, italic, strikethrough and code work reliably with Gboard, also when a space or comma comes along, and the formatting ends after the closing character. Formatting from the menu leaves out spaces at the edges of the selection ([#918](https://github.com/yannicschuller/flowplan/issues/918)).
- MCP and Markdown download: links to database records keep their record. When an assistant reads a page and writes it back, the links still point to the record instead of only the database ([#919](https://github.com/yannicschuller/flowplan/issues/919)).
- Table view: the column of a Files property no longer looks cut off on the right. File names stay inside their cell and end in “…” instead of breaking off mid-letter – with the sidebar shown or hidden ([#927](https://github.com/yannicschuller/flowplan/issues/927)).
- Dragging several selected pages takes them all along: onto a page as sub-pages, onto a database as records. Moving them into a database asks “As records” or “As sub-pages”, and one dialog shows what changes for all of them ([#926](https://github.com/yannicschuller/flowplan/issues/926)).
- Images in a Files property open in the image viewer, which closes with Escape, the close button or a click beside it – Flowplan stays where it was. In the desktop app the image used to replace the window with no way back ([#928](https://github.com/yannicschuller/flowplan/issues/928)).
- Timeline: “Go to” in the view settings also jumps to today, and ‹, › and “Today” move the period even without valid date fields. Before, the view stayed where it was ([#934](https://github.com/yannicschuller/flowplan/issues/934)).
- Import: a PDF not explicitly chosen as GoodNotes no longer silently becomes a notebook. The preview asks: as a file page with the PDF viewer (as when dropped into the sidebar) or as a notebook to write on ([#936](https://github.com/yannicschuller/flowplan/issues/936)).

<details>
<summary>All commits</summary>

- Browser specs: select pages as the sidebar does, the Group chip by its name ([381b14f](https://github.com/yannicschuller/flowplan/commit/381b14fa8f49729d1dc3332a099366989ba9bc4a))
- Move dialog: the chosen destination survives the page becoming known (#929) ([7546528](https://github.com/yannicschuller/flowplan/commit/7546528230015b1874eae9e71533a4763f37f0e6))
- List title width: a drag starts at the titles' edge on screen (#932) ([1497ba2](https://github.com/yannicschuller/flowplan/commit/1497ba2a2d795b47ba3fc5cd0bdd5e7c602f7fd2))
- Markdown import: inline extensions search only as far as marked reads ([76aed9f](https://github.com/yannicschuller/flowplan/commit/76aed9fc1542921aebc793e4dc86b8bbb2bcb00b))
- Help docs: PDF import choice ([9149b1b](https://github.com/yannicschuller/flowplan/commit/9149b1bb22141bb8445e61b7f1a1e7db328334ce))
- Import: ask how a recognised PDF is imported – file page or notebook (#936) ([1d60e0c](https://github.com/yannicschuller/flowplan/commit/1d60e0c936656665f9f8598cc72bbd9abc54d730))
- Help docs: Excalidraw drawings from Obsidian ([7bb8c5c](https://github.com/yannicschuller/flowplan/commit/7bb8c5c4e9b5159980b46db6b6def28ad59f6616))
- Obsidian import: Excalidraw plugin drawings (.excalidraw.md) as whiteboards (#935) ([d8c091c](https://github.com/yannicschuller/flowplan/commit/d8c091c9e5e3d0ccb77cdd8700b144d189efdae2))
- Help docs: list title width, board groups ([8b5fdea](https://github.com/yannicschuller/flowplan/commit/8b5fdeaeabf9d89103fc0b73c01f817d5f59e913))
- List title width and Add group on boards without a select (#932, #933) ([f1d5fe0](https://github.com/yannicschuller/flowplan/commit/f1d5fe0b5529d315b2c4ea6bbd0d24006fb06db5))
- Help docs: picture pages as records, Import files ([b677c52](https://github.com/yannicschuller/flowplan/commit/b677c520a9662c8168c364da8079877a9603c7a3))
- Timeline: Go to, Today and arrows work without a grid (#934) ([c0ba01d](https://github.com/yannicschuller/flowplan/commit/c0ba01df67fc39c4e935b72d29b2e827c65714bb))
- Picture pages keep their picture as records; Import picks files as records (#930, #931) ([b3f0929](https://github.com/yannicschuller/flowplan/commit/b3f09296b6243a043f15432a9c5c8662742c9f46))
- Bulk move dialog: the destination picker with search and recently used (#929) ([eff9d1f](https://github.com/yannicschuller/flowplan/commit/eff9d1ff293c1e521e3f837d0a772eecde3dfdf7))
- Move dialog: search destinations, recently used at the top (#929) ([214dc2d](https://github.com/yannicschuller/flowplan/commit/214dc2da937f6d17a9123c87597abe7a9126fdab))
- Several selected pages: drag them all along, move them into a database as records (#926) ([c6abc84](https://github.com/yannicschuller/flowplan/commit/c6abc84aa008794a7adb47f4fc23cacdf21e9196))
- Open images of a Files property in the in-app viewer (#928) ([d7d7832](https://github.com/yannicschuller/flowplan/commit/d7d7832282e85ad5c3e331e59c6964dbc8652356))
- Keep file chips inside their table cell ([e4864ca](https://github.com/yannicschuller/flowplan/commit/e4864ca774dfcb1676b788129150c469793087fd))
- Browser specs: Gboard offsets with line breaks, no app promo over typing, touch menu placement in a scrolled record ([6ebb944](https://github.com/yannicschuller/flowplan/commit/6ebb944e913d93df2d08029873d34d2d14438559))
- Help docs: MCP uploads, views, spaces and the new MCP tools page ([3105578](https://github.com/yannicschuller/flowplan/commit/310557886d4cabaaf75d7d2f9b8d80d30418ea9c))
- MCP: Flowplan's own blocks as Markdown directives (#920), whiteboards over MCP (#923) ([d06bcc8](https://github.com/yannicschuller/flowplan/commit/d06bcc8cff39fad424019fe2aaa1999b6a48be2b))
- MCP: record links keep their record (#919), set_view (#921), create_space and update_space (#922), record document sections (#925) ([b6279ba](https://github.com/yannicschuller/flowplan/commit/b6279ba0ab804f93c79ecee52af85a62fe253ccf))
- MCP: upload_file for pictures and files (#924) ([cccd13b](https://github.com/yannicschuller/flowplan/commit/cccd13b3fc0a28daa889b98960c24cdadff46540))
- Android editor: Markdown shortcuts for inline formatting work with Gboard and end after the closing delimiter; menu formatting leaves edge spaces out (#918) ([6a09e9a](https://github.com/yannicschuller/flowplan/commit/6a09e9a223698c1efe6a5139153174e3c5e314e6))
- Help docs: long press on Android (#917) ([22e74c3](https://github.com/yannicschuller/flowplan/commit/22e74c3f003313f4d2a17a56c299f28d52ba4838))
- Test: change the stored update check in JS, so it also runs on PostgreSQL ([b8afb97](https://github.com/yannicschuller/flowplan/commit/b8afb97c2b97db4eb8505f751b5db30ff065a2d3))
- Android editor: no repeated chip text with Gboard (#916), long press selects before the text menu shows (#917) ([edf08b5](https://github.com/yannicschuller/flowplan/commit/edf08b5c1c69f473ad1a2fbfb72d04ef1081c3f4))
- CI health: JS budget headroom, deadlock-free quick edits, event-timed flicks, robust timing tests, check:fast ([8ed15a0](https://github.com/yannicschuller/flowplan/commit/8ed15a09782a04725821b26b88c94d41f0304be8))
- Security: linear document conversion with limits; transcription minutes not reserved from the client's length ([db3aab2](https://github.com/yannicschuller/flowplan/commit/db3aab210c344fdbfa6b7f752c01174bbfc249d2))
- Security: study views treat properties hidden from the reader as empty ([f44cfa4](https://github.com/yannicschuller/flowplan/commit/f44cfa4667eef11f30878db80ef800382d95489e))
- Help docs: check for updates now ([faf362f](https://github.com/yannicschuller/flowplan/commit/faf362f5e6b07d18e44b2c341c5772cc6dce43ae))
- Update check: "Jetzt prüfen" asks GitHub now; the hint fits the installation ([e4ca927](https://github.com/yannicschuller/flowplan/commit/e4ca927d24a2b7e2a7e5712db4bb9d20f8161f55))
- Help docs: docs design relaunch content, whiteboard publishing, facts ([0252ee1](https://github.com/yannicschuller/flowplan/commit/0252ee1e6e949412a36b6ddd083e1b9c1c25c7b7))
- Security: lock chunked upload starts per person; clip duplicate checks skip hidden records ([078444f](https://github.com/yannicschuller/flowplan/commit/078444f3436cc623d081ebc42d952b8915134702))
- Whiteboard: the middle mouse button pans the board without starting the browser's autoscroll (#915) ([3ca4c75](https://github.com/yannicschuller/flowplan/commit/3ca4c75d9178d4689b4ca618d415629af4b2f491))

</details>

## v0.13.2 – 2026-12-05

### Improved

- Text size: under Settings → Appearance & language, read pages, records and comments small, normal, large or extra large – on all devices. Menus, the sidebar and toolbars stay as they are; shared and published pages look unchanged to others ([#857](https://github.com/yannicschuller/flowplan/issues/857)).
- Sub-spaces, “Cards” view: pages with a cover show it at the top of their card as a thumbnail instead of a blank area ([#858](https://github.com/yannicschuller/flowplan/issues/858)).
- Sub-spaces, “Cards” view: under “On the cards” you choose per sub-space what the cards show – tags, the date changed or created and up to two page properties, such as a text property as a description. Everyone with access sees your choice ([#858](https://github.com/yannicschuller/flowplan/issues/858)).
- Open pages centred: right-click a page in an overview or a database record for “Open centred”, “Open beside” and “Open full” – a large window over your page, read quickly and closed again. Choose the default for clicks under Appearance → “Open pages” ([#859](https://github.com/yannicschuller/flowplan/issues/859)).
- Invitations with groups: when you create an invite link or invite someone by e-mail under Members, you can pick groups of the workspace – whoever joins through it is added to those groups along with the role. The list of links and invitations shows them ([#861](https://github.com/yannicschuller/flowplan/issues/861)).
- My tasks, list: drag tasks and records with the mouse into another group – “Today”, “Next 7 days”, “Later” or “No date” – as on the board, and they get its date. From the keyboard and on phones, use “Move to …” at the end of each row ([#864](https://github.com/yannicschuller/flowplan/issues/864)).
- My tasks, search: “Search …” next to “Filters” narrows the list and the board to titles and pages with every word you type, ignoring accents; “/” jumps into it. While you type in “Add a task …”, similar open tasks appear – Enter still adds the new one ([#865](https://github.com/yannicschuller/flowplan/issues/865)).
- Option colours: every new select option gets a colour its property does not use yet when it is created, existing ones without a colour get one once (“Done” stays green, “High” red). So table, board and the timeline’s “Colour by” show the same colours – for tags the tag’s colour ([#868](https://github.com/yannicschuller/flowplan/issues/868)).
- Timeline: schedule records without dates with the mouse – drag the title on the left onto the day you want, or draw the period in its empty row; a click there sets one day. A ghost bar shows where it lands. Phones keep the dialog ([#869](https://github.com/yannicschuller/flowplan/issues/869)).
- Templates with properties: choose one of your templates under “New page” and “Property values” lists its properties with the template’s values. What you enter there goes to the new page – and fills its placeholders such as {{Customer}} ([#653](https://github.com/yannicschuller/flowplan/issues/653)).
- My tasks: right-click a task – Shift+F10 from the keyboard, long-press on phones – for its menu: the editor’s states (In progress, Cancelled, Deferred …), a record’s status options, plus “Move to …”, “Open” and “Delete task” or “Move to trash”, with Undo ([#882](https://github.com/yannicschuller/flowplan/issues/882)).
- Date with time: “Now” next to the date fills in today's date and the current time in your time zone with one click – in tables, records, page properties and the calendar. The value stays editable afterwards ([#904](https://github.com/yannicschuller/flowplan/issues/904)).
- Move into database: pages of every kind now go. For pictures, PDFs and other file pages the file goes into a Files property; whiteboards and notebooks become sub-pages of a new record. Drag a page from the sidebar onto a database for it, or files from your computer: each one becomes a record ([#905](https://github.com/yannicschuller/flowplan/issues/905)).
- Sub-spaces in the sidebar: drag a sub-space above or below another or use “Move up”/“Move down” – everyone sees the new order. Right-click, “…” or a long press opens its menu, with Settings, New page, Copy link and Delete among others ([#909](https://github.com/yannicschuller/flowplan/issues/909)).
- Split view stacked: drag a page or a tab to the bottom edge and the second view opens below. In a tab’s menu, switch with “Stack top and bottom” and “Show side by side”; move the divider with the mouse or ↑/↓. Each device remembers the direction ([#910](https://github.com/yannicschuller/flowplan/issues/910)).
- AI assistants (MCP) set up databases themselves: a new database can get its own properties instead of Status, Priority and the rest, and properties can be added, renamed, changed in type and options and deleted – with the same rights and rules as in Flowplan ([#912](https://github.com/yannicschuller/flowplan/issues/912)).

### Bug fixes

- Sub-spaces: the icon set in a sub-space’s settings now shows everywhere – in the sidebar, in the tab, at the top of its overview and on the cards, in the list and on the wiki home of the space above – instead of always the folder ([#858](https://github.com/yannicschuller/flowplan/issues/858)).
- Sub-spaces, wiki home: every page of the sub-space is now listed under “Pages” – including the recently changed ones, which only appeared under “Recently changed” as soon as it contained a sub-space ([#858](https://github.com/yannicschuller/flowplan/issues/858)).
- Large files and imports: files and imports over 100 MB failed behind Cloudflare and other proxies with a size limit (error 413). Flowplan now sends files over 64 MB in parts of 50 MB; if the connection drops, the upload resumes where it stopped instead of starting over ([#862](https://github.com/yannicschuller/flowplan/issues/862), [#855](https://github.com/yannicschuller/flowplan/issues/855)).
- Quick capture: when the due date is the end of a calendar range, “today 15:00 for 30m” now fills the start and the end instead of only the deadline ([#866](https://github.com/yannicschuller/flowplan/issues/866)).
- Quick capture: the desktop app's property list now learns whether a date property shows times in 12 hours ([#867](https://github.com/yannicschuller/flowplan/issues/867)).
- Tables: with classic scrollbars (Windows, Linux), a searched or filtered table no longer jumps when you move the mouse over its records – the page now always keeps the room of its scrollbar ([#870](https://github.com/yannicschuller/flowplan/issues/870)).
- Calendar sync with CalDAV (such as Strato): a date changed later in Flowplan – on the timeline or in the record – now reaches the calendar. Servers that name another version when read blocked this silently; if the calendar keeps refusing changes, the settings now say so ([#881](https://github.com/yannicschuller/flowplan/issues/881)).
- Calendar sync: a one-day all-day event from the calendar cleared the record's end date (such as “Deadline” when Start and Deadline are the same). The record now keeps it – also when the event is moved in the calendar ([#881](https://github.com/yannicschuller/flowplan/issues/881)).
- Comments on images: after resizing – especially in columns – or a new paragraph below the image, the image lost its comment's border, number and margin card, and “Go to passage” led nowhere. The comment now stays on the image, and existing ones find it again ([#883](https://github.com/yannicschuller/flowplan/issues/883)).
- Mark up image: text, arrows, rectangles, circles and strokes can be selected and moved after saving too, and text and shapes resized – with the mouse, a finger, a pen or the arrow keys. Double-click a text to edit it; its colour and size stay ([#856](https://github.com/yannicschuller/flowplan/issues/856)).
- Matrix: rooms of room version 12 (Element's default) can be connected – their ids no longer end in “:server” ([#884](https://github.com/yannicschuller/flowplan/issues/884)).
- Database templates: applying a template keeps the people in person properties with “Several people” – only those who aren't members of the workspace are dropped. Until now these fields were emptied ([#886](https://github.com/yannicschuller/flowplan/issues/886)).
- Database filters: “is between” on formulas and rollups that result in a date finds the matching records again – until now the list stayed empty ([#888](https://github.com/yannicschuller/flowplan/issues/888)).
- Database board: when the board is grouped by an aliases property, cards can be dragged into another column or to “No group” again – until now this showed an error ([#889](https://github.com/yannicschuller/flowplan/issues/889)).
- Meetings: when the database has an “Attendees” person property with “Several people”, a finished meeting fills in every attendee who is a member – until now only the first one ([#895](https://github.com/yannicschuller/flowplan/issues/895)).
- Encrypted spaces: an end-to-end encrypted document in split view or opened centred shows “Open in the main view” instead of an empty text that cannot be saved ([#885](https://github.com/yannicschuller/flowplan/issues/885)).
- Whiteboards: Enter opens a text only where a double-click does too – locked elements and images, pen strokes, tables and the like stay closed ([#891](https://github.com/yannicschuller/flowplan/issues/891)).
- Whiteboards, voting: votes on elements inside collapsed frames count too – nobody can cast more votes than allowed, and “You have … left” is right ([#892](https://github.com/yannicschuller/flowplan/issues/892)).
- Browser extension: when the API token is invalid, expired or revoked, the popup opens the setup again – also when Flowplan answers in French, Russian or Chinese ([#903](https://github.com/yannicschuller/flowplan/issues/903)).
- Word export: links to uploaded files – such as PDFs, attachments, audio and video – stay clickable when you may read the file, instead of showing “(not available)” ([#901](https://github.com/yannicschuller/flowplan/issues/901)).
- Word export: meeting blocks keep their title, the Summary, Notes and Transcript headings and the whole transcript text with its times and speakers ([#900](https://github.com/yannicschuller/flowplan/issues/900)).
- Shared and published whiteboards: thumbnails and site icons of link cards and of links in tables show up instead of failing to load ([#898](https://github.com/yannicschuller/flowplan/issues/898)).
- Shared and published databases, “Feed” view: entries show handwriting, extension blocks, previews and short links as on the record's own page; extensions not allowed on published pages keep only their text ([#899](https://github.com/yannicschuller/flowplan/issues/899)).
- Workflows: an If, Switch, For each or Approval set to skip errors now goes on through “no”, “otherwise”, “done” or “rejected” instead of silently ending the run there ([#893](https://github.com/yannicschuller/flowplan/issues/893)).
- Meetings: the hourly clean-up of expired recordings now runs on one instance only in a cluster or with several processes, and pauses while the instance is read-only for a move or restore ([#896](https://github.com/yannicschuller/flowplan/issues/896)).
- Telegram bot: in a cluster or with several processes, only the leading instance asks Telegram for new connection codes – and only while it leads. Telegram no longer reports a “conflict” because two instances poll at once ([#897](https://github.com/yannicschuller/flowplan/issues/897)).
- PostgreSQL, restore: the loaded backup no longer stays behind as flowplan.sqlite in the data folder. Every later restore now really saves the database's current state first instead of that old file ([#902](https://github.com/yannicschuller/flowplan/issues/902)).
- Pages documents that are a folder on the Mac can now be dropped in the desktop app and in Chrome too: Flowplan zips them as “….pages.zip”, like Safari. Other folders and files that can't be read now say exactly that instead of “No connection” ([#799](https://github.com/yannicschuller/flowplan/issues/799)).
- Media: a file you can't delete now shows a lock with the reason (page locked or read-only access) instead of the trash simply missing ([#911](https://github.com/yannicschuller/flowplan/issues/911)).
- Browser extension: long articles such as large Wikipedia pages can now be saved as a whole page instead of failing with “Invalid input.”; beyond 500,000 characters they are shortened, with a note. Refused clips name the reason ([#913](https://github.com/yannicschuller/flowplan/issues/913)).
- Browser extension: saving and highlighting show a message right on the page, errors too. The same passage is not highlighted twice, highlights get the tags from the popup, and right-clicking the page offers “Save page to Flowplan” ([#913](https://github.com/yannicschuller/flowplan/issues/913)).
- Obsidian import: the notes in the preview (comments, Dataview queries, missing embedded files, Bases) now appear in English and the other languages too ([#906](https://github.com/yannicschuller/flowplan/issues/906)).
- Uploads: a file above the size limit is refused right away instead of after about a minute, and the message says who can raise the limit ([#907](https://github.com/yannicschuller/flowplan/issues/907)).
- Offline: when a file can't be stored offline (for example on a full drive), it still opens, instead of a large PDF not showing, for example ([#908](https://github.com/yannicschuller/flowplan/issues/908)).

<details>
<summary>All commits</summary>

- Release notes 0.13.2: #906, #907, #908 ([b66c480](https://github.com/yannicschuller/flowplan/commit/b66c480f94969395d548753b80111352531f5662))
- CI after #909/#910: portable trash date, lazy split view, per-space write rights ([264a653](https://github.com/yannicschuller/flowplan/commit/264a65368c99b43a67f0a708bd52da0cae8da6ac))
- Administration, reports: filters and empty state inside the card's padding, search icon in the field ([ad2ccfb](https://github.com/yannicschuller/flowplan/commit/ad2ccfb6217463c8157d2916ae71218b67dbc34d))
- Help docs: browser extension (#913) ([0551730](https://github.com/yannicschuller/flowplan/commit/0551730adf7ae6e82de6e659364b33246758b30f))
- Browser extension: long articles, messages in the page, highlights (#913) ([08ef0d6](https://github.com/yannicschuller/flowplan/commit/08ef0d63239570a2fe7713433bcf4ed19df26c7c))
- Help docs: MCP database properties (#912), desktop data move progress ([218dc3d](https://github.com/yannicschuller/flowplan/commit/218dc3d7af2be3b03cdd2ef93b30edfc366edd5e))
- MCP: create, change and delete database properties (#912) ([fd79a25](https://github.com/yannicschuller/flowplan/commit/fd79a25729c4ea077e168c510ff3085ca7a0055c))
- Help docs: where the desktop app keeps its data (flowplan-desktop#7) ([51d450a](https://github.com/yannicschuller/flowplan/commit/51d450a04a89b1d070146f613053e32ba6d7c065))
- Media: a file that can't be deleted says why instead of losing its trash (#911) ([ccdcdfd](https://github.com/yannicschuller/flowplan/commit/ccdcdfd7ac38fa7b60092cfbac81a3e602418009))
- Help docs: sub-space order and menu (#909), stacked split view (#910) ([494a5fe](https://github.com/yannicschuller/flowplan/commit/494a5fe4dd49cf26e64c928fb4885acb036e2950))
- Split view: stack the two frames top and bottom (#910) ([e8bff70](https://github.com/yannicschuller/flowplan/commit/e8bff70947ffd02400ce22361278cdf22bc7dc81))
- Sub-spaces: reorder them in the sidebar and give their rows a menu (#909) ([fb6d2eb](https://github.com/yannicschuller/flowplan/commit/fb6d2eb46b2221dec1669349b0b8ef014c118c13))
- CI: load the database dialogs of #905 on demand; specs independent of the shared demo account ([73b3329](https://github.com/yannicschuller/flowplan/commit/73b33298b6e889594ed5805bff8dc8c79373739a))
- Offline: a copy the browser refuses to keep no longer fails the answer (#908) ([b36e31c](https://github.com/yannicschuller/flowplan/commit/b36e31caebcbe0e1618087d4c9000fba09c2c3c4))
- Uploads: a file above the limit is refused at once, with who can raise it ([7848770](https://github.com/yannicschuller/flowplan/commit/7848770a168504127805af5c8a4b372d3b3100a5))
- Help docs: pages of every kind and dropped files into a database (#905) ([add621b](https://github.com/yannicschuller/flowplan/commit/add621b60ceee88c2dd5bcec606200c4194b9ba0))
- Databases: move pages of every kind into a database, by menu or drag, and drop files to create records (#905) ([2af27ac](https://github.com/yannicschuller/flowplan/commit/2af27ac60cb67f8ec0924686a2c0be597c07539a))
- CI: JS budgets for the drop handling of #799 (document, workflow) ([25015d8](https://github.com/yannicschuller/flowplan/commit/25015d89ed41dd9b20bba62a7aefb20405c37ff7))
- Import: translate the Obsidian notes in the preview (#906) ([bb20526](https://github.com/yannicschuller/flowplan/commit/bb20526e2c67cfb6eddf1683f97bcdf58be7c4fb))
- Skills: no dashes as punctuation in replies and announcements ([a166883](https://github.com/yannicschuller/flowplan/commit/a166883580ad09a29a0e2acf13c25f045d41778e))
- Uploads: a Pages package dropped as a folder goes up zipped; unreadable files are named (#799) ([28d4a94](https://github.com/yannicschuller/flowplan/commit/28d4a94701eee8109d5e0530c3b6e618fa48d9a5))
- Help docs: Now next to a date with time (#904) ([8117ab3](https://github.com/yannicschuller/flowplan/commit/8117ab3dbb38059439f3126a8dcb4f2b7cdb41ab))
- Dates: "Jetzt"/"Now" fills in today and the current time (#904) ([68c44d3](https://github.com/yannicschuller/flowplan/commit/68c44d3b04e17ad85fc5f285f619cc74878cb790))
- Gallery: seeding waits for the server's database lock ([309f71f](https://github.com/yannicschuller/flowplan/commit/309f71ff678b76496e7a6115721d5fd3ca743272))
- Help docs: workflow nodes and skipped errors (#893) ([50508cc](https://github.com/yannicschuller/flowplan/commit/50508ccfb113ea37e8120411c032065ec8bb8d4e))
- Help docs: skipped workflow errors take a branch port (#893) ([371a527](https://github.com/yannicschuller/flowplan/commit/371a5279ee79b830da66f7a7a69dac5812b29b6f))
- PostgreSQL restore: remove the loaded SQLite file, always snapshot Postgres (#902) ([f329539](https://github.com/yannicschuller/flowplan/commit/f32953919c59795b3e342ae7f3a007a038d3e5e7))
- Telegram: poll for link codes on the leader only, holding the duty (#897) ([7a1b2e3](https://github.com/yannicschuller/flowplan/commit/7a1b2e3557ded91e939d7abcb43f09542adf1496))
- Meetings: sweep expired audio as a leader duty, paused while read-only (#896) ([e94397f](https://github.com/yannicschuller/flowplan/commit/e94397fe28fa2aad5ea4528130659eb8eca8f7db))
- Public Feed view: render entries like record pages (#899) ([419435b](https://github.com/yannicschuller/flowplan/commit/419435b31a2170fa17cc5c55d46d2504930a244d))
- Fill every attendee into a multi-person property (#895) ([5a02068](https://github.com/yannicschuller/flowplan/commit/5a0206825cba55ae40a77a8c9deae2dd42f63a38))
- Browser extension: back to the setup by status, not by message (#903) ([406f6d5](https://github.com/yannicschuller/flowplan/commit/406f6d5cdaf26293d6deced6c65d5925639cd58e))
- Workflows: regression test for Find records and hidden properties (#894) ([9c1777f](https://github.com/yannicschuller/flowplan/commit/9c1777f47423d384707117aab2387f4b2da16c4a))
- Move board cards between alias columns (#889) ([d37f99d](https://github.com/yannicschuller/flowplan/commit/d37f99de9ccf8b2fccadf4c86ca6cc2349e5b752))
- Shared boards: serve and show link card and table preview pictures (#898) ([0821d7f](https://github.com/yannicschuller/flowplan/commit/0821d7f491bd5c1bf519eac3430c5fe0c3f97c65))
- Whiteboard voting: count my votes over every element (#892) ([149bc4b](https://github.com/yannicschuller/flowplan/commit/149bc4bb5c97f6af1d925535e03b15fefa0e3314))
- Compare dates in "between" on formulas and rollups (#888) ([276d8ff](https://github.com/yannicschuller/flowplan/commit/276d8ffefbb21e29828303c84b99049f150887f7))
- Workflows: skipped branches, loops and approvals go on through their own port (#893) ([17cb3f1](https://github.com/yannicschuller/flowplan/commit/17cb3f1c8f6d87bd6f0a87dcae144d7606de6324))
- Whiteboard: Enter opens a text only where a double click does (#891) ([f66238d](https://github.com/yannicschuller/flowplan/commit/f66238dda68e9ada4eb786de07f3580c84466b9d))
- Split view / center peek: open E2EE documents in the main view (#885) ([121068c](https://github.com/yannicschuller/flowplan/commit/121068c4c77a298408d7bf1186e25482ab771918))
- Word export: keep meeting title, part labels and transcript (#900) ([45225bd](https://github.com/yannicschuller/flowplan/commit/45225bd6b452974dade33144f91ca6990a060d3c))
- Keep several people when applying a database template (#886) ([e5ea96d](https://github.com/yannicschuller/flowplan/commit/e5ea96d950f78cb9f9371039ed51583c24935d19))
- Word export: keep links to readable uploaded files (#901) ([c88cada](https://github.com/yannicschuller/flowplan/commit/c88cada583451bcf32e0ad82c8006d4479bcbca0))
- Help docs: a task's menu in My tasks (#882) ([4268db7](https://github.com/yannicschuller/flowplan/commit/4268db7cbb3e9c85dd02fac39c3b3f471909d090))
- My tasks: a task's menu – states, move, open, delete (#882) ([2c461d5](https://github.com/yannicschuller/flowplan/commit/2c461d5c8f8411cfc465400a6d99f4e88814164e))
- Matrix: accept room ids of room version 12 without a server name (#884) ([70b550e](https://github.com/yannicschuller/flowplan/commit/70b550e18d7326508176709c16d0077c52ab7af4))
- Help docs: change image markings (#856) ([8c5a712](https://github.com/yannicschuller/flowplan/commit/8c5a712020ddd3c04628244558af860ea9619004))
- Image markup: marks can be selected, moved, resized and edited after saving (#856) ([8c5da42](https://github.com/yannicschuller/flowplan/commit/8c5da42ddaa72cb8772be976c18c199dba353173))
- Image comments stay on their image after resizing and in columns (#883) ([183efb3](https://github.com/yannicschuller/flowplan/commit/183efb31717a57fda42c7a0149e023bed93528c4))
- Help docs: template property values (#653) ([34f456c](https://github.com/yannicschuller/flowplan/commit/34f456c3b2ce2196af29bc8d1a3eae8bcad5d620))
- New page: a template's property values, filled in before its placeholders (#653) ([1d25433](https://github.com/yannicschuller/flowplan/commit/1d254331bd3c718aec7a3fb3fc33e0492b088506))
- Browser specs: option colours since #868, timeline-colors locator, steady forward-swipe ([98c2ef5](https://github.com/yannicschuller/flowplan/commit/98c2ef507a3f732989777c547934ecdafa5f2b0c))
- Calendar sync: a one-day all-day event keeps the record's end date (#881) ([e1215c0](https://github.com/yannicschuller/flowplan/commit/e1215c0e7008d7ceba41629fe6d4ab7ca58cce98))
- Calendar sync: CalDAV date changes reach servers with other GET etags (#881) ([61cee85](https://github.com/yannicschuller/flowplan/commit/61cee85a7d1523afb8cf339fda0490c07f789fe4))
- Help docs: scheduling on the timeline by dragging (#869) ([f9dbc1a](https://github.com/yannicschuller/flowplan/commit/f9dbc1a9d9167b7a468ef48abaf9b77049bed954))
- Tables: no jumping under the pointer with classic scrollbars (#870) ([3b5fee7](https://github.com/yannicschuller/flowplan/commit/3b5fee70879802ded535f870dbd47fc3b8230f7c))
- Help docs: option colours (#868) ([a2c2afa](https://github.com/yannicschuller/flowplan/commit/a2c2afa1210607504fff150fa52693c380564277))
- Option colours: other words leave the fixed words' colours free (#868) ([c778bb0](https://github.com/yannicschuller/flowplan/commit/c778bb0b72723c4ad953f118bbf12d254dd9308b))
- Option colours: skip colours a property already shows (#868) ([161762b](https://github.com/yannicschuller/flowplan/commit/161762b3a6e4d90eb2b190a1eaa5edffb5bb8402))
- Timeline: schedule records without dates by dragging (#869) ([507f9a2](https://github.com/yannicschuller/flowplan/commit/507f9a2f582fb7e2c08dc861bfcef08d95668e3a))
- Option colours when created; timeline bars like the chips, also for tags (#868) ([3b15317](https://github.com/yannicschuller/flowplan/commit/3b153174fa91f52af6e0f50e683dd8f1227069b9))
- Dependencies: nodemailer 10.6.2, y-tiptap 3.3.1, @babel/parser 8.1.3, @types/react 19.3.3, axe-core 4.14.1 ([2176504](https://github.com/yannicschuller/flowplan/commit/2176504aeebba3921b7c02e318bbd5384a334e56))
- Dependencies: TipTap 3.35.1 together, sanitize-html 2.18.2, Go 1.27.4, Trivy 0.77.0 ([9a2d7c7](https://github.com/yannicschuller/flowplan/commit/9a2d7c756bf032b0c10328ee42c6ff320198822d))
- Help docs: My tasks moving and search (#864, #865) ([546ff72](https://github.com/yannicschuller/flowplan/commit/546ff729c49fb7f16bffa3bc6d053e0186c24904))
- My tasks: search, and similar open tasks while adding one (#865) ([e87a2f3](https://github.com/yannicschuller/flowplan/commit/e87a2f3b222155653e57c87d3ae858e95bc28701))
- Bump sharp from 0.35.5 to 0.35.6 ([74af0e5](https://github.com/yannicschuller/flowplan/commit/74af0e57ef3c74786cf9b10eeae4a19bfade0e6b))
- Bump @types/node from 26.6.5 to 26.6.11 ([69752c3](https://github.com/yannicschuller/flowplan/commit/69752c3d62e8f9e88754c93f6bdd6d4560ba4d01))
- My tasks: drag tasks between the list's due groups (#864) ([0ef56c4](https://github.com/yannicschuller/flowplan/commit/0ef56c4116c433c806b51323d580344146e3fabd))
- Capture fields: say when a date property shows 12 hours (#867) ([862b744](https://github.com/yannicschuller/flowplan/commit/862b74429a271b293490978e2444cad1a0324762))
- Quick capture: fill a range's start when the due date is its end (#866) ([ed1c09e](https://github.com/yannicschuller/flowplan/commit/ed1c09e0c9e60a6155f4069c15ece657d27c5521))
- My tasks: the due date pill opens the calendar on any click (#863) ([84042af](https://github.com/yannicschuller/flowplan/commit/84042af00d97d79910fdd7b80d11e17f4bd3884c))
- Help docs: uploads in parts (#862), proxy page ([407430a](https://github.com/yannicschuller/flowplan/commit/407430a027895b39027df6a8d2ebce7d3f1ae3ca))
- Help docs: uploads in parts (#862) ([6a139bc](https://github.com/yannicschuller/flowplan/commit/6a139bcb21dc2c365fbaaa40b360efdd28d96f52))
- Uploads in parts: large files and imports pass proxy body limits (#862) ([ba6c805](https://github.com/yannicschuller/flowplan/commit/ba6c8059f102eef7ba9a943ec146cfa24f1702c8))
- Help docs: invitations with groups (#861) ([de3d77f](https://github.com/yannicschuller/flowplan/commit/de3d77ff130e911defa489e155089e521b097586))
- Invitations with groups: invite links and e-mail invitations add whoever joins to chosen workspace groups (#861) ([2698715](https://github.com/yannicschuller/flowplan/commit/26987158cc66164ef9266f8986436815e1aeefb1))
- Help docs: app headers behind proxies (#860), docs housekeeping ([3edf8ea](https://github.com/yannicschuller/flowplan/commit/3edf8ea4277c3298ea26d567ba913f191462f6d5))
- Record in the middle: no "Daneben öffnen" on a phone (#859) ([9ad3eb1](https://github.com/yannicschuller/flowplan/commit/9ad3eb1ee4f6d134014cf2c9e6dd5f15199eb583))
- CI after #857–#859: --text-scale on the runtime list, safe area through --safe-top, a portable column check, a gallery scene for the centred page, JS budgets ([4803e23](https://github.com/yannicschuller/flowplan/commit/4803e238318215e085b3197209a0d8ab6f965d64))
- Browser spec centred page: its own sub-space name; help docs for #858 and #859 ([2d63a0b](https://github.com/yannicschuller/flowplan/commit/2d63a0b806a59760f510f68e7a4dbbc667badc31))
- Centred page: full screen on phones, one-row head, focus back to the entry (#859) ([1519383](https://github.com/yannicschuller/flowplan/commit/151938303b432e277c0b729a5247682287e45333))
- Open pages centred, beside or full (#859) ([43469d9](https://github.com/yannicschuller/flowplan/commit/43469d9a40d67f47611908d6878d32ad16ab78ee))
- Help docs: text size (#857) ([b04c4be](https://github.com/yannicschuller/flowplan/commit/b04c4be14632884691a3592c770cc3e810e13f81))
- Text size per person for pages, records and comments (#857) ([15df125](https://github.com/yannicschuller/flowplan/commit/15df125f50190d465b6c149038b66386253eaaf9))
- Sub-spaces: own icons, every page on the wiki home, covers and chosen properties on the cards (#858) ([a6bcbf5](https://github.com/yannicschuller/flowplan/commit/a6bcbf51ea7b396a3687101a90e3c758d565fef5))

</details>

## v0.13.1 – 2026-12-04

### Improved

- Transcription limits in the limits file (Limits & retention → Export / Import): set the minutes a month, the longest recording and live transcription – and the public-sharing limits – per plan and group in one go; “Check” lists every change ([#817](https://github.com/yannicschuller/flowplan/issues/817)).
- Notebooks and PDF annotations: text boxes can be moved and resized – tap a text box with the text tool and drag it by the handle on its left; the bottom right corner makes the text larger or smaller; the arrow keys work too ([#856](https://github.com/yannicschuller/flowplan/issues/856)).

### Bug fixes

- Meetings: answers to questions about the transcript are formatted – bold, lists and paragraphs instead of asterisks and dashes; the time stamps stay clickable.
- Import: your limit is shown by the file buttons; a file that is too large is refused at once, with the limit and a way out (split the export, leave out attachments) – instead of a bare “413” after uploading or a stop at 1 %. An import keeps running when you open another settings section ([#855](https://github.com/yannicschuller/flowplan/issues/855)).
- Notebooks: leaving a notebook and opening it again right away shows the text written last, in its font, size and colour – no longer an older state ([#856](https://github.com/yannicschuller/flowplan/issues/856)).
- Notebooks and drawings: your own earlier save no longer counts as “wrote at the same time” – both are merged quietly; the notice only appears when someone else really wrote in between ([#856](https://github.com/yannicschuller/flowplan/issues/856)).

<details>
<summary>All commits</summary>

- Help docs: text boxes (#856) ([60b9127](https://github.com/yannicschuller/flowplan/commit/60b9127ba88b5719e583d7ee31531d01f3fb6b8a))
- Notebooks: text boxes move and resize, reopening shows the latest ink, no conflict with oneself (#856) ([d94af79](https://github.com/yannicschuller/flowplan/commit/d94af79d1206d0b5f707a92a68c8b01d2b0eb5c4))
- French: the new import-limit texts use "vous" (#855) ([9c284cf](https://github.com/yannicschuller/flowplan/commit/9c284cfdbafeff7582a6e7e5cae02b04def0067d))
- Help docs: import limit before uploading (#855) ([5b7f392](https://github.com/yannicschuller/flowplan/commit/5b7f3924e0198e3160b0e23c53c05ec17b1ebf53))
- Import: check the size before uploading, explain a bare 413, keep running across settings sections (#855) ([6f9b2e0](https://github.com/yannicschuller/flowplan/commit/6f9b2e029c54d537a2d9cc3e6b3cb5a3232057ef))
- Browser spec block selection: retry Esc and the mark together with the click ([01eaee1](https://github.com/yannicschuller/flowplan/commit/01eaee160f312b56b027c28c5b5aae7aee360627))
- Limits file: transcription and public-sharing limits per plan and group (#817) ([d7cdaed](https://github.com/yannicschuller/flowplan/commit/d7cdaed7618df9fea23d53237dcf20b6989253b4))
- Update dompurify to 3.5.1; its result may be typed null ([f695d88](https://github.com/yannicschuller/flowplan/commit/f695d888960088e2edee8208a6ce7ec5143ea288))
- Meetings: render answers to transcript questions as Markdown ([11633f2](https://github.com/yannicschuller/flowplan/commit/11633f27eb14910bfcbb61d4a3f25df762f0da73))

</details>

## v0.13.0 – 2026-12-04

### New

- Crop and rotate pictures: in the image tools you crop a picture freely or to 1:1, 4:3 or 16:9, turn it by 90° or flip it – a page's cover too. The file stays as it is, “Reset” brings the original back, and exports show the cropped picture ([#804](https://github.com/yannicschuller/flowplan/issues/804)).
- Archive pages: they leave the sidebar, the search and the AI with their sub-pages but stay readable; every space has an archive. Content upkeep lists stale pages, pages without an owner and overdue reviews. When the owner confirms a review, everyone sees “Verified until …” ([#806](https://github.com/yannicschuller/flowplan/issues/806)).
- Suggest a title with AI: in the page menu and on records, the AI proposes short, neutral titles from the content – PDFs and scans too; you pick, edit and apply one. Next to file names like “Scan 2026-12-02.pdf” a hint offers it, and nothing is sent until you tap it ([#805](https://github.com/yannicschuller/flowplan/issues/805)).
- Flashcards like in Anki: in focus mode and the new card list you can bury, suspend, flag, reset and reschedule cards and see their info and history. Learning steps, maximum interval, siblings and leeches are set per deck – for everyone or just for you ([#811](https://github.com/yannicschuller/flowplan/issues/811)).
- Rename and delete groups: before deleting you see where the group is used – spaces, shares, SSO mappings, AI rules. In “Manage space”, “Who has access” lists the groups and people with permissions, and you add, change or remove them right there ([#816](https://github.com/yannicschuller/flowplan/issues/816)).
- Recurring tasks in documents: in a task's date pick daily, weekdays, weekly on days, monthly or yearly – or type “every monday” when adding one. Tick it off and the next one follows. And “Remind me …” in the page menu reminds you of a page at the time you choose ([#810](https://github.com/yannicschuller/flowplan/issues/810)).
- Query block: “/Query” shows the pages and records of a collection or filter live in a document – as a list, table or cards, sorted, grouped and limited. The task query lists open tasks by due date, tag or person, ticked off right there. Everyone sees only what they may read ([#808](https://github.com/yannicschuller/flowplan/issues/808)).
- Links and contents in PDFs: internal links in imported PDFs – digital planners, textbooks – jump to their page, in a notebook to the sheet of that page; external links open after asking. The PDF's outline shows in the PDF viewer and in the notebook's “Contents” ([#813](https://github.com/yannicschuller/flowplan/issues/813)).
- Knowledge-base blocks: a table of contents, sub-pages (up to 3 levels) and “Recently updated” stay live and show only what you may open, plus coloured status badges in the text. The Confluence import now keeps tables of contents, children, status, excerpts and page properties ([#807](https://github.com/yannicschuller/flowplan/issues/807)).
- Embed pages: “/Embed page” or ![[Title#Heading]] shows another page or one of its sections live and read-only in a document – “Open” takes you there to edit it. Everyone sees only what they may read, and the Obsidian import turns ![[…]] into live embeds ([#809](https://github.com/yannicschuller/flowplan/issues/809)).
- Handwritten flashcards: records can now hold drawing blocks in their document, so a card's front or back can be handwriting, shown as a picture in focus mode. Plus a scratchpad over the card (S): write with a pen or finger – Kanji, maths – and it is blank again with the next card ([#812](https://github.com/yannicschuller/flowplan/issues/812)).
- Custom study: review forgotten cards, review ahead, preview new cards or cram – preview and cram never change your learning state. The card list searches by learning state (is:due, prop:lapses>2, tag:…) and sorts by stability and more. New in notebooks: tape to cover parts, tap to reveal ([#814](https://github.com/yannicschuller/flowplan/issues/814)).
- Notebooks and study: paper in A5, B5, square, 16:9 or a custom size and in cream, grey, blue or green; ballpoint and brush pens; scratch out strokes to erase them. Flashcards read aloud and play their sound; reviews can be balanced across days, with easy days ([#815](https://github.com/yannicschuller/flowplan/issues/815)).
- Transcription minutes per account and group: minutes per month, the longest recording and live transcription are set with the other limits, and everyone sees what is left. Plus a queue for the service, Mistral as a provider and splitting long recordings for OpenAI ([#817](https://github.com/yannicschuller/flowplan/issues/817)).
- Safer public pages: admins set the account age (with a confirmed e-mail) and how many public links or publications a day people may create – per group too. Links to other sites ask before opening, and public pages can get an address of their own ([#819](https://github.com/yannicschuller/flowplan/issues/819)).
- Sub-spaces: folders inside a space, up to three levels deep, with the space's access or their own for people and groups – narrower too. Their overview shows a wiki home with pinned and recently changed pages, cards, a list or a page of your choice ([#818](https://github.com/yannicschuller/flowplan/issues/818)).
- Set any property in quick capture: “>Højkant” or “>Project: 094 - Højkant” links the record with that title, and in the desktop app “+ Property” sets relations, selects, people, dates, numbers or text – a relation by searching. You only see records you may read ([#821](https://github.com/yannicschuller/flowplan/issues/821)).
- My tasks shows the properties of records from databases the way the database's board cards do – a type, tags or the linked project, in the list and on the board. Under “Properties” you choose per database which ones appear ([#820](https://github.com/yannicschuller/flowplan/issues/820)).
- One-day records as bars: in the timeline settings (formerly “Only the milestone property makes milestones”) you show records of a single day as bars instead of diamonds and drag their end out to a period right away – now also when the view has dependencies ([#823](https://github.com/yannicschuller/flowplan/issues/823)).
- Appointments from chosen sources: under “Set up journal → Day bar” you pick which databases with a date and whether the iCal calendar bring appointments – and which date counts when there are several. Everything stays on, and new databases count automatically ([#830](https://github.com/yannicschuller/flowplan/issues/830)).
- End times and durations in quick capture: “tomorrow 15:00-15:30”, “from 3pm to 4pm”, “15:00 for 30m” or “pendant 1h” set the end next to the start – in the end date of the calendar or timeline view. Time-block a calendar synced to the database without opening Flowplan ([#834](https://github.com/yannicschuller/flowplan/issues/834)).
- Photos as covers: the new “Image library” tab of the cover dialog searches photos on Pexels, or “Random” picks one matching the title – for pages and records. The photo is stored in the workspace and its photographer shows small on the cover. Administrators enter an API key for it ([#831](https://github.com/yannicschuller/flowplan/issues/831)).
- Features as building blocks: Settings → Features shows 20 blocks as cards with a picture and a short animation; owners switch them off per workspace. The assistant “What do you need?” proposes a set after six questions or with AI – for you or the instance, shareable as a setup link and via MCP ([#836](https://github.com/yannicschuller/flowplan/issues/836), [#837](https://github.com/yannicschuller/flowplan/issues/837), [#838](https://github.com/yannicschuller/flowplan/issues/838), [#839](https://github.com/yannicschuller/flowplan/issues/839)).
- Properties in calendar events: in a calendar or timeline view's settings you pick properties for the event title – “[POST] Title”, “#POST Title” or “Title (POST)” – and for the description. For the subscription, CalDAV and the calendar sync; titles renamed there come back without them ([#844](https://github.com/yannicschuller/flowplan/issues/844)).
- AI titles in workflows: the node “AI: Generate title” names records and pages of an earlier step from their content – form answers, for example. With a pattern like “[{Category}] …”, a length and a language; it replaces only empty or default titles like “Untitled” or “Scan.pdf”, or always ([#845](https://github.com/yannicschuller/flowplan/issues/845)).
- Feedback in the help menu: the “?” at the bottom of the sidebar, “More” on phones and the quick search offer “Report a bug” (with version, browser, system and kind of page – nothing personal), “Suggest an idea” and “Ask in Discord”. Admins send feedback to a form of their own or turn it off ([#846](https://github.com/yannicschuller/flowplan/issues/846)).
- Linked databases compact and at full width: in the block menu, “Compact” hides the header and the bar with views, filters and search for everyone reading the page – editors reach the options through a small handle. “Full width” spans the block across the window ([#852](https://github.com/yannicschuller/flowplan/issues/852)).

### Improved

- Settings on wide screens: the overview, charts and admin tables use the width up to 1760 px right next to the sidebar, while forms keep a readable width. “Expand all” is an icon right of “Overview”, and the scrollbar no longer covers the list's rounded corner ([#824](https://github.com/yannicschuller/flowplan/issues/824), [#825](https://github.com/yannicschuller/flowplan/issues/825), [#826](https://github.com/yannicschuller/flowplan/issues/826)).
- A calmer sidebar: page icons line up under their space's icon with the fold arrow close in front, icon and title sit as close as a space's, and the first page follows its space at the same rhythm as the rest – for pages, journals, records and sub-spaces ([#827](https://github.com/yannicschuller/flowplan/issues/827)).
- The “Page changed” workflow trigger is quicker: changed titles fire 10 seconds after the last change instead of 2 minutes, content still after 2 minutes. Under “Wait after the last change” you pick right away, 10 s, 1, 2 or 5 min per trigger ([#829](https://github.com/yannicschuller/flowplan/issues/829)).
- A settings overview for everyone: “Account & security” shows your address and account kind with ways to sign-in and the security check, “Workspace at a glance” your role, members, spaces and import & export. Admins see the instance’s state compactly, the dashboard under Instance › Overview ([#832](https://github.com/yannicschuller/flowplan/issues/832)).
- Spam protection for anonymous forms: the browser quietly solves a small computing task, a hidden field and a minimum time keep bots out, and limits per person and per hour apply, adjustable per form. “Share form” shows how many answers were blocked ([#847](https://github.com/yannicschuller/flowplan/issues/847)).
- The Flowplan logo now shows that something is loading: while the workspace first loads, while you sign in and when sharing to Flowplan, its two layers light up one after the other. With “Animations: Reduced/Off” or the system's “Reduce motion” it stays still ([#851](https://github.com/yannicschuller/flowplan/issues/851)).
- Finding formulas: searching a page's “+ Property” types for formula, relation or rollup explains that these are properties of databases – with a link to the docs and a button to the linked database. In databases, “⋯ → Add property …” adds one in every view ([#853](https://github.com/yannicschuller/flowplan/issues/853)).

### Bug fixes

- Lists and task lists can now move in from the left edge: Tab or Indent in the first item indents the whole list, Shift+Tab or Outdent moves it back. Further items still nest under the item before.
- Pages documents that Safari zips on upload as “….pages.zip” (older Pages packages) now get the document card with preview too and are searchable ([#799](https://github.com/yannicschuller/flowplan/issues/799)).
- My tasks, board: a moved card no longer stays faded until the page is reloaded ([#822](https://github.com/yannicschuller/flowplan/issues/822)).
- Filtered views: an event created over CalDAV or the calendar sync, and “+ New”, take the filters' values, such as “Assignee is Anna” – the new record no longer vanishes from the calendar or the view ([#828](https://github.com/yannicschuller/flowplan/issues/828)).
- Forms now store only a keyed hash to tell senders apart instead of a plain hash of the address. Old values are cleared on update, except in surveys with “one answer per person” ([#848](https://github.com/yannicschuller/flowplan/issues/848)).
- Workflows: errors of runs and dry runs show in the interface's language, in the run history too. When the trigger's example data names no real page or record, the dry run says what to choose under “Data of the trigger” instead of “Page not found” ([#849](https://github.com/yannicschuller/flowplan/issues/849)).
- Dashboards: chart tiles no longer offer “Configure chart” – a tile is set up with “Edit” and its tile menu – and people who may only read a database no longer see it there either. “Results as CSV” stays, like the view's CSV export, and holds only what you may read ([#850](https://github.com/yannicschuller/flowplan/issues/850)).

<details>
<summary>All commits</summary>

- Test: insertion order of audit rows on both databases (#838) ([02a2534](https://github.com/yannicschuller/flowplan/commit/02a253442e7e63acd68073f4786947fee416322d))
- Visual baselines from ubuntu-latest ([9619df7](https://github.com/yannicschuller/flowplan/commit/9619df79c2eed240974f9b9d1cbe9f5e98cad267))
- Release notes and catalogue for 0.13.0; help docs ([3368413](https://github.com/yannicschuller/flowplan/commit/3368413b60e0ebff0bca58cadc1c3d8ba11a2e8b))
- Feature assistant: keep the cards and the assistant out of every page's JavaScript ([5f3a538](https://github.com/yannicschuller/flowplan/commit/5f3a53820c46efa0c108a903ee010d9ee1e9322b))
- Feature assistant: French "par ex."; gallery scene for a damaged setup link ([5283ebf](https://github.com/yannicschuller/flowplan/commit/5283ebfb393d5b8a8f5a733a70e789abf7aabe99))
- Setup link and MCP feature tools (#839) ([4700a0a](https://github.com/yannicschuller/flowplan/commit/4700a0a9ad3f3e5abeaeb2e184f6d7c35894f67c))
- Help docs: linked databases, formulas hint ([55a7e07](https://github.com/yannicschuller/flowplan/commit/55a7e07e7d8de4276ccb014e4e427c67f8a754b0))
- Feature assistant in the introduction, settings and admin setup (#838) ([ebfdcec](https://github.com/yannicschuller/flowplan/commit/ebfdcec7bac7189b58f7cd94f544e6fa0c5d8c82))
- Page properties: point to databases for formulas, relations and rollups (#853) ([290762d](https://github.com/yannicschuller/flowplan/commit/290762d63745c917b4568f886eabf0d342c62a17))
- Linked databases: compact display and full width as block options (#852) ([efc1b6b](https://github.com/yannicschuller/flowplan/commit/efc1b6b1476a35a1228902837b98319685e20eef))
- Help docs: workflow example data, chart settings ([7691ab2](https://github.com/yannicschuller/flowplan/commit/7691ab2d37494fe490666b76af0445ff802f8dd5))
- The Flowplan mark as a loading animation (#851) ([2576818](https://github.com/yannicschuller/flowplan/commit/25768187fe6c59de2f688501d83cc676b3a4ab2b))
- Charts: no "Configure chart" without edit rights; dashboard tiles keep the readable CSV (#850) ([9318952](https://github.com/yannicschuller/flowplan/commit/9318952c855d4293cca9a12ee5def825ec596d3b))
- Workflows: run and dry-run errors in the reader's language; example data names no real page (#849) ([eca6201](https://github.com/yannicschuller/flowplan/commit/eca620184c3389c81fba452ae308b55749f838f7))
- Feature cards show the demos: still, loop on hover, focus or tap (#837) ([4a48f8c](https://github.com/yannicschuller/flowplan/commit/4a48f8c0631ee66753b0269a7d6f84e6c4eec4d6))
- Feature media: a still and a short loop per building block (#837) ([bb13900](https://github.com/yannicschuller/flowplan/commit/bb13900891d0a17c60eb28f48cecfdc5da5e2a03))
- Tests: the instance bootstrap carries the feedback target (#846); schema check of #847 on both databases ([0c2fc73](https://github.com/yannicschuller/flowplan/commit/0c2fc7360d2a5eb6f43952cca3afec72e16daf68))
- Forms: keyed fingerprints instead of a plain hash of the address (#848) ([4f13e07](https://github.com/yannicschuller/flowplan/commit/4f13e07470c2e42f2c991607f778de208771c247))
- Help docs: spam protection for anonymous forms ([53504b5](https://github.com/yannicschuller/flowplan/commit/53504b51789790dd9a277095f21d2667f2421c8b))
- Raise JS budgets for #844/#845/#846 ([2a374e9](https://github.com/yannicschuller/flowplan/commit/2a374e9752ded2e26c792fa80490a5d1f962d6b9))
- Spam protection for anonymous forms (#847) ([008b16e](https://github.com/yannicschuller/flowplan/commit/008b16efe6eb5be77811a5326456e7723e2fee4b))
- Help docs: AI title node, feedback ([ca64546](https://github.com/yannicschuller/flowplan/commit/ca64546f930aeab98e6bbd46c32b22f1de761b8f))
- Feedback in the help menu and "Feedback geht an" (#846) ([b248ad4](https://github.com/yannicschuller/flowplan/commit/b248ad4293bec1d514248822bf50ab951c1983b3))
- Gallery scene for switching a block off; specs wait for the counts (#836) ([12c8b12](https://github.com/yannicschuller/flowplan/commit/12c8b12ba6cca7e3192191d2ebf07ec938b2fcfd))
- Workflows: node "KI: Titel erzeugen" names pages and records from their content (#845) ([49f26ff](https://github.com/yannicschuller/flowplan/commit/49f26ffc8faf467391bc73e3459c189732d55911))
- Browser spec, release note and instance confirmation for blocks (#836) ([095c2e5](https://github.com/yannicschuller/flowplan/commit/095c2e54f4ba71afcce984249ad856974bad8e8a))
- Help docs: properties in calendar events ([763e2e9](https://github.com/yannicschuller/flowplan/commit/763e2e9b8217d03d3537f2b3cb4f303ed84421d9))
- Tests for building blocks, levels, assistant and workspace switches (#836) ([b3ade39](https://github.com/yannicschuller/flowplan/commit/b3ade395bda51fea9797f91a9df75904fe457ef8))
- Calendar events: chosen properties in title and description (#844) ([a483edd](https://github.com/yannicschuller/flowplan/commit/a483edd2f697c9616bdf5bc838b1a53e15658284))
- Feature assistant rules, catalogue and hidden-feature hints (#836) ([098f101](https://github.com/yannicschuller/flowplan/commit/098f10149de8ae0db3008497341ccaca1db5ecb0))
- Feature blocks: catalogue, workspace level and cards (#836) ([b21fedb](https://github.com/yannicschuller/flowplan/commit/b21fedbfe8bbb804621882265ffc4e389b11baee))
- Skill /changes: what is new since the last release and how to test it ([8b67508](https://github.com/yannicschuller/flowplan/commit/8b675085e48a75578428db81373602c0c1cfff0a))
- Account merge: file_credits.author is a photographer's name, not an account (#831) ([c256c2d](https://github.com/yannicschuller/flowplan/commit/c256c2db8374149ef1f571aa32e41f27f7ea78cd))
- Browser specs: the settings start page has two setup cards and workspace tiles now (#832) ([dfa16e8](https://github.com/yannicschuller/flowplan/commit/dfa16e81bfeb71e280d76a393c9d6a340ef1f81b))
- Visual baselines from ubuntu-latest ([457e854](https://github.com/yannicschuller/flowplan/commit/457e85405f3807ec9c48378d39e8bc389f742d4e))
- Raise JS budgets for #831/#832/#834; no link inside the settings preview link ([dd0a351](https://github.com/yannicschuller/flowplan/commit/dd0a3518f80b84d7b077eba7664b05db0b590898))
- Help docs: quick capture end times, image library, settings overview ([d3ee411](https://github.com/yannicschuller/flowplan/commit/d3ee411ef6a77f1b3af13cafceab36142d12a030))
- #832 settings overview for everyone, instance overview of its own ([296aada](https://github.com/yannicschuller/flowplan/commit/296aada98452fd7cbd0e449c4345cfa54ba228b4))
- #831 Image library for covers: Pexels photos, stored like an upload ([244cc89](https://github.com/yannicschuller/flowplan/commit/244cc896459da3784b5b301bf94c199b6a9144df))
- #834 quick capture: end times and durations ([41c3032](https://github.com/yannicschuller/flowplan/commit/41c30325590df11eb97850bda7c482afe5583275))
- #829 test: allow the few ms between start and the event's creation ([9c790fa](https://github.com/yannicschuller/flowplan/commit/9c790fa292ec262cf7e051f4aabe22a9b15c3a44))
- #829 test: create the page before the workflows ([73fe4a9](https://github.com/yannicschuller/flowplan/commit/73fe4a99d030844b0128d5db05eebb3fbfef7cfb))
- JS budgets of the settings pages after #824–#830 ([38f16cc](https://github.com/yannicschuller/flowplan/commit/38f16cc6f55d691cf221c4f6c55fae3b2540e1f9))
- Help docs ([5438c5c](https://github.com/yannicschuller/flowplan/commit/5438c5c3b101bf55d186c2da8b9dea89bf93811a))
- Journal: choose which databases and calendars count as appointments (#830) ([48d80f8](https://github.com/yannicschuller/flowplan/commit/48d80f81f57ce4f0d2b1397198119a171232d89e))
- Help docs ([4ac8c29](https://github.com/yannicschuller/flowplan/commit/4ac8c29b605ced20e1c12ecd70f8cb21e4a43ed0))
- Workflows: "Page changed" fires 10 s after a title change, wait per trigger (#829) ([44372a8](https://github.com/yannicschuller/flowplan/commit/44372a82c9c3407b00e49ae6a10d90ccebf64aec))
- Visual baselines from ubuntu-latest ([0e62fa9](https://github.com/yannicschuller/flowplan/commit/0e62fa9bebbbe4d73ed0fa92c677f1688482b6ae))
- Sidebar: page icons under the space icon, even gaps and rhythm (#827) ([988a903](https://github.com/yannicschuller/flowplan/commit/988a903474dd1d20549cafd1809b2f2b5169252f))
- Settings: wider screen on wide monitors, icon fold-all button, scrollbar off the sidebar's corner (#824, #825, #826) ([3fe90ff](https://github.com/yannicschuller/flowplan/commit/3fe90ffb3881ac4be866d72736acb98cab710eef))
- Help docs ([0ee27d6](https://github.com/yannicschuller/flowplan/commit/0ee27d68bb44160fb367e0ce61082fb59bb312a0))
- Records created through a filtered view take its filter values (#828) ([1ab2f9a](https://github.com/yannicschuller/flowplan/commit/1ab2f9a4bb13785fdef15eb72ef763a9169e14b3))
- JS budgets after #820, #821, #823 ([8db950b](https://github.com/yannicschuller/flowplan/commit/8db950bca07bc67dc051289e54bcf4e52f5f78dd))
- Help docs ([2d62d30](https://github.com/yannicschuller/flowplan/commit/2d62d30ae5379d50365a123c2b31d5a3933c06be))
- My tasks: a property box in "Eigenschaften" changes at once, not after the reload (#820) ([b6e97e8](https://github.com/yannicschuller/flowplan/commit/b6e97e8f3550d398d651db4f15076b26042a7ee5))
- Timeline: "One-day records as bars" whose end drags them out to a period (#823) ([ed9666e](https://github.com/yannicschuller/flowplan/commit/ed9666eecc753b1e62eb245c687db15858d4e1ae))
- My tasks: records show their board's properties, chosen per database (#820) ([30fae5d](https://github.com/yannicschuller/flowplan/commit/30fae5d6bdf90ab0677c4d04d69dbfe86b226077))
- Quick capture: any property – ">Title" links records, "+ Property" API (#821) ([10fc45c](https://github.com/yannicschuller/flowplan/commit/10fc45c8b1c3ce80a9b8566623f424e55f16d3ac))
- My tasks board: end the drag on drop, so a moved card is not left faded (#822) ([e128c2d](https://github.com/yannicschuller/flowplan/commit/e128c2d46f2a64412d7794696e4eaf0c91a763ad))
- Specs: a second move in place so Chromium fires dragover; exact view buttons on the sub-space overview ([bccf4cc](https://github.com/yannicschuller/flowplan/commit/bccf4ccf61d3827f19983868a1bdfe078becc9de))
- Sidebar: one "Unterbereich hinzufügen" row per space, aligned like the pages; no box behind a fold arrow ([3151990](https://github.com/yannicschuller/flowplan/commit/3151990867e24c4be72067adfbb7629ecd081c1a))
- Visual baselines from ubuntu-latest ([322ec19](https://github.com/yannicschuller/flowplan/commit/322ec19ba0bb4e8d4d59ea6f71e59538bd268af4))
- Specs after #818/#819; the add-sub-space row is 44 px on touch screens ([23fb69b](https://github.com/yannicschuller/flowplan/commit/23fb69b62b1a7d8d123294eaedeceb35279f8143))
- Help docs ([82d55f6](https://github.com/yannicschuller/flowplan/commit/82d55f6d01dd5d56469bea5303bc512552641814))
- Sub-spaces: the add row is a tree item; JS budgets after #818/#819 ([9de480d](https://github.com/yannicschuller/flowplan/commit/9de480dfb7557f65ff31b1f13d57df4d394fa45c))
- Help docs ([b2ebefc](https://github.com/yannicschuller/flowplan/commit/b2ebefc44b91c0e06028eaaf4656c458121b5729))
- share-request spec: wait for the decline notice, more time for three browsers ([b363d4e](https://github.com/yannicschuller/flowplan/commit/b363d4e348334027b1911840578f149a15679db4))
- Sub-spaces: folders inside a space with own access and an overview (#818) ([d10e6bc](https://github.com/yannicschuller/flowplan/commit/d10e6bc215946f9da2dc7152b2f05a22f4e6679b))
- Public pages: who may publish, link question, operator note, own address (#819) ([f68ef81](https://github.com/yannicschuller/flowplan/commit/f68ef815610e4de57b9df7fece49b10fe54ab760))
- Gallery coverage: list the custom-study and tape-card dialogs (#814) ([8cf0014](https://github.com/yannicschuller/flowplan/commit/8cf00146707f2fd5aabf10afd6a4cba72a43c467))
- Browser specs on 8 runners instead of 4 ([af473b9](https://github.com/yannicschuller/flowplan/commit/af473b9212143de99f3cff049876b11bc303fffb))
- Fix three red browser specs after the feature wave ([045dc85](https://github.com/yannicschuller/flowplan/commit/045dc859feef4352215ffca006abae838042b6db))
- Help docs ([612cefd](https://github.com/yannicschuller/flowplan/commit/612cefd67c7a597144df092d063b9389dfb074ba))
- Transcription quotas, a queue, Mistral and splitting for cloud APIs (#817) ([25d830f](https://github.com/yannicschuller/flowplan/commit/25d830f29df2deb61e584f6a0d17c42fa2f964ce))
- Settings → Meetings: languages as a grid of selectable cards ([19ad650](https://github.com/yannicschuller/flowplan/commit/19ad6505e36af202ae0cf1c3d36c97b3b005fb5b))
- SDKs and help docs after #815 ([e007e5e](https://github.com/yannicschuller/flowplan/commit/e007e5ed15ccccc3a811d0c1e845cfd1a4f10eaa))
- Help docs ([6dd5573](https://github.com/yannicschuller/flowplan/commit/6dd5573071d83ca260dad3a2423ca49971627a66))
- Notebooks and study polish: paper sizes and colours, pen types, scratch-out, read aloud, load balancing (#815) ([068a311](https://github.com/yannicschuller/flowplan/commit/068a3118a225e31f6100e100685f0b80270bf9ef))
- Keep block ids on query, metric and page-list blocks ([7a5c36a](https://github.com/yannicschuller/flowplan/commit/7a5c36a309cab9501d133016b01d46d77c196f48))
- Flashcards: custom study, search by learning state, notebook tape (#814) ([8704a03](https://github.com/yannicschuller/flowplan/commit/8704a03fad6ac2c9f4a6c9315d35c8143955a614))
- Handwritten flashcards and a scratchpad in focus mode (#812) ([98ab3cc](https://github.com/yannicschuller/flowplan/commit/98ab3cc5c73826ca72bdf238df9d58c232385bd2))
- Live embeds of pages and sections (#809) ([030d386](https://github.com/yannicschuller/flowplan/commit/030d386dee8a855c7d104b4b8ee9185501799f0f))
- Raise the document page's JS budget for the knowledge-base blocks (#807); help docs ([cf06caa](https://github.com/yannicschuller/flowplan/commit/cf06caa729f4fd6396248813caad3248dbd2b158))
- Confluence import keeps knowledge-base macros; new blocks: table of contents, sub-pages, recently updated, status badge (#807) ([a97788f](https://github.com/yannicschuller/flowplan/commit/a97788f3bbf19e412ec0dd4521a7100716aabd7b))
- Help docs: regenerate for #813 ([6399f22](https://github.com/yannicschuller/flowplan/commit/6399f22d9a0e490e8721352ec914eda7bfb635ff))
- PDF links (#813): type the new tests for the build's type check ([768dc66](https://github.com/yannicschuller/flowplan/commit/768dc66a58a79a1c286306aec8250282275389ce))
- Help docs: regenerate for #808 ([9f79860](https://github.com/yannicschuller/flowplan/commit/9f798601b4adec2c8a826fe9e31ee58a8ca1deeb))
- Pages: a package zipped by Safari (Name.pages.zip) is a Pages document (#799) ([04cd84d](https://github.com/yannicschuller/flowplan/commit/04cd84dd12ea498f215a79dd498db21d36c1e9b2))
- Query block: live results of a collection, a filter or tasks in documents (#808) ([c9cf61c](https://github.com/yannicschuller/flowplan/commit/c9cf61c69f08259a2edc7de3e665d6807f0c402e))
- PDF links (#813): keep the PDF's order in the contents, browser spec, release note ([e067b28](https://github.com/yannicschuller/flowplan/commit/e067b28410f94560cfcbf496b91ec7519648059f))
- Clickable links and the outline of imported PDFs (#813) ([f3fdc39](https://github.com/yannicschuller/flowplan/commit/f3fdc39e940dd307848eab963e8aba5c783f26b6))
- Help docs: regenerate for #810 ([12c9a0f](https://github.com/yannicschuller/flowplan/commit/12c9a0f25ab71a7fdc65c9c248720ea4ce28f834))
- Recurring tasks in documents and page reminders (#810) ([880c0ab](https://github.com/yannicschuller/flowplan/commit/880c0ab1833672317c16155539d411d158af9823))
- Help docs: regenerate for #816 ([abc9542](https://github.com/yannicschuller/flowplan/commit/abc9542e7c94e5a8a1566c2c3203dc668d4d7319))
- i18n reference: keep the German source texts the merge of #816 had changed ([5fff75b](https://github.com/yannicschuller/flowplan/commit/5fff75b4bca4411546e16c9f78ac41722a728648))
- Rename and delete groups; "Who has access" in the space dialog (#816) ([d3e4961](https://github.com/yannicschuller/flowplan/commit/d3e496171700b996cdb9e0f5b86037b6250a84c7))
- css-tokens: register the custom properties #804 sets from script ([9890914](https://github.com/yannicschuller/flowplan/commit/98909143f8dbaac8814858d3019b74597b27c7ce))
- Help docs: regenerate after the cover row edit ([863dc9e](https://github.com/yannicschuller/flowplan/commit/863dc9e8f1d9f141e6088b40faaa787bb8a4d124))
- Help docs: regenerate for #804 ([4e0b79d](https://github.com/yannicschuller/flowplan/commit/4e0b79da0d63f5a6ca5b971629a4d9fc8417d7b4))
- Quality: JS budgets for the 0.12.6 features ([f82a79c](https://github.com/yannicschuller/flowplan/commit/f82a79c27234ecd85077a3bd0ac2883b98331682))
- Account merge: archived_by and verified_by (#806); import snapshot after list indents ([b02154b](https://github.com/yannicschuller/flowplan/commit/b02154ba3158bf03d6f9eb841b500fdd38bfba65))
- Image bar: crop and rotate move into "…" on narrow images (#804) ([fcac268](https://github.com/yannicschuller/flowplan/commit/fcac268f7d18cf75be2ed6fa113d92005dbd1612))
- Help docs: regenerate for #811 ([0d490da](https://github.com/yannicschuller/flowplan/commit/0d490da16e07af2b6c12102237a152b4cdc9c0f3))
- Help docs: regenerate for #806 and #805 ([3843334](https://github.com/yannicschuller/flowplan/commit/38433343a11a4c52d724d46c38f8e0df45d85916))
- Flashcards: card actions and deck options in the UI (#811) ([30bfacc](https://github.com/yannicschuller/flowplan/commit/30bfaccf047f08eb59b3b29af0a94417c6eb521d))
- Help docs: regenerate for indenting lists ([190d516](https://github.com/yannicschuller/flowplan/commit/190d5169fe199c6f78f980195b2731738d63d738))
- AI: suggest neutral, search-friendly page titles (#805) ([24f885c](https://github.com/yannicschuller/flowplan/commit/24f885cac946cf70527ff7cffd3873c247a5b2a3))
- Knowledge base: archive pages, content upkeep and verified pages (#806) ([3ec80d8](https://github.com/yannicschuller/flowplan/commit/3ec80d8b3f0fa16632b17e010c68dbeb9135bf82))
- Editor: Tab / Indent on the first list or task item indents the whole list ([8f89c84](https://github.com/yannicschuller/flowplan/commit/8f89c84f854fe8902278ce517b1736f1bf984b47))
- Crop, rotate and flip pictures and covers (#804) ([aef2a75](https://github.com/yannicschuller/flowplan/commit/aef2a7565ef989337edca7c7660a44ef9659a97a))
- Browser specs: two mobile flakes made robust ([63b5265](https://github.com/yannicschuller/flowplan/commit/63b5265c7f488378a343cd56d57b4bd992e6b106))
- Help docs: regenerate for the desktop capture task choice ([7159a66](https://github.com/yannicschuller/flowplan/commit/7159a668588a376bc23c8f7018f90a65c340e693))
- Tests: quick capture into today's journal as a task ([f838f55](https://github.com/yannicschuller/flowplan/commit/f838f5523ba74e1844eb1a8f915b6362c97917c7))

</details>

## v0.12.5 – 2026-12-02

### New

- Apple Pages documents (.pages) now work like Word: the preview in a document, the Microsoft Word import and search. Paragraphs, headings, lists and pictures come along – not the layout and no tables ([#799](https://github.com/yannicschuller/flowplan/issues/799)).
- Request access for someone: people who may only read a page ask under Share → People for someone else to be able to view it – with an optional message. Those who may share the page approve or decline right in the inbox or the Share dialog; approving adds the person with “View” as usual ([#528](https://github.com/yannicschuller/flowplan/issues/528)).
- My tasks: “Add a task …” can now write straight into today's day of a journal – choose it in the field's target chip (“Journal · today”). A missing day is made as opening the journal makes it. If the journal is locked or read-only, the task goes to your page “Tasks” ([#803](https://github.com/yannicschuller/flowplan/issues/803)).

### Improved

- Indent and Outdent now always sit next to “List” in the formatting toolbar and do what Tab and Shift+Tab do there: nest in lists, indent the paragraph elsewhere. Where nothing would move they are greyed out – the toolbar no longer jumps ([#785](https://github.com/yannicschuller/flowplan/issues/785)).
- Writing together now takes about half as many requests: when you type while others are in the document, your cursor goes along with the save instead of in a request of its own next to it – for guests on edit links too. The others see it as quickly as before ([#418](https://github.com/yannicschuller/flowplan/issues/418)).

### Bug fixes

- Empty journal days now go away even when nobody opens the journal: once a day the server moves the empty days of the last week to the trash – by the same rules as when opening it. Today and yesterday stay, and so do days someone restored ([#547](https://github.com/yannicschuller/flowplan/issues/547)).
- Formatting toolbar: the text style button's caret sits centred on the right again like the list's and alignment's, and the colour button shows a caret as the menu it is ([#798](https://github.com/yannicschuller/flowplan/issues/798)).
- iPhone and iPad: tapping a page or a favourite in the sidebar now only dims that row briefly – it and the other rows no longer slip down a little ([#801](https://github.com/yannicschuller/flowplan/issues/801)).
- Desktop app quick capture: what you capture into your “Tasks” page becomes a real task with a checkbox again and shows up under My tasks – even without “As a task for today”.
- Timeline: people beside a bar's title show by name instead of as an id; created by, dates, numbers and checkboxes read as on cards. A person title reads as a name in the timeline, calendar, board and gallery too.
- Timeline: dragging a bar's start or end down to a single day now sticks – by mouse, finger and keyboard. Until now the drag broke off there and you had to change the end date in the menu. Dragging past the other edge stops the bar at one day.

<details>
<summary>All commits</summary>

- Release notes 0.12.5: the #803 line within 300 characters in German too ([fad7bdf](https://github.com/yannicschuller/flowplan/commit/fad7bdfe8fc75cf878b0eab6dbc2fb2c13d68c63))
- Release notes 0.12.5: shorten the #803 line to the 300-character limit ([b5b4180](https://github.com/yannicschuller/flowplan/commit/b5b41806fa28458e09a1967aab4186f9b1ce63d0))
- Help docs: regenerate for #803 ([213502e](https://github.com/yannicschuller/flowplan/commit/213502e9291e24f72974189de15d1db5cf817b1c))
- My tasks: add a task straight into today's journal day (#803) ([1f40615](https://github.com/yannicschuller/flowplan/commit/1f40615e6f8eab16932d4e7dff0ed909acbb7164))
- Timeline: an edge dragged onto the other one leaves a one-day bar ([f35678a](https://github.com/yannicschuller/flowplan/commit/f35678af03337738810b21057c0a78fa43c06b41))
- Quick capture into the own task page is a task again; timeline labels show people by name ([3498e29](https://github.com/yannicschuller/flowplan/commit/3498e295e2da616606e42a096a29d60eff865586))
- Help docs: regenerate for #802 ([9334da6](https://github.com/yannicschuller/flowplan/commit/9334da6cb0096ce52fc721712644dac07beefb4f))
- Meeting notes: a clear notice when Linux has no sound server for system audio (#802) ([0926c7f](https://github.com/yannicschuller/flowplan/commit/0926c7fcd887459c90eb0f2398eb31b8faaa8cc4))
- Sidebar: a tapped row only dims, no row shifts under a tap (#801) ([6216354](https://github.com/yannicschuller/flowplan/commit/62163547c2ecafd91b8b96a088590b2f33446ecc))
- Help docs: regenerate for #528 ([4859300](https://github.com/yannicschuller/flowplan/commit/48593005320a13e7e01eb41128590e138029ad62))
- Request access for someone from the Share dialog (#528) ([4a8328f](https://github.com/yannicschuller/flowplan/commit/4a8328f0871edea49effc0f935e6dc990f96f81c))
- Editor: carry the cursor inside document.sync while typing with others (#418) ([3d6362a](https://github.com/yannicschuller/flowplan/commit/3d6362a0a8788bc58f16091baa9fdca1e4582de6))
- Tests: check the hidden salary as a value, not as digits anywhere in the prompt ([352a372](https://github.com/yannicschuller/flowplan/commit/352a37278a0995d3b6466a620de35f24301695e8))
- Build(deps): Bump ws from 8.22.0 to 8.23.1 ([901a157](https://github.com/yannicschuller/flowplan/commit/901a157c3589b0a89f0be453d587750860240c1b))
- UI gallery: a 40-minute limit on the Gallery step ([cb0a4f5](https://github.com/yannicschuller/flowplan/commit/cb0a4f5dae46953b1ab2c39626faed19bf80b71a))
- UI gallery: bound every step of a scene and restart a crashed browser ([ab61cab](https://github.com/yannicschuller/flowplan/commit/ab61cabe30dd4db1a65aad8b75b1f73526549679))
- Help docs: regenerate for #799 ([3a8eef2](https://github.com/yannicschuller/flowplan/commit/3a8eef21e340e2933e99e2b7bd056ebf7be76198))
- Office preview and Word import: Apple Pages documents (#799) ([4efd445](https://github.com/yannicschuller/flowplan/commit/4efd445f697c37a36d014410bc77cddcd3f6cb23))
- Help docs: regenerate for #547 ([3e46940](https://github.com/yannicschuller/flowplan/commit/3e469409db28b1cc2416262acf41299341ff386e))
- Journal: tidy empty days once a day, also when nobody opens the journal (#547) ([b788e02](https://github.com/yannicschuller/flowplan/commit/b788e02ba5590bf36b3a70c1a42a89897185a660))
- Help docs: regenerate for #785 ([da86acd](https://github.com/yannicschuller/flowplan/commit/da86acdb7fa38e57794c0200b7ae28008b11e942))
- Toolbar: indent and outdent always next to List, as Tab / Shift+Tab (#785) ([67c020c](https://github.com/yannicschuller/flowplan/commit/67c020c88ab1b3580ef9b7448770ec305b2bd893))
- Toolbar: the text style's caret centred on the right, a caret on the colour menu (#798) ([01dabe8](https://github.com/yannicschuller/flowplan/commit/01dabe81e066b36c1e5f6fd2b2fd4da2987c357b))
- Bump golang from 1.26.11-trixie to 1.27.3-trixie ([35b806b](https://github.com/yannicschuller/flowplan/commit/35b806bdac880d49f196543d7f5f692b30d573a1))

</details>

## v0.12.4 – 2026-12-01

### New

- Meetings are now also summarised in Spanish, Italian, Dutch, Czech, Turkish and Japanese. In Settings → Meetings you choose your workspace's languages: with one, summaries are always in that language; with several, only those are detected ([#778](https://github.com/yannicschuller/flowplan/issues/778)).
- Excel sheets become databases: in the spreadsheet preview, As database makes a new database next to the page from the shown sheet, and a database's import now takes .xlsx files too, letting you pick the sheet when there are several. The file itself stays unchanged ([#779](https://github.com/yannicschuller/flowplan/issues/779)).
- Lists in the formatting toolbar: one List button offers bulleted, numbered and task lists and shows which list you are in. Inside a list, Indent and Outdent appear next to it – on phones without a Tab key ([#785](https://github.com/yannicschuller/flowplan/issues/785)).
- Excel and CSV files in a document become tables: in the file card's block menu, Convert to table turns a sheet into an embedded table, kept as a sub-page of the document. The file stays above it or is replaced – it is never deleted ([#790](https://github.com/yannicschuller/flowplan/issues/790)).
- The 3D viewer has a view cube: click a face, edge or corner to turn the model there, back, left and bottom included; from the keyboard via View or 1–6. Dimensions draws width, depth and height as dimension lines with their values on the model ([#791](https://github.com/yannicschuller/flowplan/issues/791)).
- Admins see in Settings when a new Flowplan version is out: with release notes, a command to copy and a badge for security updates. Later hides that version. The server asks GitHub once a day without any details of the instance; it can be switched off.
- Report content: visitors without an account can report content under published and shared pages and public forms. Admins decide under Settings → Instance → Reports – end the publication, suspend the account or dismiss; everyone involved gets a statement automatically.
- Comments can be switched off: administrators turn them off for the whole instance, and anyone can hide them for themselves under Settings → Features. Then the comment bar, the buttons and record comments are gone. Existing comments stay stored and come back when switched on again ([#794](https://github.com/yannicschuller/flowplan/issues/794)).
- Dormant accounts: after a long time without signing in, just sign in and confirm the link we e-mail you – the account is active again. The e-mails before a deletion have a Keep account link; accounts locked by admins stay locked.
- Your own colours: under Appearance & language, choose your own accent colour and background – they replace every workspace's look just for you, readable in light and dark ([#796](https://github.com/yannicschuller/flowplan/issues/796)).
- Right-click or long-press a table column's header to edit the property, sort, hide the column or fit its width to the content (also by double-clicking its edge). Spreadsheet files in documents and files in Media get a menu too, with Convert to table and As database ([#796](https://github.com/yannicschuller/flowplan/issues/796)).

### Improved

- Dragging on phones is smoother: rows, cards, blocks in a document and home page widgets follow the finger without stutter, also in long tables. At the edge the home page keeps scrolling while the finger rests there. In the app the phone ticks at each new target and on the drop ([#777](https://github.com/yannicschuller/flowplan/issues/777)).
- Dragging pages in the sidebar feels smoother: only the rows under the finger are redrawn, the before, into and after hint glides softly from row to row, and in the app the phone ticks on each new target and confirms the drop ([#777](https://github.com/yannicschuller/flowplan/issues/777)).
- On iPhone and iPad every tap now answers at once: buttons give a little under the finger, and rows such as sidebar pages, menu items and records dim briefly – without moving sideways. In the app, ticking off a task gives a light tap ([#777](https://github.com/yannicschuller/flowplan/issues/777)).
- Smoother on phones: sheets follow the finger without stutter when dragged down, the bottom bar slides away while typing instead of vanishing, a new page fades in where view transitions are missing, and in Safari content no longer jumps with the toolbar. Swipe-to-close ticks in the app ([#777](https://github.com/yannicschuller/flowplan/issues/777)).
- Importing a CSV or Excel file into a database now lets you choose the property for each column – columns without one become new properties. In New page, Database with Upload file… turns a CSV or Excel file straight into a database ([#779](https://github.com/yannicschuller/flowplan/issues/779)).
- Icons now live in one place: pages and database records share the tabs Emoji, Icons and Image in their icon dialog, so records get the icon library in ten colours too. The icons below the emojis are gone; ones you already chose stay as they are ([#788](https://github.com/yannicschuller/flowplan/issues/788)).
- Apple Numbers files (.numbers) now work wherever Excel does: the preview in a document, As database, Convert to table, the import into a database and Upload file… in New page with Database. Search finds their content too ([#790](https://github.com/yannicschuller/flowplan/issues/790)).

### Bug fixes

- The emoji picker now only shows emojis your device can display: on iPhones with iOS 18 the newest emojis appeared as empty boxes. The same goes for the suggestions after a colon. Icons you already chose stay as they are ([#786](https://github.com/yannicschuller/flowplan/issues/786)).
- A page's icon can now be removed: the Page icon dialog has Remove icon for it, as records in a database already do. The page then shows its usual icon again, for documents, databases, whiteboards and notebooks ([#787](https://github.com/yannicschuller/flowplan/issues/787)).
- On phones the formatting toolbar scrolls again when your finger starts on Colour, Alignment or Text style: their menu now opens on a tap, not as soon as you touch the button ([#784](https://github.com/yannicschuller/flowplan/issues/784)).
- On iPhones the sidebar and back buttons at the top left sometimes stopped reacting: the closed sidebar still took the taps while out of sight. Closed, it now lets them through.
- Typing a new heading on iPhone, iPad and other touch screens no longer makes the page jump away with every letter: the heading stays in view above the keyboard while you type, as normal text already did ([#789](https://github.com/yannicschuller/flowplan/issues/789)).
- LDAP sign-in: filters with nested Active Directory groups (memberOf:1.2.840.113556.1.4.1941:=…) now work. An invalid filter or a rejected search account no longer shows as unreachable or a wrong password; Test connection names the cause. The test e-mail explains SMTP login errors ([#793](https://github.com/yannicschuller/flowplan/issues/793)).

<details>
<summary>All commits</summary>

- Help docs: regenerate for #796 ([6c8424d](https://github.com/yannicschuller/flowplan/commit/6c8424db25f4046bf06a17c42a3426d28d81a4bf))
- Column header menu in tables, right-click menus on file cards and media (#796) ([02f5ef7](https://github.com/yannicschuller/flowplan/commit/02f5ef7a5c3c26c2288cb802c19afd114a555247))
- Help docs: regenerate for the personal look (#796) ([bfcf5fd](https://github.com/yannicschuller/flowplan/commit/bfcf5fdc99e5f32c06c648f313a6d59d24098158))
- Personal look: own accent colour and background in every workspace (#796) ([3e84e7a](https://github.com/yannicschuller/flowplan/commit/3e84e7a654726fe7fca5341ea8639b63c4597343))
- Browser specs: fix the five failures of the full run on 7c16354d ([7da9dda](https://github.com/yannicschuller/flowplan/commit/7da9ddae7a3f93046b407d689bd44ee56863058b))
- Help docs: regenerate for dormant accounts ([7c16354](https://github.com/yannicschuller/flowplan/commit/7c16354dba7adbbdc120fd0f6cd301f1662704cd))
- Dormant accounts: tell them apart from locked ones, reactivate by sign-in and e-mail link ([255cf0c](https://github.com/yannicschuller/flowplan/commit/255cf0cf5b037de854f8ad745b03dfe4e806acb7))
- Quality: raise the database and workflow JS budgets by 3 KB ([c709d73](https://github.com/yannicschuller/flowplan/commit/c709d73d4f29c64179ce5ed88843a4644e0bf893))
- Help docs: regenerate for #794 ([bc327b9](https://github.com/yannicschuller/flowplan/commit/bc327b966ebe6100b25ac88ccffdc2a5c4fd4006))
- Comments as a feature module: switch them off for the instance or hide them (#794) ([607fe67](https://github.com/yannicschuller/flowplan/commit/607fe675d7c751a17ff1426695cbee59daa349d7))
- Help docs: regenerate for report content and the hosted page ([6a90a71](https://github.com/yannicschuller/flowplan/commit/6a90a71f5a5d669737380fa1102366b4c6f726ad))
- Tests: keep the AI quota and time report tests independent of the current month ([13a6ecc](https://github.com/yannicschuller/flowplan/commit/13a6eccf3e571931ecb9249c120941e9af3eee6a))
- Report content on public pages: notice and action (DSA Art. 16/17) ([3dc9a21](https://github.com/yannicschuller/flowplan/commit/3dc9a218b09a483c1766ec4e51f464c1c3440eba))
- Help docs: regenerate for #793 ([4e0dc9d](https://github.com/yannicschuller/flowplan/commit/4e0dc9d006bdabf33ce8d771c40f0aa4bc229c13))
- Help docs: regenerate for the docs gaps from the assistant's questions ([9cb1452](https://github.com/yannicschuller/flowplan/commit/9cb14520f3f7d44f3f1b9d97379d8dbbcf0cd54a))
- LDAP: nested AD groups in the sign-in filter, clear configuration errors (#793) ([977fc3a](https://github.com/yannicschuller/flowplan/commit/977fc3a9815ae85d19f291b13191f8a385ad3a69))
- README: the update check is turned off with FLOWPLAN_UPDATE_CHECK=off ([f9ead2f](https://github.com/yannicschuller/flowplan/commit/f9ead2f4f734675d283b6de016be80c1c26a062c))
- Help docs: regenerate for the update notice ([1a08066](https://github.com/yannicschuller/flowplan/commit/1a08066f9f591cd459a0949289ebcf7c7375915d))
- Locales: the search keywords of "Check for new versions" in every language ([51c7002](https://github.com/yannicschuller/flowplan/commit/51c700251e777685537470373b0a60aa708b8ff1))
- Administration: hint on a new Flowplan release (stage 1) ([c82004c](https://github.com/yannicschuller/flowplan/commit/c82004c1bb7174deff616fd3f0077eb5795f7efa))
- Help docs: regenerate after the 0.12.4 docs audit and the updates page ([85474d7](https://github.com/yannicschuller/flowplan/commit/85474d791e7ceec7a7a88c9cdce48327f7e7f998))
- Ticking off a task: the drawn line is grey from the start ([0fed593](https://github.com/yannicschuller/flowplan/commit/0fed59384f54bb93c57cc5b6b632302d51042888))
- Selection menu: "Lernkarten" on one line ([5693a66](https://github.com/yannicschuller/flowplan/commit/5693a6600ea8e8921fb8d94c443012809735a203))
- Help docs: regenerate for Apple Numbers (#790) ([8baf63f](https://github.com/yannicschuller/flowplan/commit/8baf63f4d39a1584311d2f1300f2201698bad747))
- Spreadsheets: Apple Numbers files wherever .xlsx works (#790) ([28482c4](https://github.com/yannicschuller/flowplan/commit/28482c4ee979060eff761c7e99de1e02707fdf10))
- Help docs: regenerate for #791 ([cdb6ff1](https://github.com/yannicschuller/flowplan/commit/cdb6ff12dc0fc3aa25f3a41e6ba4081ded3a55c4))
- Phones: the closed drawer lets taps through instead of being hidden ([c60b947](https://github.com/yannicschuller/flowplan/commit/c60b94739e18db096580c1f87d605b896cb2a419))
- 3D viewer: view cube and dimension lines (#791) ([3537006](https://github.com/yannicschuller/flowplan/commit/35370064692f9c6450c4d72003c8eed262d55f9f))
- Help docs: regenerate for #790 ([ee7e107](https://github.com/yannicschuller/flowplan/commit/ee7e107551249dd29882c753ec11a19b85eaad36))
- Phones: the closed sidebar drawer takes no taps ([68aa026](https://github.com/yannicschuller/flowplan/commit/68aa02608845077535081b4ae0877008db8d99dc))
- Editor: typing a new heading on a phone no longer scrolls the page away (#789) ([1576924](https://github.com/yannicschuller/flowplan/commit/15769249ed35e6c7a200154cad2717ceb36a39b2))
- Spreadsheet cards: "Convert to table" – an embedded table from a .csv or .xlsx (#790) ([3f064e6](https://github.com/yannicschuller/flowplan/commit/3f064e620b699ca93b892ca8fbbfa54df48e2a29))
- Revert the #debug-taps diagnostic ([8351932](https://github.com/yannicschuller/flowplan/commit/8351932d0d04d0ebf14af367aa210c7b10293d3b))
- Diagnostics: #debug-taps shows what a tap really hits ([077b2f7](https://github.com/yannicschuller/flowplan/commit/077b2f79ae30f4f590c65e8719353b958b2479ae))
- Help docs: regenerate for #788 ([324bb5d](https://github.com/yannicschuller/flowplan/commit/324bb5d90679e01e8ccf0f510d16a2b5d1d4cdd1))
- Icons: one way to choose a symbol – Emoji · Symbole · Bild for pages and records (#788) ([b1b9e39](https://github.com/yannicschuller/flowplan/commit/b1b9e39065ff4264d458f299a4275db582eb62f9))
- Help docs: regenerate for #784 and #785 ([97985dd](https://github.com/yannicschuller/flowplan/commit/97985dd8896a59ec7fc4b83495c32d6f5720654d))
- Toolbar: menus open on a tap, not a swipe (#784); a list menu with indent and outdent (#785) ([05d660a](https://github.com/yannicschuller/flowplan/commit/05d660a3db3e6bd4c19de734e4bd9e4e9d69bf9f))
- Help docs: regenerate for #787 ([2a04298](https://github.com/yannicschuller/flowplan/commit/2a042985b0d9a9be9dfcb5bb73fa72f20b69c870))
- Emoji picker: only emojis the device can draw; page icon dialog: "Symbol entfernen" (#786, #787) ([4ea48c8](https://github.com/yannicschuller/flowplan/commit/4ea48c8fda558b88ddbddc36aa4e18ff1816fa61))
- Locales: the duplicate property message in every language (#779) ([d408755](https://github.com/yannicschuller/flowplan/commit/d4087552cb8723476a77cd3bd352dfcff7aa6d52))
- Spreadsheet import: an English version of the duplicate property message, formal French in the mapping texts (#779) ([08266f7](https://github.com/yannicschuller/flowplan/commit/08266f789fd0d6c3ec7f08291d2bbf9b7a3371bf))
- Help docs: regenerate for the #779 follow-up ([5c4479a](https://github.com/yannicschuller/flowplan/commit/5c4479aa77960ca8be8b977e3deabc0fd0eb3c5f))
- Spreadsheets as databases: from New page, and a column mapping for the import (#779) ([1314075](https://github.com/yannicschuller/flowplan/commit/131407536e446e2c65d4b5a731fe631dcebfdaec))
- Help docs: regenerate for #780 and #781 ([71b595d](https://github.com/yannicschuller/flowplan/commit/71b595d33a9fe54e34b65fd80f8e4792cd16c62e))
- Tests: retry a test schema's drop when Postgres picks it as a deadlock victim ([93b1e5d](https://github.com/yannicschuller/flowplan/commit/93b1e5dab06541a2afc0051791d09aeb49c1b098))
- Add the Flowplan docs MCP server for Claude Code ([2d72ed1](https://github.com/yannicschuller/flowplan/commit/2d72ed1e274a174669e2c304515c377b867054f5))
- Columns spec: wait for the PDF previews to be drawn before dragging ([104cdde](https://github.com/yannicschuller/flowplan/commit/104cddef4e8b8abf50a452189a0740ec982b611d))
- Gallery scene for the Excel sheet picker; robust recurrence and drawn-size specs ([02b21b7](https://github.com/yannicschuller/flowplan/commit/02b21b7ee1c35a6f13498a06543f3664d95c375c))
- Browser specs: wait for the offline refresh to settle a released space ([7cf8d03](https://github.com/yannicschuller/flowplan/commit/7cf8d03a532bcd46a012c6d09accc0604559fd11))
- Help docs: regenerate for #779 ([e962fce](https://github.com/yannicschuller/flowplan/commit/e962fce829e0da49741f6042ee099872241eefba))
- Spreadsheets as databases: Excel import and "As database" in the viewer (#779) ([c1eb66a](https://github.com/yannicschuller/flowplan/commit/c1eb66a55023893ec49553edc6771cb2266b2cc2))
- Browser specs: robust recurrence and minimap checks ([2787d70](https://github.com/yannicschuller/flowplan/commit/2787d7047f4dc4baba0d1a82404cfea8da424253))
- Quality budgets: document page +4 KB for the meeting languages (#778) ([3ea55ab](https://github.com/yannicschuller/flowplan/commit/3ea55abe68f079af7f05b03177b12b23d7549b75))
- Help docs: regenerate for #778 ([1f063e4](https://github.com/yannicschuller/flowplan/commit/1f063e45d06928046cd5f0f3795cc76bf6e19d3a))
- Meetings: leave WHISPER_LANGUAGE unset in .env.example so a workspace's meeting language applies (#778) ([06d477e](https://github.com/yannicschuller/flowplan/commit/06d477e7b93aae16d4ac1ef4d37f73a01cee58bc))
- Meeting summaries in es, it, nl, cs, tr, ja and per-workspace meeting languages (#778) ([51d3054](https://github.com/yannicschuller/flowplan/commit/51d30540805b3565c946c1795a1b4fbee0beb8d0))
- A quick tap's press flash only dims, so the tapped box stays put (#777) ([cd0121a](https://github.com/yannicschuller/flowplan/commit/cd0121ad8ce40ba304c284f93f3a536604236f73))
- Test: the phone shell height may come from Safari's visual viewport (#777) ([69c4071](https://github.com/yannicschuller/flowplan/commit/69c4071489807113268d98671b641080443be749))
- Touch press feedback, cheaper sheet drag and smoother mobile shell (#777, part C) ([b63b715](https://github.com/yannicschuller/flowplan/commit/b63b715fec07fced7f4fe33120fed34ae94fbab2))
- Sidebar tree drag: memoized rows, gliding drop hints, haptics (#777) ([888369a](https://github.com/yannicschuller/flowplan/commit/888369a244327f9939916354b0e74cc69e4c9f2b))
- Drags do their per-move work once per frame (#777, part A) ([9647f3f](https://github.com/yannicschuller/flowplan/commit/9647f3f72cb01749b15d1ea2637b46910276f005))

</details>

## v0.12.3 – 2026-11-29

### New

- “Wrap cells” under a table’s “Configure view” shows the whole content of every cell: text and chips wrap, and each row grows to its longest cell (at most ten lines). It is set per view and applies to everyone, also in linked databases and published tables ([#638](https://github.com/yannicschuller/flowplan/issues/638)).
- Columns: /columns puts two or three columns with any blocks side by side – two PDFs, say. Drag the gap between them to change their width. Dropping a block at another block’s edge and “Side by side” in the block menu make columns too. On a phone they are stacked.
- Calculus for functions such as f(x) = (x + 3)·eˣ: the text menu works out f′ and f″, extreme and inflection points, monotonicity, antiderivative, integrals, tangents, intersections, limits and asymptotes, exactly where possible. The graph can show f′, f″, the points and a hatched area.
- Back and forward on phones: a long press on ← at the top left (right click, context menu key) shows “Recently visited” with pages, records and settings. In the app, with “Swipe from the left edge: Back”, a swipe from the right edge goes forward (Android: app 1.1.11) ([#647](https://github.com/yannicschuller/flowplan/issues/647)).
- Placeholders in page templates: {{Customer}}, {{Title}}, {{Today}} or {{Space}} in a saved template are filled in once when a page is created from it – from its title and properties, as in record templates ([#653](https://github.com/yannicschuller/flowplan/issues/653)).
- Linked database in a record’s content: the filter “Relation = This record” shows only the records related to it, such as a project’s tasks. “New” relates the new record right away. In a record template, every new record made from it shows its own ([#649](https://github.com/yannicschuller/flowplan/issues/649)).
- Sections in records: with many properties, add named sections under “Adjust layout”, then drag properties in or pick “Move to section”. Everyone folds sections for themselves; deleting one moves its properties back to the top. Forms and views stay as they are ([#646](https://github.com/yannicschuller/flowplan/issues/646)).
- The Obsidian import brings canvas files (.canvas) along as whiteboards in their folder: texts become sticky notes, notes of the vault cards, plus images, links, groups as frames and connections with label and colour. [[Map.canvas]] leads to the whiteboard ([#667](https://github.com/yannicschuller/flowplan/issues/667)).
- Links to issues, pull and merge requests on GitHub, GitLab and Codeberg show their status in documents: a small icon at the link and, on hover, a card with title, number, author, the start of the text and labels. Private repositories through an issue sync connection ([#654](https://github.com/yannicschuller/flowplan/issues/654)).
- Obsidian import: daily notes whose name matches the vault’s date format go into the journal as days; the templates folder becomes saved templates, with {{title}}, {{date}} and {{time}} turned into {{Title}}, {{Today}} and {{Now}}. Both can be switched off in the preview ([#668](https://github.com/yannicschuller/flowplan/issues/668)).
- Obsidian import: on request, “Insert embedded notes as content” in the preview inserts ![[Note]], ![[Note#Heading]] and ![[Note#^block]] as a copy with a link to the source – at most three levels deep; loops and too much content stay links ([#672](https://github.com/yannicschuller/flowplan/issues/672)).

### Improved

- On phones, text is now at least 14 px with its hierarchy kept, and the navigation rows are 16 px. Desktop and tablet stay unchanged ([#639](https://github.com/yannicschuller/flowplan/issues/639)).
- Flashcards are now scheduled with ts-fsrs 6, still on the FSRS-6 model. Stored due dates stay; from a card’s next review on, longer intervals are spread slightly differently. Installing Flowplan without Docker now needs Node.js 24 or newer ([#636](https://github.com/yannicschuller/flowplan/issues/636)).
- Markdown import: “[ ]”, “[x]” and Obsidian states such as “[/]” in a table cell become real tasks in the cell, several lines of them in one cell too. Markdown export and Git sync write them into the cell as “- [x] …”, so they survive the next import ([#658](https://github.com/yannicschuller/flowplan/issues/658)).
- When importing, embedded PDFs, audio and video files, such as Obsidian’s “![[file.pdf]]”, become the PDF preview and the player instead of a link. Other files stay download links; their size counts as for any attachment ([#664](https://github.com/yannicschuller/flowplan/issues/664)).
- Markdown import: a callout’s title (“> [!tip] Title”, also foldable with + or -) keeps bold, italics, code and links instead of stopping at the first formatting and pushing the rest into the text ([#666](https://github.com/yannicschuller/flowplan/issues/666)).
- Obsidian import: highlights (==text==) are carried over, comments (%%…%%) are left out and counted in the import report. Colour codes such as #ff00aa in the text no longer become tags ([#661](https://github.com/yannicschuller/flowplan/issues/661), [#665](https://github.com/yannicschuller/flowplan/issues/665)).
- Obsidian import: created and modified dates, icon (an emoji) and cover image from the frontmatter become the page’s. When importing as a database, the other properties become columns of the type the whole vault shows ([#669](https://github.com/yannicschuller/flowplan/issues/669), [#670](https://github.com/yannicschuller/flowplan/issues/670)).
- Obsidian import: the import report now lists Dataview queries (kept as code, not run) and Obsidian Bases (.base) that are not carried over ([#671](https://github.com/yannicschuller/flowplan/issues/671)).
- Exporting a space is now in the “…” menu next to its name in the sidebar instead of an icon of its own. The remaining icons fit next to the name even in a narrow sidebar and wrap to a second row less often ([#674](https://github.com/yannicschuller/flowplan/issues/674)).
- The groups in the settings sidebar are now clearly separated: a line above each group and a more prominent heading. On phones each group stays a block of its own ([#656](https://github.com/yannicschuller/flowplan/issues/656)).
- Obsidian and Confluence ZIPs may now be larger than 100 MB, up to the import limit. Flowplan reads them from disk: notes at once, pictures, PDFs and other attachments only when they are saved, so memory stays low. Unpacked at most 2 GB or twice the ZIP file ([#673](https://github.com/yannicschuller/flowplan/issues/673)).
- Deleting, removing, discarding or ending something now asks in a dialog in Flowplan’s look instead of the browser’s window: the focus starts on “Cancel”, Escape cancels (also right after it opens, instead of the dialog below asking again), and the action is named on its red button ([#696](https://github.com/yannicschuller/flowplan/issues/696)).
- The Docker image limits the C library's memory arenas to two, so freed memory fragments less: after large imports or uploads the processes give it back more readily instead of holding on to more memory for good.
- Markdown and Notion ZIPs may now be larger than 100 MB, up to the import limit. Flowplan saves the upload to disk and reads it from there, also the part ZIPs of a large Notion export: text at once, pictures and attachments only when they are saved, so memory stays low.
- Monitoring → Server with several processes: a table shows each process with its RSS, heap and native memory. The container counts once, with its file cache apart, and “Flowplan uses …” says it is all processes together. The details used to describe only the one process that answered.
- Password reset, welcome link, new e-mail address, connecting an account, the app’s passkey, the required second factor and the demo now look like the sign-in – with the instance’s name, the language switch, legal notice, privacy and the source code link ([#737](https://github.com/yannicschuller/flowplan/issues/737)).
- Whiteboard: the frames panel, shape library, racks and estimation at the right edge no longer cover each other – opening one closes the others. A running estimation steps aside and comes back once nothing else is open ([#722](https://github.com/yannicschuller/flowplan/issues/722)).
- Journal: in the calendar view, clicking a past day without an entry creates one – as in a day page’s month picker ([#743](https://github.com/yannicschuller/flowplan/issues/743)).
- Administration: workspaces page like the users do – with page numbers and 25, 50 or 100 per page, on phones too ([#738](https://github.com/yannicschuller/flowplan/issues/738)).
- Notebook: the lasso, selection frame and handles take the accent colour as on whiteboards, a workspace’s own one too. The selection bar stays dark on purpose ([#729](https://github.com/yannicschuller/flowplan/issues/729)).
- Empty database views show a single notice instead of two, and “Add your first record” is a button that creates a record ([#717](https://github.com/yannicschuller/flowplan/issues/717)).
- My tasks: records’ status chips take their option’s colour as in the table, and the due date and WIP lock show the app’s icons instead of emoji ([#719](https://github.com/yannicschuller/flowplan/issues/719)).
- The groups in the settings sidebar collapse and expand with a click on their heading, all at once with “Expand all” or “Collapse all”. Your device remembers the choice; the instance’s groups start collapsed ([#744](https://github.com/yannicschuller/flowplan/issues/744)).
- Settings: the role choice in encrypted spaces uses the usual select, the note after connecting a calendar sits in a proper note row, loading lines are announced to screen readers, and “Manage” of two-factor sign-in no longer points to a missing element ([#749](https://github.com/yannicschuller/flowplan/issues/749)).
- Page activity: “Seen by” says below the first 20 people how many more have seen the page ([#756](https://github.com/yannicschuller/flowplan/issues/756)).
- Marketplace import: the workspace choice lists only workspaces you may create things in ([#767](https://github.com/yannicschuller/flowplan/issues/767)).
- Storage limits: messages such as “Your storage is full” show their numbers in your language’s notation – in English 1,234.5 MB instead of 1.234,5 MB ([#769](https://github.com/yannicschuller/flowplan/issues/769)).
- The voice note counts time like the meeting (00:07, 1:02:05), a meeting’s recording hint sits on a line of its own, the keyboard shortcut overview lists the presentation’s ↵, ↓, ↑ and Backspace, and AI actions sum up their results in a quiet status line ([#766](https://github.com/yannicschuller/flowplan/issues/766), [#757](https://github.com/yannicschuller/flowplan/issues/757), [#754](https://github.com/yannicschuller/flowplan/issues/754)).
- Library: when the search fails (server, expired sign-in, offline), it says so, with “Try again” – instead of “Nothing found.” ([#735](https://github.com/yannicschuller/flowplan/issues/735))
- Quick capture: when a record is refused, the dialog now shows an error instead of a neutral note – it stays open and keeps your text. Thanks to pr4j3sh ([#751](https://github.com/yannicschuller/flowplan/issues/751)).
- Forms check answers like surveys, with messages at the question instead of browser bubbles: the question is marked invalid, the message belongs to it, the focus moves to the first missing answer, and an invalid date is never sent. After the welcome screen the title heads the page ([#716](https://github.com/yannicschuller/flowplan/issues/716)).
- Instance recommendations: “Slow endpoints” no longer lists AI requests – their time is the model’s and mostly streamed; the separate “AI answers slowly” recommendation covers them.

### Bug fixes

- On a phone or tablet, a page you drag by its handle in the sidebar now follows your finger smoothly. A plain line shows where it lands and a light tint when it becomes a sub-page; the top or bottom part of a row is enough to reorder ([#637](https://github.com/yannicschuller/flowplan/issues/637)).
- On the iPhone, a select’s list (“Change Status”) now stays below the search field and fully visible while the keyboard is open, instead of jumping up off the screen. Tapping ✕ with the list open now only closes the sheet and no longer opens another field ([#625](https://github.com/yannicschuller/flowplan/issues/625)).
- “Copy for bug report” now starts with “Flowplan <version>” instead of “Backend:”. Otherwise iOS took the text for an address and pasted it in lower case with %20 for spaces ([#642](https://github.com/yannicschuller/flowplan/issues/642)).
- A hidden sidebar now stays hidden when you restart Flowplan offline, for example in the iPad app. Its dragged width and the width and pinning of “Ask AI” also stay as you set them offline ([#641](https://github.com/yannicschuller/flowplan/issues/641)).
- On phones and tablets, the images in a record or page no longer all look selected: the blue handles for resizing now appear only on the image you tap ([#642](https://github.com/yannicschuller/flowplan/issues/642)).
- On phones, the formatting toolbar in a database record’s content now sits at the bottom of the screen like in documents, and above the keyboard while you type, instead of between “Content” and the text. It moves along when you drag the sheet down ([#648](https://github.com/yannicschuller/flowplan/issues/648)).
- In the iPad app, a page’s title now keeps its size whether the sidebar is shown or hidden – it used to shrink to body text size without the sidebar. A long title now wraps instead of being cut off at the right ([#643](https://github.com/yannicschuller/flowplan/issues/643)).
- On a phone, a page now has the same margin on the left and right instead of a wide strip on the left. The handle of the block with the cursor fits into the left margin ([#645](https://github.com/yannicschuller/flowplan/issues/645)).
- In split view, a page on the right now looks just like it does on the left: the same title, tags and properties, related pages, sub-pages and exactly the same spacing. When the server cannot be reached, the right half also shows the offline copy instead of “Page not available” ([#652](https://github.com/yannicschuller/flowplan/issues/652)).
- In “Offline & devices”, how far the offline copy’s sync has got now shows at the top under “Offline copy” and stays visible while you scroll. What only works afterwards, such as “Keep offline”, is greyed out until then and says why ([#644](https://github.com/yannicschuller/flowplan/issues/644)).
- In a database’s search field, the text and the placeholder now sit in the middle of the field instead of above it – on the iPhone, in the app and in the browser on phones and tablets. On phones the text there is 16 px, so iOS does not zoom in when you tap it ([#650](https://github.com/yannicschuller/flowplan/issues/650)).
- Obsidian import: a link such as [[Note.md]] now shows the page’s title without .md, and aliased links in tables ([[Page\|text]]) become links instead of text ([#657](https://github.com/yannicschuller/flowplan/issues/657), [#659](https://github.com/yannicschuller/flowplan/issues/659)).
- Obsidian import: embedded files missing from the vault (![[image.png]]) are now listed in the warnings and the import report, like missing images ([#660](https://github.com/yannicschuller/flowplan/issues/660)).
- Obsidian import: folder notes are now recognised in any letter case and as .markdown. When several notes share a name, a link leads to the closest one, the same folder first ([#662](https://github.com/yannicschuller/flowplan/issues/662), [#663](https://github.com/yannicschuller/flowplan/issues/663)).
- Moving, duplicating or trashing more than 100 selected pages now works – up to 1000 at once, and much faster. Above that the actions are disabled and say “At most 1000 pages at a time.” instead of “Invalid input.”, as they do from 501 records or files ([#675](https://github.com/yannicschuller/flowplan/issues/675)).
- Checkboxes now sit exactly where they belong: “Select all” in a table’s header above the rows’ boxes, boxes with an explanation and in “My tasks” centred on the first line. On phones, a multi-select’s chips stay as compact as on desktop ([#676](https://github.com/yannicschuller/flowplan/issues/676), [#677](https://github.com/yannicschuller/flowplan/issues/677)).
- Messages such as “Undo” or errors now also show during a presentation and above the image and PDF viewers, and can be clicked. The notice of a scheduled maintenance is a bar above the top bar instead of covering it and open dialogs ([#683](https://github.com/yannicschuller/flowplan/issues/683)).
- A database’s filter panel is now 640 px wide where the window has room, and with many conditions it scrolls within itself instead of reaching past the edge of the screen. The same goes for sorting, grouping and the filters in “My tasks” ([#694](https://github.com/yannicschuller/flowplan/issues/694)).
- The label of a page break and the titles of callouts (Note, Tip, Important …) now appear in every interface language, including Polish, Portuguese, Russian and Chinese, also when printing ([#695](https://github.com/yannicschuller/flowplan/issues/695)).
- The bar of the browser and of the installed app now takes the colour of the appearance chosen in Flowplan (light or dark, with the workspace’s background), no longer the device’s ([#691](https://github.com/yannicschuller/flowplan/issues/691)).
- In windows just under 768 px wide (zoom, display scaling), the side panel and “Ask AI” open as a bottom sheet again like the rest of the phone layout, instead of docking beside the page. On phones, views such as the calendar no longer flash their desktop layout as they open ([#680](https://github.com/yannicschuller/flowplan/issues/680), [#686](https://github.com/yannicschuller/flowplan/issues/686)).
- The bottom bar of the phone layout no longer disappears when a narrow window on a computer is made lower – only for the on-screen keyboard. A second quick swipe on the navigation follows your finger, and “reduce motion” now also applies to the dimming beside it ([#682](https://github.com/yannicschuller/flowplan/issues/682), [#687](https://github.com/yannicschuller/flowplan/issues/687), [#701](https://github.com/yannicschuller/flowplan/issues/701)).
- Delete buttons and error messages are now red instead of orange and easy to read, in light and dark mode. Filter errors, the required asterisk in forms and some notices were not red at all, and often too pale in dark mode; the library’s title field has its background back ([#678](https://github.com/yannicschuller/flowplan/issues/678)).
- Dark mode: the focus ring of fields and selected table cells are clearly visible, avatar circles without a picture no longer glare, and the selected option in notebooks matches the other colours. Full storage and quota meters are red everywhere ([#679](https://github.com/yannicschuller/flowplan/issues/679)).
- Hovering the primary button now darkens the same blue instead of switching to another one, and on touch screens it no longer stays in the hover colour after a tap. Page tags and table tags with the same colour name now have exactly the same colour, in light and dark mode ([#692](https://github.com/yannicschuller/flowplan/issues/692), [#700](https://github.com/yannicschuller/flowplan/issues/700)).
- On phones, the offline copy’s saving status no longer hides under the bottom bar. In focus mode, notices and the focus bar stay above the home indicator, and notices sit above the focus bar. Comments end without an empty strip at the bottom ([#684](https://github.com/yannicschuller/flowplan/issues/684), [#688](https://github.com/yannicschuller/flowplan/issues/688), [#689](https://github.com/yannicschuller/flowplan/issues/689)).
- iPhone and iPad no longer zoom into the search of “My tasks” or into properties in a dialog. “New page” no longer scrolls sideways between 601 and 767 px, and a published Sankey chart scrolls within its box on phones instead of the whole page ([#690](https://github.com/yannicschuller/flowplan/issues/690), [#693](https://github.com/yannicschuller/flowplan/issues/693), [#685](https://github.com/yannicschuller/flowplan/issues/685)).
- On iPads and on phones in landscape, small buttons can now be hit within at least 44 px where there is room, otherwise up to their neighbour – invisibly: the sizes and density of the interface stay as with a mouse ([#681](https://github.com/yannicschuller/flowplan/issues/681)).
- A notification’s ⋯ menu in the inbox (on touch devices) now works with the keyboard – arrow keys, Home/End, Escape back to ⋯, Tab closes it – and sits above the rows below like the other menus. Back from an incident returns to the inbox ([#697](https://github.com/yannicschuller/flowplan/issues/697), [#775](https://github.com/yannicschuller/flowplan/issues/775)).
- Sidebar: the hide button is clearly visible again in the light theme, screen readers announce the selected symbol of the tool row, and the handles that change widths show a focus ring with the keyboard instead of only the hover line ([#698](https://github.com/yannicschuller/flowplan/issues/698), [#699](https://github.com/yannicschuller/flowplan/issues/699)).
- A large import (ZIP, Obsidian, Confluence, AFFiNE …) no longer blocks the database: it writes in short steps and other requests get in between instead of failing after seconds with “database is locked”. If the import fails, everything it imported so far is removed again.
- Public forms and surveys: “Choose files” is a real button you reach with Tab and open with Enter or Space; the chosen files are announced to screen readers ([#712](https://github.com/yannicschuller/flowplan/issues/712)).
- The rectangle for choosing blocks now also shows inside an open database record. The text menu’s submenus keep clear of the notch and the home indicator on iPhones ([#705](https://github.com/yannicschuller/flowplan/issues/705), [#708](https://github.com/yannicschuller/flowplan/issues/708)).
- Find on page: the bar sits below the top bar also under a banner (demo, announcement, offline) instead of on its buttons, and the matches are easy to read in the dark theme ([#706](https://github.com/yannicschuller/flowplan/issues/706)).
- Focus mode: Escape that closes a menu or the / command no longer ends focus mode, and the progress towards the word goal is announced in every language ([#709](https://github.com/yannicschuller/flowplan/issues/709)).
- Password reset, welcome link and confirming a new e-mail address: after a connection error the button works again, and the page says whether you are offline or the server is not answering ([#733](https://github.com/yannicschuller/flowplan/issues/733)).
- Published pages with their own accent colour: buttons and links stay readable in the light and dark theme, also with very dark or light colours – the colour is adjusted for both like a workspace’s look ([#732](https://github.com/yannicschuller/flowplan/issues/732)).
- Dark theme: a highlighted yellow comment is readable again, ticks, table handles and the block picker on the accent use its ink instead of white, and links, mentions and focus rings in comments, formulas and code blocks follow the accent ([#702](https://github.com/yannicschuller/flowplan/issues/702), [#703](https://github.com/yannicschuller/flowplan/issues/703), [#704](https://github.com/yannicschuller/flowplan/issues/704)).
- Code blocks, formulas and code in comments use the app’s monospace font, “Show all lines” has its font size back, and chart axes stand out from their grid again ([#703](https://github.com/yannicschuller/flowplan/issues/703), [#707](https://github.com/yannicschuller/flowplan/issues/707), [#713](https://github.com/yannicschuller/flowplan/issues/713)).
- Error and success colours are the same everywhere, light and dark – also in focus mode, when restoring a backup and in notebooks. Storage parts in the admin area, calendar events and pressed toggles read well in the dark theme ([#709](https://github.com/yannicschuller/flowplan/issues/709), [#713](https://github.com/yannicschuller/flowplan/issues/713), [#714](https://github.com/yannicschuller/flowplan/issues/714), [#724](https://github.com/yannicschuller/flowplan/issues/724), [#736](https://github.com/yannicschuller/flowplan/issues/736), [#739](https://github.com/yannicschuller/flowplan/issues/739)).
- Surveys keep their colour when the mouse is over the button, radio buttons in public forms are no longer as wide as the row, and the calendar’s period dialog has its buttons on the right ([#715](https://github.com/yannicschuller/flowplan/issues/715), [#714](https://github.com/yannicschuller/flowplan/issues/714)).
- Notebook: the eraser kinds are listed one below the other and no longer cut off; paper and Pencil double-tap use the usual select list; presenting no longer ends when the browser refuses full screen or grants it late ([#730](https://github.com/yannicschuller/flowplan/issues/730)).
- Published charts and calendars in the visitor’s language: “Number of records” and “Move …” appear translated. The calendar marks today and shows an icon instead of ⇄ for moving ([#734](https://github.com/yannicschuller/flowplan/issues/734), [#740](https://github.com/yannicschuller/flowplan/issues/740)).
- Home: the note also saves text typed right before switching views or closing. A tick in “Getting started” that could not be saved goes away again, with an error ([#741](https://github.com/yannicschuller/flowplan/issues/741)).
- Emergency access: the open page is highlighted and announced to screen readers. Journal: the “All / Only mine” filter is no longer part of the name of the “Completed this day” heading ([#743](https://github.com/yannicschuller/flowplan/issues/743)).
- File viewers (PDF, office, spreadsheet, HTML, 3D, 2D) show their frame with a spinner while they load; if one cannot load (offline, say), its message with “Try again” and a close button is on screen. Their bars keep clear of the notch and the home indicator ([#725](https://github.com/yannicschuller/flowplan/issues/725), [#721](https://github.com/yannicschuller/flowplan/issues/721)).
- The PDF, 3D and 2D viewers take keyboard focus when they open and give it back when they close. Escape closes the HTML preview after a click into it too, the spreadsheet preview’s toolbar no longer jumps between sheets, and the image view keeps to the safe areas ([#727](https://github.com/yannicschuller/flowplan/issues/727), [#731](https://github.com/yannicschuller/flowplan/issues/731)).
- PDF viewer: ⌘/Ctrl+S saves only unsaved annotations – no more empty versions or error message when just reading. Pages fit the width also once the scrollbar appears, and jumping to a page lands on the right one ([#723](https://github.com/yannicschuller/flowplan/issues/723), [#728](https://github.com/yannicschuller/flowplan/issues/728)).
- Databases: the title property can no longer be hidden in a view – it is how you open a record. Views where it was already hidden show it again. Grouped tables: group headers and “New row” stay visible while the table scrolls sideways ([#710](https://github.com/yannicschuller/flowplan/issues/710), [#718](https://github.com/yannicschuller/flowplan/issues/718)).
- Tables: an opened cell has the focus at once, Escape drops what you typed, and leaving it without a change closes it. A changed time is saved even when you tap elsewhere right away, and on a phone a select still opens without the keyboard ([#711](https://github.com/yannicschuller/flowplan/issues/711)).
- File properties in tables and records: “Upload file” is now a real button and reachable with the keyboard ([#712](https://github.com/yannicschuller/flowplan/issues/712)).
- Calendar: times follow the 12-hour format of the date property, event labels are translated into English too, and the week marks today like the month does ([#714](https://github.com/yannicschuller/flowplan/issues/714)).
- Databases: time added by hand lands on today in your time zone instead of the UTC day, the WIP limit field shows the saved value after a refused or remotely changed number, and “Empty” as a new database’s kind is no longer overridden ([#720](https://github.com/yannicschuller/flowplan/issues/720)).
- No more German left in the English interface: guest comments on shares, “Move page”, saved templates, a chart’s CSV file and the AI’s reading lines. The sample diagrams of the whiteboard import and the BibTeX placeholder are in English in every language but German ([#750](https://github.com/yannicschuller/flowplan/issues/750), [#755](https://github.com/yannicschuller/flowplan/issues/755), [#762](https://github.com/yannicschuller/flowplan/issues/762), [#765](https://github.com/yannicschuller/flowplan/issues/765), [#768](https://github.com/yannicschuller/flowplan/issues/768), [#774](https://github.com/yannicschuller/flowplan/issues/774)).
- Copying shows whether it worked: a code block’s button briefly says “Copied” and a failure shows a message; “Copy” in the text menu reports success and failure. In settings (Git, issues, calendar subscription), a refused clipboard, as without HTTPS, selects the text to copy yourself ([#707](https://github.com/yannicschuller/flowplan/issues/707), [#747](https://github.com/yannicschuller/flowplan/issues/747)).
- Members: after cancelling “Remove”, the select shows the role again. Meetings: when saving a setting fails, the saved value is back. Trash: “Your trash is empty.” no longer flashes up before deleted records and files have loaded ([#745](https://github.com/yannicschuller/flowplan/issues/745), [#746](https://github.com/yannicschuller/flowplan/issues/746), [#764](https://github.com/yannicschuller/flowplan/issues/764)).
- Journal: empty days go away by themselves again, also ones never opened or made by a workflow – by the same rule as “Find empty days”. A day with only “Completed this day” counts as empty unless the new setting “Keep days with completed tasks” is on ([#547](https://github.com/yannicschuller/flowplan/issues/547)).
- Voice note: closing the dialog while recording discards the recording instead of offering it on the next opening. Marketplace: preview pictures stay visible when you add or remove one. Graph: the mouse wheel only zooms and no longer scrolls the page ([#759](https://github.com/yannicschuller/flowplan/issues/759), [#760](https://github.com/yannicschuller/flowplan/issues/760), [#761](https://github.com/yannicschuller/flowplan/issues/761)).
- Display: hint lines are small again, error messages red and readable in dark mode, “New record” on shared pages is a card, keyboard focus shows in record titles, flashcards and the AI writer, the presentation bar clears the gesture bar, almost full bars have their own colour ([#748](https://github.com/yannicschuller/flowplan/issues/748), [#753](https://github.com/yannicschuller/flowplan/issues/753), [#763](https://github.com/yannicschuller/flowplan/issues/763), [#758](https://github.com/yannicschuller/flowplan/issues/758), [#772](https://github.com/yannicschuller/flowplan/issues/772), [#757](https://github.com/yannicschuller/flowplan/issues/757), [#739](https://github.com/yannicschuller/flowplan/issues/739)).
- The emoji picker under comments closes on a click elsewhere and on Escape. Whiteboard menus and the images for page icons work with the arrow keys, Home and End. Screen readers announce unread items, the lock of encrypted pages, flashcard gaps and the severity of security events ([#752](https://github.com/yannicschuller/flowplan/issues/752), [#770](https://github.com/yannicschuller/flowplan/issues/770), [#771](https://github.com/yannicschuller/flowplan/issues/771), [#773](https://github.com/yannicschuller/flowplan/issues/773)).

<details>
<summary>All commits</summary>

- Confirm question takes Escape at once; emergency spec waits for transitions and a fresh load ([f1ab164](https://github.com/yannicschuller/flowplan/commit/f1ab1640f06132d9aad2351029f2d2800eb94ee8))
- Touch screens from 768 px: collections, favourites and recently visited pills reach 44 px to hit (#681) ([d9ebf9a](https://github.com/yannicschuller/flowplan/commit/d9ebf9afb807276021bcb3d95a744bb37501a4d9))
- Recommendations: slow endpoints leave AI requests to the AI latency rule ([fabf6a4](https://github.com/yannicschuller/flowplan/commit/fabf6a4ff5a32aa269b0f2ba804665f6f4b804d5))
- Touch screens from 768 px: the start page's recently visited pills reach 44 px to hit (#681) ([16dd057](https://github.com/yannicschuller/flowplan/commit/16dd05792d79ebbdbe3406297e51deb1b5ec1750))
- Test: the ZIP import's memory check measures live memory, not uncollected garbage ([86db76c](https://github.com/yannicschuller/flowplan/commit/86db76c59ac5bf4c2e08afed9075c8a18316e300))
- Split view: same spacing and the offline copy in the right frame (#652) ([dc8daaf](https://github.com/yannicschuller/flowplan/commit/dc8daaf881262b7af37deca59516cb191505e4fd))
- Private mode: own changes go out right away, not only with the beat or on pagehide ([4d2b426](https://github.com/yannicschuller/flowplan/commit/4d2b42600f0f2d22651f0d7f3e1969eedaa91545))
- Release notes: one entry each for #711 and #716 after the merges ([1618bb4](https://github.com/yannicschuller/flowplan/commit/1618bb40d55adc1addcd32d735b31cf6fa2d989a))
- Forms never send a stale date; a date cell's edit survives a missed blur ([36531d2](https://github.com/yannicschuller/flowplan/commit/36531d217db644a2393373fbac8f8156cc03e1bb))
- Browser specs: phone favourites, touch text selection, trash in a dirty data dir ([1c05408](https://github.com/yannicschuller/flowplan/commit/1c05408f8e2e841474541fa2ca0cbfe3a2883147))
- Table cells: option search on phones opens without the keyboard again; design-batch spec follows #612 ([a93fa60](https://github.com/yannicschuller/flowplan/commit/a93fa6042435baa9ab6f1177d916cf99d019d0b2))
- Release notes: quick capture errors (#751, thanks pr4j3sh) ([c285a09](https://github.com/yannicschuller/flowplan/commit/c285a09fbccfaba06224ffc643e80b3cc4502098))
- Fix quick capture browser test for dialog error alert ([b793bf1](https://github.com/yannicschuller/flowplan/commit/b793bf1dc6209e494671ff936b0a2d09e9cdbb81))
- Quality check: budgets for the menu keys, clipboard helper, settings back target and journal rule ([e105d76](https://github.com/yannicschuller/flowplan/commit/e105d760b84a3fc32222f52b8bb6d3c21b9c1eaa))
- Back from a settings section opened elsewhere returns there (#775) ([ac2d380](https://github.com/yannicschuller/flowplan/commit/ac2d380c1542e37e2cd8aa9bad4b754afc20f0eb))
- Browser spec: the trash test blocks the service worker so its bootstrap filter applies (#764) ([ddebe27](https://github.com/yannicschuller/flowplan/commit/ddebe27ac087055cf347aea0db42c867e94626f6))
- Quick capture: show save failures as error toasts (#751) ([bc775ce](https://github.com/yannicschuller/flowplan/commit/bc775ceaf600004cdeac930940e879718f03320e))
- Shortcut cards and help docs regenerated (presentation keys, journal docs) ([7175e15](https://github.com/yannicschuller/flowplan/commit/7175e15c0f6d6b03cc354429712d7f324e402bd3))
- Journal: setting "Tage mit erledigten Aufgaben behalten" (#547) ([12ea517](https://github.com/yannicschuller/flowplan/commit/12ea517e7b251a7183a46fc897bc53605515e47e))
- i18n: storage messages in French and Chinese no longer repeat the unit (the amount already carries MB) ([7e2d735](https://github.com/yannicschuller/flowplan/commit/7e2d735e9f34a0f1ac5af11951087f36b876cb47))
- Release notes: drop entries the merges brought back; forms and library search count as improvements ([080782f](https://github.com/yannicschuller/flowplan/commit/080782f2536aa2c56efb36a123361e7a7bb820c4))
- Keyboard and screen reader fixes: reactions, whiteboard menus, icon picker, state labels ([4f26549](https://github.com/yannicschuller/flowplan/commit/4f2654981443eebc3813ed5931c64959a3208835))
- Hint size, error colours, focus rings, presentation keys and a --warn token (#748 #753 #754 #757 #758 #763 #766 #772, #739) ([b1ff9e7](https://github.com/yannicschuller/flowplan/commit/b1ff9e78c1addca38a611e3a8d52f80144d4423a))
- Fix discarded voice note reappearing, revoked publish thumbnails and graph wheel scrolling the page ([13652c1](https://github.com/yannicschuller/flowplan/commit/13652c156aebfd14f56fc9717a2987f1fe49e7ab))
- Release notes: drop entries the merge brought back next to their joined versions ([c06b0a4](https://github.com/yannicschuller/flowplan/commit/c06b0a4af03bee4e9cc09efca946b0d45a1e354d))
- Journal: one rule for empty days, automatic and "Find empty days" (#547) ([756797c](https://github.com/yannicschuller/flowplan/commit/756797cade05033091fcc33dd62a20d0d354ffc4))
- Fix settings state, copy, trash, readers and storage-number issues ([2603f45](https://github.com/yannicschuller/flowplan/commit/2603f45af51ed64819998b33bbfe5c13b3dcec11))
- Translate German leftovers in the English interface (#750, #755, #762, #765, #768, #774) ([5a9b3a0](https://github.com/yannicschuller/flowplan/commit/5a9b3a045fb8663ed2f5e82752643fc1b1702fb3))
- Quality check: budgets for the pre-login layout, confirm dialog, viewer frame and folding settings groups ([e10736d](https://github.com/yannicschuller/flowplan/commit/e10736d08280ff8836b1c7014b02b7cf3b7ff42f))
- Visual baselines from ubuntu-latest ([26c08de](https://github.com/yannicschuller/flowplan/commit/26c08de4547139cf2a746293c5c419a05301f0e6))
- Browser spec: reload before checking the address an admin changed (the page was already on #settings/account) ([8e770fd](https://github.com/yannicschuller/flowplan/commit/8e770fde16acaac4118943a9095901a2e527f213))
- Help docs: regenerated from the docs ([ba2dde5](https://github.com/yannicschuller/flowplan/commit/ba2dde5993c7b7f4c8276e904a5b1f5cf40ab297))
- Settings: collapsible groups in the sidebar (#744) ([af64a00](https://github.com/yannicschuller/flowplan/commit/af64a00e4a13b17eee1148d1f6af50b6ea1b6111))
- Test: --table-scroll-width is set at runtime for grouped tables (#718) ([1a0079a](https://github.com/yannicschuller/flowplan/commit/1a0079a5c4be566bd615f4251dd8e3bdd16ee06e))
- Databases: title can't be hidden, cell editors focus and close, keyboard file upload, calendar 12h and today, one empty state, sticky group headers, coloured status chips (#710 #711 #712 #714 #717 #718 #719 #720) ([d7f8b10](https://github.com/yannicschuller/flowplan/commit/d7f8b10c36653d3072957b2ccf31db625b99ae42))
- Gallery coverage: list the viewers' loading frame (#725) ([9332fc0](https://github.com/yannicschuller/flowplan/commit/9332fc0b24b8b07acd8884c148392c9efba6d426))
- File viewers: loading and unavailable frame, focus in and back, safe areas, PDF save key and widths (#721 #723 #725 #726 #727 #728 #731) ([ea7c5bd](https://github.com/yannicschuller/flowplan/commit/ea7c5bd2f0595097c1b57836f7f30df417ef1007))
- Gallery coverage: list the focus bar, which now checks for open menus (#709) ([9640f26](https://github.com/yannicschuller/flowplan/commit/9640f2691bf23e457106857ee9e06de257693b47))
- Test: --topbar-bottom is set at runtime by the find bar ([e2895de](https://github.com/yannicschuller/flowplan/commit/e2895de0f205ef14b559bb759a9015aaba0038ab))
- Tokens: defined custom properties, --ok, themed status colours and segments (#702 #703 #704 #707 #709 #713 #714 #715 #724 #736 #739) ([03fb8b4](https://github.com/yannicschuller/flowplan/commit/03fb8b4a3e376b0682b751700b52cf16263fa4ec))
- Auth screens: one layout for every page before signing in; forms recover from network errors; publication accent derived for light and dark (#737 #733 #742 #732) ([10afb30](https://github.com/yannicschuller/flowplan/commit/10afb30744578f5b73ade34ed71634c1ea6ad909))
- UI sweep: docked whiteboard panels, ink accent, notebook controls, public labels, library search errors, home saves, journal and admin pager (#722 #729 #730 #734 #735 #738 #740 #741 #743) ([2dd8ad7](https://github.com/yannicschuller/flowplan/commit/2dd8ad703b308a9a12d8785eebab3df46a49a1e0))
- Accessibility: keyboard file upload and inline errors in forms; marquee in records, find bar under banners, copy feedback, text menu safe areas, Escape in focus mode (#705 #706 #707 #708 #709 #712 #716) ([118e413](https://github.com/yannicschuller/flowplan/commit/118e4130969b6976e3b1acc707b1c5fdc42e0d5e))
- Settings: the Notion/Markdown ZIP import follows the import limit, not 100 MB ([355f33d](https://github.com/yannicschuller/flowplan/commit/355f33d18e04c9569fa0605230a3e320a5c0a828))
- Imports: ZIP from disk and short transactions instead of one long lock ([0705ee9](https://github.com/yannicschuller/flowplan/commit/0705ee90f159f185e31a5465864f1ee92d1a9928))
- Monitoring: every process with its memory, the container counted once per host ([989948c](https://github.com/yannicschuller/flowplan/commit/989948c4d7e6e5a9280885a6572529c1149d8253))
- Docker image: MALLOC_ARENA_MAX=2, so freed native memory goes back instead of staying fragmented per process ([8af91d1](https://github.com/yannicschuller/flowplan/commit/8af91d198803afd0aac959eb17384cbd805a099d))
- Gallery: list the themed confirm dialog (#696) as not yet shown ([518c00e](https://github.com/yannicschuller/flowplan/commit/518c00ee1a01e913d4ad152c50424f7cc425090d))
- Accessibility: themed confirm for destructive actions, keyboard inbox menu, sidebar contrast and focus rings (#696 #697 #698 #699) ([03407b7](https://github.com/yannicschuller/flowplan/commit/03407b7bec7a211826a266c27ddeadcc00cbe6b6))
- Tests: drawn sizes may round 1 px apart (#681); the new-page sheet may scroll a little above a 200 px keyboard since the phone type scale (#639) ([acb2d54](https://github.com/yannicschuller/flowplan/commit/acb2d541599f5de44e2e412cefc591dee9bbb82b))
- Tests: the phone top bar has back beside the menu (#647) ([84fc2d7](https://github.com/yannicschuller/flowplan/commit/84fc2d76fe97bf88044df48b985379aa3a786970))
- Touch and phone edges: hit areas on iPads, bottom insets, 16 px fields (#681 #684 #685 #688 #689 #690 #693) ([da3a5bf](https://github.com/yannicschuller/flowplan/commit/da3a5bf615f72d92413c95bba0a9b801580c2efd))
- Colours: danger token, dark-mode gaps, primary hover, one chip palette (#678 #679 #692 #700) ([6059546](https://github.com/yannicschuller/flowplan/commit/605954695a9100ab99b6cf583b386ca506bf4882))
- Phone shell: one phone breakpoint, useMedia on first render, tab bar and drawer fixes (#680 #686 #687 #682 #701) ([841e525](https://github.com/yannicschuller/flowplan/commit/841e52519a2180c48d3de7a9ebca5bd144460452))
- Layers, filter panel, content labels and theme-color (#683 #694 #695 #691) ([3ccd9ab](https://github.com/yannicschuller/flowplan/commit/3ccd9ab9cdc764014fb0a9f8b5072936a5076311))
- Tests: compare import file bytes, not their in-memory shape (#673); more room for 1000-page bulk actions on PostgreSQL (#675) ([f107295](https://github.com/yannicschuller/flowplan/commit/f1072953a258e5ddb5bc0dd91a5f87edd4112361))
- Visual baselines from ubuntu-latest ([5d70bbf](https://github.com/yannicschuller/flowplan/commit/5d70bbf9cd2516e5f48a5c56d3a5ca6d54404078))
- Help docs and SDKs: regenerate for the Obsidian, import, link preview and bulk changes ([165f560](https://github.com/yannicschuller/flowplan/commit/165f560688aad59e49e7b6dd7a93f2eca3d0c2c9))
- Phone top bar: back and the navigation button get full 44 px hit areas without overlapping (#647) ([c0e4659](https://github.com/yannicschuller/flowplan/commit/c0e46597e79e02893f8fe40c0f87dcaffd076b06))
- Quality budgets: about 4 KB more for #644/#647/#652/#654 in the shared start chunk ([7b09371](https://github.com/yannicschuller/flowplan/commit/7b09371c6a2fef5c84dfb0e859b971ed1b370baa))
- Checkboxes and chips: aligned header, first-line boxes, flat chips on phones (#676, #677) ([13ad053](https://github.com/yannicschuller/flowplan/commit/13ad053f717b0bbe5319881dfa0fd0d89665018e))
- Translations: Obsidian canvas texts (pl, pt, ru) and the space export menu item ([6a87349](https://github.com/yannicschuller/flowplan/commit/6a873496fb51725ff9d83bb56d3625e2f5ea5221))
- Bulk page actions: up to 1000 pages at once, specific limit messages (#675) ([49c6f8b](https://github.com/yannicschuller/flowplan/commit/49c6f8b367703a5a17239d113f8eef3d3efefa4e))
- Imports: read Obsidian and Confluence ZIPs from disk, beyond 100 MB (#673) ([f1cf172](https://github.com/yannicschuller/flowplan/commit/f1cf1725619fc8e8f700e9fb756205c22197a221))
- Sidebar: space export in the … menu; settings groups set apart (#674, #656) ([6d76eca](https://github.com/yannicschuller/flowplan/commit/6d76eca9d206dea19b26f40a65df9d9a51139121))
- Obsidian import: daily notes into the journal, templates folder as templates, embedded notes as content (#668, #672) ([f68dc37](https://github.com/yannicschuller/flowplan/commit/f68dc373d8ff39d2b93008aba01adbca846a7e77))
- Markdown import: tasks in table cells, embedded PDF/audio/video, callout titles with formatting (#658, #664, #666) ([9ad7972](https://github.com/yannicschuller/flowplan/commit/9ad79725a45aee2766b8200ea46df38041f31ae3))
- Obsidian import: link labels, table pipes, missing embeds, folder notes, closest match, highlights, comments, page meta, database columns, report (#657 #659 #660 #661 #662 #663 #665 #669 #670 #671) ([488a194](https://github.com/yannicschuller/flowplan/commit/488a1949c1da62321aff59479ee6dfd25fe0819a))
- Visual baselines from ubuntu-latest ([9efaed1](https://github.com/yannicschuller/flowplan/commit/9efaed18f1a93f7cddc1779fe96bcac8750f34cc))
- Issue links: use a token only for repositories its connection is configured for (#654) ([96f2100](https://github.com/yannicschuller/flowplan/commit/96f2100392cb56f9cecda4a2ccf6b3e2175fae2b))
- Obsidian import: .canvas files become whiteboards (#667) ([bcf56ce](https://github.com/yannicschuller/flowplan/commit/bcf56ce55f0ee46c13b8632af722ad9423a55e17))
- Issue links: state icon and hover card for GitHub, GitLab and Forgejo (#654) ([4965dbb](https://github.com/yannicschuller/flowplan/commit/4965dbb77cdb3806076a138c669294e33a901303))
- Help docs: regenerate for #644 #646 #647 #649 #653 ([c857f3d](https://github.com/yannicschuller/flowplan/commit/c857f3d204e28927d13fb17ca2ea844ddfefb020))
- Records: named sections for the properties (#646) ([99da100](https://github.com/yannicschuller/flowplan/commit/99da100db37d2ab81968e52b72bde76392d50b68))
- Database search: text and placeholder centred in the field (#650) ([26ab23b](https://github.com/yannicschuller/flowplan/commit/26ab23bdcb067f069cad6c150cf50be31415ead0))
- Linked databases: filter by "Relation = This record" in a record's content (#649) ([abd605d](https://github.com/yannicschuller/flowplan/commit/abd605df788792ccb476a838b2a819ba35812aaa))
- Offline settings: one sync status at the top, kept in view (#644) ([0b19a8d](https://github.com/yannicschuller/flowplan/commit/0b19a8d728b36681b66808c179899094a249c329))
- Split view: frame the right page like the main one (#652) ([da9731a](https://github.com/yannicschuller/flowplan/commit/da9731ac8229f8ce32779b826d6c9e2d5b0c969a))
- Page header: one title size in the iPad app, equal phone margins (#643, #645) ([0b1f881](https://github.com/yannicschuller/flowplan/commit/0b1f881100fd80cb95f5cae397e5872452ca8bb2))
- Fill placeholders in page templates when a page is created (#653) ([4f71065](https://github.com/yannicschuller/flowplan/commit/4f710654bfc2d86763afea183763d3182d89d5a2))
- Dock a record's formatting toolbar at the bottom on phones (#648) ([6c3d1a5](https://github.com/yannicschuller/flowplan/commit/6c3d1a5ee57160184a6a5251aa2f404d9c549238))
- Phone navigation: forward swipe from the right edge, "Recently visited" on the back arrow (#647) ([7895b74](https://github.com/yannicschuller/flowplan/commit/7895b74544308e70cd4b72fc49a26f12a044513b))
- Regenerate the SDKs and help docs for the installation details example (#642) ([1dfe425](https://github.com/yannicschuller/flowplan/commit/1dfe42533198227e002fe544e9b641be45455e53))
- Images: resize handles only on the selected image on touch screens (#642) ([21ebc1b](https://github.com/yannicschuller/flowplan/commit/21ebc1b61e8e96b502e4b1c3d785a140b45bd7bb))
- Keep the hidden sidebar when the app starts offline (#641) ([253d272](https://github.com/yannicschuller/flowplan/commit/253d272a19627f0d6b28e346657832c9a579e89e))
- Installation details without the "Backend: " label (#642) ([2d8854a](https://github.com/yannicschuller/flowplan/commit/2d8854a9d22e20701bd15635bf4bafe8def355e8))
- Option picker on touch: list below the search with the keyboard, no ghost tap (#625) ([28626ac](https://github.com/yannicschuller/flowplan/commit/28626ac4de52e55015baf92b8eac0e98131c8b2a))
- Visual baselines from ubuntu-latest ([c3d9d1a](https://github.com/yannicschuller/flowplan/commit/c3d9d1a762677f1e01645179cd9fc2b1d54e7950))
- Help docs: Node.js 24 or newer (#636) ([92fd9e3](https://github.com/yannicschuller/flowplan/commit/92fd9e364842a7c8a76ed3aa55a468b628e5f23e))
- Flashcards: move to ts-fsrs 6, still on the FSRS-6 model (#636) ([71a984b](https://github.com/yannicschuller/flowplan/commit/71a984bd86aef602023e69dde3458d00147e3a02))
- Release notes: phone text sizes (#639) ([0446c28](https://github.com/yannicschuller/flowplan/commit/0446c28aca1e88b2147c56666dedc7110993b504))
- Phones: 14 px text floor through a type scale, 16 px drawer rows (#639) ([12b56a4](https://github.com/yannicschuller/flowplan/commit/12b56a44122db05506b2eabf062bd0bc67082873))
- Graph: show the marked points and areas, tidy options row ([1d76a07](https://github.com/yannicschuller/flowplan/commit/1d76a07ca3f16612ca8d79b34309599e003182c6))
- Maths: calculus for written functions ([de2bff7](https://github.com/yannicschuller/flowplan/commit/de2bff73c4d7c21a05c939e6e9bb2dc9f26b686f))
- Columns block: 2–3 columns, resize, stacking, exports ([a4f2642](https://github.com/yannicschuller/flowplan/commit/a4f26427db218321a300d12753c69e3a7abc4d5b))
- Bug report template: the copied installation details replace version, database and device fields ([38cc2bc](https://github.com/yannicschuller/flowplan/commit/38cc2bcc538fbb203eeaa8056168537f3f0508dd))
- Sidebar on phones: smooth, calm touch drag of pages by the handle (#637) ([78c1b13](https://github.com/yannicschuller/flowplan/commit/78c1b13a1a3c670d73129879e844ed3afb1e6c95))
- Tables: "Zellen umbrechen / Wrap cells" per view (#638) ([5bc4916](https://github.com/yannicschuller/flowplan/commit/5bc4916383796b3dc830bee51152cd7f8ed45779))

</details>

## v0.12.2 – 2026-11-27

### New

- “Copy for bug report” under Settings → About Flowplan copies version, build and your device in one line; admins also get Node.js, database, storage and install method. The same is available from the REST API and MCP. Names, addresses and hosts never go in ([#630](https://github.com/yannicschuller/flowplan/issues/630)).

### Improved

- On a phone, “More” is now the last entry of the sidebar, right below “Add space”, instead of in a bar of its own. Every entry has the same, slightly larger text and less empty space between groups; the tap targets stay as large as before ([#629](https://github.com/yannicschuller/flowplan/issues/629)).

### Bug fixes

- On the iPhone and other touch screens, a record’s select property (“Change Status”) now opens without the keyboard, so every option stays visible. A tap on the search field brings up the keyboard; hiding it keeps the list open, and a tap elsewhere closes it ([#625](https://github.com/yannicschuller/flowplan/issues/625)).
- The quick capture that opens on a phone shows the workspace's accent colour and font instead of the default blue ([#626](https://github.com/yannicschuller/flowplan/issues/626)).
- In the sidebar, folded sections such as Collections or Favourites follow each other without a large gap, and on a phone a space’s name sits close above its first page. The tap targets stay as large as before ([#627](https://github.com/yannicschuller/flowplan/issues/627), [#628](https://github.com/yannicschuller/flowplan/issues/628)).
- On a phone, “New row” and the calculations below a table, and “Open library” in the sidebar, are large enough to tap again.

<details>
<summary>All commits</summary>

- Release notes 0.12.2: touch targets on phones ([e2fc75d](https://github.com/yannicschuller/flowplan/commit/e2fc75dce21bb560a610ac0220a80105444c0988))
- Bump mathjs from 15.2.0 to 15.3.0 ([52ff352](https://github.com/yannicschuller/flowplan/commit/52ff352e2e6ef97c8f4c0629d7f2648a84214872))
- Bump pdfjs-dist from 6.4.299 to 6.5.438 ([f1f30e5](https://github.com/yannicschuller/flowplan/commit/f1f30e5b3ced62645c38eee0fb2cfa01fc082771))
- Bump @types/ssh2 from 1.15.5 to 1.15.6 ([1897fda](https://github.com/yannicschuller/flowplan/commit/1897fda3892236f4019bdac18b0107a1c1838b34))
- Bump openid-client from 6.8.8 to 6.9.1 ([a0d3bd1](https://github.com/yannicschuller/flowplan/commit/a0d3bd179b0d67b4394762bde372388e454b8e81))
- Tests for #630: the about answer carries the member diagnostics; PostgreSQL in the admin view ([c530460](https://github.com/yannicschuller/flowplan/commit/c5304603be67c8c748c3392c140add373a114bb8))
- Visual baselines from ubuntu-latest ([8deffcc](https://github.com/yannicschuller/flowplan/commit/8deffcc3a28f55ddd97d26f5f36f8cf9371771a1))
- Copy for bug report: installation details in one line (#630) ([b1af728](https://github.com/yannicschuller/flowplan/commit/b1af728c83ac3ae647c3f39cdffd18af1f8fcd67))
- Phone sidebar: "Mehr" as the list's last entry, one 15 px size, tighter groups (#629) ([acd0ed6](https://github.com/yannicschuller/flowplan/commit/acd0ed6878415c0260a03857d108e70c3bc168ff))
- Visual baselines from ubuntu-latest ([28c0c38](https://github.com/yannicschuller/flowplan/commit/28c0c38a02738b89224349abeac112d6044511b7))
- Touch targets: "Neue Zeile", the column calculations and "Bibliothek öffnen" 44 px tall on phones ([5512f58](https://github.com/yannicschuller/flowplan/commit/5512f58d5cebd0abe0b41d356b644f21b25d3b62))
- Sidebar: space name close to its first page on phones, folded sections compact (#627, #628) ([0150938](https://github.com/yannicschuller/flowplan/commit/01509382e3a42f7cc19a4580c75abcab467edd8e))
- Quality budgets: +4 KB where #626's workspace look in the start chunk left no room ([c6cf9d5](https://github.com/yannicschuller/flowplan/commit/c6cf9d50e1d62e3113a794ee001abe02c033ed59))
- Quick capture start screen: the workspace's look and the personal font (#626) ([38d9360](https://github.com/yannicschuller/flowplan/commit/38d9360bb58fc907b324ab29e3ad75e6b84cd1a4))
- Quality budgets: monitoring 905 KB (measured 901.0 KB after #610, #612, #613) ([b596c95](https://github.com/yannicschuller/flowplan/commit/b596c953675b2773152e033aa7daffe65cb608b1))
- Option picker on touch screens: open without the keyboard (#625) ([039af3f](https://github.com/yannicschuller/flowplan/commit/039af3f829242e86cf48b9c915f4187da56c4e9c))
- Help docs: app widgets after app 1.1.9 ([7fe8786](https://github.com/yannicschuller/flowplan/commit/7fe8786ce0749a59babc871d2b3c706bdb1f91b5))

</details>

## v0.12.1 – 2026-11-27

### New

- Upload files straight into a space: drop them on a space or a page in the sidebar, or use “Upload file…” in “New page” and the space menu, or “Upload…” in Media. Each file becomes a page of its own with its preview ([#569](https://github.com/yannicschuller/flowplan/issues/569)).
- More forms for the journal’s “Day title”: short (“Thu, 26 Nov 2026”), the ISO date with the weekday after it (“2026-11-26 Thu”) or before it (“Thu 2026-11-26”), or a custom pattern such as “ddd DD.MM.YYYY” with a preview. In the journal settings under “Days” ([#571](https://github.com/yannicschuller/flowplan/issues/571)).
- Report server errors: under Monitoring → Errors in detail, “Open GitHub issue” shows exactly what goes into the issue (no error IDs or host names), and “Already reported?” searches for its build-independent signature. On Mondays the “Weekly error summary” names new and returning errors.
- Choose which symbols sit at the bottom of the sidebar: in Appearance & language → Sidebar, or right-click a symbol (long-press on touch screens). Hidden places stay reachable through the quick search. Applies on all devices ([#589](https://github.com/yannicschuller/flowplan/issues/589)).
- An own logo colour: in the workspace appearance, the logo at the top of the sidebar and in the browser tab can get a colour of its own – otherwise it follows the accent colour as before ([#591](https://github.com/yannicschuller/flowplan/issues/591)).

### Improved

- The bottom of the sidebar is tidier: the row with profile picture, name and connection status is gone – who is signed in and all account entries are in the workspace menu at the top. On a phone only “More” stays there ([#570](https://github.com/yannicschuller/flowplan/issues/570)).
- Tidier settings: no grey “Off”/“None” pills next to the button that sets it up, status pills without a dot, aligned checkboxes for API tokens and a usage overview that wraps long translations ([#574](https://github.com/yannicschuller/flowplan/issues/574), [#575](https://github.com/yannicschuller/flowplan/issues/575), [#576](https://github.com/yannicschuller/flowplan/issues/576), [#577](https://github.com/yannicschuller/flowplan/issues/577), [#579](https://github.com/yannicschuller/flowplan/issues/579), [#580](https://github.com/yannicschuller/flowplan/issues/580)).
- When Flowplan runs behind more reverse proxies than configured, the log now says so once instead of silently taking the proxy's internal address ([#583](https://github.com/yannicschuller/flowplan/issues/583)).
- Polish: notification kind switches centred under their column, quieter level markers in the settings, a tidier trash and the space symbol in the sidebar at the size of its name ([#584](https://github.com/yannicschuller/flowplan/issues/584), [#585](https://github.com/yannicschuller/flowplan/issues/585), [#586](https://github.com/yannicschuller/flowplan/issues/586), [#587](https://github.com/yannicschuller/flowplan/issues/587), [#588](https://github.com/yannicschuller/flowplan/issues/588)).
- Date properties show “Remove date” and “+ Time” beside the date instead of below it, and the “Saved” cloud fades out on computers too once everything is saved ([#597](https://github.com/yannicschuller/flowplan/issues/597), [#599](https://github.com/yannicschuller/flowplan/issues/599)).
- “Related pages” no longer lists pages that only link here – “Linked from” shows them already. Callouts without the bar at the side, and “+ Tag” and “+ Property” sit closer together ([#600](https://github.com/yannicschuller/flowplan/issues/600), [#601](https://github.com/yannicschuller/flowplan/issues/601), [#602](https://github.com/yannicschuller/flowplan/issues/602)).
- A database's calendar sync now sits in the “…” menu with the other tools instead of as an icon of its own in the toolbar ([#605](https://github.com/yannicschuller/flowplan/issues/605)).
- Charts of a single colour – sparklines, single-series charts, usage rings and bars – now take the workspace’s accent colour, readable in light and dark. Charts with several series keep their colour-blind-safe palette ([#590](https://github.com/yannicschuller/flowplan/issues/590)).
- Large imports (Obsidian vaults and other ZIP exports) are written faster and no longer sit at 50 % for a long time: the progress says which page the import is at (“Preparing page 812 of 2000”), and the server keeps answering meanwhile ([#594](https://github.com/yannicschuller/flowplan/issues/594)).
- The Obsidian import takes over Obsidian’s property types (list, number, checkbox, date). Lists become multi-selects, a few recurring short values like “status: open” a select – with every value of the vault as an option. Free text stays text ([#598](https://github.com/yannicschuller/flowplan/issues/598)).
- Quick search (⌘K / Ctrl+K) opens faster in workspaces with thousands of pages, and typing in it is smoother: the sidebar and the open page are no longer rebuilt meanwhile ([#610](https://github.com/yannicschuller/flowplan/issues/610)).
- Tidier “My tasks”: the top shows only “Add a task …”, “List / Board” and “Filters” with the number of filters set; workspaces, source and due range are behind it. Filters that are set show as chips you remove one by one or all at once with “Reset” ([#612](https://github.com/yannicschuller/flowplan/issues/612)).
- “New row” and “+ New” open the new record right away instead of waiting for the server’s answer. What you type straight away is saved as soon as the record is created ([#608](https://github.com/yannicschuller/flowplan/issues/608)).
- Polish in database tables: no “0 records” above the empty state, “New row” and “Calculate” highlight only as wide as their label, the footer no longer reacts to the mouse, the icon and name in a column header sit closer, as do the versions clock and { } above a record’s content ([#606](https://github.com/yannicschuller/flowplan/issues/606)).
- A record’s ⋯ menu now says “Export as Word (DOCX)”, like “Export as Markdown (.md)” above it ([#609](https://github.com/yannicschuller/flowplan/issues/609)).
- On phones the sidebar fills the whole screen. Swiped to the left it follows your finger and closes; scrolling the page tree no longer closes it. The second close button at the top right is gone – “× Navigation” at the bottom does the same ([#617](https://github.com/yannicschuller/flowplan/issues/617), [#621](https://github.com/yannicschuller/flowplan/issues/621), [#622](https://github.com/yannicschuller/flowplan/issues/622)).
- On phones “More” sits small at the bottom left and holds only the tools, without keyboard shortcuts; theme, About Flowplan, the legal pages and Sign out are in the workspace menu at the top. Favourites and Collections start collapsed there ([#613](https://github.com/yannicschuller/flowplan/issues/613), [#616](https://github.com/yannicschuller/flowplan/issues/616), [#620](https://github.com/yannicschuller/flowplan/issues/620)).
- In the sidebar the carets for expanding and collapsing line up on the left and the buttons on the right share one column; emoji page icons are as large as the other icons ([#614](https://github.com/yannicschuller/flowplan/issues/614), [#619](https://github.com/yannicschuller/flowplan/issues/619)).

### Bug fixes

- Ticking a task off in the iPhone and iPad app no longer brings up the keyboard: the box changes without putting the caret into the text.
- In the “Move pages” dialog for several pages, “(top level)” now appears in the interface language ([#572](https://github.com/yannicschuller/flowplan/issues/572)).
- Signed-in devices show the year of the expiry date when it is not this year ([#581](https://github.com/yannicschuller/flowplan/issues/581)).
- Portuguese: more natural terms for the web clipper, emergency access, the second factor, comments and contents ([#573](https://github.com/yannicschuller/flowplan/issues/573), [#578](https://github.com/yannicschuller/flowplan/issues/578), [#582](https://github.com/yannicschuller/flowplan/issues/582), [#595](https://github.com/yannicschuller/flowplan/issues/595), [#596](https://github.com/yannicschuller/flowplan/issues/596)).
- Backups: “Back up now” at normal size, and the SFTP destination's “Sign-in” choice no longer cuts off “Private key” ([#592](https://github.com/yannicschuller/flowplan/issues/592), [#593](https://github.com/yannicschuller/flowplan/issues/593)).
- Calendar view: the selects, date field and buttons in its bar share one height and font size ([#611](https://github.com/yannicschuller/flowplan/issues/611)).
- Text typed into a new, empty page is no longer lost when content arrives from elsewhere at the same moment (such as “Turn into → Page” or a script).
- A date in a table cell is now edited in a popover beside the cell: the date, the time, “Remove date” and the time zone are no longer cut off in narrow columns and no longer spill out of the row with “+ Time”. Enter saves, Escape cancels ([#607](https://github.com/yannicschuller/flowplan/issues/607)).
- Reordering pages in the sidebar by their handle with a finger works reliably: the page lands where you let go, and no coloured drop lines stay behind – also not after a cancel or Esc ([#618](https://github.com/yannicschuller/flowplan/issues/618)).
- Document pages have one edge: the page icon, title, properties and formatting toolbar start where the text starts – no longer 26 pixels further left. The block handles sit left of it in the margin, at normal and full width and on a phone ([#603](https://github.com/yannicschuller/flowplan/issues/603)).
- Switching between long pages is quicker: the text of the page you leave is no longer rebuilt, and the new page is no longer measured several times while it is being built ([#604](https://github.com/yannicschuller/flowplan/issues/604)).

<details>
<summary>All commits</summary>

- Release notes 0.12.1: quick search opens faster, not instantly (#610) ([f022d23](https://github.com/yannicschuller/flowplan/commit/f022d23eaf0262ddb7d70c6b561d6939f193a91b))
- Obsidian import: select and multi-select properties (#598) ([3900d10](https://github.com/yannicschuller/flowplan/commit/3900d1095673b2647f65ab1ccc2eab47c7323d9d))
- Visual baselines from ubuntu-latest ([0b8f1a7](https://github.com/yannicschuller/flowplan/commit/0b8f1a75e9f98b1cbfd3f83139339c1659b29a4b))
- Release notes: #603, #604 ([488cafb](https://github.com/yannicschuller/flowplan/commit/488cafb8a07990f04a115820a58df0467bf538fb))
- Page switch: no redraw of the old text, fewer forced layouts (#604) ([97730c9](https://github.com/yannicschuller/flowplan/commit/97730c9cc3d2a342df4c00e92d303e74d046fc63))
- Document pages: head starts where the text starts (#603) ([077a08c](https://github.com/yannicschuller/flowplan/commit/077a08cfbdeafb9d2587da330be3523afbaea5c9))
- Sidebar on phones: full-width drawer, tools-only "Mehr", aligned axes, reliable touch drag (#613, #614, #616-#622) ([2b9b641](https://github.com/yannicschuller/flowplan/commit/2b9b6411462f5cf9705e5ae51953fd77536fa1c9))
- My tasks: one "Filters" button with chips for the filters set (#612) ([a2b3622](https://github.com/yannicschuller/flowplan/commit/a2b3622ebcb7e4e6d37a51127aa0ae9a2d1f6341))
- Date popover on phones, refused new record as a toast (#607, #608) ([396aefe](https://github.com/yannicschuller/flowplan/commit/396aefe401cc2d147f70f02c50abfb6cbe40b5b7))
- Import progress test: the last prepared page reaches the end of the prepare share (0.8) ([b0d7e25](https://github.com/yannicschuller/flowplan/commit/b0d7e25662277879b64f0929ecb4bcf48c399486))
- Quick search opens without re-rendering the workspace (#610) ([1083df0](https://github.com/yannicschuller/flowplan/commit/1083df0c47757e460a2596deabfb29f2c68c6f6e))
- Import progress test: on PostgreSQL, wait for the progress written beside the transaction ([b200417](https://github.com/yannicschuller/flowplan/commit/b200417dbb6624f2d34de9aa4b0828db303ccf48))
- Widgets: 4 KB for the task and page lists, and the overdue count of tasks ([4f8a8c8](https://github.com/yannicschuller/flowplan/commit/4f8a8c83dd3efe11ed676259fbfd051d6960a6ad))
- Import: faster write phase with real progress (#594) ([1976a3f](https://github.com/yannicschuller/flowplan/commit/1976a3f92f2f6fd5b0e4547764b09df88035821f))
- Documents: keep text typed into a blank page that content from scratch replaced ([5a1e06f](https://github.com/yannicschuller/flowplan/commit/5a1e06fcf2c903abf53be513a9f0e480e01d8397))
- Quality budgets: the workflow and monitoring pages 4 KB more for #589/#590 ([74100ec](https://github.com/yannicschuller/flowplan/commit/74100ec8fe66d5313c68ba90bed8dfb4b422a1dc))
- Release notes and help docs: #606–#609 ([1a0fa3a](https://github.com/yannicschuller/flowplan/commit/1a0fa3ad036b0cfaa74e55587563e344aff47f58))
- API: text PostgreSQL cannot store (a NUL character) is a 400, not a 500 ([5acedf7](https://github.com/yannicschuller/flowplan/commit/5acedf7b2b23c94864aa19e191f9360bfd7d95de))
- Sidebar symbols per person, single-colour charts in the accent, own logo colour (#589, #590, #591) ([2f6ff0e](https://github.com/yannicschuller/flowplan/commit/2f6ff0e36ac1eb5fed9dc795e3247149b09059ed))
- Browser spec: the sidebar's space symbol is 22px since #588 ([1f3b6d1](https://github.com/yannicschuller/flowplan/commit/1f3b6d12aaac9703dafc3df5af3d38df45dd3f34))
- Tests: a real AsyncLocalStorage for Next's request scope in every run ([f507884](https://github.com/yannicschuller/flowplan/commit/f507884309b4ddf9a722f716f5057930c272c7ab))
- Database table: footer polish, date popover, instant new record (#606, #607, #608) ([d446c4e](https://github.com/yannicschuller/flowplan/commit/d446c4ee9019ac318e6eb663e9683b0f8c54a2fd))
- Calendar view: one compact control size in its bar (#611) ([333e040](https://github.com/yannicschuller/flowplan/commit/333e0402ba289850b1b19ef6f3f2a668df7282d3))
- Record menu: "Export as Word (DOCX)" (#609) ([135ca1f](https://github.com/yannicschuller/flowplan/commit/135ca1fb46e510cb49bea8796cea77baefdb8d1f))
- Database: Calendar sync in the "⋯" menu (#605) ([f688a1c](https://github.com/yannicschuller/flowplan/commit/f688a1c0f72b68430d8ef22095ca650244994736))
- Related pages without backlinks, callouts without the side bar, tag/property buttons closer (#600–#602) ([f2241aa](https://github.com/yannicschuller/flowplan/commit/f2241aa80fc43c4cf10c84f9c75055856f879722))
- Date properties inline, quiet save cloud on wide screens (#597, #599) ([a46fc83](https://github.com/yannicschuller/flowplan/commit/a46fc83d7927f2ec700c90664f581950b0c20dbd))
- Error details: report 5xx errors as GitHub issues, weekly error digest ([90dd5a8](https://github.com/yannicschuller/flowplan/commit/90dd5a84d36d4f1a091049246ac6c0d7460f63d4))
- Backups and pt texts: #592, #593, #595, #596 ([3e5a964](https://github.com/yannicschuller/flowplan/commit/3e5a9640f755ec799b800c6966ec8c9cca97815a))
- Release notes: UI polish #584–#588 ([b31578d](https://github.com/yannicschuller/flowplan/commit/b31578d73e21c2200e1c01970e26556d4bef5eea))
- Tests: property-based tests of parsers and formats ([94f438c](https://github.com/yannicschuller/flowplan/commit/94f438cda5b49a8cc2a5a517a7c7b7363c5f11f7))
- Database CSV: text with ";", tabs or "|" keeps the comma delimiter ([ec39fd8](https://github.com/yannicschuller/flowplan/commit/ec39fd8f38aa757fcd2a9e4cd7d050438f41607b))
- Pages from files: the title is cut without halving an emoji ([58d86de](https://github.com/yannicschuller/flowplan/commit/58d86de516fc9ec3d27a8f2dc3ee3fab2892cca9))
- Uploads: sanitizeFileName gives safe names and is idempotent ([ba9a52c](https://github.com/yannicschuller/flowplan/commit/ba9a52c169d4ea4ada5a2987e0e888cd53971a3f))
- Markdown: code with "\\|" in a table cell comes back as code ([d0d847a](https://github.com/yannicschuller/flowplan/commit/d0d847a3fe64c51c002e7d4184b9177852884fa4))
- Markdown export: a paragraph of only "#", "+" or "1." ([54510ca](https://github.com/yannicschuller/flowplan/commit/54510ca994fa4cfbe4d0a9b037c2c59bcb55ce9f))
- Markdown export: "!" and "^" right before a link ([a9dc967](https://github.com/yannicschuller/flowplan/commit/a9dc96765edf2925d11e478b3d4a604ac6255f74))
- Markdown export: Unicode spaces at a block's ends, line separators ([c5eb34e](https://github.com/yannicschuller/flowplan/commit/c5eb34e024452da95f92646c0fe79d39c0506d1d))
- Markdown export: lists of the same kind one after the other stay apart ([f60cdc9](https://github.com/yannicschuller/flowplan/commit/f60cdc9e4c16536e009d22734d66d9bbdde035e5))
- Markdown export: delimiters next to letters, links and emoji ([98db1b4](https://github.com/yannicschuller/flowplan/commit/98db1b4976e24feabecfbb595ce135d8972b98c3))
- Markdown export: runs that share a mark side by side keep it ([7d5cd8c](https://github.com/yannicschuller/flowplan/commit/7d5cd8c5935f46cca53b973de5908e8c82ceded8))
- Tests: fast-check for property-based tests ([7dca455](https://github.com/yannicschuller/flowplan/commit/7dca4558dacf4fd45641a255abac7899e729519e))
- UI polish: #584–#588 ([66ff7de](https://github.com/yannicschuller/flowplan/commit/66ff7ded1fd1cd1b04102c1b0183ee9494fa053d))
- Release notes: #583 without the variable name ([b8eadbe](https://github.com/yannicschuller/flowplan/commit/b8eadbec9939daa6920d2bfe670222e9f3e04449))
- Client address: warn once when an internal proxy address is taken (#583) ([9384e53](https://github.com/yannicschuller/flowplan/commit/9384e53964f678ad48a7af1db7e68270ba2a1053))
- Settings polish: #578–#582 ([a1bb091](https://github.com/yannicschuller/flowplan/commit/a1bb0917bb489de223d8dcdc25d04dafd5bf4935))
- Tests: API fuzzing of the commands, uploads and forms ([cffa718](https://github.com/yannicschuller/flowplan/commit/cffa7183e0fb60cc0d08428c26edd23cf97e87ce))
- Workflows: a deeply nested import is refused, not a stack overflow ([601205d](https://github.com/yannicschuller/flowplan/commit/601205d2f6cc9c9de12f9dfa7960a3e03aeda535))
- Settings polish from #573–#577 ([2b3d1c5](https://github.com/yannicschuller/flowplan/commit/2b3d1c5224d573f60cbcfff40088a2509c6ca618))
- API: an id field that is an object no longer fails a command with 500 ([0ef5339](https://github.com/yannicschuller/flowplan/commit/0ef53399123d06f841a09230b12861989ae30819))
- Uploads: a broken multipart body is a 400, not a 500 ([21e5b76](https://github.com/yannicschuller/flowplan/commit/21e5b76aaed217053b28563b03a14d728bacfa90))
- API: a body that is not JSON is a 400, not a 500 ([f461cfa](https://github.com/yannicschuller/flowplan/commit/f461cfade2a310a877f6e6ef2b287855ebb4321f))
- Move pages dialog: translate "(top level)" (#572) ([902b6d6](https://github.com/yannicschuller/flowplan/commit/902b6d60eddb9dbbd0af9d3fe4536974d93e5e07))
- Review fixes: unpublish rolled-back uploads, journal settings read once ([a45040a](https://github.com/yannicschuller/flowplan/commit/a45040a36ed70951eb8531535b7f0e67dcd26bf3))
- Gallery: the journal settings' Days tab (#571) ([6683087](https://github.com/yannicschuller/flowplan/commit/66830871ef3b05d48a4addd0d76c3b7974d7af0b))
- Journal: more automatic day title formats (#571) ([b11deee](https://github.com/yannicschuller/flowplan/commit/b11deee181ca51306cb8945b076b57b4a028da69))
- Release notes: ticking tasks without the keyboard ([b99c100](https://github.com/yannicschuller/flowplan/commit/b99c10087a758f9c7461d40711bb6de01d4f0e97))
- Browser spec: exact locators for the tick-focus spec ([88f5565](https://github.com/yannicschuller/flowplan/commit/88f556589c0a8f07e7064923b51130b00ea819a7))
- Tasks: ticking a box does not focus the editor ([f3c4383](https://github.com/yannicschuller/flowplan/commit/f3c43839ec6170954378df7367cbba5c2adc278a))
- File pages: quota tests with a whole-MB quota (PostgreSQL); help docs ([a2e1a6d](https://github.com/yannicschuller/flowplan/commit/a2e1a6d1fd3fd97a172473beba401f6008ae6fb8))
- Visual baselines from ubuntu-latest ([9347a91](https://github.com/yannicschuller/flowplan/commit/9347a91f658c353079b3000c96fe680aa4d0c3a7))
- Release notes: the sidebar without its account row (#570) ([a4b9aff](https://github.com/yannicschuller/flowplan/commit/a4b9affa43912ce8e5724972120b3d65d9fe29f8))
- Upload files straight into a space: one page per file (#569) ([480bd17](https://github.com/yannicschuller/flowplan/commit/480bd17c7cfbb5ef05abc413c7ee6a768f1ca607))
- Sidebar: drop the account row below the tools (#570) ([bd41c3d](https://github.com/yannicschuller/flowplan/commit/bd41c3d453aa0a89ab1345003a17fae78c41ec65))

</details>

## v0.12.0 – 2026-11-26

### New

- Preview for presentations and text documents: .pptx and .odp files show titles, bullet points, tables, pictures and notes slide by slide (arrow keys, buttons or a swipe), .docx and .odt files headings, lists, tables and pictures – without the exact layout, with the download ([#562](https://github.com/yannicschuller/flowplan/issues/562)).
- Your own profile picture: accounts with e-mail and password upload a picture under Settings → Account & security (PNG, JPEG, WebP or GIF, up to 2 MB) or remove it again. SSO accounts still get their picture from the identity provider ([#559](https://github.com/yannicschuller/flowplan/issues/559)).
- Pages on whiteboards: “New page” creates a document right from the board. Large page cards show the whole document, live and scrollable; a double-click or “Open beside” edits the page next to the board ([#549](https://github.com/yannicschuller/flowplan/issues/549)).
- Polish as an interface language – thanks to erykosky for the complete translation! ([#550](https://github.com/yannicschuller/flowplan/issues/550))
- Day title: in each journal's settings under “Days” you choose whether new days are named in full (“Thursday, 26 November 2026”) or just by date (“2026-11-26”). Existing and renamed days keep their title ([#560](https://github.com/yannicschuller/flowplan/issues/560)).
- Workspace as library (Settings → Workspace → General): every space appears as shelves of books, e.g. for a handbook. My tasks, Journal, Study and Graph can be hidden for everyone. Nothing is deleted; switched off, everything is as before ([#564](https://github.com/yannicschuller/flowplan/issues/564)).
- My tasks: “All workspaces” shows the tasks of all your workspaces in one list, filterable, each with its workspace. The “Board” shows the due dates as columns – drag a card to another column and it gets the matching date ([#564](https://github.com/yannicschuller/flowplan/issues/564)).
- European Portuguese as an interface language – thanks to @franciscorcastro ([#566](https://github.com/yannicschuller/flowplan/issues/566)).
- Whiteboard: “@” in sticky notes, texts and shapes links pages, whiteboards, journal days, records and people as in documents. A click opens the page, which lists the whiteboard under “Linked from” and in the graph ([#567](https://github.com/yannicschuller/flowplan/issues/567)).

### Improved

- Database sorting now always puts records without a value last – ascending and descending, e.g. records without a date when sorted by due date ([#551](https://github.com/yannicschuller/flowplan/issues/551)).
- Deleting the open page now takes you to its parent page (or the start page) instead of the trash; "Undo" brings it back ([#553](https://github.com/yannicschuller/flowplan/issues/553)).
- Space names in the sidebar are as large as the pages below them and a little bolder ([#557](https://github.com/yannicschuller/flowplan/issues/557)).
- Files dragged or pasted into a document show a placeholder with their progress (“12 MB of 48 MB”) and a cancel button where they will go; the finished file lands there, even if you have moved on to write elsewhere ([#561](https://github.com/yannicschuller/flowplan/issues/561)).
- The workspace menu at the top of the sidebar shows who is signed in and now also holds the former “⋯” account menu: theme, About Flowplan, What’s new, legal notice, privacy and, last and set apart, “Sign out” ([#565](https://github.com/yannicschuller/flowplan/issues/565)).

### Bug fixes

- The footer of e-mails now appears in French, Russian and Chinese too instead of English.
- Apple Pencil strokes in notebooks, PDF annotations and whiteboards no longer have gaps: pressure strokes are filled without holes, also in tight turns and when writing slowly ([#548](https://github.com/yannicschuller/flowplan/issues/548)).
- Empty journal days no longer stay: days of the last week that were opened from the calendar, brought back or emptied later also go with the next day; spaces, empty lines and empty tasks no longer count as an entry ([#547](https://github.com/yannicschuller/flowplan/issues/547)).
- Manage space: the space icon and the background colour now sit neatly one below the other instead of staggered side by side ([#555](https://github.com/yannicschuller/flowplan/issues/555)).
- ZIP files made on a Mac (Finder, Archive Utility) keep their accents and umlauts on import: “Diárias” no longer turns into “Dia╠ürias”, and links, embedded images and titles in Obsidian vaults with such names work ([#556](https://github.com/yannicschuller/flowplan/issues/556)).
- Markdown with tables and formulas copied from a text editor is formatted again when pasted instead of arriving line by line as raw text.
- The Notion import with an integration token no longer stops with “Notion did not answer the request”: it tries longer and with smaller queries, skips what Notion still does not deliver and lists it with the reason in the import report ([#563](https://github.com/yannicschuller/flowplan/issues/563)).
- Journal: the “Place” field shows the usual focus ring while editing instead of a blue line below it ([#568](https://github.com/yannicschuller/flowplan/issues/568)).

<details>
<summary>All commits</summary>

- Release notes: the next release is the minor 0.12.0 ([77e6066](https://github.com/yannicschuller/flowplan/commit/77e60665914ab2a5481c2031e4fc3258205b0144))
- Help docs: @ mentions on whiteboards (#567) ([df51cae](https://github.com/yannicschuller/flowplan/commit/df51cae3c7390501a21e0875798facf69d087808))
- Gallery: the mention picker scene covers the shared picker (#567) ([d63c7f7](https://github.com/yannicschuller/flowplan/commit/d63c7f75b132c22f2bc141481730013f9876dcff))
- Whiteboard: link pages with @ mentions in text (#567) ([509c2f6](https://github.com/yannicschuller/flowplan/commit/509c2f6876b26e294b501d296ead6ddcdf0e38b0))
- Journal: the Place input gets the standard focus ring (#568) ([d6a202f](https://github.com/yannicschuller/flowplan/commit/d6a202f24025eb7c5be58debba3f2346711eee6a))
- Gallery coverage: list the workspace library dialog (#564) ([2816cd1](https://github.com/yannicschuller/flowplan/commit/2816cd12b0481620f58ba4251886d7f875b0bad4))
- Polish: fix mistranslations of Deck, Mentions and Board ([2c19e2c](https://github.com/yannicschuller/flowplan/commit/2c19e2cb14e949a2c1bc296d20231107624aa1ca))
- Visual baselines from ubuntu-latest ([ce25fd9](https://github.com/yannicschuller/flowplan/commit/ce25fd9bc053675e99cbcdebeee6f67cade69198))
- Help docs: workspace menu (#565) ([ed026a1](https://github.com/yannicschuller/flowplan/commit/ed026a14a69350e23518c917e4737da1ff1cb0e4))
- Portuguese: drop the unused "Account menu" text (#565) ([4bbeec8](https://github.com/yannicschuller/flowplan/commit/4bbeec81d150e84ebaa57313952763fd23bb6e7b))
- Sidebar: the account menu joins the workspace menu (#565) ([f49d84b](https://github.com/yannicschuller/flowplan/commit/f49d84bc41a4f4720c1350e9dfd57b09f6cdfeb0))
- Portuguese: the 15 texts added since PR #566 was opened; release note ([8224256](https://github.com/yannicschuller/flowplan/commit/822425617005eb233a344feb8b47600cea1c60f7))
- Help docs: My tasks across workspaces, workspace as library (#564) ([1d99428](https://github.com/yannicschuller/flowplan/commit/1d99428044a8c9dbfa0ebfadd99740de5d7d72c0))
- Add European Portuguese (pt-PT) as an interface language ([d228f27](https://github.com/yannicschuller/flowplan/commit/d228f279cd677c27c3bc18c07779a4c819184ece))
- My tasks: all workspaces in one list and a board view (#564) ([55a48c6](https://github.com/yannicschuller/flowplan/commit/55a48c62abaadda1415b699bcfc95f196c15a0c5))
- Workspace as library: every space as shelves of books, hide sidebar places (#564) ([56e3bec](https://github.com/yannicschuller/flowplan/commit/56e3bec0ff0eaacbac0f51c4568ea885a346d365))
- French: "vous" and typographic apostrophes in the Notion import texts; workflow JS budget 1070 KB ([4837f2b](https://github.com/yannicschuller/flowplan/commit/4837f2b1dad21543c3d9dee285cab9c6c34a6b4c))
- Help docs: upload progress, office previews ([0008dea](https://github.com/yannicschuller/flowplan/commit/0008dea198b00b560a585a53ae05b91245708a1e))
- Content preview for presentations and text documents (#562) ([7da6a2f](https://github.com/yannicschuller/flowplan/commit/7da6a2f25a531fd3a103aa633281b96d077f8f32))
- Upload progress for files dropped or pasted into a document (#561) ([6d968ee](https://github.com/yannicschuller/flowplan/commit/6d968ee979a5da597791726bf852660118aaa710))
- Help docs: Notion import skips (#563) ([301ccf9](https://github.com/yannicschuller/flowplan/commit/301ccf9162b8ca474b972329bccd51dc1d6d80df))
- Notion API import: retry harder, skip what does not come (#563) ([33262d5](https://github.com/yannicschuller/flowplan/commit/33262d544097915f69aa72c99cfc14a9a2c04c3c))
- Visual baselines from ubuntu-latest ([6d189d9](https://github.com/yannicschuller/flowplan/commit/6d189d948cfc88170c1a4fa21b02869b74bb4a0b))
- Help docs: profile picture and journal day title ([2789786](https://github.com/yannicschuller/flowplan/commit/2789786a335733ea1b9ddb72668f26b7412598ae))
- Add a per-journal "Day title" option: long or ISO date (#560) ([13d99de](https://github.com/yannicschuller/flowplan/commit/13d99de44b8dd844640308dd4c45e10f47d8ee1d))
- Upload and remove an own profile picture for local accounts (#559) ([eee5955](https://github.com/yannicschuller/flowplan/commit/eee59557ca45e32dd16b7b6b7053e4577d745fa9))
- Inactivity message: explanation below the "Not available" label (#558) ([409a42f](https://github.com/yannicschuller/flowplan/commit/409a42fcdf3d05fe0f4365f1df2efd68255a343a))
- Browser specs: the language menus list Polski ([1940298](https://github.com/yannicschuller/flowplan/commit/1940298c3cfa348b9b6e1291559d5bbcbe91439e))
- Convert Markdown pasted with line-wrapping clipboard HTML ([dcf1c96](https://github.com/yannicschuller/flowplan/commit/dcf1c967d0e1e8aba378abe03326118c586a62ed))
- Sidebar: space names at 13 px like their pages (#557) ([aec60e2](https://github.com/yannicschuller/flowplan/commit/aec60e24f15966111e18ec18cd7406a4bccb39c4))
- Polish: the six texts added since PR #550; release note ([5352109](https://github.com/yannicschuller/flowplan/commit/5352109ad5e7c88eb1f85a9967a697d337d75b8e))
- Prepare for Polish; widget test across midnight; document JS budget ([d4c02a6](https://github.com/yannicschuller/flowplan/commit/d4c02a68b2ed306f92243a55ed345e9d61b52092))
- Import: decode macOS ZIP names as UTF-8 and normalise to NFC (#556) ([02326c6](https://github.com/yannicschuller/flowplan/commit/02326c6aad971673300cc03f521501be070fea0d))
- Space dialog: icon and background colour aligned (#555) ([472b51c](https://github.com/yannicschuller/flowplan/commit/472b51c8b538e4ab24340119e9af4cc3785590b4))
- /issue: hosted users wait for the next release, not the beta ([e04c3de](https://github.com/yannicschuller/flowplan/commit/e04c3dea0bb4339b4506230edf251f05cad80ca2))
- Tests: empty values sort last (#551) ([6c5d702](https://github.com/yannicschuller/flowplan/commit/6c5d70251b9f84f7880ddeec20f20fe332eecb3c))
- Deleting the open page leads to its parent, not the trash (#553) ([472cb94](https://github.com/yannicschuller/flowplan/commit/472cb9432ed64117e57f651d8ee7730dce9818b0))
- Use plural verbs in the count-led import sentences ([beaace1](https://github.com/yannicschuller/flowplan/commit/beaace1f14a4b77d1d8508f7801a4fdc5f493a09))
- Translate one more AFFiNE import sentence the sweep found ([21e54b3](https://github.com/yannicschuller/flowplan/commit/21e54b37e59aa083f73bd9dcc102f65559bb0b84))
- Fix placeholders and finish skipped Polish texts ([65dfad5](https://github.com/yannicschuller/flowplan/commit/65dfad5221bc1c2621a80e290de6665af1443fb0))
- Help docs: pages on whiteboards (#549) ([a630a2e](https://github.com/yannicschuller/flowplan/commit/a630a2e410a815728ca5505ac935844f01e6b0e2))
- Pages on whiteboards: new page, whole document on cards, edit beside (#549) ([cf0863d](https://github.com/yannicschuller/flowplan/commit/cf0863daee948e7be109a89e8fc707e260145e4a))
- Database sorting: empty values always last (#551) ([2a79984](https://github.com/yannicschuller/flowplan/commit/2a7998484c02ac862bdb5e285e0cd5b445433823))
- Add Polish as an interface language ([d29b967](https://github.com/yannicschuller/flowplan/commit/d29b96740577bd01949639d6f3ddbb2a9e3e3498))
- Help docs: journal empty days (#547) ([f1b76e7](https://github.com/yannicschuller/flowplan/commit/f1b76e7dbf335c40b29ef50bf444ae581f9010de))
- Journal: tidy away empty days that used to stay (#547) ([bd9f6ad](https://github.com/yannicschuller/flowplan/commit/bd9f6ad2b3acba51ebd8cdfe2383be8bfb7e9061))
- Settings start: instance tiles fit on phones ([c070da8](https://github.com/yannicschuller/flowplan/commit/c070da8d2ad00eaf72a7ee5bcd90b02a3dabe214))
- Fill Apple Pencil strokes without gaps (#548) ([eaf1e16](https://github.com/yannicschuller/flowplan/commit/eaf1e16da53b9afb6ddd4edb7fad73d2c37a26a5))
- E-mail footer in French, Russian and Chinese ([4f3b17f](https://github.com/yannicschuller/flowplan/commit/4f3b17f79925414e12b189c21984a4804acb4e6f))

</details>

## v0.11.6 – 2026-11-25

### New

- Number properties with their own unit, e.g. kg or m – also in sums; the values stay numbers ([#522](https://github.com/yannicschuller/flowplan/issues/522)).
- Published pages show their title, the start of their text and their cover in messenger and social network previews – behind a password only the general preview ([#531](https://github.com/yannicschuller/flowplan/issues/531)).
- Settings and administration are one screen: one sidebar, a start page with storage, AI and your setup, for admins with live charts of the instance (active people, requests, AI, storage, errors, server, accounts, sign-ins, backups) – and previews in the sections ([#532](https://github.com/yannicschuller/flowplan/issues/532)).
- Person properties can hold several people: with “Several people” in the property's settings you pick members as chips with a search; the board shows a record under each of its people, and the notification goes only to people newly added ([#535](https://github.com/yannicschuller/flowplan/issues/535)).
- A journal can go into your favourites as “<journal> – Today” with “Add today to favourites” (page menu): the link always opens the current day and moves on at midnight – separate from the journal page's own favourite ([#537](https://github.com/yannicschuller/flowplan/issues/537)).
- Choose the AI model yourself: when your plan or group allows several models (“Up to Opus – your choice”), pick one in the AI panel or under Settings → AI. The administration sets whether you start on the smallest or the most capable; workflows use the most capable ([#538](https://github.com/yannicschuller/flowplan/issues/538)).

### Improved

- Writing alone in a document saves after a short pause in typing (2 s, at the latest every 10 s while typing on) instead of all the time; ticking off, status changes and leaving the page save at once ([#515](https://github.com/yannicschuller/flowplan/issues/515)).
- Database pickers are grouped by space; databases with the same title show where they are, e.g. “Notes · Family” ([#520](https://github.com/yannicschuller/flowplan/issues/520)).
- The save status at the top right shows only the cloud while you type (check when saved, arrow while saving); text appears only when something needs attention ([#527](https://github.com/yannicschuller/flowplan/issues/527)).
- Published and link-shared pages take the page icon position, font and strike-through of done tasks from the person who shares them; changeable in the Web tab ([#526](https://github.com/yannicschuller/flowplan/issues/526)).
- Record properties are compact: values as text and chips with a type icon, edited with a click in a small panel (a sheet on phones) ([#519](https://github.com/yannicschuller/flowplan/issues/519)).
- The link dialog edits a link's text and address together ([#530](https://github.com/yannicschuller/flowplan/issues/530)).
- Security: incidents can be searched and filtered by open, resolved and severity, in pages with “Load more”.
- New inbox: grouped by day and type, compact rows with the person, page and start of a comment, similar ones collapsed, incidents with severity and “View incident”. Read and remove on hover (phones: ⋯), also for several at once; “Load older”; texts in your language.
- With “Open tasks: copy”, a continued task keeps its box (open or in progress) on its day, with a small ➔ on the corner – “Continued on …”. It stays when you change the status there and still does not count as open ([#536](https://github.com/yannicschuller/flowplan/issues/536)).
- Settings: “Active people and server load” is back – people, CPU and RAM in one wide chart on top of “Instance at a glance”. Restarts come in pages (20, “Load more”) and can be filtered to unexpected ones.
- Formulas from the keyboard: Backspace after a formula and the arrow keys open it for editing instead of deleting or skipping it; at its edges the arrow keys lead back out. The editor appears right at the formula ([#541](https://github.com/yannicschuller/flowplan/issues/541)).
- Polish: pen, highlighter, eraser and laser in one row with the colours in a single line; flashcards larger on phones; Markdown export without pages has “Choose pages” right in the notice, and “Refresh” sits level with the title.
- Records and My tasks: “Related pages” folds (folded with its count), recurrence and repeating task show only once set (otherwise in the date’s menu), several reminders name their date. On phones: filters in one row, the rest and the due range as a sheet.
- Boards are calmer: groups without grey column backgrounds, slightly more compact cards; the target column is lightly tinted while you drag. “No group” only appears when a card has no group or while you drag one.

### Bug fixes

- Backups and Markdown exports to S3 are uploaded with a known size: S3 servers that require Content-Length (VersityGW, AWS) rejected them with HTTP 411. Stored errors now also name their cause ([#518](https://github.com/yannicschuller/flowplan/issues/518)).
- “New in Flowplan” fits its window in the iOS app again.
- Date columns in tables start as wide as their format needs; dragged narrower, the date ends in “…” instead of being cut off ([#523](https://github.com/yannicschuller/flowplan/issues/523)).
- “Publish on the web” also works in reading mode; when the switch is disabled, the reason is shown below it ([#524](https://github.com/yannicschuller/flowplan/issues/524)).
- Shared pages say in a full sentence what the link allows (“With this link you can read this page.”); printouts and PDFs leave that part out ([#525](https://github.com/yannicschuller/flowplan/issues/525)).
- “Recurrence” and “Repeating task” only appear where they apply and hide with the empty properties ([#521](https://github.com/yannicschuller/flowplan/issues/521)).
- Titles of type date, number, select and more can be typed in the record (“23.11.2026”, “1,234.5 kg”); input that doesn't fit is explained at the field ([#529](https://github.com/yannicschuller/flowplan/issues/529)).
- Present opens the slides even when a browser extension changes full screen, instead of stopping with “Something went wrong” ([#533](https://github.com/yannicschuller/flowplan/issues/533)).
- Jira export: callouts become coloured panels that Jira renders, instead of literal {info} … {info} text ([#534](https://github.com/yannicschuller/flowplan/issues/534)).
- The probing rule counts only different refused requests: signed-out tabs and deleted records no longer raise an incident.
- In the iPhone and Android app, the “Flowplan could not be loaded completely” message now has “Switch server”: if your server moved to a new address, it takes you straight to the app's server switcher ([#539](https://github.com/yannicschuller/flowplan/issues/539)).
- New tab: screens such as My tasks, Inbox or Settings picked in the quick search after the tab bar's "+" open in the new tab instead of the current one ([#542](https://github.com/yannicschuller/flowplan/issues/542)).
- With a mouse or finger, no blue focus ring shows on menu items or on the "⋯" after a menu closes any more; with the keyboard it stays.
- Over the sidebar, menus and buttons the mouse shows the arrow instead of the text cursor, and whole page rows the hand; cards no longer jump up on hover, and documents do less work while the mouse moves ([#543](https://github.com/yannicschuller/flowplan/issues/543), [#544](https://github.com/yannicschuller/flowplan/issues/544), [#545](https://github.com/yannicschuller/flowplan/issues/545), [#546](https://github.com/yannicschuller/flowplan/issues/546)).

<details>
<summary>All commits</summary>

- Spec: block selection clicks until the caret is in Alpha after the move ([029022f](https://github.com/yannicschuller/flowplan/commit/029022fcf287e51f02b26b4383fbf45d8baa2b6d))
- Spec: meeting attendees search a name no other member's name contains ([250e3e7](https://github.com/yannicschuller/flowplan/commit/250e3e7f9fe78dfa77592ae970d35b78a7bd5649))
- Help docs: default model of a choice rule (#538) ([8231859](https://github.com/yannicschuller/flowplan/commit/82318599cdf0de4c2694388fe489e6f6677ee364))
- AI: the administration chooses the default of a model choice – smallest or most capable ([b2efede](https://github.com/yannicschuller/flowplan/commit/b2efede2fb879b5ca7d9b021279dafe7d89146dc))
- Calmer pointer: arrow over chrome, no hover lifts, fewer move handlers ([1fab547](https://github.com/yannicschuller/flowplan/commit/1fab54730b0b1cca8549053ab598098f3425269e))
- Visual baselines from ubuntu-latest ([87ade7c](https://github.com/yannicschuller/flowplan/commit/87ade7c1dbe33d403b7251537d3702790d1f3a86))
- Help docs: board "No group" ([7860fa5](https://github.com/yannicschuller/flowplan/commit/7860fa546dcce8f92b421f30fdbe3d5f232dbc99))
- Design review: Databases – board groups without filled columns, compact cards, "No group" only when needed ([31297e9](https://github.com/yannicschuller/flowplan/commit/31297e9692ed482f6aa50b8f0b95fc4b3a4739f0))
- Help docs: records and My tasks design review ([b62aef6](https://github.com/yannicschuller/flowplan/commit/b62aef6feeea456f3a6431fe057ddbd428274a0e))
- Design review: Records & My tasks – related pages fold, recurrence rows only when set, phone filters in one row ([dc65daf](https://github.com/yannicschuller/flowplan/commit/dc65dafa2527bd63eda4ed60a926eae231426676))
- No focus ring on menu items and menu buttons when used with a pointer ([41afa9b](https://github.com/yannicschuller/flowplan/commit/41afa9b4935e08a926c083ffe5138f152348f0a2))
- Design review: Whiteboard, Flashcards, Export – one drawing switch, taller cards, plain empty state ([cd553b0](https://github.com/yannicschuller/flowplan/commit/cd553b0f210fddcf211afc77406f8a389ac661d5))
- Help docs: formulas from the keyboard (#541) ([b3ba69a](https://github.com/yannicschuller/flowplan/commit/b3ba69a2dfdbf5fd8f00f9a4ecbf1b967265ec76))
- Help docs: model choice (#538) ([dfa0f1c](https://github.com/yannicschuller/flowplan/commit/dfa0f1c3d8afb1c188b2816ea7356198e17b4899))
- Formulas from the keyboard: Backspace and arrows open them in place (#541) ([cdf4e14](https://github.com/yannicschuller/flowplan/commit/cdf4e14745ad2b288379f710712d2686c1ebb5f6))
- New tab: screens picked in the quick search open in the new tab (#542) ([ced2de1](https://github.com/yannicschuller/flowplan/commit/ced2de15abae1d0921e920bbe4614fce233c30a5))
- AI: choose the model yourself among those your plan or group allows (#538) ([ee5e6e1](https://github.com/yannicschuller/flowplan/commit/ee5e6e10cc23368bd55917150e0067279ff4b535))
- Help docs: switch server (#539) ([c36f1f5](https://github.com/yannicschuller/flowplan/commit/c36f1f500fe190134fbb8940af46af31223e4c07))
- Stale-copy message: "Switch server" inside the app (#539) ([01e17bf](https://github.com/yannicschuller/flowplan/commit/01e17bfced8f133bd350e704b8280e4c6db8373e))
- Restarts counts in portable SQL; person picker spec types the full name ([8ff2827](https://github.com/yannicschuller/flowplan/commit/8ff2827547e1129fa87bcd291a7c54e8f91f0a2b))
- French: "par ex." in the incident search hint ([1e790e9](https://github.com/yannicschuller/flowplan/commit/1e790e90d4e828676178085466944ed53f61aeca))
- Help docs: server load chart, restarts paging ([a7b3a16](https://github.com/yannicschuller/flowplan/commit/a7b3a16076455cb58fe1276b9da880ca7434829a))
- Admin: "Aktive Personen und Serverlast" back on top; restarts in pages ([867f734](https://github.com/yannicschuller/flowplan/commit/867f7345fc34164001c9d90cfbac0606e1d6d139))
- Quality: JS budgets after #535 and the new inbox (+8 KB database, +2 KB home) ([f607959](https://github.com/yannicschuller/flowplan/commit/f607959869db4e2ffb308afb2dbc96c35a80ec3c))
- Help docs: today of a journal as a favorite (#537) ([0c1e9d3](https://github.com/yannicschuller/flowplan/commit/0c1e9d3b5c61099988132d6a6a1abe5ac93c9c2f))
- Journal "Today" link as a favourite of its own (#537) ([1160a81](https://github.com/yannicschuller/flowplan/commit/1160a81237f382a80a3598f3abe3bbc08689ad89))
- Help docs: continued journal tasks (#536) ([1b4d130](https://github.com/yannicschuller/flowplan/commit/1b4d1301014fb8831e48b3441e735d5c5e5dc952))
- Journal: keep the original task status on source days (#536) ([5a87f1e](https://github.com/yannicschuller/flowplan/commit/5a87f1ea55f4243a10f065742b4e9e57a1b50325))
- Help docs: the new inbox ([51fb3a2](https://github.com/yannicschuller/flowplan/commit/51fb3a203c337e23bba73e4d726731f255d32e60))
- New inbox: grouped by day and type, structured notifications ([9fb67a5](https://github.com/yannicschuller/flowplan/commit/9fb67a575d9c1ec41faaab643f7035b05b71f7aa))
- Help docs: several people in a Person property (#535) ([846e07a](https://github.com/yannicschuller/flowplan/commit/846e07abad95bb00f1b1706de2ff926057271c32))
- Person property: allow several people per record (#535) ([1021bf0](https://github.com/yannicschuller/flowplan/commit/1021bf0214f4902e96884bc1f95d9288509feb74))
- Help docs and release notes: incidents search, probing rule ([7b6d96f](https://github.com/yannicschuller/flowplan/commit/7b6d96f734bf68e0ebbcd8330378dceffbd563f9))
- Incidents: search, filters and pages; probing counts different requests only ([f2f23e0](https://github.com/yannicschuller/flowplan/commit/f2f23e041c58f37c223e7ad9328fda52261515bb))
- Present never fails on full screen (#533); Jira callouts as panels (#534) ([bf759f5](https://github.com/yannicschuller/flowplan/commit/bf759f582ec4633d71584473b1107a6c5d7f5389))
- CI after #532: JS budgets for the one settings screen, two steady tests ([8aff1c5](https://github.com/yannicschuller/flowplan/commit/8aff1c5d9fe118860a03ff743dcc0ec92498d933))
- Visual baselines from ubuntu-latest ([855599e](https://github.com/yannicschuller/flowplan/commit/855599eb7332a2cd31a5ff2e51f2c9a802b94a89))
- Settings: fix CI after #532 ([c80caba](https://github.com/yannicschuller/flowplan/commit/c80caba4a6010c45e4d104b364b551c953688bba))
- Help docs and release notes: #532 ([79b918b](https://github.com/yannicschuller/flowplan/commit/79b918bdb970ed24341835c218f6753421b37ea5))
- Settings start page: live panels of the instance on top (#532) ([3b74823](https://github.com/yannicschuller/flowplan/commit/3b74823d3c1ced61b67bc25e76091e3c3dad2bfb))
- Settings: the instance's general section is called Allgemein / General (#532) ([f8c0c87](https://github.com/yannicschuller/flowplan/commit/f8c0c8790c41912fbdb7e93b289e904255363468))
- Gallery: a scene for editing a record property (#519) ([fd863be](https://github.com/yannicschuller/flowplan/commit/fd863be38463644a6d45f737992d5baef27f302f))
- Docs: settings architecture for the one settings screen (#532) ([16bf032](https://github.com/yannicschuller/flowplan/commit/16bf032b01e03100841fdb45ab190512d75e69c9))
- Settings start page: monitoring tile counts like the live strip (#532) ([fa1f59e](https://github.com/yannicschuller/flowplan/commit/fa1f59e8ecdcc2bd7b95687e0e87874f6b1c70dc))
- Browser specs, gallery and quality check for the one settings screen (#532) ([dfcfe60](https://github.com/yannicschuller/flowplan/commit/dfcfe60f2a4e08b049217bbd6a2ade610c76779e))
- Texts: "Einstellungen → Instanz → …" instead of "Administration → …" (#532) ([b7f9112](https://github.com/yannicschuller/flowplan/commit/b7f91125677dd33f05467723feee72fd56554eed))
- Settings: one screen with one sidebar and a graphical start page (#532) ([3caee07](https://github.com/yannicschuller/flowplan/commit/3caee070ffc60a9956efd0e8ba2381462de8856b))
- Settings addresses for the instance: #settings/instance/<section> (#532) ([6f09ed2](https://github.com/yannicschuller/flowplan/commit/6f09ed264ac52180db47c22295554070540bdcdd))
- Limits file: accept the plan key "creem" from flowplan-billing ([f9d0df8](https://github.com/yannicschuller/flowplan/commit/f9d0df8d48503e80ef84432215d0a5c698aa161b))
- Published pages: title, excerpt and cover in link previews (#531) ([8a064d2](https://github.com/yannicschuller/flowplan/commit/8a064d2df2e2962a6bbab0dfcc8c8b58252bc940))
- Help docs and release notes: #530 ([99a1ae3](https://github.com/yannicschuller/flowplan/commit/99a1ae3dbda5b4ee07b8477ea3d69dfe5de7a188))
- Link dialog: edit the link's text together with its address (#530) ([3c15a77](https://github.com/yannicschuller/flowplan/commit/3c15a776baf164266c0081208e81146eb31507ca))
- Spec: number unit in the compact record view (#519, #522); release notes #529 ([a817d22](https://github.com/yannicschuller/flowplan/commit/a817d2292c2363af5b22bede475a9cd18e2c17b7))
- Record view: titles of every type can be typed – dates, numbers and more (#529) ([8548d90](https://github.com/yannicschuller/flowplan/commit/8548d90b0c381cfe8b66e31fb4c609b3bb79e704))
- Help docs and release notes: #519, #521 ([2415a0f](https://github.com/yannicschuller/flowplan/commit/2415a0f5818e7300946af0b4874aa5be5135118b))
- Merge fix: number formatting in the record view uses the field's unit (#519, #522) ([bb68d7c](https://github.com/yannicschuller/flowplan/commit/bb68d7ceccf03aa918288773dc01a8859a043fa8))
- Record view: recurrence and repeating task only where they apply (#521) ([2e8f495](https://github.com/yannicschuller/flowplan/commit/2e8f495d2077a52fc6410b21599df8ffa7c9b012))
- Compact record properties: values as text and chips, editor on click (#519) ([a9d3927](https://github.com/yannicschuller/flowplan/commit/a9d3927f949b4f6691af06c541c48c9983d774cb))
- Issue skill: replies in the first person singular, not "we" ([942ab5c](https://github.com/yannicschuller/flowplan/commit/942ab5cb8d9da2e758725400f1582fef23f13288))
- Help docs and release notes: #526, #527 ([e42944c](https://github.com/yannicschuller/flowplan/commit/e42944c8ac98898bae78b1866039b3eed51f45f9))
- Save status: only the cloud while typing, words when attention is needed (#527) ([107d165](https://github.com/yannicschuller/flowplan/commit/107d1652c2abb704d92c3f2b4ec7f947a424dba6))
- Shared and published pages follow the publisher's page appearance (#526) ([ee12604](https://github.com/yannicschuller/flowplan/commit/ee12604a50a2e5432d2e5ae7379669dfa38e318f))
- Shared pages: what the link allows in a full sentence, and not in printouts (#525) ([0590a37](https://github.com/yannicschuller/flowplan/commit/0590a37940e5631166fdd2db845b7529005519e1))
- Help docs: publishing on its own page (#524) ([dc2fc66](https://github.com/yannicschuller/flowplan/commit/dc2fc660e5cb2bcc410c716b6cac4999b1e6a711))
- Share dialog: publishing works in reading mode, a disabled switch says why (#524) ([514bcb1](https://github.com/yannicschuller/flowplan/commit/514bcb1825cb790a38b1a62c71f674d65f0d3db8))
- Release notes: date columns (#523) ([89509f9](https://github.com/yannicschuller/flowplan/commit/89509f9f36f10bee237a301c33cdd9235fbd5890))
- Table: date columns can be narrowed; default width fits the date format (#523) ([c6ea57c](https://github.com/yannicschuller/flowplan/commit/c6ea57c4576c3cef98d9c741a0d5d347a1183880))
- Help docs and release notes: number units (#522) ([b611969](https://github.com/yannicschuller/flowplan/commit/b611969b026675184aba7036b7275c1f26b6c4a0))
- Number properties: own unit, e.g. kg or m (#522) ([475d1e6](https://github.com/yannicschuller/flowplan/commit/475d1e67ef57463dea4d3829406d8baa80038921))
- Help docs and release notes: database pickers by space (#520), saving after a pause (#515) ([9529d74](https://github.com/yannicschuller/flowplan/commit/9529d742a58355c9d4ca6c4ec874780008102546))
- Editor alone: save after a 2 s pause in typing, at the latest every 10 s (#515) ([02bea33](https://github.com/yannicschuller/flowplan/commit/02bea3379ddf56c65f4d170823d1d1f0b8960ad1))
- Database pickers: grouped by space, duplicates with their location (#520) ([d20f3fb](https://github.com/yannicschuller/flowplan/commit/d20f3fb33fc5ef1f46c03446783925b8b7bd8dd4))
- "Neu in Flowplan": notes no wider than the sheet on iOS ([3917ebb](https://github.com/yannicschuller/flowplan/commit/3917ebb6776276425e13635326cf002c7c44b3a5))
- S3: requests carry their body's length; backup errors name their cause (#518) ([105e4a2](https://github.com/yannicschuller/flowplan/commit/105e4a25884a59b33fdc93c1c9824dcce12af84c))

</details>

## v0.11.5 – 2026-11-24

### Security

- Security update for workflows and database rules: dry runs also respect private records, protected properties, journal PINs and encrypted spaces, runs stay with their person, and tokens without the AI permission start no AI steps. Updating is recommended ([#471](https://github.com/yannicschuller/flowplan/issues/471), [#482](https://github.com/yannicschuller/flowplan/issues/482), [#489](https://github.com/yannicschuller/flowplan/issues/489), [#502](https://github.com/yannicschuller/flowplan/issues/502), [#503](https://github.com/yannicschuller/flowplan/issues/503), [#509](https://github.com/yannicschuller/flowplan/issues/509)).
- Detached and next occurrences of a series keep their access and grants; the timeline, calendar, reminders and two-way relations respect protected properties and records ([#486](https://github.com/yannicschuller/flowplan/issues/486), [#487](https://github.com/yannicschuller/flowplan/issues/487), [#488](https://github.com/yannicschuller/flowplan/issues/488), [#490](https://github.com/yannicschuller/flowplan/issues/490), [#496](https://github.com/yannicschuller/flowplan/issues/496)).
- Flashcard exports, home statistics, AI properties, AI plans and emergency access no longer show anything from records, properties or databases the person may not see ([#472](https://github.com/yannicschuller/flowplan/issues/472), [#479](https://github.com/yannicschuller/flowplan/issues/479), [#483](https://github.com/yannicschuller/flowplan/issues/483), [#491](https://github.com/yannicschuller/flowplan/issues/491), [#497](https://github.com/yannicschuller/flowplan/issues/497), [#498](https://github.com/yannicschuller/flowplan/issues/498), [#499](https://github.com/yannicschuller/flowplan/issues/499)).
- The web clipper and “changed since your visit” respect protected properties, locked bookmark databases and private records ([#506](https://github.com/yannicschuller/flowplan/issues/506), [#507](https://github.com/yannicschuller/flowplan/issues/507), [#508](https://github.com/yannicschuller/flowplan/issues/508)).
- Workspace owners still manage other members' private spaces but can no longer open them to the team or give themselves rights on them; share-link comments and meeting recordings of private records stay where they belong, and whiteboard drawings take only numbers as device sizes ([#473](https://github.com/yannicschuller/flowplan/issues/473), [#476](https://github.com/yannicschuller/flowplan/issues/476), [#480](https://github.com/yannicschuller/flowplan/issues/480), [#477](https://github.com/yannicschuller/flowplan/issues/477)).
- Sign-in and access: moving an instance needs a fresh sign-in, the LDAP contacts directory is open only to people the organisation invited, blocked addresses also apply to requests with a body, and every sign-out removes the offline copy ([#474](https://github.com/yannicschuller/flowplan/issues/474), [#475](https://github.com/yannicschuller/flowplan/issues/475), [#481](https://github.com/yannicschuller/flowplan/issues/481), [#484](https://github.com/yannicschuller/flowplan/issues/484), [#501](https://github.com/yannicschuller/flowplan/issues/501), [#505](https://github.com/yannicschuller/flowplan/issues/505)).
- Stability: Office, spreadsheet and Anki files are read in linear time, requests stop at their size limit, and at most two exports or imports per account and three open recordings per person run at the same time ([#470](https://github.com/yannicschuller/flowplan/issues/470), [#478](https://github.com/yannicschuller/flowplan/issues/478), [#485](https://github.com/yannicschuller/flowplan/issues/485), [#492](https://github.com/yannicschuller/flowplan/issues/492), [#493](https://github.com/yannicschuller/flowplan/issues/493), [#494](https://github.com/yannicschuller/flowplan/issues/494), [#495](https://github.com/yannicschuller/flowplan/issues/495), [#504](https://github.com/yannicschuller/flowplan/issues/504)).
- Quick capture from the phone, widgets and the desktop no longer writes into features switched off in the administration ([#500](https://github.com/yannicschuller/flowplan/issues/500)).

### New

- Journal: open tasks can be copied to the new day instead of moved – they stay on the day before, marked as carried over ([#469](https://github.com/yannicschuller/flowplan/issues/469)).
- Sync calendars with CalDAV servers, series as single occurrences ([#460](https://github.com/yannicschuller/flowplan/issues/460)).
- Ask AI: instructions become a checked plan, and plans keep reading until the quota is used up ([#462](https://github.com/yannicschuller/flowplan/issues/462)).
- Templates: edit the content of saved page templates ([#461](https://github.com/yannicschuller/flowplan/issues/461)).

### Improved

- My tasks: a switch for unassigned tasks from your own pages, also without a date ([#511](https://github.com/yannicschuller/flowplan/issues/511)).
- Appearance: your own font for menus, text and pages – only for you, on all devices ([#512](https://github.com/yannicschuller/flowplan/issues/512)).
- Page links stay in one piece, and pinned tabs keep their page ([#466](https://github.com/yannicschuller/flowplan/issues/466)).
- Move list items across the edge of a list with Ctrl/Cmd+Shift+Up/Down; text on a task lifts it cleanly out of its list ([#464](https://github.com/yannicschuller/flowplan/issues/464), [#467](https://github.com/yannicschuller/flowplan/issues/467), [#468](https://github.com/yannicschuller/flowplan/issues/468)).
- Formatting toolbar with an inline code button ([#465](https://github.com/yannicschuller/flowplan/issues/465)).
- My tasks: choose where “Add a task” goes, and show done tasks without strikethrough.
- Monitoring: errors from external services (AI provider, link previews, image search …) are listed separately and no longer count as server errors ([#514](https://github.com/yannicschuller/flowplan/issues/514)).
- Less background traffic: one activity signal per browser instead of per tab, maintenance and move notices arrive over the live connection, and writing alone in a document saves at most once a second ([#515](https://github.com/yannicschuller/flowplan/issues/515)).
- The recommendation “AI answers slowly” counts only enough comparable requests and measures times between 10 and 30 s more precisely ([#516](https://github.com/yannicschuller/flowplan/issues/516)).

### Bug fixes

- The sidebar can be hidden at every window width, also in half-screen windows with Windows display scaling ([#510](https://github.com/yannicschuller/flowplan/issues/510)).
- The title property can no longer become an ID or another computed property; formula and rollup titles stay possible ([#463](https://github.com/yannicschuller/flowplan/issues/463)).
- Journal: “Today” no longer says “offline” while the connection works ([#456](https://github.com/yannicschuller/flowplan/issues/456)).
- Russian: the last English texts translated.
- A signed-out tab no longer keeps asking the server – this wrongly triggered the “probing addresses and IDs” alert ([#513](https://github.com/yannicschuller/flowplan/issues/513)).
- An unchanged document shows “Saved” instead of “Syncing …” for ever.
- The own page “Tasks” is no longer created in a private space shown as a library, where it opened as a book.

<details>
<summary>All commits</summary>

- Editor: a tick or other non-typing change sends the typed text first (#515) ([8430afa](https://github.com/yannicschuller/flowplan/commit/8430afa46060c38ddffa26c038a91dc30fdd8a04))
- Fewer saves when alone in a document (#515); own Tasks page never in a library shelf ([2b1c736](https://github.com/yannicschuller/flowplan/commit/2b1c736cf4f692d39d1947f11c4dc2003e9195d2))
- Help docs and release notes 0.11.5: #513–#516 ([535f9eb](https://github.com/yannicschuller/flowplan/commit/535f9eb9a4c55ce6c045195ab795a37e80bd6957))
- Spec: image-resize draws its picture on about:blank ([f9fd2fd](https://github.com/yannicschuller/flowplan/commit/f9fd2fd17e5162d95193858886bcc6c571a5a8f5))
- Specs' servers keep idle connections for 65 s ([b89616c](https://github.com/yannicschuller/flowplan/commit/b89616c0fa711167122193571754c45198c46fa9))
- Editor: an unchanged document says "Gespeichert" after the first check ([6925608](https://github.com/yannicschuller/flowplan/commit/6925608e4cdac104647451773242c6cecb253f8d))
- Dialogs: a notice scrolled into view stays below the sticky heading ([a88111a](https://github.com/yannicschuller/flowplan/commit/a88111ad0aac776b83727bc202f7d8d2db3ceb0d))
- Monitoring: upstream failures counted apart from server errors (#514) ([940b1b7](https://github.com/yannicschuller/flowplan/commit/940b1b7acde4a62db564512cb08780ebc335d9fe))
- Less background traffic: one activity ping per browser, notices over the live stream (#515) ([0fcc9a2](https://github.com/yannicschuller/flowplan/commit/0fcc9a212ee762857dce9d326477dc5b16e961d6))
- Metrics: latency buckets of 15 s and 20 s (#516) ([3b83f01](https://github.com/yannicschuller/flowplan/commit/3b83f017df69652ee2adcc9d8b5dfb8d805399d5))
- Recommendations: AI latency only on enough comparable requests (#516) ([36625f1](https://github.com/yannicschuller/flowplan/commit/36625f1f300bc57809ebecc731bedc234f78c419))
- Activity ping: stop after a 401, none while signed out (#513) ([a989c9f](https://github.com/yannicschuller/flowplan/commit/a989c9f2f23ffb5ffb39d82b66b85227693717ce))
- Live stream: back off after failures, none while signed out (#513) ([11f0820](https://github.com/yannicschuller/flowplan/commit/11f0820aac34a6982fc152d4604189f523a0fb77))
- Help docs and release notes: personal font choice (#512) ([8898355](https://github.com/yannicschuller/flowplan/commit/8898355de60463d09eba0483beb787822a99f2df))
- Appearance: personal font choice (#512) ([a3da55c](https://github.com/yannicschuller/flowplan/commit/a3da55cb81da9d5a97b79ffceb1bef8d710fa9c2))
- Specs: load hash addresses afresh instead of changing only the hash ([f72e8a6](https://github.com/yannicschuller/flowplan/commit/f72e8a61aa775d0f560a8a293e56546c22ffc3aa))
- Spec: a formula or rollup title stays possible (#463) ([50b76c5](https://github.com/yannicschuller/flowplan/commit/50b76c563261bae5af5db769189084d6e1ab766c))
- A page opened offline without a kept copy loads once the connection is back (#456) ([aac1776](https://github.com/yannicschuller/flowplan/commit/aac1776a7ee2fbd02866b622f8be488fb5a9aeeb))
- Phones: the navigation fold caret is a 44 × 44 px touch target (#452) ([aab8fca](https://github.com/yannicschuller/flowplan/commit/aab8fca3e346256df27d0447c567b6a42accb80e))
- LDAP directory access: dialect-neutral admin id list (Postgres) (#474) ([c425b00](https://github.com/yannicschuller/flowplan/commit/c425b004bd36b1365624a9ea9851528bbf5fb5af))
- Release notes 0.11.5: #469, #510, #511, Russian ([195f20d](https://github.com/yannicschuller/flowplan/commit/195f20df82a7d661cfdc509d295bde4a1768a24e))
- Help docs: journal open tasks option (#469), unassigned tasks switch (#511), Russian ([2e1fe7e](https://github.com/yannicschuller/flowplan/commit/2e1fe7e80f55e944303d74cbb87f12c97a33efe5))
- Sidebar can be hidden at every window width (#510) ([00fa93e](https://github.com/yannicschuller/flowplan/commit/00fa93ea716b364b9fd2a3c3127bab71741e7398))
- Journal: copy open tasks to the new day instead of moving them (#469) ([b14b26a](https://github.com/yannicschuller/flowplan/commit/b14b26a75c643a4d0c41311e45ef6ee0143f493c))
- My tasks: switch for unassigned tasks from my pages (#511) ([b9f365d](https://github.com/yannicschuller/flowplan/commit/b9f365d872542d09cdc91371b005676e8240db1e))
- Language skill: list Russian (web app only) ([3daa672](https://github.com/yannicschuller/flowplan/commit/3daa672859a75ce737d3c7d6cbc1ee4dce1adebe))
- Russian: translate the remaining English texts ([b7035a6](https://github.com/yannicschuller/flowplan/commit/b7035a6377cc7dcb5d59306231f8849562b2b6f0))
- Help docs for 0.11.5: behaviour after the security fixes ([df8eff8](https://github.com/yannicschuller/flowplan/commit/df8eff817e80fe244bbcca68143cb066682d9740))
- French: formal vous and typographic apostrophes in the new private-space messages (#473) ([ea47807](https://github.com/yannicschuller/flowplan/commit/ea47807fd9bbf1b8e434463521f581d2fca53506))
- Release notes for 0.11.5 (security fixes #470–#509 and the changes since 0.11.4) ([5ddd6de](https://github.com/yannicschuller/flowplan/commit/5ddd6de5bd17e64b512d7b6230516bad6fba4105))
- Security: since-visit row count skips hidden records (#508) ([b7b725d](https://github.com/yannicschuller/flowplan/commit/b7b725dfbf13e98e40ca28a9ecbf29a9979a20e2))
- Security: apply the address block to API requests with a body (#484) ([d240e74](https://github.com/yannicschuller/flowplan/commit/d240e74f61c220e91f04a5319b62a4ce27004445))
- Security: same record, field, PIN and E2EE checks in every workflow run mode (#502, #503, #509) ([e79218b](https://github.com/yannicschuller/flowplan/commit/e79218b68fb90c62767ed40b9914c89f25142c75))
- Security: read request bodies with a limit, also chunked ones (#485) ([4264162](https://github.com/yannicschuller/flowplan/commit/4264162302d4fd795c59f8843da69bdd63f858e5))
- Security: bind workflow runs to their runner and token AI rights (#471, #482) ([cc6d358](https://github.com/yannicschuller/flowplan/commit/cc6d358f4727d5a5424c510def936330c56097d5))
- Security: cap worker-pool jobs per account, drop aborted waiting jobs (#504) ([25eda61](https://github.com/yannicschuller/flowplan/commit/25eda615ab694ee39e11f5e3b4f0c587b998fd06))
- Security: owners manage private spaces without opening them (#473) ([ac75157](https://github.com/yannicschuller/flowplan/commit/ac7515763c25ed1d46acbc16939152caa10b6157))
- Security: linear-time Anki protobuf decoding (#478) ([f831bc6](https://github.com/yannicschuller/flowplan/commit/f831bc6a3cd021bd58229ac2ec054903c4e404bc))
- Security: linear-time Office and spreadsheet XML parsing (#470) ([ea1dfcf](https://github.com/yannicschuller/flowplan/commit/ea1dfcffeeb5997fa89279eeaa784de388ff958f))
- Security: per-person staging bounds for recordings and transcription (#493, #494, #495) ([36225ff](https://github.com/yannicschuller/flowplan/commit/36225ff72d2fdb8b920bdd2f0c6204ba7b8d057d))
- Security: date reminders respect field read rules and stay cheap (#490, #492) ([e8c1523](https://github.com/yannicschuller/flowplan/commit/e8c1523564537c444772b8d55f0a3880ed2378c4))
- Security: clear this device's account data on every sign-out (#501, #505) ([139956d](https://github.com/yannicschuller/flowplan/commit/139956d361d440e5f0ee7033a699f5005b5ebf0d))
- Security: no guest comments through page publications (#480) ([c5f944b](https://github.com/yannicschuller/flowplan/commit/c5f944b237d690ceddb7cc9fb2aa8a0bc082e882))
- Security: only numbers for device w/h in whiteboard drawings (#477) ([e3224dc](https://github.com/yannicschuller/flowplan/commit/e3224dca5305c53954a0a9803a05e023a6ed91ee))
- Security: hide kept meeting audio of private records (#476) ([cd0c15f](https://github.com/yannicschuller/flowplan/commit/cd0c15f9281ce06469ba63fa8d34f065cd5a8954))
- Security: two-way relation sync respects the other side's write rules (#496) ([9312de6](https://github.com/yannicschuller/flowplan/commit/9312de61aed36e7aea897a36fa80edf8568ecdc4))
- Security: emergency and AI exports render no values from other databases (#483) ([54efb43](https://github.com/yannicschuller/flowplan/commit/54efb437d32d99a93e2b349395748b14884e0693))
- Security: anchor LDAP directory access to the organisation, re-check it in the background sync (#474, #481) ([a1217fb](https://github.com/yannicschuller/flowplan/commit/a1217fb8fe4aab61126000d2708e62328a1c224e))
- Security: stats widget counts only visible done records (#499) ([d050349](https://github.com/yannicschuller/flowplan/commit/d0503499c6ad729ea04022fe63ebaa330b841fe5))
- Security: respect record and property access in flashcard exports and optimiser counts (#491, #497, #498) ([2ed3fd0](https://github.com/yannicschuller/flowplan/commit/2ed3fd034714f640378690adccb2d3eb4e343d7b))
- Security: rule tasks only carry what the rule's creator may read (#489) ([77c260e](https://github.com/yannicschuller/flowplan/commit/77c260e493acb92491c1d47abd15e6e0ab0a3757))
- Security: clipper field write rules and bookmark database locks (#506, #507) ([9b2b321](https://github.com/yannicschuller/flowplan/commit/9b2b321ba2edb9bb9aa3dcf11c70a482e85a6ca0))
- Security: AI plan read tools name a parent page only when it is readable (#479) ([a3db6d8](https://github.com/yannicschuller/flowplan/commit/a3db6d8b7aa0284abbd8473618cb10d661fa132c))
- Security: scheduling commands respect property write rules (#488) ([1f9c767](https://github.com/yannicschuller/flowplan/commit/1f9c7673c5f97365c6b55b5a4a5d1da451218839))
- Security: AI compute and auto values only use related titles every reader sees (#472) ([555fc6d](https://github.com/yannicschuller/flowplan/commit/555fc6d4468567964d84277c9bc52fe55b2c4137))
- Security: refuse capture into pages of a switched-off feature (#500) ([d8235d9](https://github.com/yannicschuller/flowplan/commit/d8235d9f94a8a06c74451c24d3a7e8154ff833e7))
- Security: derived records keep creator, access and grants (#486, #487) ([6fbd862](https://github.com/yannicschuller/flowplan/commit/6fbd8626d53f12a10b9a4e60fc04cc0a367ee095))
- Security: judge the instance-move step-up by the sign-in time (#475) ([7add12b](https://github.com/yannicschuller/flowplan/commit/7add12bf48586283cd38a0d95f7c47b4c73e76c6))
- Visual baselines from ubuntu-latest ([144746c](https://github.com/yannicschuller/flowplan/commit/144746ce0d59199117eae321107aee12d2eaa63f))
- Help docs for 0.11.5 (#456–#468) ([489321f](https://github.com/yannicschuller/flowplan/commit/489321fe4ca77f18f67e893737cf42d244dcce37))
- Fixes from the full test run: formula and rollup titles stay possible (#463), CalDAV form posts, French apostrophes, SDKs regenerated ([edd2d62](https://github.com/yannicschuller/flowplan/commit/edd2d62c689048595301af44381572d2b7be7c3d))
- Page links as unbreakable chips; pinned tabs keep their page (#466) ([16f0937](https://github.com/yannicschuller/flowplan/commit/16f0937b21ed38b138853385c6c982465dc63c3f))
- CalDAV calendar sync: series as occurrences, allowed hosts (#460) ([f5322b9](https://github.com/yannicschuller/flowplan/commit/f5322b9621b1d130daf9e6bf7c1ad5be200ff88e))
- Text on a task or list item lifts it cleanly out of its list (#464) ([3f11136](https://github.com/yannicschuller/flowplan/commit/3f11136cbb95a3a7bf6101a7b17da12d36f1e9be))
- Move list items across list edges with Ctrl/Cmd+Shift+Up/Down (#467, #468) ([576cee1](https://github.com/yannicschuller/flowplan/commit/576cee10030fe2332bc67be2b4533c136f8bdd12))
- Ask AI plans: keep reading until the quota is used up (#462) ([4d3fc4d](https://github.com/yannicschuller/flowplan/commit/4d3fc4da249472091be443b08d18d351176d98ad))
- CalDAV calendar sync spec: open the settings directly (#460) ([90449ea](https://github.com/yannicschuller/flowplan/commit/90449ea2a82188ff279d1150f0eb72cf1849da70))
- Formatting toolbar: inline code button (#465) ([bd22c06](https://github.com/yannicschuller/flowplan/commit/bd22c06c463a454ad34a374f0e685a4f8f382303))
- Templates: edit the content of saved page templates (#461) ([3ae4048](https://github.com/yannicschuller/flowplan/commit/3ae40482397d1c092e8d61605464304e35b51d24))
- The title property cannot become an ID or another computed property (#463) ([792e293](https://github.com/yannicschuller/flowplan/commit/792e2933221cf89f318f3936a1f670195c27bf0b))
- My tasks: choose where "Add a task" goes; option to show done tasks without strikethrough ([eb36157](https://github.com/yannicschuller/flowplan/commit/eb361579e8ec01dddaac19cc2ddb52a4183aa763))
- Ask AI: instructions become a checked plan (#462) ([a1e9805](https://github.com/yannicschuller/flowplan/commit/a1e9805bbee1ba53280fc2af6513bb53b1884930))
- Calendar sync with CalDAV servers (#460) ([dadaace](https://github.com/yannicschuller/flowplan/commit/dadaaceb083909a178e22959b195271c25144623))
- Help docs: ways to run Flowplan (#459) ([2580bed](https://github.com/yannicschuller/flowplan/commit/2580bed9932cd0becdab266d69b68293a4fa5042))
- Journal: "Heute" no longer says "offline" while the connection works (#456) ([7bec5e3](https://github.com/yannicschuller/flowplan/commit/7bec5e351e61e7c4df95da29056b3d4d1750ce2a))
- Docker image: no second build from the release tag ([32272fc](https://github.com/yannicschuller/flowplan/commit/32272fcb454be930715a1aa0915cb1a89cf93ddb))

</details>

## v0.11.4 – 2026-11-23

### New

- Comments: text comments open right beside their passage (a bottom sheet on phones), with a colour per thread, the number of posts at the highlight and a preview on hover; you can reply right in the comment panel ([#450](https://github.com/yannicschuller/flowplan/issues/450)).
- Comments with attachments (up to 10 files and images), @-mentions of pages and records and link previews; page and record comments are formatted and can be edited and deleted ([#450](https://github.com/yannicschuller/flowplan/issues/450)).
- draw.io ships with Flowplan: the editor runs from your own instance instead of diagrams.net and, with offline use, works without a connection too ([#454](https://github.com/yannicschuller/flowplan/issues/454)).
- Whiteboard: collapsible frames, highlighter and pen opacity, a colour wheel everywhere, row and column colours for tables, links and previews in tables, link cards for any web page ([#455](https://github.com/yannicschuller/flowplan/issues/455)).
- Whiteboard: sharp PDFs with annotations, page choice when adding a PDF, and board comments with formatting, attachments, colour and preview ([#455](https://github.com/yannicschuller/flowplan/issues/455)).
- QR codes for every page and record, plus QR label sheets for databases ([#448](https://github.com/yannicschuller/flowplan/issues/448)).
- Administration: export and import all instance settings as one file ([#447](https://github.com/yannicschuller/flowplan/issues/447)).
- Administration: add people to directory groups (SCIM, LDAP, SSO) and remove them by hand ([#451](https://github.com/yannicschuller/flowplan/issues/451)).

### Improved

- Sidebar: the navigation at the top (Search, Home, Inbox …) folds into one row of icons ([#452](https://github.com/yannicschuller/flowplan/issues/452)).
- Record layout: sub-pages go above or below the document ([#449](https://github.com/yannicschuller/flowplan/issues/449)).
- The English interface shows no German leftovers any more, error messages included ([#453](https://github.com/yannicschuller/flowplan/issues/453)).

### Bug fixes

- Whiteboard: exporting as PNG works again and includes pictures ([#455](https://github.com/yannicschuller/flowplan/issues/455)).
- Bold parts of a paragraph stay bold after saving.
- Inserting, changing or removing a footnote is its own undo step.
- A calculation hint closed with Esc stays away; keys typed right after Esc and Enter in block selection go into the text.
- iPhone: emoji icons in the sidebar are no longer cut off.

<details>
<summary>All commits</summary>

- Release notes 0.11.4: split the whiteboard line (300 characters at most) ([517c42b](https://github.com/yannicschuller/flowplan/commit/517c42bc9448968d59ca3f1adb83456538c08714))
- Release notes 0.11.4 ([b394ccd](https://github.com/yannicschuller/flowplan/commit/b394ccd4cf91d6ab5472c1a82638e466b29c58f1))
- Help docs: whiteboard follow-ups (#455) ([19bc9fb](https://github.com/yannicschuller/flowplan/commit/19bc9fb3ac1b35b5b1fed6e68b03229310794cdc))
- Whiteboard follow-ups to #455: link pictures as board files, collapsed frames, editing board comments ([71c2f42](https://github.com/yannicschuller/flowplan/commit/71c2f420de9d8f01bb390c47eef3241d14516a33))
- Help docs: whiteboard improvements (#455) ([8c64e7a](https://github.com/yannicschuller/flowplan/commit/8c64e7a0a35335279c0014d4cd544197caf54c89))
- i18n: French vous form and par ex. in the PDF page picker (#455) ([ffd2f12](https://github.com/yannicschuller/flowplan/commit/ffd2f12b48f2b5fe37b950565fa7edd21551f0fb))
- Whiteboard: table colours, links in cells, link cards, PNG export fix (#455) ([16f0f1a](https://github.com/yannicschuller/flowplan/commit/16f0f1acabb8a7f001e3064f70d5973247b83944))
- Whiteboard: sharp PDFs with annotations, page choice on import, rich comment pins (#455) ([38c5b19](https://github.com/yannicschuller/flowplan/commit/38c5b1977b87462966546aeda1cf8351bb2e0ffa))
- Whiteboard: highlighter and pen opacity, colour wheel, collapsible frames (#455) ([3a7ecc4](https://github.com/yannicschuller/flowplan/commit/3a7ecc4e9e73b2194330c0aee8cf66e6700848c5))
- Help docs: shipped draw.io (#454) ([00f5106](https://github.com/yannicschuller/flowplan/commit/00f510616926fab0e06d4ddf7ce7766c22180a7c))
- Ship draw.io with Flowplan, offline like in VS Code (#454) ([3eabec7](https://github.com/yannicschuller/flowplan/commit/3eabec74c2679b9b9b17104b61d0b8ab3b43f2a2))
- Gallery: list the page comment's delete dialog as uncovered (#450) ([e9a6aca](https://github.com/yannicschuller/flowplan/commit/e9a6acac00f126bbb27c6ab6f3a85e85e0d07ebc))
- Help docs: edit and delete page comments (#450) ([e5c61ee](https://github.com/yannicschuller/flowplan/commit/e5c61eec6d62ae7a61214bfa24d40d210dd36216))
- Page and record comments: edit and delete (#450) ([8fdc508](https://github.com/yannicschuller/flowplan/commit/8fdc508b537a497bf9db7fd293352107b686db64))
- Help docs for #450, #451 ([8382be7](https://github.com/yannicschuller/flowplan/commit/8382be762a7967f74216d4dd5d7cf3b922ff2ffa))
- Gallery: list the comment popover and the moved image viewer as uncovered (#450) ([f51aa5e](https://github.com/yannicschuller/flowplan/commit/f51aa5e2c11ae3a0a6d9911066729b08e3747bb4))
- i18n: English for the comment attachment limit (#450) ([37082a0](https://github.com/yannicschuller/flowplan/commit/37082a0eff76f41489d72511e62ffa1157a26da6))
- Text comments beside their passage everywhere, colours, counts, replies in the side panel, hover preview (#450) ([e2300ef](https://github.com/yannicschuller/flowplan/commit/e2300ef78f5d8656e4f29a6b5c0e952414b7efca))
- Comments: the comment field opens the editor when used (#450) ([c957431](https://github.com/yannicschuller/flowplan/commit/c9574315bc9c03c4fbf68272efebcd24267ac0b2))
- i18n: no German left in the English interface (#453) ([d908b74](https://github.com/yannicschuller/flowplan/commit/d908b7400a6b9ba729ba6fe34164520788a31c20))
- Text comments: a highlight colour per thread (#450) ([0664f1f](https://github.com/yannicschuller/flowplan/commit/0664f1f5a5923aaabe71c050d1dca0c6a9eb43b2))
- Administration: add people to directory groups and remove them by hand (#451) ([fb16a82](https://github.com/yannicschuller/flowplan/commit/fb16a82d256fb489e447ded129099bcd60a128e4))
- Comments: attachments, page mentions and link previews (#450) ([98264fd](https://github.com/yannicschuller/flowplan/commit/98264fdc3f96aae00ae7cdd5edcdfa390944e59e))
- Help docs: fold the sidebar navigation (#452) ([9943d4d](https://github.com/yannicschuller/flowplan/commit/9943d4de0554ed99b41834d92a2487ac3059447f))
- Sidebar: the navigation at the top folds into a row of icons (#452) ([531ba74](https://github.com/yannicschuller/flowplan/commit/531ba743c5b650da6be839a70051bdf634499842))
- Help docs: sub-pages above or below a record's document (#449) ([7086430](https://github.com/yannicschuller/flowplan/commit/7086430282a7a51417d293f4107077cc4d25e476))
- Record layout: sub-pages above or below the document (#449) ([dd714c1](https://github.com/yannicschuller/flowplan/commit/dd714c1d839f80a94106e725da507f1fcf3cab7a))
- Sidebar: emoji icons keep their sides on the iPhone ([29de924](https://github.com/yannicschuller/flowplan/commit/29de92458964dea3ea1067f1925e71b87750eeb2))
- Help docs: QR codes and label sheets (#448) ([ccaf823](https://github.com/yannicschuller/flowplan/commit/ccaf8231b8cbf9d08b67b928710fa04a72bfd7b4))
- QR codes for every page and record, QR label sheets for databases (#448) ([d0690e6](https://github.com/yannicschuller/flowplan/commit/d0690e6559e69dfc6cbb3dd283cf710b83631575))
- Help docs: export and import the instance settings (#447) ([4374cee](https://github.com/yannicschuller/flowplan/commit/4374cee81f8f7ae04b6af561656a3dba581ab794))
- Administration: export and import all instance settings as one file (#447) ([8c37456](https://github.com/yannicschuller/flowplan/commit/8c3745678d9ea0e7dafa9f386685cdb6d85751b8))
- Test: table-mobile-scroll swipes across the screen ([b0d606e](https://github.com/yannicschuller/flowplan/commit/b0d606eef23a509e4e052e41ef83729ba3b18be8))
- Block ids keep the stored marks: "**fetter** Absatz" stays half bold ([42f5f29](https://github.com/yannicschuller/flowplan/commit/42f5f29fc67021d1d6cb85fe0d034e5c2a500d89))
- Footnotes: inserting, changing or removing one is its own undo step ([5cf91c2](https://github.com/yannicschuller/flowplan/commit/5cf91c28776da1a507c77e3e26a8e6e4f9773e4f))
- Test: math-calc measures the new line once it stands ([20a9223](https://github.com/yannicschuller/flowplan/commit/20a9223c390d33afe584d7714cd716f74f7fd1dc))
- Calculation hint: dismissed with Esc, it stays away ([e222881](https://github.com/yannicschuller/flowplan/commit/e2228810c6f0f49056228ed9e3157dc96ce7de5d))
- Test: slash-menu goes to a new line without a stray Esc ([65d8542](https://github.com/yannicschuller/flowplan/commit/65d85424ca423d6286722f2f049ebc99ef844b08))
- Block selection: keys typed right after Esc, Enter go into the text ([9b98754](https://github.com/yannicschuller/flowplan/commit/9b987547930574b05e87c3ba97226bf653ed3978))
- A page link that leads nowhere keeps its empty state over the refresh ([bd57239](https://github.com/yannicschuller/flowplan/commit/bd57239de44a40135b3da78f573e86d7fafe6c5a))
- Test: required-field waits until the table knows the note is required ([0de20e7](https://github.com/yannicschuller/flowplan/commit/0de20e72d2764fe3700ee4eeeeb6f252fb76da03))
- Test: content archive restore reads the current import message ([5bd3c39](https://github.com/yannicschuller/flowplan/commit/5bd3c39d2715abddb2eb4cb34c78347b4506874c))
- Test: ai-quota starts from no usage of the demo account ([385d57f](https://github.com/yannicschuller/flowplan/commit/385d57f1adfe48d9871c78559f87057aebd2189b))

</details>

## v0.11.3 – 2026-11-23

### New

- Required properties in databases: mark a property as required – new records get its default value or the first option, it can't be cleared any more, and a board grouped by it has no empty column ([#443](https://github.com/yannicschuller/flowplan/issues/443)).
- /page creates a sub-page, inserts a link to it and opens it – in database records too ([#444](https://github.com/yannicschuller/flowplan/issues/444)).
- Tabs: a new tab with Alt+T (desktop app ⌘T) or "+", pinned tabs, and named, coloured tab groups ([#444](https://github.com/yannicschuller/flowplan/issues/444)).
- Type formulas as $…$ and $$ right in the text; ⌘/Ctrl+Enter inserts in the formula dialog ([#446](https://github.com/yannicschuller/flowplan/issues/446)).
- Uploads up to 10 GB: files are streamed to disk instead of read into memory; the limit set in Administration now applies above 12 MB too ([#442](https://github.com/yannicschuller/flowplan/issues/442)).
- Settings → "Storage & AI": your storage and AI quotas at a glance, with a notice from 80 %.
- Administration: export and import the limits and AI settings as one file (with a preview); AI quotas in tokens too, and a limit of its own for the model after the quota.
- Draw your own cover image.

### Improved

- Sankey diagrams are now called that (instead of "flow diagram") – no mix-up with the whiteboard's flowcharts.
- Formatted footnotes; the page menu in labelled sections; compact pen options on the whiteboard and more polish from the design review.
- Error messages give the exact reason when the server names one, instead of "changed elsewhere".

### Bug fixes

- Board: cards can be moved into empty swimlane cells; a move after a change made elsewhere is retried once instead of refused ([#445](https://github.com/yannicschuller/flowplan/issues/445)).
- Whiteboard: tables are readable in dark mode.
- PostgreSQL: other tabs reliably get changes such as renaming a page.

<details>
<summary>All commits</summary>

- Release notes for 0.11.3 ([9184d7a](https://github.com/yannicschuller/flowplan/commit/9184d7a32305b6a614a082d2e9ad9e946eb6218e))
- PostgreSQL: a committed transaction counts as a write again ([74a6322](https://github.com/yannicschuller/flowplan/commit/74a6322b1fe842998995f220737e0b9834a9c005))
- Help docs: formulas with $ and $$ (#446) ([99d95a9](https://github.com/yannicschuller/flowplan/commit/99d95a9f2709c714528119540b13c505cd4bf355))
- Shortcut flashcards: the new tab, tab group and formula shortcuts ([16d86a6](https://github.com/yannicschuller/flowplan/commit/16d86a62fa0401db586db8c396ad9c3e326dff10))
- Quality: JS budgets for 0.11.3 (tab groups, move retry, $ formulas in the shell) ([f96f6b6](https://github.com/yannicschuller/flowplan/commit/f96f6b629c82f2c86815c8b1403ccec33a9426cf))
- Paste: $…$ becomes a formula only when it looks like LaTeX (#446) ([ba0e243](https://github.com/yannicschuller/flowplan/commit/ba0e243c97546501513689085c196eb155ed014a))
- Editor: $…$ and $$…$$ become formulas; formula dialog keys (#446) ([7a706c7](https://github.com/yannicschuller/flowplan/commit/7a706c7da69634faa6ee3806b539cffea2ce8ccf))
- Help docs: /page sub-pages, new tab, pinned tabs and tab groups (#444) ([4a37346](https://github.com/yannicschuller/flowplan/commit/4a37346a4c723bf4f56cfe0d52fb28bdd534ff64))
- Test: study.params no longer depends on the time of day ([9d1a6bd](https://github.com/yannicschuller/flowplan/commit/9d1a6bdba72e35da41023cda95e366fa4aaeca77))
- Tab groups (#444) ([0a9b68e](https://github.com/yannicschuller/flowplan/commit/0a9b68e2577af4c58b5cceee1890309bb66f07c6))
- Help docs: Sankey diagrams ([c60904b](https://github.com/yannicschuller/flowplan/commit/c60904bfefeb41c7f03df79e23065457df017502))
- "/Seite" sub-pages, a new tab with Alt+T / ⌘T and "+", pinned tabs (#444) ([83c3a8e](https://github.com/yannicschuller/flowplan/commit/83c3a8e19309e0c0d341946d5accc56d264a781f))
- Test: the record's status is a picker button (board-add-group.spec) ([2d916f1](https://github.com/yannicschuller/flowplan/commit/2d916f14f60c017a63cf1977c2209a60c1e54f4f))
- Sankey diagrams are called Sankey diagrams, not "flow diagrams" ([7886eca](https://github.com/yannicschuller/flowplan/commit/7886ecad4e674f49e174c7074417180aa41a2a0a))
- Board: move cards into empty swimlane cells; retry stale moves once (#445) ([7eb595d](https://github.com/yannicschuller/flowplan/commit/7eb595d5c4fcdc1a27d7d7d9d4284c2fe72d89d6))
- Help docs: required properties (#443) ([0baa871](https://github.com/yannicschuller/flowplan/commit/0baa8717ef2be0ff7d0f9566d3f8fd50596ab770))
- Required properties ("Pflichtfeld") for databases (#443) ([3d390ed](https://github.com/yannicschuller/flowplan/commit/3d390edb1377d5576b5d878e3aa44524381f0883))
- CI: limits import transaction test under PostgreSQL, JS budgets for 0.11.3 ([79e6033](https://github.com/yannicschuller/flowplan/commit/79e6033d2276182d01232858c510634472a05123))
- Visual baselines from ubuntu-latest ([61181ef](https://github.com/yannicschuller/flowplan/commit/61181ef464e73a331d5c82c39f4a9c3a5fdcb878))
- Help docs for 0.11.3: uploads, AI tokens, limit after the quota ([9723f82](https://github.com/yannicschuller/flowplan/commit/9723f8258561e8b7f9b79f8ead7850e8856c71fa))
- AI quotas: a limit for "Danach: weiter mit <Modell>" ([6b774c0](https://github.com/yannicschuller/flowplan/commit/6b774c0e42c4425f0f2539147a5b019c15d49c05))
- Design review: Dialogs – the database kind's label centred on its row ([21d3ff7](https://github.com/yannicschuller/flowplan/commit/21d3ff7ac90b78f2935013504037377aeb3d055c))
- Whiteboard: table cells follow the board's display colours (readable in dark mode) ([b9837ba](https://github.com/yannicschuller/flowplan/commit/b9837ba02968b7ddc53559795e001960de4cd94a))
- Design review: Dialogs – the database kind beside its label on phones, Draw next to Upload ([63b93e8](https://github.com/yannicschuller/flowplan/commit/63b93e873580d97486384f6987f1427a05b70272))
- Limits file: aiTokens sets the AI quota in tokens directly ([6c56b0c](https://github.com/yannicschuller/flowplan/commit/6c56b0c9a108b8aa0da78e886f030ad8c96bc4c2))
- Uploads up to 10 GB, streamed to disk instead of read into memory ([52f65eb](https://github.com/yannicschuller/flowplan/commit/52f65eb5cbbe055a80e21a1cafe10088e6f5b28a))
- Unconfirmed deletion: the notice's resend button waits for the app to take over ([b9bc5a3](https://github.com/yannicschuller/flowplan/commit/b9bc5a3c22213de0b2e5e40301248e7b22637dfb))
- Design review: browser specs for the design batch; gallery reaches the Appearance submenu ([8428bf5](https://github.com/yannicschuller/flowplan/commit/8428bf591506ab1e390cb5209f6cf8883aaa2d4e))
- Help docs: Storage & AI, limits export/import ([d91910d](https://github.com/yannicschuller/flowplan/commit/d91910d13e781dfc207d03e2d61526c6b8075260))
- Limits per group: a change right after another no longer undoes it ([03c4df4](https://github.com/yannicschuller/flowplan/commit/03c4df43119ab92fa403b09f8f15c2123e72be21))
- Limits file spec: Speicher & KI shows the storage as "von 25 GB" ([ed46d71](https://github.com/yannicschuller/flowplan/commit/ed46d716a6da56dad6457361ce86a03621335c1b))
- Limits: the more-link shows under Speicher & KI, not „Deine Grenzen“ ([c506a9a](https://github.com/yannicschuller/flowplan/commit/c506a9ae929a0c4c156f8286cdb33b8a20ce50f3))
- Limits file spec: the member's limits under Settings → Speicher & KI ([89ae180](https://github.com/yannicschuller/flowplan/commit/89ae180c8f9e60603fa6c111ec142afe080303c7))
- Limits: export / import of the limits and AI settings as one file ([411118a](https://github.com/yannicschuller/flowplan/commit/411118a59b23f6cd4395adf6132db92acb30df3e))
- Design review: translations for the design batch (fr, zh, ru) ([cda6cb6](https://github.com/yannicschuller/flowplan/commit/cda6cb6dc5cabd15bd27f612a89ee7c924aa0cf8))
- Design review: Documents & editor – draw your own cover ([1544703](https://github.com/yannicschuller/flowplan/commit/15447038eac872ab4fb1f819455c1f4f170ebd0d))
- Design review: Documents & editor – formatted footnotes, no empty strip in the footnote dialog ([8057c3e](https://github.com/yannicschuller/flowplan/commit/8057c3e3d1b9fb48303b8e27f66c87b0f524a6e2))
- Settings: "Speicher & KI" page and tile, notice at 80 % ([203ee1d](https://github.com/yannicschuller/flowplan/commit/203ee1d245ae6cdf581b91431e221281d2c26f36))
- Design review: Documents & editor – the page menu in labelled sections ([0b8c0fa](https://github.com/yannicschuller/flowplan/commit/0b8c0faba64f1c266aeb5b76462796fbd39f4c9e))
- Design review: Whiteboard – compact pen options with three widths ([82a0efc](https://github.com/yannicschuller/flowplan/commit/82a0efcf1370c53366865c67b7cdc783a4caba32))
- Design review: Admin users – toolbar and cancel deletion inline ([fdeec1c](https://github.com/yannicschuller/flowplan/commit/fdeec1c117fa09f8282b5c6e2a668ae720095b0a))
- Design review: Dialogs – the kind of a new database as a select ([0167539](https://github.com/yannicschuller/flowplan/commit/0167539eef98d8b574adaed133c41dd7653b7b6d))
- Design review: Databases – study header names its counts, the card fits its content ([1109af5](https://github.com/yannicschuller/flowplan/commit/1109af538596487a7750e283cb9962b492b8acfd))
- Design review: Admin – Refresh as a compact icon button in the page header ([f0d8024](https://github.com/yannicschuller/flowplan/commit/f0d80242c3dde4bbf8df2f90213aa6f398e26216))
- Design review: Databases – tests pick the grouping property with one tap ([3011674](https://github.com/yannicschuller/flowplan/commit/3011674616a246615d91297a048d819b47c4a96e))
- Design review: Pages – date range menu as a proper option list, Group chip with one-tap choices, narrower pinned table column ([bdd0db4](https://github.com/yannicschuller/flowplan/commit/bdd0db4d33b277486db3710b43a60124f7b3e539))

</details>

## v0.11.2 – 2026-11-23

### New

- Limits per group: a group's storage as an add-on – it is added to the storage from the plan or the default instead of replacing it (e.g. 25 GB + 50 GB = 75 GB).

### Improved

- "Your limits" and the account in Administration show what the storage is made of.

<details>
<summary>All commits</summary>

- Release notes for 0.11.2 ([4b13c22](https://github.com/yannicschuller/flowplan/commit/4b13c22fd25b971aad746bfec4f95e2ee21b3edd))
- Help docs: storage as an add-on ([21f4245](https://github.com/yannicschuller/flowplan/commit/21f42455b30b7ad3ca9735ac783a41a9fe1658da))
- Limits per group: storage as an add-on on top of the base ([c76ce9e](https://github.com/yannicschuller/flowplan/commit/c76ce9ee460655475778f108f8bd88b11d8661b3))
- Release notes 0.11.1: the drawing area fixes (#440, #441) ([8375387](https://github.com/yannicschuller/flowplan/commit/8375387f8d7c67e95f63551ccb17c266b9e9c00a))

</details>

## v0.11.1 – 2026-11-23

### New

- Administration: create accounts with e-mail and password – the person gets a link to set their password ([#433](https://github.com/yannicschuller/flowplan/issues/433)).
- Limits per group: storage, own workspaces and upload size per group, also for groups from SCIM, LDAP and SSO; after the AI quota optionally go on with a cheaper model.
- Mark accounts with an unconfirmed e-mail address for deletion – with a warning e-mail, a reminder and an optional automatic rule ([#436](https://github.com/yannicschuller/flowplan/issues/436)).
- Flow diagrams (Sankey) as a block and as a database chart type ([#427](https://github.com/yannicschuller/flowplan/issues/427)).
- Select properties: search, create and remove options by typing ([#423](https://github.com/yannicschuller/flowplan/issues/423), [#426](https://github.com/yannicschuller/flowplan/issues/426)).
- Writing assistant: change a selection's block type, e.g. turn a list into tasks ([#431](https://github.com/yannicschuller/flowplan/issues/431)).
- Russian as a full language in the language menu ([#422](https://github.com/yannicschuller/flowplan/issues/422)).
- Change your own e-mail address ([#405](https://github.com/yannicschuller/flowplan/issues/405)).
- Default values per database property ([#411](https://github.com/yannicschuller/flowplan/issues/411)).
- Move a document's tasks into a task database ([#420](https://github.com/yannicschuller/flowplan/issues/420)).
- Forms: a QR code for the link; forms that need a sign-in go to the sign-in page and come back ([#415](https://github.com/yannicschuller/flowplan/issues/415), [#416](https://github.com/yannicschuller/flowplan/issues/416)).
- Several server processes behind one port for more load on one machine (setting in the docs) ([#383](https://github.com/yannicschuller/flowplan/issues/383)).
- Offline copy: storage budget per device, persistent storage, "Keep offline" and storage per space ([#417](https://github.com/yannicschuller/flowplan/issues/417)).

### Improved

- Printing in the iPhone/iPad and Android app goes through the app (app 1.1.3 or later) ([#424](https://github.com/yannicschuller/flowplan/issues/424)).
- HTML preview: "Always allow for this file" remembers scripts per person ([#425](https://github.com/yannicschuller/flowplan/issues/425)).
- Library: rename a book or chapter in place on its overview ([#421](https://github.com/yannicschuller/flowplan/issues/421)).
- Rules: placeholder picker for "Create task" ([#413](https://github.com/yannicschuller/flowplan/issues/413)).
- Signed-in people get their own 404 page with a way back for unknown pages.
- Texts with inserted words are now fully translated in every language; language catalogues load on first use (less memory).
- Leaner live connection: cursors and whiteboard pointers only while someone else is there ([#383](https://github.com/yannicschuller/flowplan/issues/383)).

### Bug fixes

- Drawing area: while drawing with a pen, the resting hand is ignored and no longer scrolls the page – also in notebooks and PDF annotations ([#441](https://github.com/yannicschuller/flowplan/issues/441)).
- Drawing area: a newly inserted drawing area comes fully into view, and two fingers scroll the page meanwhile ([#440](https://github.com/yannicschuller/flowplan/issues/440)).
- Records made offline open with an empty, editable document; pages made offline open even while the app copy lags behind ([#370](https://github.com/yannicschuller/flowplan/issues/370)).
- Document tables: borders on wide tables in Safari/WebKit too ([#419](https://github.com/yannicschuller/flowplan/issues/419)).
- Forms: long titles wrap on narrow screens ([#412](https://github.com/yannicschuller/flowplan/issues/412)).
- iPad: the image bar and markup tools take the tap instead of the text menu.
- The push test tells "relay could not fetch this instance's keys" apart from Apple/Google errors ([#414](https://github.com/yannicschuller/flowplan/issues/414)).

<details>
<summary>All commits</summary>

- Release notes and help docs: drawing area fixes (#440, #441) ([5c1b404](https://github.com/yannicschuller/flowplan/commit/5c1b4045e2b05da3264cce839443a20b755add1d))
- Drawing block: reveal a new block, palm rejection while drawing with a pen (#440, #441) ([f12ae7c](https://github.com/yannicschuller/flowplan/commit/f12ae7c3dc00888ea84c22af3ce7a4fa958fa9a3))
- Release notes for 0.11.1 ([f46ed9e](https://github.com/yannicschuller/flowplan/commit/f46ed9ec07bdd2adfc809698ddad3cd3b932aca3))
- Test: invites.created_at is a number (account-create under PostgreSQL) ([132cb9f](https://github.com/yannicschuller/flowplan/commit/132cb9f97cd5508b4d7fbb35c6d2872cf4c159f7))
- Help docs: 0.11.1 pages (new accounts, account limits, #423–#436) ([2920319](https://github.com/yannicschuller/flowplan/commit/292031953aa2b60aefeed98d30b17b9858c9aa8d))
- Administration: mark accounts with an unconfirmed address for deletion (#436) ([ed00aa6](https://github.com/yannicschuller/flowplan/commit/ed00aa6d8ba9e110dc639adc16875337226f7a30))
- Comments: "1 post" instead of "1 posts"; translations for the group limits keywords ([69aaa4b](https://github.com/yannicschuller/flowplan/commit/69aaa4b51e4e9fb09e288d648a399bf5b336f794))
- Record the UI gallery in English only (#438) ([a6df233](https://github.com/yannicschuller/flowplan/commit/a6df2335d8373f47e695e5605476b19756749600))
- Load the server's language catalogues on first use ([2549423](https://github.com/yannicschuller/flowplan/commit/25494234e9bfdea13263efd0b998341bef11405c))
- Limits per group, directory groups, and a model after the AI quota ([8ba993c](https://github.com/yannicschuller/flowplan/commit/8ba993c4dea2b79b8c81ddac2b1416d151c870be))
- Update actions/cache to v6 and actions/download-artifact to v8 ([f88e7ab](https://github.com/yannicschuller/flowplan/commit/f88e7ab9fb88444ba79f627fb0c497c1a3543cbb))
- Make texts with English words in placeholders fully translatable ([2bc5702](https://github.com/yannicschuller/flowplan/commit/2bc570247c7d39dc628b0a5b86bafb9fda5cd040))
- Design review: Errors – 404 for signed-in people, empty state for unknown pages ([1816192](https://github.com/yannicschuller/flowplan/commit/18161927865270404080887a3be312c67bf8d0ba))
- Fill the four missing worker-pool error texts in French and Chinese ([83a66d2](https://github.com/yannicschuller/flowplan/commit/83a66d21a6a9c28ee2b9c8b01c43deb02e3e6564))
- Writing assistant: change a selection's block type, e.g. a list into tasks (#431) ([59cc96c](https://github.com/yannicschuller/flowplan/commit/59cc96c0f53be84a29b6476125e691ffa078d909))
- Administration: create accounts with e-mail and password (#433) ([28501a7](https://github.com/yannicschuller/flowplan/commit/28501a7e14de2b093a582cbe242786ed6642bbed))
- Offline: a record made offline opens with an empty, editable document (#370) ([bbab1d9](https://github.com/yannicschuller/flowplan/commit/bbab1d9d35ebe15f03b9421ad69a3f582bb2e509))
- Flow diagrams: browser spec, larger labels, no ligatures in the text (#427) ([7ca1e44](https://github.com/yannicschuller/flowplan/commit/7ca1e443a12a9d546fdb7484a6d4fcac14b8a8a0))
- Add flow diagrams (Sankey) as a block and a database chart kind (#427) ([f207b2b](https://github.com/yannicschuller/flowplan/commit/f207b2bee128dc19d600f906fc328f3ba53d368c))
- Help docs: docs check for 0.9–0.11 (#430) ([8952de2](https://github.com/yannicschuller/flowplan/commit/8952de2a42614aaed48b4bbdd230bd318d3b40e0))
- Russian joins the language menu (#422) ([076c068](https://github.com/yannicschuller/flowplan/commit/076c068ba4813ebbc1e47fcba522573ce459c2a3))
- Find, create and deselect select options by typing (#423, #426) ([c451623](https://github.com/yannicschuller/flowplan/commit/c451623cf8b104dd3230f77243fc8182e14f4f07))
- Russian catalogue translated; count texts without English plural endings ([f477233](https://github.com/yannicschuller/flowplan/commit/f47723374c37af43cf7b085d51ec44300ce9d867))
- HTML viewer: "Always allow for this file" remembers scripts per person (#425) ([228f188](https://github.com/yannicschuller/flowplan/commit/228f1883302805aa8dbe9048ec9954473d21d01a))
- Print in the iPhone/iPad and Android app through the app (#424) ([9d79b1d](https://github.com/yannicschuller/flowplan/commit/9d79b1d159a1332dd4dea46e68536526188dc37c))
- Help docs: Russian in translation (#422) ([8bc143a](https://github.com/yannicschuller/flowplan/commit/8bc143a9f421de8e4b95c4579d22968620d8d12e))
- Russian catalogue for translate.flowplan.org, not in the app yet (#422) ([8b4a831](https://github.com/yannicschuller/flowplan/commit/8b4a83193c8e85b49901fe92976207ef12249512))
- Test workflow queue: judge the longest hold against the whole drain ([aa7ed81](https://github.com/yannicschuller/flowplan/commit/aa7ed815dbb45701bf884a2d89028fc16ce5a3dc))
- Offline: pages made offline open while the app copy lags; say when the device has no room (#370, #417) ([dcad92a](https://github.com/yannicschuller/flowplan/commit/dcad92af128fd9d624c6eff57654c121afcc3475))
- Test study: the whole file stays clear of the study day boundary ([91727ea](https://github.com/yannicschuller/flowplan/commit/91727ea6450c050092c8be3198636e192021066b))
- iPad: image bar and markup tools take the tap, not the text menu ([a35f35c](https://github.com/yannicschuller/flowplan/commit/a35f35c499c4ea956625f2d72bc5c2db5d9b6914))
- Test: read-rule check ignores digits inside random ids ([c17f095](https://github.com/yannicschuller/flowplan/commit/c17f0951772afb67af1f4d194869acedad6f1e09))
- Live streams uncompressed; unchanged cursor heartbeats stay home (#383) ([f7840db](https://github.com/yannicschuller/flowplan/commit/f7840db184f892ca6733d2f0d686e92d7b1f66a0))
- Help docs: move tasks to a database (#420) ([24615ac](https://github.com/yannicschuller/flowplan/commit/24615ac08e879f6d1e3387b8900749918606eab2))
- Documents: move a document's tasks into a task database (#420) ([cc10efd](https://github.com/yannicschuller/flowplan/commit/cc10efddca5d93f185e5b31141b9c93dac22044b))
- Help docs: rename books and chapters (#421) ([c13631e](https://github.com/yannicschuller/flowplan/commit/c13631eee5565f1ea7747a551656d341b5473135))
- Library: rename a book or chapter in place on its overview (#421) ([ceacfcb](https://github.com/yannicschuller/flowplan/commit/ceacfcbbcdbcfcf59173462e166ebad9703de0ec))
- Document tables: the grid with separate borders, so WebKit paints it on wide tables too (#419) ([87069ab](https://github.com/yannicschuller/flowplan/commit/87069ab15f4225e9e4f74a60b3dd4c1d45ba450a))
- Help docs: offline storage (#417) ([b4bd0a3](https://github.com/yannicschuller/flowplan/commit/b4bd0a388b411cba7a3958bab09107d09154f096))
- Offline copy: storage budget per device, persistent storage, "Keep offline" and storage per space (#417) ([955e589](https://github.com/yannicschuller/flowplan/commit/955e5890f00b5c6a819dc3b3153d5868ca4a2848))
- Test study: count today's cards at a fixed midday, not across the 04:00 study day start ([b08de8f](https://github.com/yannicschuller/flowplan/commit/b08de8fb0834f66008a3f98fb7db66a1de256d24))
- Help docs: several processes on one host ([78f59df](https://github.com/yannicschuller/flowplan/commit/78f59df47d9162c6484bb1b80d14d7630e0b2c91))
- Several processes: measurements, the knee and the recommended default (#383) ([7fe010a](https://github.com/yannicschuller/flowplan/commit/7fe010a957920fb24f152d8ffc5472d5af092156))
- Standalone check: three processes behind the port, a write read by all, SIGTERM ends all (#383) ([6814cb4](https://github.com/yannicschuller/flowplan/commit/6814cb4a250c47af22edd4ab28b4f11767d04fac))
- Visual baselines from ubuntu-latest ([4d9aac4](https://github.com/yannicschuller/flowplan/commit/4d9aac414b4124ac9de2a986aabf8b7836ae4cc7))
- Browser specs: e-mail change matches its own alert, form QR reads the downloads ([99d98d3](https://github.com/yannicschuller/flowplan/commit/99d98d3ce0587a662907b6cdc6d173f10ada1f4e))
- Help docs: e-mail change, default values, rule placeholders, relay keys, form QR code ([1c72140](https://github.com/yannicschuller/flowplan/commit/1c721409a7dc35ba59eecdde166a3f815447493b))
- Add a QR code for a form's link (#415) ([f58e164](https://github.com/yannicschuller/flowplan/commit/f58e164e76eddca08f445ae541d8dac0d76f9773))
- Processes: keep the IPC channel referenced; a channel error is not a supervisor crash (#383) ([696c47a](https://github.com/yannicschuller/flowplan/commit/696c47a4019dc61c50a1b3382bcaafc415a3ee84))
- Forms that ask for a sign-in link to the sign-in page and come back (#416) ([291998a](https://github.com/yannicschuller/flowplan/commit/291998a6747fa1e591213950768879398395f5ad))
- Load test: serve.mjs --data-from, a seeded data directory copied for each run (#383) ([65bbb5a](https://github.com/yannicschuller/flowplan/commit/65bbb5a87cc51535ff493dfc59f9a02707f1462d))
- Entrypoint tests: processes.mjs with FLOWPLAN_PROCESSES > 1, on every path (#383) ([ed36b2d](https://github.com/yannicschuller/flowplan/commit/ed36b2d9310c0e854d1741a281599f7cf5b3a8fe))
- Test journal-completed: days ten years ahead, so entries written now never land on them ([bd82d55](https://github.com/yannicschuller/flowplan/commit/bd82d5568b9276672e302689f72d47182c81f638))
- Processes: JSDoc types for the supervisor's helpers (#383) ([95bfb36](https://github.com/yannicschuller/flowplan/commit/95bfb3683b7eb0e85ed44712f878c420ca156bbf))
- Processes in the image, the archives, the specs' servers and the load test (#383) ([6bf9039](https://github.com/yannicschuller/flowplan/commit/6bf90390342bc5fda7c080799bdd7b8736c6a51a))
- Monitoring with several processes: a row per process, the host counted once (#383) ([4db7679](https://github.com/yannicschuller/flowplan/commit/4db76792a77f6aa60cafd217afecfddbd695e41c))
- Setup restore with several processes: progress from the restoring process, restart to apply (#383) ([bcc759e](https://github.com/yannicschuller/flowplan/commit/bcc759e5505ebcaa4953dd62efe14c5ca54151ba))
- Processes: rate limits, AI slots and presence shared per host (#383) ([1eb07da](https://github.com/yannicschuller/flowplan/commit/1eb07dafe3bc5cd1241a6abfa6da0eb4e089ae57))
- Processes: the bus over IPC, process 1 runs the timed jobs and the restore (#383) ([479d796](https://github.com/yannicschuller/flowplan/commit/479d79678e82bcc7d625f3c0b17bea2df2317ac1))
- Processes: a supervisor that runs FLOWPLAN_PROCESSES copies of server.js (#383) ([771afe4](https://github.com/yannicschuller/flowplan/commit/771afe47c729197aa4842195414dad96ea8eff24))
- Design note: several processes behind one port (#383) ([a50fb86](https://github.com/yannicschuller/flowplan/commit/a50fb866af448caf88fd7ed7880d75ed275643a8))
- Default values per database property (#411) ([f40555c](https://github.com/yannicschuller/flowplan/commit/f40555cf9160d5ad01c341574699d84d37fddb02))
- Push test: tell "relay could not fetch this instance's keys" apart from Apple/Google (#414) ([9c6c0c7](https://github.com/yannicschuller/flowplan/commit/9c6c0c7ebe12cdff676d926577d4e57021a7dfc6))
- Change your own e-mail address (#405) ([a105ce2](https://github.com/yannicschuller/flowplan/commit/a105ce2b2cea189403aab8751a7373f90f310da5))
- Rules: placeholder picker for "Aufgabe erstellen" (#413) ([807dfe0](https://github.com/yannicschuller/flowplan/commit/807dfe043729c9723b5be6d14b2eead7b8f8d99b))
- Forms: long titles wrap and shrink on narrow screens (#412) ([a6a8462](https://github.com/yannicschuller/flowplan/commit/a6a8462749cb3cfb254c47e621a4a52c9bed8f65))
- Cluster test: who else has a document open counts across instances (#383) ([678dd1a](https://github.com/yannicschuller/flowplan/commit/678dd1aaa8b84317ace7e4a0c014821bccfce5d1))
- Bootstrap page list: who reads what kept under "roles" alone (#383) ([cff06ae](https://github.com/yannicschuller/flowplan/commit/cff06ae1dc30d80375483cd7539e29affc2dd53b))
- Whiteboard pointer only while someone else is on the board (#383) ([a667b62](https://github.com/yannicschuller/flowplan/commit/a667b6239769d11b052acebf4d59713543467e33))
- Editor cursors over the live channel; none sent while alone (#383) ([fe20298](https://github.com/yannicschuller/flowplan/commit/fe20298dbc171af77fc383d48ab666b6f634d941))
- Load test: cursors as the web editor sends them, whiteboard pointers (#383) ([b8642f2](https://github.com/yannicschuller/flowplan/commit/b8642f20ffddca3bddec2c0ae2f89305b6e13426))

</details>

## v0.11.0 – 2026-11-20

### New

- File previews: 3D and CAD files (STL, OBJ, glTF/GLB, 3MF, STEP, IGES), 2D drawings (DXF, DWG), spreadsheets (CSV, XLSX) and uploaded HTML files open right in Flowplan – HTML isolated, scripts only on request ([#384](https://github.com/yannicschuller/flowplan/issues/384), [#398](https://github.com/yannicschuller/flowplan/issues/398), [#402](https://github.com/yannicschuller/flowplan/issues/402)).
- Timeline: ranges, continuous zoom, free scrolling, milestones, and arrows and hierarchy set per view ([#390](https://github.com/yannicschuller/flowplan/issues/390), [#394](https://github.com/yannicschuller/flowplan/issues/394), [#395](https://github.com/yannicschuller/flowplan/issues/395)).
- Side panel: open records beside the view and PDFs beside the page – with annotations and snippets into a notebook ([#392](https://github.com/yannicschuller/flowplan/issues/392)).
- Comments on text sit in the margin beside their passage ([#387](https://github.com/yannicschuller/flowplan/issues/387)).
- AI: model and quota per person and group (Administration → Users), limits for the whole instance, and everyone sees what is left ([#382](https://github.com/yannicschuller/flowplan/issues/382)).
- "Ask AI" as a chat with a greeting, suggestions and an input box with options.
- Show and hide features: per person, with a default for new accounts, or for the whole instance ([#378](https://github.com/yannicschuller/flowplan/issues/378), [#386](https://github.com/yannicschuller/flowplan/issues/386)).
- Offline: new pages, databases, boards, notebooks, template pages and uploads wait on the device until the connection is back ([#370](https://github.com/yannicschuller/flowplan/issues/370)).
- Automations: "Create task" adds a task to the record or to a task database ([#380](https://github.com/yannicschuller/flowplan/issues/380)).
- Starter content for new accounts ([#381](https://github.com/yannicschuller/flowplan/issues/381)).
- Flashcards: Anki sub-decks as databases of their own, AI flashcards right from the PDF viewer, image occlusion with zoom, a memory model per sub-deck and card type, decks as marketplace templates ([#341](https://github.com/yannicschuller/flowplan/issues/341), [#342](https://github.com/yannicschuller/flowplan/issues/342), [#343](https://github.com/yannicschuller/flowplan/issues/343), [#344](https://github.com/yannicschuller/flowplan/issues/344), [#345](https://github.com/yannicschuller/flowplan/issues/345)).
- Whiteboards follow dark mode; anyone who prefers a light canvas picks "Always light" ([#399](https://github.com/yannicschuller/flowplan/issues/399)).
- A short sound for new notifications while Flowplan is open (can be switched off) ([#401](https://github.com/yannicschuller/flowplan/issues/401)).
- Image markup: pinch to zoom and pan, a visible "Mark up" button ([#404](https://github.com/yannicschuller/flowplan/issues/404)).
- Forms suggest earlier answers while typing and support fixed suggestion lists ([#374](https://github.com/yannicschuller/flowplan/issues/374), [#385](https://github.com/yannicschuller/flowplan/issues/385)).
- Emoji suggestions after ":" in the editor, and password fields with an eye button ([#388](https://github.com/yannicschuller/flowplan/issues/388), [#372](https://github.com/yannicschuller/flowplan/issues/372)).
- S3 storage: optionally cache only part of the files locally, the bucket holds them all ([#389](https://github.com/yannicschuller/flowplan/issues/389)).

### Improved

- Much faster with many people: a live signal instead of polling, search, exports and opening large databases in background threads, filters in SQL, less memory per person ([#383](https://github.com/yannicschuller/flowplan/issues/383)).
- A smaller image (435 → 278 MB) and less JavaScript when the app loads.
- Library: all shelves in the navigation, books and chapters open as overviews ([#329](https://github.com/yannicschuller/flowplan/issues/329)).
- Published and shared pages: full width for databases, a theme button, back to the view ([#391](https://github.com/yannicschuller/flowplan/issues/391), [#393](https://github.com/yannicschuller/flowplan/issues/393)).
- The AI writing assistant makes room for "AI actions" and closes once they ran ([#400](https://github.com/yannicschuller/flowplan/issues/400)).
- Marketplace packages and templates leave people out ([#345](https://github.com/yannicschuller/flowplan/issues/345)).
- Litestream: a stuck replica is detected earlier; how much it logs can be set ([#335](https://github.com/yannicschuller/flowplan/issues/335)).
- Mac desktop app: passkeys from the iCloud Keychain through the browser; passkeys can also be added from the phone apps.
- Missing French and Chinese texts filled in ([#339](https://github.com/yannicschuller/flowplan/issues/339)).

### Bug fixes

- Nothing moves under your finger on touch screens any more; drawing blocks no longer trap touches ([#377](https://github.com/yannicschuller/flowplan/issues/377), [#322](https://github.com/yannicschuller/flowplan/issues/322)).
- Clicks right after switching a database view reach the new view ([#338](https://github.com/yannicschuller/flowplan/issues/338)).
- Moving, renaming or restyling a space shows up in other tabs at once.
- A link to a record no longer reports it as gone too early.
- Timeline on phones: titles in two lines, labels clear of the arrows.
- Emoji icons in the sidebar, favorites and recent pages are no longer clipped.

<details>
<summary>All commits</summary>

- Release notes for 0.11.0, version references from 0.10.2 to 0.11.0 ([218486c](https://github.com/yannicschuller/flowplan/commit/218486c71548fe5be24cffda0ff157087183152a))
- Revert the @xyflow/react 13 upgrade for now ([94708fc](https://github.com/yannicschuller/flowplan/commit/94708fc5e1c6a7b3948856124d509bf5a76773a5))
- Upgrade @xyflow/react to 13 ([e07d7c5](https://github.com/yannicschuller/flowplan/commit/e07d7c51e2ee0ae28a500be1078a4dd8be102cc4))
- Update all @tiptap packages to 3.35.0 ([6d8f06f](https://github.com/yannicschuller/flowplan/commit/6d8f06fa8e15195b277492e85172546877612900))
- Bump @simplewebauthn/server from 14.0.3 to 14.1.0 ([050345e](https://github.com/yannicschuller/flowplan/commit/050345e7d0843ef91657eed53953e7789088eb61))
- Browser spec image-markup-zoom: a pinch lands within a few per cent ([19ea0a4](https://github.com/yannicschuller/flowplan/commit/19ea0a407e156d0c354fb137fccbb7a1e56411c1))
- Help docs: image markup with zoom ([e728270](https://github.com/yannicschuller/flowplan/commit/e7282702e9a684dbf1c29e7c8ef5f64efaff9458))
- Opening a database: the backlinks' table brought up to date first (#383) ([265fe81](https://github.com/yannicschuller/flowplan/commit/265fe8121c0ef36ece675eba7fb17845f47e87bb))
- Worker pool: ifFree work whose thread ends runs on the request thread (#383) ([24f3138](https://github.com/yannicschuller/flowplan/commit/24f31382c570cf8f91efea2bf11cf3d22ca96e87))
- Opening a database: built and serialised in a worker thread when one is free (#383) ([e8a1ed6](https://github.com/yannicschuller/flowplan/commit/e8a1ed6ef4ef6929798d4621a32e5cecc083b04c))
- MCP query_database in a worker thread when one is free (#383) ([6e5589b](https://github.com/yannicschuller/flowplan/commit/6e5589bcdf995d16e17580eedec071d93e9f831b))
- Search in a worker thread when one is free (#383) ([13cde69](https://github.com/yannicschuller/flowplan/commit/13cde69e1beccb7d8358178bfeaf7a1d650f2fc2))
- SQLite rows as fast objects: built from arrays in column order (#383) ([52fdc2e](https://github.com/yannicschuller/flowplan/commit/52fdc2e53f6e09e9d257ebca85d779a497fc2fd4))
- Image markup: pinch to zoom and pan, a visible "Markieren" button (#404) ([31959a2](https://github.com/yannicschuller/flowplan/commit/31959a2c877891b176c53355628459a29da8b847))
- Help docs: changing the e-mail address ([9175038](https://github.com/yannicschuller/flowplan/commit/9175038d20a11d880c084ae0974bd7cdfd48085a))
- Help docs: file previews page, scripts in the HTML preview, notification sound ([1a536df](https://github.com/yannicschuller/flowplan/commit/1a536df528e55a54dcd08bcaa324bb16f48c30f0))
- Read-only viewer for CSV and XLSX files (#402) ([f84d8ea](https://github.com/yannicschuller/flowplan/commit/f84d8ea81276746d948dead741e100cd9284b978))
- AI writing assistant: closes once its actions ran (#400) ([07db71b](https://github.com/yannicschuller/flowplan/commit/07db71b009e752effe0620dfbb651b6b24cde3c3))
- Notifications: a short sound in the open app (#401) ([fdbcbb3](https://github.com/yannicschuller/flowplan/commit/fdbcbb351fa6b2fdb0cf6069a78c614f755ad438))
- HTML preview: tidy the comment on scripts (#398) ([eaa1b0f](https://github.com/yannicschuller/flowplan/commit/eaa1b0f08d4ac4b2a49415d335411e4f63698846))
- HTML preview: run scripts on request, isolated (#398) ([6f7a59d](https://github.com/yannicschuller/flowplan/commit/6f7a59d62c96bb9b6175d44917e1bacb684ec8b0))
- Help docs: document scanning on Android ([bfc993d](https://github.com/yannicschuller/flowplan/commit/bfc993df7caf72393277c0a2c8c73eba5e335064))
- HTML preview: the size limit from FLOWPLAN_HTML_PREVIEW_MB (#398) ([b9f800d](https://github.com/yannicschuller/flowplan/commit/b9f800dc998f767f7d8a4f623ee1dea4a42be7ab))
- AI writing assistant: step aside for "KI-Aktionen" (#400) ([cbeb563](https://github.com/yannicschuller/flowplan/commit/cbeb56309597693feb29d387723a801b7b4bc09e))
- Gallery: the HTML preview dialog is not in a scene yet ([766b2c5](https://github.com/yannicschuller/flowplan/commit/766b2c5d54aceb5ec931316a7351f0a72ea2f607))
- Help docs: HTML preview, dark whiteboard canvas ([b10328b](https://github.com/yannicschuller/flowplan/commit/b10328b3d27d633a1c73ae7d873589f4f9896c13))
- Whiteboard: dark canvas in dark mode (#399) ([5ed1e0a](https://github.com/yannicschuller/flowplan/commit/5ed1e0a9c4601f89d3fe068ecbbced7daeaa0868))
- Sandboxed viewer for uploaded HTML files (#398) ([6cc97d6](https://github.com/yannicschuller/flowplan/commit/6cc97d68453c9fe4eefd7451a021631ca9160bd4))
- Browser specs: published records beside the view, layout saved via API ([a5750f8](https://github.com/yannicschuller/flowplan/commit/a5750f8ec50fbe7c15b69e6813d008c6d86dfc1a))
- Bootstrap cache test: space changes move the workspace's page version ([3c52548](https://github.com/yannicschuller/flowplan/commit/3c52548dec51f295a9b223f54cb48632a3cc399e))
- Live signal: moving, renaming or restyling a space tells the other tabs ([dbd57ce](https://github.com/yannicschuller/flowplan/commit/dbd57ceb81ab411dcaee782027ef36bd3575a478))
- Record links: ask for the database once before calling a record gone ([bb1dd2c](https://github.com/yannicschuller/flowplan/commit/bb1dd2c0694e033f22b5dd3d90d0be338e2a156e))
- Timeline: titles on phones in two lines, beside-labels clear of arrows ([97a4ae0](https://github.com/yannicschuller/flowplan/commit/97a4ae0e1c35d14bcab0b3a7bfccf40d88cf9a89))
- Help docs: FLOWPLAN_WORKERS ([c5d2f97](https://github.com/yannicschuller/flowplan/commit/c5d2f97fb04879a0a8894beaafead0681f575ff1))
- Ask AI on phones: the greeting from the top, without the hint in the short sheet ([da11085](https://github.com/yannicschuller/flowplan/commit/da11085bf482666e79b6f22b09d23468d11408f5))
- Ask AI: a failed answer keeps its own quiet error box; spec shots of the details ([8e9eb17](https://github.com/yannicschuller/flowplan/commit/8e9eb1746a15d9543e40fa2f691c5304cda3a5ea))
- Help docs: AI model per person, desktop passkeys ([fc376d3](https://github.com/yannicschuller/flowplan/commit/fc376d3c30594371a0da2eb071cd9959e65acad6))
- Mac desktop app: passkeys from the iCloud Keychain through the browser ([dbb41b2](https://github.com/yannicschuller/flowplan/commit/dbb41b267ceb21a8d29f6b7b8201e37324182003))
- Worker threads: AsyncLocalStorage on globalThis, as Next.js's server has it (#383) ([a129507](https://github.com/yannicschuller/flowplan/commit/a129507549c120b0157b0b8322ba4cb87ec1d7f2))
- Worker threads: English texts of the new messages (#383) ([7d6f9e9](https://github.com/yannicschuller/flowplan/commit/7d6f9e94ec338e6467bf4f1e439e447443081e98))
- Server-side database queries: filters in SQL, only the page computed (#383) ([5c6cbbf](https://github.com/yannicschuller/flowplan/commit/5c6cbbf9acc60eb86ce32c509194a302db914c7a))
- AI model per person: English, French and Chinese error texts ([e7a73bf](https://github.com/yannicschuller/flowplan/commit/e7a73bf98f1c38bc37d2ce5682c2466bee40e2a7))
- Ask AI: browser spec for the greeting, suggestions, composer pills and phone sheet ([7569a4f](https://github.com/yannicschuller/flowplan/commit/7569a4fa7b27d6447148249f0811d15a7ea3455c))
- Ask AI: chat with suggestions – greeting, composer box with pills, quiet sources ([88637fb](https://github.com/yannicschuller/flowplan/commit/88637fba26dedeadf38a1672a2af4f7018c8db09))
- Worker threads: .env.example and the database architecture notes (#383) ([a469fe5](https://github.com/yannicschuller/flowplan/commit/a469fe5894e80a481c7e0b136f46f06c87ddb6df))
- AI model per person: browser spec (Opus for one person, Haiku for the rest) ([d1d284d](https://github.com/yannicschuller/flowplan/commit/d1d284ddc4bf82f4b5c4de3562352c341864305e))
- AI model per person: French and Chinese texts ([15702cd](https://github.com/yannicschuller/flowplan/commit/15702cdab7188327ddd287ebc45974fd8a17a84a))
- Worker threads: metrics, standalone check, type fixes (#383) ([a49fcd3](https://github.com/yannicschuller/flowplan/commit/a49fcd3aca2989c97268a8d6b2a4432c4bb00dc9))
- AI: model and quota per person and group (Administration → Benutzer) ([b031512](https://github.com/yannicschuller/flowplan/commit/b03151243f26f89ca00fd43a0bfc70593352568a))
- Desktop sign-in page: the code wraps and has a copy button ([aca8e8a](https://github.com/yannicschuller/flowplan/commit/aca8e8a5272453a60f97486f5d1942a192cc0a27))
- Exports and import reading in worker threads (#383) ([8f9b485](https://github.com/yannicschuller/flowplan/commit/8f9b485d0884939238beb2226cf82253d77b08d1))
- AI quotas: the usage card lines up with its header and tables ([26f42be](https://github.com/yannicschuller/flowplan/commit/26f42becc45dddf79ed1f70cd9c18ab72db07427))
- Help docs: timeline arrows, shifting, hierarchy and groups (#394, #395) ([cf0b48c](https://github.com/yannicschuller/flowplan/commit/cf0b48cae4749933f3e9d2fd2c664cc846f186a2))
- SDK: timeline settings and the unlink/restore commands (#394 #395) ([387e991](https://github.com/yannicschuller/flowplan/commit/387e991aedac919ca4ec56688267960a250b73f5))
- Help docs: removing old cover images (#396) ([4e009f8](https://github.com/yannicschuller/flowplan/commit/4e009f877b5430721105c1030e9f76800f03b6ab))
- Timeline: one arrowhead size, coloured bars keep their colour on hover (#394 #395) ([66e1f8f](https://github.com/yannicschuller/flowplan/commit/66e1f8f1004f3d0fb441c7e91b901942efeb63b6))
- Timeline: browser specs for arrows, shift modes with undo and the hierarchy (#394 #395) ([a6cc528](https://github.com/yannicschuller/flowplan/commit/a6cc52892677cdecc29c1995d571494a4e0dfbee))
- Gallery: cover picker scene with a former, unused cover (#396) ([f719ada](https://github.com/yannicschuller/flowplan/commit/f719ada4fa1d2467c7ffa69acdea0923ed72654b))
- Timeline settings: French and Chinese texts (#394 #395) ([7258895](https://github.com/yannicschuller/flowplan/commit/725889561d2f0fd8a5cdfa56c6b14c3d60dd5d58))
- Timeline: per-view arrow and hierarchy settings (WIP, #394 #395) ([3d08bea](https://github.com/yannicschuller/flowplan/commit/3d08beae287e22d77daebff3ee719aa8dd2872e0))
- Cover dialog: remove images no longer used (#396) ([d72418d](https://github.com/yannicschuller/flowplan/commit/d72418d40d1fb9acac634fb6b583aad95a01dbdc))
- Help docs: live updates without reloading (#383) ([9ff286d](https://github.com/yannicschuller/flowplan/commit/9ff286d5baa7a5868838ea65171847e1b07eff26))
- Workspace live signal instead of polling, cheap 304 before building (#383) ([424c133](https://github.com/yannicschuller/flowplan/commit/424c13301ebc5e86dfc5a46b739de84057c07b76))
- CI: start a fresh Next build cache (v2) ([8f9d2f5](https://github.com/yannicschuller/flowplan/commit/8f9d2f5297b5e7ac857df11be55e811188d568ec))
- Quality: JS budgets after trimming the shell (about 3 % above the new values) ([4efaf86](https://github.com/yannicschuller/flowplan/commit/4efaf8620afed6fbee66444525963ee2c956b177))
- Image: one API route and shared server chunks – standalone 435 → 278 MB ([19f5a94](https://github.com/yannicschuller/flowplan/commit/19f5a94d7ab4891d6619c85427ee8ae256a2d4cd))
- Client JS: the root page's sign-in loads only for visitors (-15 KB shell) ([1f4a55c](https://github.com/yannicschuller/flowplan/commit/1f4a55c4e9482b7367c36fdbb6dac38e71402fa7))
- Client JS: embedded whiteboards load their renderer on use (-43 KB document) ([bf8aded](https://github.com/yannicschuller/flowplan/commit/bf8aded7c30e54c8b8d12027cf17de750f6d29b4))
- Client JS: the database view loads with the first database (-121 KB shell) ([415c387](https://github.com/yannicschuller/flowplan/commit/415c38779463460a3760d37b645fa1eeae02c2a2))
- Client JS: icons only in the weights the app draws (-75 KB shell) ([2155ecc](https://github.com/yannicschuller/flowplan/commit/2155ecc9884d543c791cecdb2b040acf87ca045a))
- Help docs: side panel and PDF side panel (#392) ([05ae635](https://github.com/yannicschuller/flowplan/commit/05ae635753d692a18ead00287315ef02d2c57c68))
- Side panel: records beside the view (#392), PDFs beside the page ([a6b52c9](https://github.com/yannicschuller/flowplan/commit/a6b52c9c784b23bb250bafeb09326e4963004139))
- Help docs: #384, #387, #389, #390, #393, #329 ([8762527](https://github.com/yannicschuller/flowplan/commit/8762527d7092946f1695270f3d227f295463fc5b))
- Quality: JS budgets after #329, #390 and #393 (measured +1-5 KB in the shell) ([c6b51bd](https://github.com/yannicschuller/flowplan/commit/c6b51bd587b99d76df434064de8f9af1782c3e04))
- Timeline: ranges, continuous zoom, free scrolling, milestones (#390) ([6ff5d4a](https://github.com/yannicschuller/flowplan/commit/6ff5d4a03b27f4e62c7386e2162d69ed62f58bae))
- Library: books and chapters open as overviews, a small "New book" dialog (#329) ([7403a38](https://github.com/yannicschuller/flowplan/commit/7403a38e6e360126f385ddb7edfca974e409e22b))
- Published pages: theme button, back to the view, record title in the path (#393) ([1793cfc](https://github.com/yannicschuller/flowplan/commit/1793cfc962bf8ae5eec13584d813f7c92fecaaf1))
- Drawing viewer for DXF and DWG files (#384) ([973afd1](https://github.com/yannicschuller/flowplan/commit/973afd11f072dbd93a23a5946fcd921d6c1ae25e))
- S3_LOCAL_CACHE: keep only part of the files locally, the bucket holds them all (#389) ([c36b007](https://github.com/yannicschuller/flowplan/commit/c36b007a4b53028f6fcd138084e4923f31184a97))
- Gallery: list the emoji suggestions popup as not yet covered (#388) ([3411327](https://github.com/yannicschuller/flowplan/commit/34113270f68e1f75f5a7d148643c78bda21a2c5a))
- Gallery: list the emoji suggestions popup as not yet covered (#388) ([3150841](https://github.com/yannicschuller/flowplan/commit/3150841729d76ea84919b08460c7695621f5034d))
- Text comments in the margin beside their passage (#387) ([e7e598b](https://github.com/yannicschuller/flowplan/commit/e7e598b8e0bb8e14e7ab9a745c04257133500c68))
- Shared and published database pages use the full width, like in the app (#391) ([d24ab5b](https://github.com/yannicschuller/flowplan/commit/d24ab5b9fb8fa7aaa42b34f054e1aa455c40f7a5))
- help-docs: features of this instance (#386), emojis with ":" (#388) ([cc07d31](https://github.com/yannicschuller/flowplan/commit/cc07d312a4ae0054eab6dc64fd9f009f4e054c83))
- Editor: the image annotator loads when an image is annotated ([b974623](https://github.com/yannicschuller/flowplan/commit/b97462324d7964f6e8ae61c103c0a6903638a1bd))
- Editor: emoji suggestions after ":" (#388) ([f45282f](https://github.com/yannicschuller/flowplan/commit/f45282f380056d2e45285c03d00a8a9a804a8188))
- Switch features off for the whole instance (#386) ([67ead07](https://github.com/yannicschuller/flowplan/commit/67ead07beb515206eadcaa40b6e29263c747271c))
- help-docs: widgets 2026 ([772c998](https://github.com/yannicschuller/flowplan/commit/772c9986a8a1d6c3a8a57559a1643462f91abde8))
- Form responses: strictly increasing positions, so responses of the same millisecond keep their order ([fe0c95f](https://github.com/yannicschuller/flowplan/commit/fe0c95fceb6bfe7635860afc7dfc1983c6eb5128))
- Opening a database: keep the records' content (#383) ([58a1848](https://github.com/yannicschuller/flowplan/commit/58a18487219d065462a516dd5569c312f92a8410))
- Widgets 2026 (server): workspace colours, four new kinds, iOS widget push, multi-profile devices ([54d9656](https://github.com/yannicschuller/flowplan/commit/54d9656c8815a296a13922b7a1f58617be174db9))
- help-docs: 3D and CAD files (#384) ([10e1d47](https://github.com/yannicschuller/flowplan/commit/10e1d47af64caf17a6c82bd713a42fb6840184e8))
- 3D viewer for STL, OBJ, glTF/GLB, 3MF, STEP and IGES files (#384) ([8b58c1c](https://github.com/yannicschuller/flowplan/commit/8b58c1cc323b6b4fd40d0f81ee1e5f4dc08a655f))
- Opening a database: one copy per record, not two (#383) ([7a8ee70](https://github.com/yannicschuller/flowplan/commit/7a8ee70da8a6c155b113b2a86c1a7ba583270738))
- Sidebar, favorites, recent pages: emoji icons are no longer clipped ([90e0969](https://github.com/yannicschuller/flowplan/commit/90e09696a8e1b26c2bf84b4a57755a3c2ea64469))
- Opening a database: slim related data, kept record previews (#383) ([1550158](https://github.com/yannicschuller/flowplan/commit/155015898e5093db359f8ef3d0938584927d7754))
- Kept roles and page lists: less memory per person (#383) ([800bac0](https://github.com/yannicschuller/flowplan/commit/800bac0004ce2bf9fa02b80399eaf1faa515a7b2))
- Bootstrap: page list and members kept across requests, cheap 304 (#383) ([3152822](https://github.com/yannicschuller/flowplan/commit/3152822147fbd36a40307e6fc34b51569d8f1569))
- Form designer: one notice above the questions instead of one per question, options in one row (#385) ([a866cc0](https://github.com/yannicschuller/flowplan/commit/a866cc04ae8a5517da7de34f0feae75b88dbdc0c))
- help-docs: form suggestion lists (#385) ([fab5a96](https://github.com/yannicschuller/flowplan/commit/fab5a96a0b1f77666bf4599b06ec280750d9af98))
- help-docs: templates leave people out (#345) ([a7468c5](https://github.com/yannicschuller/flowplan/commit/a7468c56fe5d57c9c9ae8e274d842e56ab9b533c))
- Forms: fixed suggestion lists and a visible members-only hint (#385) ([ede28ce](https://github.com/yannicschuller/flowplan/commit/ede28ce2eba7f5a156e9300e5ccfd15fa6e3e166))
- Roles of all pages of a workspace at once (#383) ([e54736f](https://github.com/yannicschuller/flowplan/commit/e54736fa2f4741d0b294bde707b327f2db54cf1d))
- Marketplace: every published package leaves people out (#345) ([24394db](https://github.com/yannicschuller/flowplan/commit/24394dbec4c35644cfb64b0b4d7e8ff6f1d12093))
- Load test: idle tabs (--kind idle) and the cost of a 304 in the probe (#383) ([8cbca79](https://github.com/yannicschuller/flowplan/commit/8cbca79834d8a8aca3ace1a65dff7d3908ca8ed8))
- help-docs: how Flowplan uses the SQLite file (#383) ([1cc1b37](https://github.com/yannicschuller/flowplan/commit/1cc1b37a08995f0bd3d982de0d6813e43928b640))
- Library test: index all 1,000 pages before measuring the search (#383) ([a283834](https://github.com/yannicschuller/flowplan/commit/a283834d4c219a414649ee45dd8d32f62288ca71))
- help-docs: AI quotas (#382) ([7253fb1](https://github.com/yannicschuller/flowplan/commit/7253fb1529959678a9141dcbece0b52f8dde508d))
- marketplace-study test: portable cells update (PostgreSQL has no json_set) ([4c94179](https://github.com/yannicschuller/flowplan/commit/4c9417949589d968bcf50207ebdc7d0edf0a4402))
- AI quotas: limits per instance, group and person, remaining usage for everyone (#382) ([3b4986f](https://github.com/yannicschuller/flowplan/commit/3b4986faaa51d28b1d2eced9125e91ea82dbbbad))
- help-docs: flashcard decks in the marketplace (#345) ([83e95a3](https://github.com/yannicschuller/flowplan/commit/83e95a3124b4fd7e9736ae63637a4617b6c35b9b))
- Schema 107: backlinks from a links table instead of a full scan (#383) ([31f5a6a](https://github.com/yannicschuller/flowplan/commit/31f5a6a9043c5f78d70952cdb02523499a2282df))
- Flashcard decks as marketplace templates, README flashcard screenshots (#345) ([137756a](https://github.com/yannicschuller/flowplan/commit/137756a36cb00d87937a49e9beb179a7c4fd4cf2))
- Search: slim candidates, snippets for the returned hits only (#383) ([806c08c](https://github.com/yannicschuller/flowplan/commit/806c08c5134d4c4c2499b16dee16ab5a3fecf352))
- Page presence in memory instead of a write per page GET (#383) ([45458f7](https://github.com/yannicschuller/flowplan/commit/45458f73c7e12ca3db7550fe66a355226916b252))
- SQLite rows without a copy (#383) ([b5f6e16](https://github.com/yannicschuller/flowplan/commit/b5f6e1647b2870cd10c6d427eb457a4d68771f37))
- Remember encryptedSpace and the record grants within a request (#383) ([c92f07f](https://github.com/yannicschuller/flowplan/commit/c92f07fe6033160f302e0245ecba8af9c21e5026))
- Schema 106: indexes for permission checks and the page tree (#383) ([fe0a7fa](https://github.com/yannicschuller/flowplan/commit/fe0a7fa366dea7d08e0ec7089311a82c6b5dd418))
- SQLite: synchronous=NORMAL, a larger cache, mmap, PRAGMA optimize (#383) ([1d72e91](https://github.com/yannicschuller/flowplan/commit/1d72e912723686acd9a4988f3ba8f1d0285ebccb))
- Pause the timed refresh in hidden tabs (#383) ([a5eee5b](https://github.com/yannicschuller/flowplan/commit/a5eee5b5479469d2a2f44c7c7c1dea954ec693d8))
- Quality: budgets with the offline page builder in the shell and the features switch (#370, #378) ([fdfc479](https://github.com/yannicschuller/flowplan/commit/fdfc47957b0a17139b6e1ec4412f25106fe8af93))
- Fill the missing French and Chinese UI texts (#339) ([e44f5e0](https://github.com/yannicschuller/flowplan/commit/e44f5e0976f2d36d183fb602943953a10c800ad8))
- Offline: the builder of pages made offline is in the shell again ([7319d85](https://github.com/yannicschuller/flowplan/commit/7319d85fea25baf346df2f83a8c6e8419231362a))
- Offline: fetch the code for pages made offline in the background after start ([fc5fde5](https://github.com/yannicschuller/flowplan/commit/fc5fde5992946914e304dad516c58a61390e89b8))
- French: starter content hint with vous (#381) ([92b07d3](https://github.com/yannicschuller/flowplan/commit/92b07d3850e258e8265dd07caf5fa9fa739c0908))
- French: starter content hint with vous (#381) ([23f7739](https://github.com/yannicschuller/flowplan/commit/23f7739964434a67a6753d233760504cf96d48a3))
- Next.js 16.4.6 (#348) ([51ff270](https://github.com/yannicschuller/flowplan/commit/51ff270e465b684fbc46411cff5b50cc5fbb2502))
- help-docs: show and hide features (#378) ([911bb79](https://github.com/yannicschuller/flowplan/commit/911bb7930ffae42d6897ba3b3a9e4296e6ed63c0))
- Quality: JS budgets for offline creation, the library and app passkeys in the shell ([de07fcb](https://github.com/yannicschuller/flowplan/commit/de07fcb3148e5db14f14f11c7ca6b4801344b488))
- help-docs: automation tasks (#380), starter content (#381) ([e20b325](https://github.com/yannicschuller/flowplan/commit/e20b325b07c66832118458ebe6169b17eea56e6a))
- Features: unique card anchors, server-only schema, light/dark spec shots (#378) ([f798a5b](https://github.com/yannicschuller/flowplan/commit/f798a5be9565373e5a1231adfdb652584e288abb))
- Workspace shell: the ink model loads with the first notebook to send, database kinds on their own ([ed7c304](https://github.com/yannicschuller/flowplan/commit/ed7c304d9552f37400053b2e8d3a5d22018e413a))
- Nothing moves under a finger on touch screens (#377) ([bb0b431](https://github.com/yannicschuller/flowplan/commit/bb0b431d80e9dfbe0754791a8a7d74c745e27cf5))
- Starter content for new accounts (#381) ([7076793](https://github.com/yannicschuller/flowplan/commit/7076793437d3261c4fcdad404d36b2253702d087))
- Automations: "Aufgabe erstellen" – a task in the record or a task database (#380) ([df993f7](https://github.com/yannicschuller/flowplan/commit/df993f775ca703a5400f8c9563c6e5f4e9a62720))
- Load offline page data on demand; library test counts statements only with metrics ([d8fef73](https://github.com/yannicschuller/flowplan/commit/d8fef737b6b7fbf28464348e38e2e771e8b62e8a))
- Features: switch off unused ones per person, admin default for new accounts (#378) ([b2c54fd](https://github.com/yannicschuller/flowplan/commit/b2c54fd07662081c788fd911f6f60a11c8b0b5e6))
- help-docs; desktop-sign-in spec sets the instance up itself ([c66e653](https://github.com/yannicschuller/flowplan/commit/c66e6530950837c47c56aad3be3da205ef7b2f9c))
- Password eye button: "Show characters" instead of "Show password" (#372) ([379be7a](https://github.com/yannicschuller/flowplan/commit/379be7af115680b98974d2f641d77968d6615219))
- Library: all shelves in the main navigation, search grouped by level (#329) ([3cbfc88](https://github.com/yannicschuller/flowplan/commit/3cbfc88f9cc1b2e11d4b1ed96eceeb203e6dfd07))
- Forms: suggest earlier answers while typing a text question (#374) ([2a14aa2](https://github.com/yannicschuller/flowplan/commit/2a14aa264a4ee02b5d810f2bc0c76f00b803ecb4))
- Add a passkey from the phone and desktop apps with a one-time link ([8f179b6](https://github.com/yannicschuller/flowplan/commit/8f179b64d717c6feecc6cb8047194cc1b2f9b08f))
- password-forms test: the shared PasswordInput counts as a password field (#372) ([c84d403](https://github.com/yannicschuller/flowplan/commit/c84d40366a99497d41950f49d9313f3233091c93))
- Workflows: a placeholder alone on its line is Markdown in "Append to journal day" (#376) ([d1c5d1c](https://github.com/yannicschuller/flowplan/commit/d1c5d1c48fb552c31f90ad495e41329024084253))
- Image occlusion: pinch zoom in the card, Anki's text shapes as texts on the picture (#343) ([7f364a0](https://github.com/yannicschuller/flowplan/commit/7f364a01753781f2eb4c897ec59ee50a6f0c9b1f))
- AI flashcards: document-side decks and "Lernkarten erstellen" in the PDF viewer (#342) ([7c6179a](https://github.com/yannicschuller/flowplan/commit/7c6179a65318cde46c8618420f4040f19208c5a0))
- Offline: new pages, databases, boards, notebooks, template pages and uploads wait on the device (#370) ([023c8f3](https://github.com/yannicschuller/flowplan/commit/023c8f363e7de24c7987d44ffbec9baba121e33c))
- Password fields: an eye button shows or hides what was typed (#372) ([6abb1a0](https://github.com/yannicschuller/flowplan/commit/6abb1a09350f3bf219c4fa1ca6d25b110e3b316e))
- Offline: one set of database setups for the server and the device (#370) ([a3a6e19](https://github.com/yannicschuller/flowplan/commit/a3a6e19a0161f2f7a1b4a1286ad51eaafeb1295a))
- Offline: the server takes ids chosen by the device (#370) ([9f62f81](https://github.com/yannicschuller/flowplan/commit/9f62f812e6617cb55fcd313f06dca33771c9d50d))
- FSRS optimisation: on the server, per sub-deck and card type, fsrs-rs's initialisation, workload (#344) ([661f08d](https://github.com/yannicschuller/flowplan/commit/661f08d3343b7b4a40d395dca831a322e068a3d8))
- Anki import: sub-decks as databases of their own, suspended new cards (#341) ([b9e9fff](https://github.com/yannicschuller/flowplan/commit/b9e9fffb8a1d69db8cddd1e6671ea7c386ba6765))
- Docs links: French and Chinese first steps, restore page (#367, #349) ([09bbd44](https://github.com/yannicschuller/flowplan/commit/09bbd4420a7c112dbd7c66e86144c77f507de5ca))
- help-docs: flashcards, card types, calendar on the phone ([9916bac](https://github.com/yannicschuller/flowplan/commit/9916bacb997003ceada9df4d6c510cede440718e))
- Browser specs: view-switch click checks the cross-fade at the press, not a fixed delay ([79f44e7](https://github.com/yannicschuller/flowplan/commit/79f44e7922c74d14986cab4b8dea5c48fa820a61))
- New page dialog: the template tile reads "Template", long labels wrap (#371) ([9ca159c](https://github.com/yannicschuller/flowplan/commit/9ca159c1e1759d57f6c14f71fd10511c2552432f))
- SDK: regenerate after the study queue's streak (#346) ([81702bb](https://github.com/yannicschuller/flowplan/commit/81702bb59a16d25f5d50330ed941c5e92888ca95))
- Design review: Databases – phone calendar, chart width, dialog focus and smaller fixes ([3580846](https://github.com/yannicschuller/flowplan/commit/3580846bb97a52407f30a8133ccfc6cdf069cfbf))
- Design review: Databases – flashcard pages and dialogs (#346) ([d648c71](https://github.com/yannicschuller/flowplan/commit/d648c7131a81f622b1fb352848a34954412706a5))
- Design review: Databases – calmer session end: rating cells, equal buttons (#346) ([836c0e0](https://github.com/yannicschuller/flowplan/commit/836c0e0bb5c579b7a523a6973d1c500e97521cf6))
- Design review: Databases – flashcard focus mode (#346) ([716e063](https://github.com/yannicschuller/flowplan/commit/716e063dbe75c2b2952ca01f366d5cd1b696c821))
- Databases: changing a record moves the database up in Recently updated (#369) ([f5ce122](https://github.com/yannicschuller/flowplan/commit/f5ce122915beba76fabcca152ba2bc1b86e6e94f))
- help-docs: sharing (#340), drawing block (#322) ([8e0a65b](https://github.com/yannicschuller/flowplan/commit/8e0a65b5e457260882030c1cfede2f36f4daeb5a))
- Public flashcards: "In Flowplan lernen" starts the session of the view (#340) ([ab85fed](https://github.com/yannicschuller/flowplan/commit/ab85fed7b8f3d40267c78cc717b7aa5224849858))
- Drawing block: a touch while the block is out of sight does not end drawing (#322) ([66706c7](https://github.com/yannicschuller/flowplan/commit/66706c79c2d4f5061ec89546177364570ee46f69))
- Drawing block: a block flung out of sight no longer traps touches (#322) ([f6957ec](https://github.com/yannicschuller/flowplan/commit/f6957ec4fe92c22f15f4a83c6a5d6c4aeeed644d))
- Database views: clicks right after switching reach the new view (#338) ([7816289](https://github.com/yannicschuller/flowplan/commit/7816289fc0b4d277563b6975d684918364bad3ca))
- Browser specs: restore the instance's AI settings after each test (#336) ([2224d36](https://github.com/yannicschuller/flowplan/commit/2224d363639f4a302f775a64bdfeceab8de725c3))
- Help docs after the app passkey docs ([828c0fb](https://github.com/yannicschuller/flowplan/commit/828c0fb091b2f87777708b05dc561703008f172d))
- App: passkeys are added in the browser ([bbde91c](https://github.com/yannicschuller/flowplan/commit/bbde91c540dcec39f07d919f3a52c5f259f40579))
- Help docs after the troubleshooting page ([5ceceeb](https://github.com/yannicschuller/flowplan/commit/5ceceebf3456f003027227ae2e4f36da61a2ce51))
- CI: report AI help docs that are out of date with flowplan-docs (#368) ([0ea3f8a](https://github.com/yannicschuller/flowplan/commit/0ea3f8a48439f9a15e5a066eb8d458090efc2504))
- Litestream: detect a stuck replica earlier, by its memory (#335) ([aa217fc](https://github.com/yannicschuller/flowplan/commit/aa217fce3d4d548ae0cee84669ee6c1c682f8763))
- Litestream: FLOWPLAN_LITESTREAM_LOG_LEVEL sets how much it logs ([154558c](https://github.com/yannicschuller/flowplan/commit/154558cf7966eb69d95b38a0aa521bcc908d1d2d))
- Site media: check the screenshot pipeline weekly (#363) ([87b424f](https://github.com/yannicschuller/flowplan/commit/87b424fc75ea40db0a4fe73544c56f1c17857930))

</details>

## v0.10.1 – 2026-11-18

### Bug fixes

- Litestream: the automatic repair of a stuck replica failed in the image with "Cannot find module", because the folder /app/scripts was not readable for the app user. The build checks this now.
- The archives for installs without Docker (e.g. YunoHost) are attached to the release again.
- No more "cannot open … litestream.log" on the first start with Litestream.

<details>
<summary>All commits</summary>

- Release notes for 0.10.1 ([22b3075](https://github.com/yannicschuller/flowplan/commit/22b3075fba40193071afb8fed35b7dc5e90a1743))
- Entrypoint: no "cannot open" for a Litestream log that does not exist yet ([4fa57f2](https://github.com/yannicschuller/flowplan/commit/4fa57f2ac98066ac5c0e2809b684a21f14958de4))
- Image: /app/scripts stays traversable for the app user ([d04a30c](https://github.com/yannicschuller/flowplan/commit/d04a30c037eeef315eb91808250084927a58f3af))

</details>

## v0.10.0 – 2026-11-18

### Security

- Workflows: e-mail to addresses from placeholders, AI answers or forms now needs its own switch; HTTP targets and recipients from AI or trigger data only where allowed. Existing workflows that already do this keep running and are listed in the administration.
- AI and MCP: other people's content and embedded material come back as data and can no longer pass for instructions.
- Image: Litestream with the fixes for go-jose (CVE-2026-116587) and golang.org/x/net (CVE-2026-78661).

### New

- Flashcards: any database becomes a deck, scheduled with FSRS – front and back, cloze, type the answer, multiple choice and image occlusion, a focus mode with keys and swipes, limits per deck and every person's own learning state.
- Flashcards: a "Study" overview of all decks, statistics with heatmap and forecast, a "Cards due" widget, studied cards in the journal, a daily study reminder and studying without a connection.
- Flashcards: import from Anki (.apkg, with media and optionally the learning state), Quizlet and CSV; export as an Anki package or CSV.
- Create flashcards with AI – from a page, a selection, a PDF or pasted text, with a review step before they are added.
- Share flashcards: a public link to browse and practise without an account (progress stays in the browser), decks as templates and in the marketplace, new templates "Vocabulary" and "Flowplan shortcuts".
- Your own memory model: fit the FSRS parameters to your review log from 1,000 reviews, with a before/after comparison and a recommended retention.
- Show a space as a library of books, and import from BookStack through its API ([#329](https://github.com/yannicschuller/flowplan/issues/329)).
- Notifications with formatted messages, mentions and formulas ([#330](https://github.com/yannicschuller/flowplan/issues/330)).
- Date properties optionally with a time; tags can be typed in search and suggested with # ([#327](https://github.com/yannicschuller/flowplan/issues/327), [#328](https://github.com/yannicschuller/flowplan/issues/328)).
- App: "Switch instance…" in the workspace menu (and a long press on your account) opens the app's profiles.
- Monitoring: unexpected restarts with a reason (crash, likely out of memory, without a trace) and the last log lines before them; errors in detail (where 5xx answers come from), server and AI statistics and recommendations.
- Litestream: a stuck replica in the bucket is detected and rebuilt on the next start; two containers on one data folder no longer start a second replication.
- High availability: PostgreSQL survives lost connections and a failover, cluster mode on Kubernetes with Helm chart 0.3.0, a warning for two instances without cluster mode, an example for Hetzner Cloud.

### Improved

- Drawing blocks: open only with Draw or the Pencil, a "…" menu on the block, a one-time height tip and a fine hover dot ([#315](https://github.com/yannicschuller/flowplan/issues/315), [#322](https://github.com/yannicschuller/flowplan/issues/322), [#324](https://github.com/yannicschuller/flowplan/issues/324)).
- Faster: fewer requests when a page opens, 304 answers for unchanged data, KaTeX, mathjs and emoji data only when needed, PDFs in a thread of their own.
- Workflows run in their creator's time zone; a night run no longer makes yesterday's journal day disappear.
- Whiteboard: an element's toolbar sits above or below it on narrow boards too, not on top of it.
- The sidebar stays hidden per device, a single offline indicator, today's journal entry opens offline, no flash of the start page on reload ([#331](https://github.com/yannicschuller/flowplan/issues/331), [#332](https://github.com/yannicschuller/flowplan/issues/332), [#333](https://github.com/yannicschuller/flowplan/issues/333)).
- French uses "vous" throughout.

### Bug fixes

- Journal: a day with tasks done that day stays, an empty day goes to the trash instead of being deleted.
- Desktop app on macOS and Linux: "Add a passkey" no longer hangs but points to the browser.
- The journal day title fits on one line on phones; the workspaces tile no longer names demo workspaces ([#334](https://github.com/yannicschuller/flowplan/issues/334)).

<details>
<summary>All commits</summary>

- Release notes for 0.10.0 ([87c828f](https://github.com/yannicschuller/flowplan/commit/87c828f6a94892600c4d2588bd47292600ccd025))
- Help docs with the 0.10.0 markers ([7359ed9](https://github.com/yannicschuller/flowplan/commit/7359ed99d5e79aab908d2113be52b8ef843e0abd))
- Version 0.10.0 instead of 0.9.9 in texts and comments ([65e4d82](https://github.com/yannicschuller/flowplan/commit/65e4d82a711e426bb871ddf9434cedc2f215aa94))
- Browser spec: indent measures again when the line was just redrawn ([1c8eb1b](https://github.com/yannicschuller/flowplan/commit/1c8eb1b0c5350eb7fa8ac9451f463f49f0972bdb))
- Help docs after the restarts docs ([c929873](https://github.com/yannicschuller/flowplan/commit/c9298734ec281f3db0c8ecb0789d254856fc2844))
- Restarts: a host out of memory counts as a likely OOM ([0ff018f](https://github.com/yannicschuller/flowplan/commit/0ff018f0aadb70377a015a171762c162db9b4f91))
- Monitoring: unexpected restarts with the saved server log ([a493d18](https://github.com/yannicschuller/flowplan/commit/a493d18d1df3ecb46944c03613cf4e3ac8d3ee42))
- Help docs after the Litestream self-healing docs ([78f9a96](https://github.com/yannicschuller/flowplan/commit/78f9a96a741df2c46e2adca05f215d280233d313))
- Litestream: detect a stuck replica and rebuild it on the next start ([77b0238](https://github.com/yannicschuller/flowplan/commit/77b02381a2e3d216d4db4e431b2e66dbb28fb638))
- Help docs after the SQLite overlap docs ([8793e0d](https://github.com/yannicschuller/flowplan/commit/8793e0dcff389ae1dd36dc8bf6a7605e093b1b0b))
- SQLite: one container per data folder (flock), no second Litestream on overlap ([ddcf943](https://github.com/yannicschuller/flowplan/commit/ddcf943df6cccf706fdacc9fd16765545a119de5))
- Image: Litestream also with golang.org/x/net 0.62.0 (CVE-2026-78661) ([f2fed8a](https://github.com/yannicschuller/flowplan/commit/f2fed8ab76fb164c249d001c4368f6cc755e42b7))
- Help docs after the app's instance switcher ([07b2a56](https://github.com/yannicschuller/flowplan/commit/07b2a56cc55acb7b3c0cb0172c2d0481e6318a6b))
- App: "Instanz wechseln …" and a long press open the app's profile switcher ([bbf03f7](https://github.com/yannicschuller/flowplan/commit/bbf03f7cc4aaeb84f128656ef8ab68836988dbf3))
- Site media: the seed opens sign-up for the team's accounts ([1c5dc90](https://github.com/yannicschuller/flowplan/commit/1c5dc90917184d7d820ae7496ad937eb26375d06))
- Administration: the workspaces tile never names a demo workspace ([043b96a](https://github.com/yannicschuller/flowplan/commit/043b96aceedff273c69c4fa3ff50294f1aabe303))
- Desktop app: passkeys are added in the browser on macOS and Linux ([8434cd6](https://github.com/yannicschuller/flowplan/commit/8434cd6cb9a45bb6a148b064cc7f8d03c700eb1d))
- Image: Litestream built from source with go-jose 4.1.6 (CVE-2026-116587) ([81161a5](https://github.com/yannicschuller/flowplan/commit/81161a5cbaaa5732ac31cb55c438e406cc5f97f0))
- Calendar time spec: click the table's start cell beside the pinned column ([d77aa32](https://github.com/yannicschuller/flowplan/commit/d77aa32ed151774c1af6d67821c55f2803f779a2))
- README: the own memory model for flashcards ([1b04f55](https://github.com/yannicschuller/flowplan/commit/1b04f553a213b8eb997d35f349adaa4082795fd9))
- Help docs after the optimisation docs ([413c3b1](https://github.com/yannicschuller/flowplan/commit/413c3b1fd5b5b44e6fb7f0598d545abf166da660))
- Whiteboard: place the style bar by its measured size ([885e536](https://github.com/yannicschuller/flowplan/commit/885e536e2bd203ee93b0a1915875fdf8617ad303))
- Notebook spec: no instance AI for the handwriting conversion tests ([1537623](https://github.com/yannicschuller/flowplan/commit/15376236593988cf165fcbc1841d879fd0eb1327))
- Flashcards phase 8: FSRS parameter optimisation ([f7b5b9c](https://github.com/yannicschuller/flowplan/commit/f7b5b9cd0a655ed896275be8f0dccdd93943c81a))
- Docker: a beta build rolls out only the beta instance, a release only production ([7332870](https://github.com/yannicschuller/flowplan/commit/7332870a2c6ee9947121e8599006bf00deeb8906))
- Docker: roll out a beta and a production instance on Coolify ([d37871b](https://github.com/yannicschuller/flowplan/commit/d37871b7a5876ac4574f7d59ef32259a605c02fc))
- README: flashcards ([2d0ee6a](https://github.com/yannicschuller/flowplan/commit/2d0ee6a69da7ea596448103118e74163ba2eb6aa))
- Help docs after the public flashcards docs ([999bfe4](https://github.com/yannicschuller/flowplan/commit/999bfe4000605bfa95e62147acf67d4485c7c4f9))
- Flashcards phase 7: public link, marketplace and built-in decks ([73645a2](https://github.com/yannicschuller/flowplan/commit/73645a26ab9bf9bf47714a024635c0d4476be7fe))
- Help docs after the image occlusion docs ([177f716](https://github.com/yannicschuller/flowplan/commit/177f71640c460eeabce453a1a318449a79b92fee))
- Study reminder: a new time is saved shortly after it was chosen ([f445fe6](https://github.com/yannicschuller/flowplan/commit/f445fe62787e9fd113bb49fc452811eb9914d8af))
- Flashcards image occlusion: own module for the card picture ([6d85ce5](https://github.com/yannicschuller/flowplan/commit/6d85ce589293b5bc2d1511f9e1790dacc1f65401))
- Flashcards phase 6: image occlusion ([29d36d7](https://github.com/yannicschuller/flowplan/commit/29d36d7f1a55b7feefa667edd64014304099f0e8))
- Flashcards: offline ratings are sent without loading the queue in the app shell ([c01c9c5](https://github.com/yannicschuller/flowplan/commit/c01c9c56eb05e860681089a281c40d438308ca01))
- Flashcards phase 5: study reminder, app summary and widget, offline study ([4503f13](https://github.com/yannicschuller/flowplan/commit/4503f130cf399750e7a98988f1194c0ef2138b00))
- Browser spec: block selection clicks until the caret is in Alpha ([4fea68b](https://github.com/yannicschuller/flowplan/commit/4fea68b329ce7984fa7b0915ab4f33ff5d5ba3f3))
- Visual baselines from ubuntu-latest ([e43f4f5](https://github.com/yannicschuller/flowplan/commit/e43f4f5644a8c136fac31144f63d29b1118f1bf5))
- Browser specs: Lernen behind Mehr, a free combination for the shortcut search ([526e793](https://github.com/yannicschuller/flowplan/commit/526e793b1e05ee57aaa952842ab2f2622ed9c794))
- Flashcards: media of a new-format package without zstd, French "par ex.", buttons wrap ([7e6a2bc](https://github.com/yannicschuller/flowplan/commit/7e6a2bc63096875f5cc34187c98612b93b67b445))
- Flashcards spec: decisions of phase 3b and 4 ([a4d81b4](https://github.com/yannicschuller/flowplan/commit/a4d81b4e66e9b2b646b2e5e97f7ea411e88c9eaa))
- Flashcards: translations, SDKs and help for Anki and AI cards ([85df861](https://github.com/yannicschuller/flowplan/commit/85df861b7193a8a3f69513ac865932d8d7f2b827))
- Flashcards: "Lernkarten mit KI erstellen" dialog and browser specs ([7f0a5b8](https://github.com/yannicschuller/flowplan/commit/7f0a5b8d52af592fcac06974fda07fa2ad6bc2c1))
- Flashcards: AI feature "flashcards" – propose, check, add ([efdb19b](https://github.com/yannicschuller/flowplan/commit/efdb19be8ddc91b775c6a5f01f7f7115a612732b))
- Flashcards: Anki import wizard and export menu ([a77b886](https://github.com/yannicschuller/flowplan/commit/a77b886f3304b84821bd79b8a0d6299a6101f334))
- Flashcards: Anki import and export (.apkg) ([2459a42](https://github.com/yannicschuller/flowplan/commit/2459a424934305fdf6952b0864103b16c34a9144))
- Help docs after the flashcards docs ([3614c92](https://github.com/yannicschuller/flowplan/commit/3614c92d8313bc5e176fb3427ce47a9f2304f590))
- Flashcards spec: decisions of phase 2 and 3a ([869f6f0](https://github.com/yannicschuller/flowplan/commit/869f6f06a3255bf05c4bbbd094cb260629d40baf))
- Flashcards phase 2: translations, SDKs, help docs, gallery scenes, browser specs ([a80fc92](https://github.com/yannicschuller/flowplan/commit/a80fc923496f431463a01763098502003d340bae))
- Flashcards phase 2 and 3a: cloze, typed and multiple choice cards, #study, widget, journal, statistics, CSV/Quizlet import ([c532c6e](https://github.com/yannicschuller/flowplan/commit/c532c6e8b01d2496b450f8c993451978ac7d09bb))
- PostgreSQL session connection: keep the process alive while a query runs ([dff70c8](https://github.com/yannicschuller/flowplan/commit/dff70c804c28a3d1dcf76d7366039b99016f661c))
- Help docs: high availability, PostgreSQL failover, cluster updates ([99b73cd](https://github.com/yannicschuller/flowplan/commit/99b73cd8996d0d03399b6f265d743d34645dda22))
- Deploy: highly available example for Hetzner Cloud ([1568549](https://github.com/yannicschuller/flowplan/commit/15685493a6472e14c31ce9ac96ed892f91a1f124))
- Ask AI help: the flashcards pages ([f1100ad](https://github.com/yannicschuller/flowplan/commit/f1100ad06ec3439f1d47c6b1d8ba67dd76f94b3d))
- Flashcards phase 1: the view "Lernen", card setup and focus mode ([6d04bf0](https://github.com/yannicschuller/flowplan/commit/6d04bf0bedc8978d2f431f94b16681f0debe1ac6))
- Flashcards phase 1: study tables, card index, commands and API ([15b6700](https://github.com/yannicschuller/flowplan/commit/15b6700340d590e4a8b577d233c4ca396d6143c4))
- Docs: shared short-lived state and PostgreSQL failover ([e4a5e40](https://github.com/yannicschuller/flowplan/commit/e4a5e40e8767ce9696fef05fcd7dabc0c43a1309))
- Next.js deployment id from the build for skew protection ([0a2fe6e](https://github.com/yannicschuller/flowplan/commit/0a2fe6ed58b822b5ee61e9f3376e491c35b00ce9))
- Warn when a second instance runs without cluster mode on PostgreSQL ([2ccf43b](https://github.com/yannicschuller/flowplan/commit/2ccf43bec5c41d102bdaf14dd7f0dfce53a74cff))
- PostgreSQL: survive lost connections and a failover ([2ef16c4](https://github.com/yannicschuller/flowplan/commit/2ef16c42f5a1412afb8fc345663519df8c3631d5))
- Cluster: parallel AI answers per person counted across instances ([5d3b531](https://github.com/yannicschuller/flowplan/commit/5d3b53113c4719aa23c967dc8375ad9ed159b363))
- Cluster: background job outcomes and print views live in the database ([09800a6](https://github.com/yannicschuller/flowplan/commit/09800a65f2727c243a39630b64d4c8062c2d0b06))
- Tests: block handles and synced blocks without racing the router or ProseMirror's focus ([c427433](https://github.com/yannicschuller/flowplan/commit/c42743316dbadf5ac8cb37e4074c96ce473e73c8))
- Flashcards phase 0: FSRS on ts-fsrs 5.4.2 and the 04:00 study day ([59518e0](https://github.com/yannicschuller/flowplan/commit/59518e0f9520423629662ee9db787f05db70e757))
- Skill /announce: a Discord announcement for a release ([47463c8](https://github.com/yannicschuller/flowplan/commit/47463c8bc2bbc08b0d515bbc46a76bbab942e02d))
- Journal: a day with tasks done that day stays, an empty day goes to the trash ([ed5de62](https://github.com/yannicschuller/flowplan/commit/ed5de629a35efcc1305971d6d2ad07f309138346))
- Drawing blocks: the hovering Pencil's dot is a 2 px point without a halo (#315) ([13a8454](https://github.com/yannicschuller/flowplan/commit/13a8454512fe4fa4344516455d701057b7ac10f7))
- Help docs and catalogues after the workflow time zone ([ac7794f](https://github.com/yannicschuller/flowplan/commit/ac7794f7d8dd7f7d2416d9eb66c471cb4911d256))
- Workflows: a new workflow runs in its creator's time zone, and says so ([d49b704](https://github.com/yannicschuller/flowplan/commit/d49b70441a46d96cbb249362ac8c00ead08ea4df))
- Workflows: a night run never makes yesterday's journal day disappear ([0f17c1c](https://github.com/yannicschuller/flowplan/commit/0f17c1c39d77d80d619a0032e2ddda984936f402))
- Drawing blocks: open only with Draw, a "…" menu on the block, a first-time height tip (#322, #324) ([41b3f0f](https://github.com/yannicschuller/flowplan/commit/41b3f0f9c5566ba9275469e87e5508b71d1c6a2e))
- Offline: today's journal entry opens, creating says it needs a connection (#333) ([77c03a2](https://github.com/yannicschuller/flowplan/commit/77c03a2f046bf0c61b939b459e473203837f90db))
- Reload on a hash route: a placeholder instead of the server's start page ([e9a1d0e](https://github.com/yannicschuller/flowplan/commit/e9a1d0e312bbd0da97112efe276b36f035cf9709))
- Journal: a day's date title fits on one line on phones (#334) ([93cdd63](https://github.com/yannicschuller/flowplan/commit/93cdd6315f153d22b57c028fff1f4fc98456d0d4))
- French: "vous" imperatives in the last informal texts ([3f98102](https://github.com/yannicschuller/flowplan/commit/3f9810277cf1ffcade393fea1f3a7e3b26a10e61))
- Offline: one indicator in the top bar, no connection toast over a kept page (#332) ([d28e9bc](https://github.com/yannicschuller/flowplan/commit/d28e9bc0752e4a528e3b201b9bb051ea9a014222))
- Sidebar: remember the hidden sidebar per device (#331) ([2e56db4](https://github.com/yannicschuller/flowplan/commit/2e56db4eca70c1f5d16dc4f790dee698b054c5f8))
- Tests: browser specs after the error details and a swipe that rests before lifting ([9fc1999](https://github.com/yannicschuller/flowplan/commit/9fc1999ba1e1654846962fd6f1babf7078f3e87b))
- CI: publish the UI gallery nightly at gallery.flowplan.org ([abc5749](https://github.com/yannicschuller/flowplan/commit/abc574992cf2242ec6dccb53b0769cd4d329707f))
- Gallery: themed report with thumbnails, WebP and a "Changed" view ([871f710](https://github.com/yannicschuller/flowplan/commit/871f71044ef57628ca028005ef4b8d09c2d23dbd))
- Settings: the sign-in methods no longer reload in a loop ([5fb74b4](https://github.com/yannicschuller/flowplan/commit/5fb74b4653d7d51d3e38cb3f8403adad7f52bc2f))
- Monitoring: the share bars keep round ends ([4d64487](https://github.com/yannicschuller/flowplan/commit/4d64487dbe8804bd438797e72d9a231a4e3d4ca5))
- Tests: tag order independent of the database's collation; calendar cell click from the top ([86e8a48](https://github.com/yannicschuller/flowplan/commit/86e8a483afb9e1ebab9e5d6ba2ab785611728459))
- Monitoring: error details stay within the card on phones ([685fc14](https://github.com/yannicschuller/flowplan/commit/685fc142541651e5d3f36635fb3d7ab905967755))
- Help docs: regenerate after the monitoring's error details ([4d3d9b0](https://github.com/yannicschuller/flowplan/commit/4d3d9b0cc38f4c32b375441771c95141e4e9536d))
- Monitoring: errors in detail – where the 5xx answers come from ([d1f3d1a](https://github.com/yannicschuller/flowplan/commit/d1f3d1a54bfa997f2cd839354594c3b044a9d3eb))
- Notification e-mails: the link colour comes from lib/mail.ts (#330) ([cdbc2d5](https://github.com/yannicschuller/flowplan/commit/cdbc2d5ec2bfcf5fad6d8d1caa0c9ebed2c245a0))
- Notification messages: underline in the format bar, placeholders in a link's address, browser spec (#330) ([cf6ff2b](https://github.com/yannicschuller/flowplan/commit/cf6ff2b826e21b6eac0c455ebedb9a7aa026c58a))
- Import from BookStack through its REST API (#329) ([100394f](https://github.com/yannicschuller/flowplan/commit/100394f6d44c5d2a8820c23130836436d46a13d0))
- Help docs: formatted notification messages (#330) ([83ee84f](https://github.com/yannicschuller/flowplan/commit/83ee84f12c08bae649e734040c0d34b7feae126c))
- Notifications: formatted messages with mentions and formulas (#330) ([e7e8089](https://github.com/yannicschuller/flowplan/commit/e7e80899fea08f12362ca5b7b1ad4c8615701773))
- Help: the space-as-library docs in the built-in help (#329) ([f47f552](https://github.com/yannicschuller/flowplan/commit/f47f552f859accaf9aa734b506784a38774e5765))
- Spaces: show a space as a library of books (#329) ([ef34e81](https://github.com/yannicschuller/flowplan/commit/ef34e8172dc527fe33c9677a8c11d608f586d4f8))
- Whiteboard: the board is clipped, not a scroll box – a double click no longer misses the note ([78c43f3](https://github.com/yannicschuller/flowplan/commit/78c43f3325dfa524ffadf6ad712d4ce780f5d07c))
- Tests: the sign-in spike test can no longer straddle a full hour ([e52225d](https://github.com/yannicschuller/flowplan/commit/e52225d2ab4fc0afb3b8159f00e61ebc601a6e31))
- Browser spec calendar-time: centre the table cell before clicking it ([b0e4afe](https://github.com/yannicschuller/flowplan/commit/b0e4afef634d637c126e245eb7aed7ddfb6345dd))
- Search: find tags by typing; # in the search input suggests tags (#328) ([5bbec35](https://github.com/yannicschuller/flowplan/commit/5bbec35a3526826b7672fad5597239b22bb1d8c2))
- Help docs: regenerate for the "With time" setting (#327) ([952188f](https://github.com/yannicschuller/flowplan/commit/952188fa511c7c808773d099bf87af5d65f0f711))
- Date properties: optional "With time" setting (#327) ([e9de077](https://github.com/yannicschuller/flowplan/commit/e9de0771c27df2c7005acfe05e8086718ec07019))
- Cursors: a tab's cursor goes when its live channel closes ([5b9afb3](https://github.com/yannicschuller/flowplan/commit/5b9afb39314060b6db39d43a160d5d9c07b86c1c))
- Editor: a key right after a click acts where the click put the caret ([5025d8f](https://github.com/yannicschuller/flowplan/commit/5025d8f83ebdd28866874f46856543667fb32ad3))
- Browser spec whiteboard-board: open the element link once the start page shows ([b31438a](https://github.com/yannicschuller/flowplan/commit/b31438ac1d790042fc1fe1bed1081e5a3495e922))
- Browser spec safe-areas: the related pages come with the record's context ([5f150d9](https://github.com/yannicschuller/flowplan/commit/5f150d9d44d85cd5dfd737f34551b4406c20c043))
- Tabs: a layout change made just before a reload or close is kept ([c8ffee1](https://github.com/yannicschuller/flowplan/commit/c8ffee13b9915aa7408c3b66f05bb9cab4a735cc))
- Monitoring: disk forecast from Flowplan's own data; plain chart tables ([4fa3008](https://github.com/yannicschuller/flowplan/commit/4fa3008da7174b870dea85b6ca3dc468630c032b))
- README: translation badges from translate.flowplan.org ([172c47b](https://github.com/yannicschuller/flowplan/commit/172c47b62c6a80451871736f90efcc17d5a1c3bd))
- i18n: npm run i18n also writes the German text of every key ([8b23c02](https://github.com/yannicschuller/flowplan/commit/8b23c02919c5f73a78bf2f3c4c93dd5431ca8b73))
- Typing: block handles keep their elements, toolbar ticks once per frame, HTML when it is needed ([1c66094](https://github.com/yannicschuller/flowplan/commit/1c660947c1af4cfd7357311320f6eca3225ca72f))
- pdf.js in a worker thread: PDF text and scan images no longer hold the event loop ([85064bb](https://github.com/yannicschuller/flowplan/commit/85064bb8bb8e451a79b80ddb18d1d735ccc30cc7))
- Tests: published media no longer expect Content-Length on HEAD ([32f6b42](https://github.com/yannicschuller/flowplan/commit/32f6b42c47274d0c1dadb7aec4209eb71b6d7602))
- Server chunks: big shared packages external, the PostgreSQL schema read from its file ([b895dbc](https://github.com/yannicschuller/flowplan/commit/b895dbce3b9362313d1f40a9bb797d50acf415b3))
- Image: no sharp, no traced sources and tests, only the tesseract cores and pdf.js parts the server loads ([d2ecc81](https://github.com/yannicschuller/flowplan/commit/d2ecc812e62f6db9d9db2d49d21438269f75f0bf))
- Bundle: KaTeX and mathjs only when a formula is there ([3f5b1c2](https://github.com/yannicschuller/flowplan/commit/3f5b1c2f8dbdcf2b480a6f142a6b749f1ebdad60))
- Bundle: emoji data when a picker opens, the server messages' English on first use ([b186559](https://github.com/yannicschuller/flowplan/commit/b186559b541ef25fc889642711bb7ff40be50245))
- 10 s refresh: ETag and 304 for bootstrap and the open page, unchanged answers render nothing ([4b5d510](https://github.com/yannicschuller/flowplan/commit/4b5d5102080ac9a047514e90ff8eb4688c25a718))
- Fewer requests when a page or record opens: threads by the live signal, one record bundle, no save without a change ([83c44f7](https://github.com/yannicschuller/flowplan/commit/83c44f7511e178853dd4923decd0f87ca00d5182))
- Whiteboard sync: the state vector goes along, the answer is the difference; ask only on change or signal ([bb9c32b](https://github.com/yannicschuller/flowplan/commit/bb9c32bcb94fc273e63bfc676462df5897804b0d))
- Presence: a heartbeat while alone, a newcomer by the live signal ([3e58a58](https://github.com/yannicschuller/flowplan/commit/3e58a58dc4fad2e0973a3c33b3aba6792e0a89cf))
- Workflow queue: every round in a macrotask of its own, nothing asked while nothing is due ([575c69a](https://github.com/yannicschuller/flowplan/commit/575c69a8a35df6e4481884c9ac8ba8309d73915e))
- Tests: the SFTP key sign-in takes a key pair ssh2 can parse ([7db2f0c](https://github.com/yannicschuller/flowplan/commit/7db2f0c06ef1a2ffb039b0d1ab02f182ce9e428c))
- Image: PostgreSQL client tools without Perl ([35ec2a8](https://github.com/yannicschuller/flowplan/commit/35ec2a8ff8dc5cc51d24cc0e6a2ece5f443de257))
- Tests: the nested filters spec waits for the table before opening its filter ([fd538fd](https://github.com/yannicschuller/flowplan/commit/fd538fd2043ea6106c60bd85c0430a69147cdfbe))
- Tests: the share target spec chooses "Als Seite" itself ([b20e68b](https://github.com/yannicschuller/flowplan/commit/b20e68b2b029719ab6f482bf6eb6a5779f1cc7ce))
- Tests: the edge swipe spec waits for the workspace before swiping ([57d9bb1](https://github.com/yannicschuller/flowplan/commit/57d9bb135b7bd67ea1dfe7963942fdc3edb28ce5))
- Tests: the image copy spec selects the picture without a double click ([4c2f330](https://github.com/yannicschuller/flowplan/commit/4c2f3305af3d1743bd530d7fb068464486bb4715))
- Tests: the offline spec accepts the sign-in page of a fresh instance ([c1d1bc3](https://github.com/yannicschuller/flowplan/commit/c1d1bc38b9c31f1e12e4aaef48cb39cfeb300b8b))
- Tests: the whiteboard record card comes from the spec's own database ([3b1dc8f](https://github.com/yannicschuller/flowplan/commit/3b1dc8fa2a4c6359039dafd3f93a9adb5f3cdba1))
- Tests: the record permissions spec brings its own second member ([bc0e093](https://github.com/yannicschuller/flowplan/commit/bc0e093f2b77631bc50174a3755e480d2dcdb14b))
- Tabs follow a new address before the workspace renders it ([59db789](https://github.com/yannicschuller/flowplan/commit/59db789c59702ac3f62e12add05acfda79b1df09))
- Scroll position: the first place of a visit is kept under its tab step ([f0ecf94](https://github.com/yannicschuller/flowplan/commit/f0ecf94c340bf8556aa13c02fd1d87c22c87c316))
- Tests: the drawing shield spec waits out the palm window before the finger check ([d8077cf](https://github.com/yannicschuller/flowplan/commit/d8077cfac08d66388a95f37f2b301b5ed6934b23))
- Drawing blocks: Escape right after a stroke ends drawing again ([d80c5ab](https://github.com/yannicschuller/flowplan/commit/d80c5ab3af252a1b68a9cfc013cc9fc52dbbfaa6))
- Block handles: ids given to moved blocks no longer cancel the next drag ([c8797a2](https://github.com/yannicschuller/flowplan/commit/c8797a2e65c4044aaf563d13855e1eca77211bfe))
- Block selection: ⌘A right after a click selects the clicked block's text ([d4c5c1f](https://github.com/yannicschuller/flowplan/commit/d4c5c1f41c4b4e025060caae9b819246352eab7c))
- Server metrics tests: SQLite's page cache and the backend name on PostgreSQL ([4348e3a](https://github.com/yannicschuller/flowplan/commit/4348e3a1f8f72d61478f4a03feadbe672744ce2d))
- Help docs: prompt-injection protection ([ac355fb](https://github.com/yannicschuller/flowplan/commit/ac355fbb8c39b2cbbd1fda2ef131d9ffae0ff6c4))
- Help docs: configuration ([1c0ff8b](https://github.com/yannicschuller/flowplan/commit/1c0ff8beb4a12fc321c86ce3bd96524cdad72941))
- Help docs: protection against prompt injection (workflow setting, outside e-mail, MCP, meeting notifications) ([c265c69](https://github.com/yannicschuller/flowplan/commit/c265c69d8dac9c494ab14cb5c5feb58b5770cabf))
- Help docs: Kubernetes page, drawing blocks ([858577f](https://github.com/yannicschuller/flowplan/commit/858577ffefc69017da96b12c49d4710b2f4feb7f))
- Chart README, design notes: the image keeps starting as root; the chart runs the pod as uid 1000 ([97956b6](https://github.com/yannicschuller/flowplan/commit/97956b6f36f798b55e59179ad183e419947c4d47))
- Revert "Image starts as USER 1000:1000; the entrypoint keeps PUID/PGID for a start as root" ([971c6c6](https://github.com/yannicschuller/flowplan/commit/971c6c6306fdac9eed2d267295d18ed949dff261))
- Meetings: tasks of the AI summary notify their people only after a person confirms ([91f81c0](https://github.com/yannicschuller/flowplan/commit/91f81c0ada70f9002f53ce5c90cb1da09ea370c1))
- SDK: regenerate for the workflow setting untrustedTargets ([f31d5c0](https://github.com/yannicschuller/flowplan/commit/f31d5c05f0e4de23f99fe92a0d30345155532f9a))
- Bump next from 16.4.3 to 16.4.5 ([ec4fba0](https://github.com/yannicschuller/flowplan/commit/ec4fba081690927395c7869b9307cd1f6d736228))
- Move into another workspace: wait for its spaces, close the dialog at once ([1d39e6d](https://github.com/yannicschuller/flowplan/commit/1d39e6db8136010d042a0ad8d381c0b16b004cf0))
- Help docs: drawing blocks (#322, #324) ([739ca18](https://github.com/yannicschuller/flowplan/commit/739ca1873bfb20931c8e96cf13ff8efbcb819c11))
- Drawing blocks: no height handle while drawing (#324) ([5affc8b](https://github.com/yannicschuller/flowplan/commit/5affc8ba95a3e6250268d65d6f713a564b0c7195))
- AI: material in prompts cannot close its block or pass for instructions ([8186eda](https://github.com/yannicschuller/flowplan/commit/8186eda963cb4a38b3ed5093342b788dd33118ed))
- Workflows: tighter outward channels – e-mail from placeholders, pinned hosts, redirects ([6226503](https://github.com/yannicschuller/flowplan/commit/622650393ab023620ad6725711c13944102632d1))
- Workflows: AI and trigger data choose recipients and targets only when allowed ([76d407e](https://github.com/yannicschuller/flowplan/commit/76d407e8e3ba2ef3cb497b7ae7d846aea39f4720))
- Catalogues: the new texts of the monitoring and AI statistics ([f8ddbed](https://github.com/yannicschuller/flowplan/commit/f8ddbed4130dd951b74b8b953cad93276fd49ffe))
- Monitoring: recommendations derived from the measurements ([b1e9144](https://github.com/yannicschuller/flowplan/commit/b1e91443d7ca63cdf82aa3e6cd7828523f037fa5))
- Account merge: list the AI counts per person ([01d439a](https://github.com/yannicschuller/flowplan/commit/01d439a22b0c33104992ecf2da8a47dd27d91b10))
- Help docs: the Kubernetes page and the cluster changes of 0.9.9 ([27e380f](https://github.com/yannicschuller/flowplan/commit/27e380f150f67ced0870e2c3c553374601b76cd3))
- Design notes: Kubernetes from one pod to several (database.md §14b), .env.example for the new variables ([55804a9](https://github.com/yannicschuller/flowplan/commit/55804a91d3b1f76f8d6f38c5abdb734b3000aacd))
- Helm chart 0.3.0: one pod to several with HA – secrets only as references, read-only root, probes and resources for production, examples, schema, CI ([3c81c3e](https://github.com/yannicschuller/flowplan/commit/3c81c3ef2eff4ecaad6e542387d95e3ba9bde4aa))
- Image starts as USER 1000:1000; the entrypoint keeps PUID/PGID for a start as root ([d9ce2b1](https://github.com/yannicschuller/flowplan/commit/d9ce2b1696f3aa9cdd2c1f8d4e0ee04bd9754854))
- Metrics per pod: process figures with instance_id, the installation's figures only from the leader ([4e1f0c1](https://github.com/yannicschuller/flowplan/commit/4e1f0c1e5a64f01431bcf3fdc8c8be0a79e5e1a1))
- Cluster mode: the bucket is the truth for files; uploads in several requests keep their parts in it ([0ce5d86](https://github.com/yannicschuller/flowplan/commit/0ce5d861dca854010b93cbab97f1f9b4d1010b85))
- Cluster mode on Kubernetes: graceful stop that holds Next.js's exit, fenced leader rounds, readiness after the opening steps ([836bbc1](https://github.com/yannicschuller/flowplan/commit/836bbc1edf187a7d5528990811f173bb7cad17a4))
- Admin strip: chart carousel; monitoring server view and AI statistics ([2fd491c](https://github.com/yannicschuller/flowplan/commit/2fd491ca5c178fa4782a6570ae2373c93ee38dd9))
- Workflows: targets stay in the workflow's own workspace ([678e124](https://github.com/yannicschuller/flowplan/commit/678e124049e98b28b8b90eb606b6b1a18d18594c))
- MCP: Markdown written through MCP keeps no remote images ([dcde1ae](https://github.com/yannicschuller/flowplan/commit/dcde1ae5e499f5bac2bad908ab86838857c855bf))
- MCP: content of other people comes back marked as data ([de7abcb](https://github.com/yannicschuller/flowplan/commit/de7abcba3ff93f0c07bf6f08b2843778a62db9a4))
- MCP: test_workflow runs only as an offline dry run, honest tool hints ([e4ab1b6](https://github.com/yannicschuller/flowplan/commit/e4ab1b6dba85ef7249747c062ba3a14feeaedb68))
- Drawing blocks: an existing block opens with Draw or the Pencil, a finger scrolls (#322) ([a2f6dd9](https://github.com/yannicschuller/flowplan/commit/a2f6dd9ecbe78790c45cb57d58b45fe6f6c29842))
- Phones: switching the workspace in the drawer keeps the drawer open ([67ebb16](https://github.com/yannicschuller/flowplan/commit/67ebb16ff7b389679780b53c48f15f5ceb21d919))
- Monitoring: server metrics, time per route and detailed AI statistics ([16ae146](https://github.com/yannicschuller/flowplan/commit/16ae146523f11cdac33c2411639606d7bcf25d51))
- Drawing blocks: a pinpoint hover dot, an eraser ring as wide as the eraser (#315) ([5dabc0b](https://github.com/yannicschuller/flowplan/commit/5dabc0b9e7c330057f554daacae8dff10668eb38))
- npm run test:browser: browser specs locally on a server of their own ([b4100e0](https://github.com/yannicschuller/flowplan/commit/b4100e09306482e49efad9153f27e7b3bfa6bf11))
- Browser specs every night, failed specs in the run's summary ([5953214](https://github.com/yannicschuller/flowplan/commit/5953214b74b3376862a201c8ee1fb7d9874a2f6f))
- CI caches: Next's build cache, Playwright's Chromium, fresh release layers ([c54c273](https://github.com/yannicschuller/flowplan/commit/c54c2735406e18d9056f958c49cec1002290a354))
- CI on PostgreSQL: only the tests that reach the database, no second build ([12f7f79](https://github.com/yannicschuller/flowplan/commit/12f7f791462bcdafa548d553dfa13fd69ee0c2b3))
- CI: tests split over runners, more test files at a time ([cd636a3](https://github.com/yannicschuller/flowplan/commit/cd636a370a39856de1ac8c3c7800169e85a78f96))
- Marketplace test: skip the browser specs' build directory too ([f3ad2df](https://github.com/yannicschuller/flowplan/commit/f3ad2df1673b8ba99a21c9180c8525464e68af9d))
- Browser specs against a production build, one server per worker ([5ff2767](https://github.com/yannicschuller/flowplan/commit/5ff2767c7d916ce2cf91dd4c3994ab387fd4dc93))
- Large database spec: click the last step's button where it is ([b3929a5](https://github.com/yannicschuller/flowplan/commit/b3929a5874b5fd45dfe9aec96d1fbc0bf97933c2))
- Board drop: the card glides on from where its copy is ([7dc75ba](https://github.com/yannicschuller/flowplan/commit/7dc75ba295e6f5e01ef3ecef99360fa966b24073))
- View transitions: a skipped transition is no page error ([311be0e](https://github.com/yannicschuller/flowplan/commit/311be0ead372338bc4213283ab89230bbc0f00e5))

</details>

## v0.9.8 – 2026-11-16

### Security

- New security alerts for all admins: admin rights removed, an admin's two-factor sign-in turned off, emergency access granted or used for an export, access to the instance opened and SSO group mappings changed ([#321](https://github.com/yannicschuller/flowplan/issues/321)).

### New

- Invite links for several people with a role, an expiry and an optional maximum number of joins; inviting someone who already has an account with a confirmed address adds them right away ([#320](https://github.com/yannicschuller/flowplan/issues/320)).
- Sidebar: "Focus in sidebar" shows only a page and the pages below it, with a path to go back up ([#318](https://github.com/yannicschuller/flowplan/issues/318)).
- MCP: AI assistants can update, move and trash pages and change tasks (done, state, due date, assignee) – nothing is ever deleted for good.
- Sign-in through a trusted reverse proxy such as YunoHost SSOwat, Authelia or Authentik (off by default).
- Every release comes with archives for Linux (amd64, arm64) to run without Docker.
- My tasks: one list for tasks from documents and records from databases, with filters for source, person and date range; records can be ticked off right there ([#314](https://github.com/yannicschuller/flowplan/issues/314)).
- Journal: choose a saved template as the daily template ([#316](https://github.com/yannicschuller/flowplan/issues/316)).
- Checklists: check all tasks at once or mark them all as open again ([#309](https://github.com/yannicschuller/flowplan/issues/309)).
- Indent and outdent from the block menu and as optional toolbar buttons, also for several blocks ([#302](https://github.com/yannicschuller/flowplan/issues/302)).
- Record pages: drag properties into an order of their own per database ([#305](https://github.com/yannicschuller/flowplan/issues/305)).
- Forms: the description and hints take bold, italic, links, colours and line breaks ([#306](https://github.com/yannicschuller/flowplan/issues/306)).
- ID property: the prefix is optional; without one it is the plain running number ([#313](https://github.com/yannicschuller/flowplan/issues/313)).
- Formatting toolbar: a default for the whole instance, a preview while customizing and blocks from the "/" menu as buttons ([#292](https://github.com/yannicschuller/flowplan/issues/292)).
- Drawing blocks on the iPad: drawing starts on insert, touches outside are ignored, Scribble no longer writes into the text, and the Apple Pencil shows where it hovers ([#311](https://github.com/yannicschuller/flowplan/issues/311), [#315](https://github.com/yannicschuller/flowplan/issues/315)).

### Improved

- Faster live editing: typing no longer re-renders the whole workspace.
- The workspace loads less up front: settings, dialogs and rare views load when you open them.
- Keyboard shortcuts work with Cyrillic and other non-Latin keyboard layouts ([#319](https://github.com/yannicschuller/flowplan/issues/319)).
- The template gallery follows the current space, and new pages from templates go there ([#317](https://github.com/yannicschuller/flowplan/issues/317)).
- Text comments: one button and one panel, line breaks in quotes, and comments follow moved blocks ([#314](https://github.com/yannicschuller/flowplan/issues/314)).
- Records: "+ Time" for dates and a readable repeat row; onboarding and the whiteboard fit phones better ([#314](https://github.com/yannicschuller/flowplan/issues/314)).
- Emoji categories, space colours and the default mood tracker follow the language ([#308](https://github.com/yannicschuller/flowplan/issues/308), [#310](https://github.com/yannicschuller/flowplan/issues/310)).
- Documents scroll past their last line on touch devices, so the text stays above the keyboard ([#300](https://github.com/yannicschuller/flowplan/issues/300)).
- iPads and tablets: with the keyboard open, the top bar follows the visible area, which should keep it from slipping out of view while typing ([#307](https://github.com/yannicschuller/flowplan/issues/307)).
- Screen readers get one announcement in the sidebar for moved spaces and the focused branch.
- Polish for phones and dialogs: consistent footers, the page menu as a bottom sheet, larger touch targets, room for the hide-keyboard button, a better hover colour in the dark theme.
- The table of contents has its own icon ([#301](https://github.com/yannicschuller/flowplan/issues/301)).

### Bug fixes

- A newer state of a document shows at once instead of on the next sync – for example when deleting a formula changed elsewhere.
- Your own selection no longer jumps while others type earlier in the same paragraph.
- Tabs: "Open in database" from a related record keeps the view below it.
- Pages made in quick succession keep the order they were made in.
- Database tables: a save that finishes late no longer closes the cell you are editing.
- Saving a cover right after opening a page no longer wrongly reports it as changed.
- Split view: an address with ?split= opens the page in the right frame again.
- Select options: spaces can be typed in new options ([#304](https://github.com/yannicschuller/flowplan/issues/304)).
- Database cards: icons sit on the title's first line with a gap ([#299](https://github.com/yannicschuller/flowplan/issues/299)).
- Block menu from the toolbar's "+" tapped with a finger: no keyboard, the list scrolls at once ([#298](https://github.com/yannicschuller/flowplan/issues/298)).
- Whiteboard on phones: the selection's tool row fits the screen, and a tap with the shape tool gives a shape with a size.
- With reduced motion, bottom sheets on phones fade in again.
- Ask AI: help links lead to the right section, without a version marker in the anchor.

<details>
<summary>All commits</summary>

- Release notes for 0.9.8 ([727a026](https://github.com/yannicschuller/flowplan/commit/727a026526d21760f898bcda7075680666047f11))
- Save status in a store of its own: typing no longer re-renders the workspace ([d9c5eef](https://github.com/yannicschuller/flowplan/commit/d9c5eeffcdadce4a986c3febfa8da1b1b250c1d9))
- inline-comments spec: check the toolbar against the panel on phones too ([05aaa40](https://github.com/yannicschuller/flowplan/commit/05aaa405ac9b5b6565897c6c9bb3738caa8068ab))
- record-linked-views spec: wait for the app to boot after the reload ([94916ff](https://github.com/yannicschuller/flowplan/commit/94916ffe5787cb70d16d3ebaadfeb07fc93b1cad))
- Editors: keep the own selection on its text through others' typing ([d05722f](https://github.com/yannicschuller/flowplan/commit/d05722f541b6cdca7101ecc0a4cdd40513984c15))
- Editor: merge a newer document state at once, not on the next sync ([68159c3](https://github.com/yannicschuller/flowplan/commit/68159c391bef68a9b891c0c6391386d9d9742bb6))
- Browser CI: 10 s expect timeout for slow hosted runners ([088f5d1](https://github.com/yannicschuller/flowplan/commit/088f5d18380680d51f47e73294b9d017e8988365))
- Stale build spec: allow the dev server's live reload in its own contexts ([6f0053c](https://github.com/yannicschuller/flowplan/commit/6f0053c4606afed86f289d4890c5e0f42e23f9c7))
- Mobile scroll spec: hide the dev server's badge over the tab bar ([467412a](https://github.com/yannicschuller/flowplan/commit/467412a4375b6a9b469ae30a95abe30a8fdf08a1))
- Relation records spec: ⌘-click opens a tab of the app on computers ([8d68194](https://github.com/yannicschuller/flowplan/commit/8d681945621826fd010072c0f2ff386fa050f47e))
- Tabs: "In Datenbank öffnen" from a related record keeps the tasks below ([e33e887](https://github.com/yannicschuller/flowplan/commit/e33e887645a7f3337cf68394715343081935d5b5))
- Slash menu touch spec: tap only once the swiped list has come to rest ([48ed624](https://github.com/yannicschuller/flowplan/commit/48ed624d4fd9db16a6b09d561ca93a6f0233de87))
- Calendar time spec: a timeout reports the step that ran out of time ([2e2f98e](https://github.com/yannicschuller/flowplan/commit/2e2f98eb1bd0485f3e9ad7013ecf99c21b6e5ea4))
- Browser specs: on-demand views after a load on phones; a faster outline spec ([e5aeef2](https://github.com/yannicschuller/flowplan/commit/e5aeef23310078f0ac3bf717aca07ea0a1bae90b))
- Guest edit spec: wait for hydration and the dev server's slow steps ([7590fe2](https://github.com/yannicschuller/flowplan/commit/7590fe289e5ff23402ed195241e592bb5c088c48))
- Formula spec: open the property again once the reload's fresh data is there ([bb21126](https://github.com/yannicschuller/flowplan/commit/bb211262363c21a6461723efb1c70acc3ad93e64))
- Admins are alerted when admin rights are removed, an admin's two-factor goes off, emergency access is granted or access to the instance is opened ([f4bc1ff](https://github.com/yannicschuller/flowplan/commit/f4bc1ffeb8e26c234e7d44d27966d2e58fc98d89))
- Sidebar: one live region for moved spaces and a focused branch ([845fbd5](https://github.com/yannicschuller/flowplan/commit/845fbd5fde8f745e032760898f2023545539d6a2))
- Pages made in the same millisecond keep the order they were made in ([ca5785d](https://github.com/yannicschuller/flowplan/commit/ca5785d514729662fde82bf7c14566093b1c8eec))
- MCP tests: order snapshots by seq, which Postgres has too ([e84d6d4](https://github.com/yannicschuller/flowplan/commit/e84d6d4e2dfb27f9fa2dd8c269e2cf6de4513243))
- Browser specs: give views that load on demand their time after a page load ([a799fee](https://github.com/yannicschuller/flowplan/commit/a799fee9abd442be5d509698280f744590b6ead9))
- Browser specs: follow today's UI changes ([8d0c23f](https://github.com/yannicschuller/flowplan/commit/8d0c23f3b67b57b7122ed88be0b0d52421fdbdc4))
- Invite links for several people and direct add of registered accounts (#320) ([8532a4b](https://github.com/yannicschuller/flowplan/commit/8532a4b47ef99b6898c6c07b5bd872aefdccbde9))
- MCP: update, move and trash pages, change tasks ([2fa77bc](https://github.com/yannicschuller/flowplan/commit/2fa77bca6426cb0d09dc994605aa6641c9786125))
- Ask AI: help links no longer carry the docs' version marker ([ddb9ccd](https://github.com/yannicschuller/flowplan/commit/ddb9ccd50f83c680192b4e0ea6b7d1bb7d36a469))
- Keyboard shortcuts work with Cyrillic and other non-Latin layouts (#319) ([ea6b8ca](https://github.com/yannicschuller/flowplan/commit/ea6b8caa1c0a7c6854d162e06dbab9823aafb56c))
- Cover dialog: saving right after opening a page no longer reports it as changed ([33add32](https://github.com/yannicschuller/flowplan/commit/33add326c8278326051d8ee2af2db9aa7f08d25c))
- Phones: full 44 px touch targets for the alignment button and the sidebar's "+" buttons ([12bfcd9](https://github.com/yannicschuller/flowplan/commit/12bfcd9d64e44d8bbd20a857e8040fc4f46568b4))
- Records opened from a link load their editor together with the data ([723347c](https://github.com/yannicschuller/flowplan/commit/723347c6a122d4ebfe5389899ef6714047525fa2))
- Split view: an address with ?split=<id> opens the page in the right frame again ([d38a39d](https://github.com/yannicschuller/flowplan/commit/d38a39d5fc8aa716e1c5772ffac901120350cd7a))
- Sidebar: focus a branch of the page tree (#318) ([9d291a1](https://github.com/yannicschuller/flowplan/commit/9d291a1149c4166085c7ca65568d53fe60b53da0))
- Browser specs: follow the record property handles, exact view names, first linked views, reader copy ([88d9a74](https://github.com/yannicschuller/flowplan/commit/88d9a7448ed97b467ea5aba8bc38d7b75cfc2c72))
- Browser specs: the demo account starts past the introduction ([6437fa8](https://github.com/yannicschuller/flowplan/commit/6437fa8b9e5563db0108da725d50a6d9a20f03b1))
- Database tables: a save that finishes late no longer closes the cell being edited ([f5829de](https://github.com/yannicschuller/flowplan/commit/f5829de509d7d49c39ef25bff57b198a77c1f1f9))
- Browser specs: allow the first view after a load its time; open the gallery after hydration ([1e66936](https://github.com/yannicschuller/flowplan/commit/1e66936b7ae24becc68d8b9bfc4059fededd3386))
- Inline comments spec: comment an image that has a size, move the commented paragraph ([cee170a](https://github.com/yannicschuller/flowplan/commit/cee170a171214c41ac9f2716eda1ee1848c78c9f))
- Inline comments spec: read the new comment's quote from its composer ([457c8c2](https://github.com/yannicschuller/flowplan/commit/457c8c2d525eb8de1fb3cf3a3a91a7c0e235fe58))
- Whiteboard on phones: the selection's tool row fits the screen; a tapped shape gets its size ([c51703e](https://github.com/yannicschuller/flowplan/commit/c51703eb7e7f9959fdff53e60cf2f1a5c7798a7b))
- Phones: with "Animationen: Reduziert" bottom sheets fade in ([766ceaf](https://github.com/yannicschuller/flowplan/commit/766ceaf84f24bcd519a5ce3e011b86d261171e3b))
- Template gallery spec: wait for the first page view of a page load ([7cb05b7](https://github.com/yannicschuller/flowplan/commit/7cb05b78fb891bed07c59df4c4e89134d7ea572a))
- Drawing blocks: a pen tap on Done or a tool no longer starts Scribble ([7d0e3e3](https://github.com/yannicschuller/flowplan/commit/7d0e3e39a30aec78b8b40c9d07128c1e55242147))
- Calendar spec: fill the date and the time field separately ([de829f4](https://github.com/yannicschuller/flowplan/commit/de829f4c8efbfd8ff4ce4c1eb0618e17f2732eac))
- Gallery: the inline comments scene scrolls without the scene context in the page ([032cf2c](https://github.com/yannicschuller/flowplan/commit/032cf2cfe6506779789b67bdf70bc9b4418e13e3))
- Help docs: regenerated from the docs for 0.9.8 ([bcd072b](https://github.com/yannicschuller/flowplan/commit/bcd072bc7523b360053b3ef8e253b7616f9c9789))
- Trim the workspace bundle: settings, dialogs and rare views load on demand ([c7b5a48](https://github.com/yannicschuller/flowplan/commit/c7b5a487cc2df6f8a7c43ae332ce18e4f6a01ba8))
- README: AlternativeTo badge follows light and dark mode ([6ff9946](https://github.com/yannicschuller/flowplan/commit/6ff9946766e9f12d886f38bcbeb302ad1c5d8722))
- README: Product Hunt badge follows light and dark mode ([fceef70](https://github.com/yannicschuller/flowplan/commit/fceef70668754cd5fd567b7169f9574093308f95))
- README: badges in two short rows, listings in their own block ([d08ca55](https://github.com/yannicschuller/flowplan/commit/d08ca5540326579e62f22cc73871c1599eabcc5a))
- Status badge in the README ([131c9ba](https://github.com/yannicschuller/flowplan/commit/131c9ba2e45d5683c23205089b6328f21d74cad6))
- Sign-in through a trusted reverse proxy (YunoHost SSOwat, Authelia, Authentik) ([72bd90f](https://github.com/yannicschuller/flowplan/commit/72bd90f3d9ec000df6d2b924a205a1e8e0dcfec0))
- Point to the status page in the issue forms and the README ([2054909](https://github.com/yannicschuller/flowplan/commit/2054909f6c06dfd96b2fb45f0321d7eb55dc5f5b))
- Template gallery follows the current space; saved templates as a journal's daily template (#317, #316) ([95c910e](https://github.com/yannicschuller/flowplan/commit/95c910edc54653496e96cef6ca041c3de7e9340d))
- My tasks: one list for tasks from documents and records from databases (#314) ([86856a5](https://github.com/yannicschuller/flowplan/commit/86856a5f37185bed99e46a88b992c3deaf64b867))
- Design review: Pages – tasks filter, journal row, record toolbar, workflow actions, graph select, gallery waits ([e2bb498](https://github.com/yannicschuller/flowplan/commit/e2bb49856fabd5fc8f2754a42b2fd4fb9d253eaf))
- Onboarding and whiteboard on phones and in the apps (#314) ([fb64e2f](https://github.com/yannicschuller/flowplan/commit/fb64e2fb55278833685f209c8e45b57c836f1dc4))
- Drawing blocks: hover feedback and a hover dot for the Apple Pencil, pen taps without Scribble (#315) ([705e69c](https://github.com/yannicschuller/flowplan/commit/705e69cb0d9f7f7047797f2156a1e4265b8c921b))
- Records: "+ Time" button for dates, readable repeat row, even kind tabs (#314) ([e3d21aa](https://github.com/yannicschuller/flowplan/commit/e3d21aacd64d3e01c19874b5e80b6818128486f5))
- Text comments: one button and panel, line breaks in quotes, comments follow moved blocks (#314) ([ba298f4](https://github.com/yannicschuller/flowplan/commit/ba298f45911f2c8c5bebd0f613ce8c8be240ba05))
- Design review: Documents & editor – cover dialog footer and upload, full-width comments on phone, page menu sheet and icons, version history rows, callout scene ([d167828](https://github.com/yannicschuller/flowplan/commit/d16782823c6052b741da52520f6cbba90ea596ab))
- Add the /sponsors skill ([6fd94f6](https://github.com/yannicschuller/flowplan/commit/6fd94f6adc778486032da3d1ae6dd361ec7b7ede))
- Drawing blocks on the iPad: start drawing on insert, no Scribble into the text, one Done (#311) ([8be12da](https://github.com/yannicschuller/flowplan/commit/8be12da942ae0845d2583bb680076ff80b0b3e24))
- Design review: Settings – tag form and empty-state buttons on phones, level marks on every card, meetings notice, journal select ([abb51a9](https://github.com/yannicschuller/flowplan/commit/abb51a99820d9511528c5c689c1b9f2f794181d9))
- Release archives for installs without Docker ([cdfe68b](https://github.com/yannicschuller/flowplan/commit/cdfe68bd1f1f80de7e18491bca7f77eb7a60598f))
- Design review: Dialogs – consistent footers, room for the hide-keyboard button, dark hover colour, two-line page selection bar ([7151e32](https://github.com/yannicschuller/flowplan/commit/7151e321ad1e3dbdebc6fdd2ea7faf778770eadd))
- Enhance SKILL.md with writing style guidelines for bug reports and feature requests ([ff8ac41](https://github.com/yannicschuller/flowplan/commit/ff8ac4114874108030a2a6de873e69dbed155e68))
- Skill /design-review: ask the maintainer about the findings before changing anything ([635e6c9](https://github.com/yannicschuller/flowplan/commit/635e6c9b9ef4db73a1f17fd9d5e49e606d5e2685))
- Skill /design-review: review one UI area from screenshots and fix what doesn't fit ([b823311](https://github.com/yannicschuller/flowplan/commit/b823311e8d610f6d84e7d3d861a849ec8bc50e87))
- Quality budgets: signed-in pages 1760 KB, workflow 1900 KB after #302–#313 ([5527bf9](https://github.com/yannicschuller/flowplan/commit/5527bf978469b05088306e5837968b3eb2a68489))
- Help docs: ID properties without a prefix ([8ddf623](https://github.com/yannicschuller/flowplan/commit/8ddf62367888a87bb1df74e565c77c3ba8058ae1))
- ID property: the prefix is optional (#313) ([c9b0140](https://github.com/yannicschuller/flowplan/commit/c9b01409f21599a8b48f07c909145969158c4762))
- Top bar follows the visible area with the keyboard open on iPads and tablets only (#307) ([e716d8b](https://github.com/yannicschuller/flowplan/commit/e716d8b114a8646ad5e9ce5c579cf2b6d1eb4756))
- Help docs: drawing block touch protection ([ba3eba8](https://github.com/yannicschuller/flowplan/commit/ba3eba8891cd958f31b6893806e8ba8bc4aa90da))
- Ignore touches outside an active drawing block on tablets (#311) ([2e00438](https://github.com/yannicschuller/flowplan/commit/2e004389de8e4b017edfdc6625fa0331ce034c13))
- Add some skills useful for testers to search the documentation and report feature requests and bug properly ([c4fee71](https://github.com/yannicschuller/flowplan/commit/c4fee715bbf61e6b1c2e7d21b59e1c695cfb1f6d))
- Keep the top bar in view while typing with the keyboard open (#307) ([6e8fc90](https://github.com/yannicschuller/flowplan/commit/6e8fc90724e7b57fb79a9258679b97120c7bc8dd))
- Help docs: reset a whole checklist ([c559163](https://github.com/yannicschuller/flowplan/commit/c5591633f8980d1044e988dacf6b3a8784ceca2f))
- Checklists: mark all tasks as open or check all at once (#309) ([c126047](https://github.com/yannicschuller/flowplan/commit/c1260474b5b465a596f6cd5078145844092e8da2))
- Emoji categories and names, space colours and the default mood tracker follow the language (#308, #310) ([d2d62bf](https://github.com/yannicschuller/flowplan/commit/d2d62bfdfefe8c7848591ff185643d626b57069c))
- Help docs: indent without a keyboard, property order, formatted form descriptions ([cdd9f5b](https://github.com/yannicschuller/flowplan/commit/cdd9f5b9c003de38b91416d139fd54e0c2b947d2))
- Form descriptions: inline formatting with a small editor (#306) ([58dc06f](https://github.com/yannicschuller/flowplan/commit/58dc06f37036b5bb46282193c1316b28eaade03c))
- Indent and outdent from the block menu and the toolbar (#302) ([6d593a5](https://github.com/yannicschuller/flowplan/commit/6d593a5669cd0259b20820d40a56a74fd966517a))
- Record pages: own property order per database (#305) ([ec9473e](https://github.com/yannicschuller/flowplan/commit/ec9473e2f0c1a34616c77a24e6c2a9e3da7fdc53))
- Select options: spaces can be typed in new options (#304) ([a739c22](https://github.com/yannicschuller/flowplan/commit/a739c22f331152424703fa4c1bea94fc61a90a1f))
- Toolbar blocks: text, headings and quote turn the current block (#292); help docs ([14ba88e](https://github.com/yannicschuller/flowplan/commit/14ba88eb421c57daf57ac979c67db06fc79f7d66))
- Formatting toolbar: instance default, preview, clearer dividers, blocks as buttons (#292) ([67ea05b](https://github.com/yannicschuller/flowplan/commit/67ea05b5e79a3057878d265027e2934fe26a9c11))
- Documents scroll past their last line on touch devices (#300) ([51d50e0](https://github.com/yannicschuller/flowplan/commit/51d50e0165e97671a08854a09277792d773abd74))
- Block menu from the toolbar's "+" tapped by finger: the list scrolls at once (#298) ([07e4eb6](https://github.com/yannicschuller/flowplan/commit/07e4eb66038fd0788dca09f4832ed6c4def508c1))
- Table of contents gets its own icon, not the bulleted list's (#301) ([714c493](https://github.com/yannicschuller/flowplan/commit/714c49318ba18c78cd99962d00f4a104971bf493))
- Bump all Tiptap packages together to 3.33.1; Trivy 0.76.2 ([af36774](https://github.com/yannicschuller/flowplan/commit/af36774a22e931ae8bef26c0e287ef4723becbe1))
- Database cards: the record icon sits on the title's first line with a gap (#299) ([db4ad98](https://github.com/yannicschuller/flowplan/commit/db4ad98f590b4c98846c2374cae70e9f5a1c2473))
- Bump @babel/parser from 8.0.7 to 8.1.2 ([d7e379e](https://github.com/yannicschuller/flowplan/commit/d7e379e7b96bf10eb07f42186d25edd5cad7df67))
- Bump marked from 18.1.2 to 18.2.0 ([a7a7517](https://github.com/yannicschuller/flowplan/commit/a7a7517ae452e5fdd3196595baad2b9ea9d703f9))
- Bump @tiptap/y-tiptap from 3.0.10 to 3.3.0 ([7a3b355](https://github.com/yannicschuller/flowplan/commit/7a3b355daaca5210e6027d68bbf4895ed4ce96f6))

</details>

## v0.9.7 – 2026-11-15

### Security

- The image is based on Debian 13 (trixie) and no longer contains curl; the health check for Coolify works without it.
- SMTP and LDAP: an own certificate authority for internal mail servers, a name to check certificates against, and an explicit opt-out of verification with warnings ([#286](https://github.com/yannicschuller/flowplan/issues/286)).

### New

- Settings levels Beginner, Normal and Expert: settings above your level are hidden, the search still finds everything. Admins set the level for new accounts and per person ([#294](https://github.com/yannicschuller/flowplan/issues/294)).
- A new onboarding for moving over: "Where are you coming from?" with export guides and import, "What it's called here", a "First steps" checklist, a sample space, a setup overview for admins and the offer to work offline – per device ([#295](https://github.com/yannicschuller/flowplan/issues/295)).
- Notion: import straight through the Notion API with an integration token; databases from the export come over more completely with properties and connected relations. Every import writes an import report.
- Customize the formatting toolbar: hide, reorder and group buttons ([#292](https://github.com/yannicschuller/flowplan/issues/292)).
- Quick capture as the start screen on phones.
- Journal: create entries for earlier days from the day picker ([#288](https://github.com/yannicschuller/flowplan/issues/288)).
- AI settings: "Fetch models" lists the provider's models ([#290](https://github.com/yannicschuller/flowplan/issues/290)).
- Administration → Users shows the groups from the SSO provider at the last sign-in – to check the admin group ([#289](https://github.com/yannicschuller/flowplan/issues/289)).
- Admins set "What's new after updates" per person ([#223](https://github.com/yannicschuller/flowplan/issues/223)).
- Swiping from the left edge opens the sidebar over the page – on touch devices and in the Android app ([#285](https://github.com/yannicschuller/flowplan/issues/285)).

### Improved

- Offline shows as a small icon on the right of the top bar instead of a banner ([#296](https://github.com/yannicschuller/flowplan/issues/296)).
- Phones: "New page" is a round "+", counters in the tab bar are centred ([#297](https://github.com/yannicschuller/flowplan/issues/297)).
- The header row of tables stays at the top while scrolling ([#287](https://github.com/yannicschuller/flowplan/issues/287)).
- Published pages follow the link arrow setting ([#217](https://github.com/yannicschuller/flowplan/issues/217)).
- The text style button reads "Aa" and is as wide as the others ([#293](https://github.com/yannicschuller/flowplan/issues/293)).

### Bug fixes

- The block menu from the toolbar's "+" scrolls on the iPad ([#298](https://github.com/yannicschuller/flowplan/issues/298)).
- The tab bar counts only visible tabs ([#291](https://github.com/yannicschuller/flowplan/issues/291)).
- A server restart behind a proxy no longer leaves the page or drops pending changes ([#284](https://github.com/yannicschuller/flowplan/issues/284)).

<details>
<summary>All commits</summary>

- Release notes for 0.9.7 ([ff3380e](https://github.com/yannicschuller/flowplan/commit/ff3380e1c9a3ea352611961d91d9d0b82a894fe3))
- Quality budgets: database 1720 KB, workflow 1860 KB for 0.9.7's workspace bundle ([8396634](https://github.com/yannicschuller/flowplan/commit/83966348d98604b04b4593b2fcfe5f3682837664))
- Visual baselines from ubuntu-latest ([9b36a8d](https://github.com/yannicschuller/flowplan/commit/9b36a8dc227c1098ade3424f929a87f9963d4f71))
- Glossary: Notion relations are connected by the import; help docs for 0.9.7 ([d61be96](https://github.com/yannicschuller/flowplan/commit/d61be96e45a88cbe4ed8669b4316c076f82e0774))
- Onboarding's goal suggests a settings level; specs start with the offline card answered ([e372c78](https://github.com/yannicschuller/flowplan/commit/e372c7881ae90589f2d53c106e4552acef373fe8))
- Settings levels per person: Einsteiger, Normal, Experte (#294) ([36b4062](https://github.com/yannicschuller/flowplan/commit/36b4062a1acccd3dd5559350c1e3fd35921964ce))
- Block menu from the toolbar's "+" scrolls by touch on iPad (#298) ([bbb2446](https://github.com/yannicschuller/flowplan/commit/bbb24466bd838d310b493344aba29424d6c27007))
- Phone tab bar: New page is only the round "+", without a label (#297) ([27e74d7](https://github.com/yannicschuller/flowplan/commit/27e74d7dbade6523fa935c8cc04885e7913e1bf1))
- Onboarding: moving from Notion & co., goals, checklist, admin setup, offline per device (#295) ([3d3bacf](https://github.com/yannicschuller/flowplan/commit/3d3bacf4177caa1dba4dd2bf700689f7a7505cb4))
- Onboarding: checklist "Erste Schritte", sample space and admin setup status (server) ([906b56d](https://github.com/yannicschuller/flowplan/commit/906b56d301765a9aa06f9a2395044a7e812c8590))
- Phone tab bar: round "+" for New page, centred counter badges (#297) ([0ec3a0f](https://github.com/yannicschuller/flowplan/commit/0ec3a0f62778d6b978e3e0474034e829d90e573f))
- Offline icon on the right of the top bar, not in its middle (#296) ([46ac657](https://github.com/yannicschuller/flowplan/commit/46ac6570827e2ab7e3e911c9fcf0a233171012c7))
- Offline as a small icon in the top bar instead of a banner (#296) ([8bd260f](https://github.com/yannicschuller/flowplan/commit/8bd260f8f13b233ccf23dc31deb7d85c33fb8ee4))
- Quick capture as the start screen on phones ([c2964eb](https://github.com/yannicschuller/flowplan/commit/c2964eb99a603717a861651a68a44c7eed68823e))
- Import from Notion through its API with an integration token ([3edcaa5](https://github.com/yannicschuller/flowplan/commit/3edcaa53645f2a6f52e368ccd9c0601e4b23401e))
- Imports: Notion databases complete from the export, an import report for every importer ([568ab33](https://github.com/yannicschuller/flowplan/commit/568ab33405b6c50087cd728192b43fdc8379e975))
- Postgres schema: users.toolbar_layout (#292) ([8a714c8](https://github.com/yannicschuller/flowplan/commit/8a714c89a5818530dfd08161487959c5346f82f5))
- Toolbar: the text style button is as wide as the other buttons (#293) ([4e14923](https://github.com/yannicschuller/flowplan/commit/4e14923ed2e11899cf410c2bed12a663f7dc6a97))
- Customize the formatting toolbar: choose, reorder and group buttons (#292) ([c0d6701](https://github.com/yannicschuller/flowplan/commit/c0d6701aa906d63a76d23dd015754e24b3d09ff7))
- Comment wording ([9d0c021](https://github.com/yannicschuller/flowplan/commit/9d0c021124f1a2bcbfcf2661ee4935f43a540f77))
- Edge swipe report says the choice is offered on Android (#285) ([b15b0a9](https://github.com/yannicschuller/flowplan/commit/b15b0a920ca94bf4b22e44d75aebce82ffb484b4))
- "Swipe from the left edge" in the Android app too (#285) ([3834af4](https://github.com/yannicschuller/flowplan/commit/3834af47a16a17d906005238111b6108e5096604))
- Admins set "Neuigkeiten nach Updates" per person (#223) ([885a08a](https://github.com/yannicschuller/flowplan/commit/885a08abc6aa0491cc2376aaa7a536bd1138dfa6))
- Journal: create entries for earlier days from the day picker (#288) ([0504075](https://github.com/yannicschuller/flowplan/commit/05040750996cc704b58f9f4997abb74c918a44c3))
- Administration → Users: groups from the SSO provider at the last sign-in (#289) ([29c4aec](https://github.com/yannicschuller/flowplan/commit/29c4aec353896523434e8065a7012161dd80fed1))
- Tab bar: count only the frames on screen (#291) ([6504420](https://github.com/yannicschuller/flowplan/commit/650442067afc13c5886023b59817d3ad6d22c437))
- Published pages follow the publisher's link arrow setting (#217) ([955a878](https://github.com/yannicschuller/flowplan/commit/955a87817d4002011ac8ae5dc89420f309d338e2))
- AI settings: "Fetch models" lists the provider's models as typed (#290) ([2907eda](https://github.com/yannicschuller/flowplan/commit/2907edac0871d62baffc050ed3b4e834d13deb82))
- Help docs: sticky table header (#287) ([71c8739](https://github.com/yannicschuller/flowplan/commit/71c87396dd42f7765cfe21fd0d7f6ae8ef4ae640))
- frame-tabs spec: wait for the new tab's title before renaming ([249bc88](https://github.com/yannicschuller/flowplan/commit/249bc88d71e98ebf982272cf42b3ebde07e3dbd8))
- Database tables: the header row sticks to the top while scrolling (#287) ([2256c5b](https://github.com/yannicschuller/flowplan/commit/2256c5b6a74f6cc11049f2a19941caef5e2a285d))
- Image: no curl/libcurl – a health-check stand-in for Coolify's HTTP check ([f4d0a55](https://github.com/yannicschuller/flowplan/commit/f4d0a55b99c98d0fc47949519b6edaffafe586b4))
- Image: Debian 13 (trixie) instead of 12; the scan also lists critical findings without a fix ([cb3cceb](https://github.com/yannicschuller/flowplan/commit/cb3cceb15837dbcfa68b286d65d97ab221f95bc7))
- Help docs: TLS options for SMTP and LDAP (#286) ([49ad1c2](https://github.com/yannicschuller/flowplan/commit/49ad1c2a8257f3d5f3b4e80cf9a8f457d4609ab3))
- SMTP/LDAP: name to check certificates against, explicit opt-out of verification with warnings (#286) ([201c368](https://github.com/yannicschuller/flowplan/commit/201c368c8ddd539b0c2db85675e6b6db2480294d))
- SMTP: an own CA for internal mail servers (SMTP_TLS_CA); certificate errors say where the CA goes (#286) ([a01bcb4](https://github.com/yannicschuller/flowplan/commit/a01bcb4e273d404f9d129e86ee82e9023c289b4b))
- Visual baselines from ubuntu-latest ([cd1d26f](https://github.com/yannicschuller/flowplan/commit/cd1d26f384e9cbe6cbbfa2d9ecf0470eebe10880))
- Help docs: the swipe from the left edge (#285) ([12aeca1](https://github.com/yannicschuller/flowplan/commit/12aeca1f6344b486e3f62f290df13a3aa94f1132))
- ipad-app spec: the app's own tabs (#279) are offered; no browser tab ([e188fce](https://github.com/yannicschuller/flowplan/commit/e188fceddd0cbcd8ba03c98c94471f9894007225))
- Touch: the swipe from the left edge opens the sidebar over the page (#285) ([96189e0](https://github.com/yannicschuller/flowplan/commit/96189e07f03785ab49bad17be03c74549db3b173))
- Server restart: a proxy's 404 no longer leaves the page or drops queued changes (#284) ([ebb1d99](https://github.com/yannicschuller/flowplan/commit/ebb1d992e076b8ef2cfa30528cd97aeae8bd3a6c))

</details>

## v0.9.6 – 2026-11-14

### Security

- Resetting an account's encryption key shows as a warning of its own in the security overview; several accounts resetting theirs within an hour open an incident.

### New

- Tabs above the page: ⌘/Ctrl-click or the middle mouse button opens a new tab, and every tab has its own history. The split view shows two views with their own tabs, and tabs can be dragged between them. Your device remembers tabs and views ([#279](https://github.com/yannicschuller/flowplan/issues/279)).
- Emergency access: trusted contacts can read and export your private spaces, encrypted ones included, after a waiting period in which you can deny ([#281](https://github.com/yannicschuller/flowplan/issues/281)).
- Inactivity message: if you don't use Flowplan for a period you choose, a note of yours goes to up to ten e-mail addresses – with reminders before and, if you like, immediate emergency access ([#282](https://github.com/yannicschuller/flowplan/issues/282)).
- Guests with an edit link edit whiteboards and notebooks live in the same editor – without an account and without uploads ([#280](https://github.com/yannicschuller/flowplan/issues/280)).
- Tabs block: titled tabs holding any blocks ([#272](https://github.com/yannicschuller/flowplan/issues/272)).
- Insert between any blocks (“+” everywhere), copy and cut blocks from the block menu, choose blocks with their handle ([#261](https://github.com/yannicschuller/flowplan/issues/261), [#263](https://github.com/yannicschuller/flowplan/issues/263), [#264](https://github.com/yannicschuller/flowplan/issues/264)).
- Lock, unlock, favourite or copy the links of several pages in the sidebar at once ([#275](https://github.com/yannicschuller/flowplan/issues/275)).
- The workspace accent colour now also applies to the logo, the tab icon, default avatars and all controls ([#277](https://github.com/yannicschuller/flowplan/issues/277)).
- Collections page through all matches with “Load more” ([#270](https://github.com/yannicschuller/flowplan/issues/270)).
- AI and workflows see a journal day's completed tasks; new workflow step “Read journal day” ([#273](https://github.com/yannicschuller/flowplan/issues/273)).
- Settings for full-width pages and for animations ([#257](https://github.com/yannicschuller/flowplan/issues/257), [#260](https://github.com/yannicschuller/flowplan/issues/260)).

### Improved

- Text style and alignment are small menus in the toolbar; edit links use the same toolbar and block menu as the workspace ([#278](https://github.com/yannicschuller/flowplan/issues/278)).
- Official marketplace templates carry their title in German and English; publishing requires the English title ([#276](https://github.com/yannicschuller/flowplan/issues/276)).
- Meeting citations show the passage's time; first-person commitments name the owner ([#199](https://github.com/yannicschuller/flowplan/issues/199)).
- Back and forward bring a place back where you left it ([#262](https://github.com/yannicschuller/flowplan/issues/262)).
- The mobile app can offer offline use and switch it on through the page ([#203](https://github.com/yannicschuller/flowplan/issues/203)).

### Bug fixes

- Links in locked and read-only pages open in the same window ([#274](https://github.com/yannicschuller/flowplan/issues/274)).
- A header cell's own background colour in tables is shown ([#283](https://github.com/yannicschuller/flowplan/issues/283)).
- Tables: pointing at a column border no longer makes every row taller; the table of contents' close button stays in reach ([#258](https://github.com/yannicschuller/flowplan/issues/258), [#259](https://github.com/yannicschuller/flowplan/issues/259)).
- Tasks can no longer appear ticked in reading mode; callouts and quotes have a single handle ([#278](https://github.com/yannicschuller/flowplan/issues/278)).
- Pasted blocks land where the caret is; one undo fully reverts a “Turn into”.
- Sideways strips no longer scroll up and down on phones; “+” and the handle are fully visible in records and on share pages.

<details>
<summary>All commits</summary>

- CI: new tests order by seq or insertion on Postgres; text style button's name includes what it shows; workflow page budget 1830 KB ([03f2523](https://github.com/yannicschuller/flowplan/commit/03f2523b6bd20ceaf0f8b5d954f3354cee1bda52))
- Release notes 0.9.6 ([78db91d](https://github.com/yannicschuller/flowplan/commit/78db91dc18b2d489e80b21a57b54f4d4f90aa62c))
- Help docs: tabs, guest editing, emergency access, inactivity message, toolbar menus ([6bc8858](https://github.com/yannicschuller/flowplan/commit/6bc885853848d45a4141270c82e7a678a93b5931))
- Gallery: list the tab bar's context menu as not yet shown in a scene (#279) ([040dff7](https://github.com/yannicschuller/flowplan/commit/040dff71d901131944c8c3e0c7a90bff3ad715ac))
- Gallery coverage: list the emergency access and inactivity message settings as not shown yet (#281, #282) ([1b90ad7](https://github.com/yannicschuller/flowplan/commit/1b90ad7b34da491f17153f1de18b5713e789888e))
- Inactivity message: settings, administration switch, translations (#282) ([3ecee46](https://github.com/yannicschuller/flowplan/commit/3ecee463770e879998c149e5ecacd42a76387372))
- Inactivity message per workspace ("dead man's switch"): server side (#282) ([e7870d9](https://github.com/yannicschuller/flowplan/commit/e7870d969b5c6cdd7af641de8b0d73986fafe165))
- Tabs above the page, two frames side by side, history per tab (#279) ([4b9b67b](https://github.com/yannicschuller/flowplan/commit/4b9b67b12b7431498660db2f0ffc8d5836a5ce07))
- Tabs and frames: the layout model (#279) ([541efde](https://github.com/yannicschuller/flowplan/commit/541efde2b362c567106e46ed54e5d00c17ffb845))
- Emergency access: waiting period and access length selects wide enough for their labels (#281) ([fb7d31a](https://github.com/yannicschuller/flowplan/commit/fb7d31aa5370a4b865033b8269caf8bc59508d1c))
- Browser test: emergency access from designation to reading and ending (#281) ([958b8f1](https://github.com/yannicschuller/flowplan/commit/958b8f1ec2e29efb2818eac0b5166a0d6262b251))
- Editor UI quirks (#278): style and alignment menus, suggest label, read-mode tasks, shared editor ([5902930](https://github.com/yannicschuller/flowplan/commit/5902930ff52a1e5f8c674f91a5f71f15720f42a9))
- Guests edit shared whiteboards and notebooks live through an edit link (#280) ([cf3aec8](https://github.com/yannicschuller/flowplan/commit/cf3aec89c012e76144e001148e77a45c7bcb595e))
- Tables: a header cell's own background colour is shown (#283) ([0f4919f](https://github.com/yannicschuller/flowplan/commit/0f4919fd33e12c76853e45357981b48d9b4eb521))
- Emergency access: settings, viewer, administration switch, translations (#281) ([5bdcc11](https://github.com/yannicschuller/flowplan/commit/5bdcc11255c6d5a1b34fedbce006f1231b14ba5f))
- Emergency access for trusted contacts: server side (#281) ([b5929f9](https://github.com/yannicschuller/flowplan/commit/b5929f97f60976eb82484fd235907e19911c5d05))
- Quality: document page JavaScript budget 2300 KB ([bcb1378](https://github.com/yannicschuller/flowplan/commit/bcb1378774e5c89369f3925ad839874f2b775288))
- Block "+" and handle sit inside record and share-page editors (#278) ([b916fdb](https://github.com/yannicschuller/flowplan/commit/b916fdb8ddc92a4452b6c939335bf4c177689449))
- Regenerate help docs for #276 and #277 ([aa74e69](https://github.com/yannicschuller/flowplan/commit/aa74e69676048ce88937ff39aa70b5521e8d353f))
- Release skill: the marketplace English-title switch is already on ([8447174](https://github.com/yannicschuller/flowplan/commit/84471746a3151bc3f8d3fd96989fdc19e5b28287))
- Skills: mark docs for unreleased features with the next version; release reminds of the docs redeploy and the marketplace English-title switch ([a142190](https://github.com/yannicschuller/flowplan/commit/a142190ec2616a48c5bde85cde30fca9c73810b7))
- Tabs block: the handle sits on the tab strip whichever tab is open ([f753488](https://github.com/yannicschuller/flowplan/commit/f7534881a68151d21cc9675904d0ca4102cf4033))
- Workspace accent beyond text: mark, tab icon, default avatars, controls (#277) ([7d45002](https://github.com/yannicschuller/flowplan/commit/7d450023ffa2754c1feafc70f08ad2f45756159e))
- Pasted blocks go above a paragraph when the caret is at its start ([5254ea6](https://github.com/yannicschuller/flowplan/commit/5254ea6d0b6917a29124103d46fc326f2e7f2f1d))
- Publish dialog: German and English title, the English one required (follow-up to #276) ([7db10ca](https://github.com/yannicschuller/flowplan/commit/7db10ca1ca13d26dc3c7bb8f89ba62e8b175f22d))
- Regenerate help docs for #275 ([f2f55b7](https://github.com/yannicschuller/flowplan/commit/f2f55b72b9edfb6d53bfdddea39649d124dfb171))
- Sidebar selection: lock, unlock, favourite and copy links of several pages (#275) ([a3920ea](https://github.com/yannicschuller/flowplan/commit/a3920ea5699e8861328f3f0f16f715ef641c8a95))
- Official marketplace templates: the title in both languages (#276) ([0062a90](https://github.com/yannicschuller/flowplan/commit/0062a909a274f5b9907f876055d055443709246a))
- Block ids join the undo step of the change that needed them ([24ad109](https://github.com/yannicschuller/flowplan/commit/24ad10951dd1d302572c4163c940c037c85060d7))
- locked-page-links spec: check the same-window navigation, back and external links ([50fefc9](https://github.com/yannicschuller/flowplan/commit/50fefc9f0c7a546223c7b7dc718e8aafecc05892))
- Sideways strips no longer scroll up and down on phones ([d687b8f](https://github.com/yannicschuller/flowplan/commit/d687b8f3832c36ee95977e9443fbdf97b8eee18b))
- Locked and read-only pages open page links in the same window ([6fef3ca](https://github.com/yannicschuller/flowplan/commit/6fef3ca2dd96271faa1c3c506f936e1209fa6e09))
- Encryption key resets get their own warning instead of a critical "rights changed" ([9c0efdf](https://github.com/yannicschuller/flowplan/commit/9c0efdf378762a997af35473c3c6784d724b7008))
- Regenerate help docs: Flowplan docs in your AI ([62f0b6e](https://github.com/yannicschuller/flowplan/commit/62f0b6ea8ffdb4dbad031f6043a59424999861d3))
- New pages written from scratch get no stray empty paragraph ([5451260](https://github.com/yannicschuller/flowplan/commit/54512608f8e249262c1460190b691fbc51167502))
- Regenerate help docs for #273 ([d9e76f9](https://github.com/yannicschuller/flowplan/commit/d9e76f94b0446ece147cbfde7d991f7d78ddc0ec))
- AI and workflows see a journal day's "Completed this day" (#273) ([22975c3](https://github.com/yannicschuller/flowplan/commit/22975c3f2b1fa4a4b4431a8194e2e517685d14ca))
- Regenerate help docs for #272 ([cc83e39](https://github.com/yannicschuller/flowplan/commit/cc83e390a676ffd32272bc83001637c33abbb198))
- Tabs block: titled tabs with any blocks inside (#272) ([e5d050b](https://github.com/yannicschuller/flowplan/commit/e5d050b1a91203c5ddcd92e2b252a7cdad8689b3))
- Let the mobile app offer offline use and switch it on through the page (#203) ([211e4f1](https://github.com/yannicschuller/flowplan/commit/211e4f18989cdffb5c961de3957880e4909365d6))
- Regenerate help docs for #270 ([c163d8f](https://github.com/yannicschuller/flowplan/commit/c163d8f9bacdf4e32d7606247346215b813fc47c))
- Collections: page through all results with "Load more" (#270) ([c978d8e](https://github.com/yannicschuller/flowplan/commit/c978d8eaffb333e84174e2c884ed71ea684062a6))
- Regenerate help docs for #199 #257-#264 ([232ade8](https://github.com/yannicschuller/flowplan/commit/232ade86688e304bab31ffc75e123092709dcaba))
- Setting to show every page at full width (#257) ([2d70b73](https://github.com/yannicschuller/flowplan/commit/2d70b734822945cecda0e45a44684e0396db33ee))
- One motion standard and an "Animationen" setting (#260) ([3f3a65e](https://github.com/yannicschuller/flowplan/commit/3f3a65e8de5fe704c86f1ca1ac246bcd4a6d6e96))
- Add a block between any blocks: "+" everywhere, gaps, toolbar "+" (#261) ([1880b1a](https://github.com/yannicschuller/flowplan/commit/1880b1a7aeb8dbb043b6e324aa889de49fa6b873))
- Copy and cut blocks from the block menu (#263) ([18f4c07](https://github.com/yannicschuller/flowplan/commit/18f4c07c8a381b1b0fc803dd7c682f4e17300b07))
- Choose a block with its handle; Esc keeps the choice, ⌘A in two steps (#264) ([99d0fd5](https://github.com/yannicschuller/flowplan/commit/99d0fd50c8a95b922ad1cd4b2c7488eed922991e))
- Meeting citations show the passage's time; first-person commitments name the owner (#199) ([e63a37a](https://github.com/yannicschuller/flowplan/commit/e63a37a7a6c1c3935913f6fc0d6de46787555542))
- Back and forward bring a place back where it was left, never another page's position (#262) ([59cf92e](https://github.com/yannicschuller/flowplan/commit/59cf92ee63a59ca44cb6993acacd0f34fe4d1a8e))
- Table of contents: the close button stays in reach in a long list (#259) ([337516f](https://github.com/yannicschuller/flowplan/commit/337516f03a7c5e34301511288caf8a469c3578b3))
- Tables: pointing at a column border no longer makes every row taller (#258) ([33c88d3](https://github.com/yannicschuller/flowplan/commit/33c88d3eb9ac5d44fee29cd45c7f7602ec5625ea))

</details>

## v0.9.5 – 2026-11-13

### Security

- A record's share link only names linked records that the person who created it may read, and links to records you can't read can no longer be set.
- Guests with an edit link can only comment on the sub-pages of a read-only record.
- Crafted Markdown, Notion ZIP files or toggles can no longer keep the server busy for a long time.

### New

- Blocks like in Notion: “+” at the handle, a block menu with search and flyouts, a complete “Turn into”, block colours, selecting blocks with the mouse or keyboard, choosing the level while dragging, ⌥ to copy ([#236](https://github.com/yannicschuller/flowplan/issues/236), [#237](https://github.com/yannicschuller/flowplan/issues/237), [#238](https://github.com/yannicschuller/flowplan/issues/238), [#239](https://github.com/yannicschuller/flowplan/issues/239), [#244](https://github.com/yannicschuller/flowplan/issues/244)).
- Toggles without a dialog: “> ” makes one, Tab nests blocks into it, closed toggles stay closed after a reload, toggle headings 1–4 ([#230](https://github.com/yannicschuller/flowplan/issues/230), [#244](https://github.com/yannicschuller/flowplan/issues/244), [#246](https://github.com/yannicschuller/flowplan/issues/246)).
- Tables with row and column handles, menus, dragging, “+” bars and cell colours; images with a corner toolbar ([#240](https://github.com/yannicschuller/flowplan/issues/240)).
- Colours of their own for the options of select and multi-select properties ([#242](https://github.com/yannicschuller/flowplan/issues/242)).
- Quick search ranks by your visits, shows each hit's path and date and lists recently viewed pages by day ([#243](https://github.com/yannicschuller/flowplan/issues/243)).
- Records as pages of their own with an address and the full path, shared and published on their own, with sub-pages ([#231](https://github.com/yannicschuller/flowplan/issues/231)).
- Journal: carried-over tasks go at the top, after the template or below a heading. New workflow step “Append to journal day” ([#247](https://github.com/yannicschuller/flowplan/issues/247), [#250](https://github.com/yannicschuller/flowplan/issues/250)).
- Choose the due date per database; status and due words are recognised in every language ([#248](https://github.com/yannicschuller/flowplan/issues/248)).
- Spaces can use an uploaded image as their icon ([#251](https://github.com/yannicschuller/flowplan/issues/251)).
- The fixed formatting toolbar can be hidden; the text menu then has every tool ([#235](https://github.com/yannicschuller/flowplan/issues/235)).
- Meeting block: live transcription, retranscribing and a structured summary ([#199](https://github.com/yannicschuller/flowplan/issues/199), [#225](https://github.com/yannicschuller/flowplan/issues/225)).
- Nested lists with 1. → a. → i. and • → ◦ → ▪ ([#234](https://github.com/yannicschuller/flowplan/issues/234)).

### Improved

- “Open records as → Full page” now shows records as a real page with its own address instead of a large dialog – also in databases already set that way (e.g. “Documents”, “Contacts”). For the dialog, set the database or view to “Centred” ([#231](https://github.com/yannicschuller/flowplan/issues/231)).
- The block menu opens left of the handle, handles only show on hover and sit at indented text, and the target block is tinted while dragging ([#253](https://github.com/yannicschuller/flowplan/issues/253), [#255](https://github.com/yannicschuller/flowplan/issues/255)).
- Dark mode: highlights and Mermaid diagrams follow it; inline code is easier to spot and can be bold ([#241](https://github.com/yannicschuller/flowplan/issues/241)).
- 50 more official templates in the marketplace.

### Bug fixes

- Wide tables scroll sideways again, also by dragging the scrollbar; on published pages only the table scrolls, not the whole page ([#256](https://github.com/yannicschuller/flowplan/issues/256)).
- Lists: Tab no longer jumps to other blocks, Enter in an empty item outdents only that item, and drops create no empty items ([#254](https://github.com/yannicschuller/flowplan/issues/254)).
- Handles of blocks inside closed toggles no longer show in the wrong place, and the meeting block can be grabbed by its handle ([#252](https://github.com/yannicschuller/flowplan/issues/252)).
- Done tasks stay under “Completed this day” when their text is changed ([#249](https://github.com/yannicschuller/flowplan/issues/249)).
- The table of contents no longer covers records opened as a page, and dialogs no longer scroll sideways ([#245](https://github.com/yannicschuller/flowplan/issues/245)).
- Two quick changes to a database view in a row no longer fail with “was changed”.
- Long recordings are transcribed instead of failing with “not reachable” ([#225](https://github.com/yannicschuller/flowplan/issues/225)).
- Profile pictures and the sidebar width are right from the first paint.
- Database pages show the table icon in their header, and whiteboard menu labels on phones wrap only between words.

<details>
<summary>All commits</summary>

- Release notes 0.9.5: wide tables scroll sideways again (#256) ([df42032](https://github.com/yannicschuller/flowplan/commit/df4203287d9848941ac7ac564a304dbd081c05d5))
- Wide tables: nothing over the table's horizontal scrollbar (#256) ([90a314d](https://github.com/yannicschuller/flowplan/commit/90a314dc197a226b15b6032934e088d909186afd))
- Release notes 0.9.5: everything since 0.9.4 ([5ec4229](https://github.com/yannicschuller/flowplan/commit/5ec4229c3ea7eddab0a80f2bd06cb4d6dfaad40f))
- Run the UI gallery's Chromium with a German process locale ([05e513b](https://github.com/yannicschuller/flowplan/commit/05e513ba3fa67638c8c891d24f601c4fb7cf96a0))
- Show the table icon for databases without an icon of their own ([61a13e8](https://github.com/yannicschuller/flowplan/commit/61a13e88b05bdb6400998a189942892e435ecb22))
- Break whiteboard sheet labels only between words on phones ([733e4ed](https://github.com/yannicschuller/flowplan/commit/733e4edaf2b9b44f4a88486e9aee066b66af45b6))
- Add a local UI gallery of all pages, dialogs and menus ([8e19aa6](https://github.com/yannicschuller/flowplan/commit/8e19aa6bc98a1f0c473918cf9025b6df4e728152))
- Toggle ids: linear-time insertion ([5a9e5f9](https://github.com/yannicschuller/flowplan/commit/5a9e5f9f4034c9277a5aba049e6ac1f59aa20096))
- Documents: keep the meeting block's language when cleaning ([a34952e](https://github.com/yannicschuller/flowplan/commit/a34952ec8762862374d2ae44ebbd80ef9595ffe4))
- Page links: a read-only record lets guest editors only comment on its sub-pages ([83e1fbc](https://github.com/yannicschuller/flowplan/commit/83e1fbc43622c642b939f8db52d875b9f671e708))
- Record shares: name linked records only as far as the creator may read them ([cd0eb66](https://github.com/yannicschuller/flowplan/commit/cd0eb66b76e9de5bb430047e267943c7903dbeaa))
- Notion import: linear-time detection of Notion's HTML pages ([407149d](https://github.com/yannicschuller/flowplan/commit/407149d7364b9e92961cb655e1924ed4707f6859))
- Markdown: linear-time list item colours ([bbe235d](https://github.com/yannicschuller/flowplan/commit/bbe235db903a27be84a255ab85a9a2c614eec0d8))
- Help docs: space images and the block docs for #252–#255 ([f1f73a6](https://github.com/yannicschuller/flowplan/commit/f1f73a69049e44c07193184344af11551b8c53e3))
- Lists: Tab stays in the page editor too, Enter before sub-items starts a first sub-item (#254) ([1d9f1c3](https://github.com/yannicschuller/flowplan/commit/1d9f1c395e2a2827f6b2944a5ea3cd2a8ba9bbed))
- Block handles only on hover, at the indented text, and a tinted drop target (#255) ([fdf861a](https://github.com/yannicschuller/flowplan/commit/fdf861ad9a0bf6ae9a7dc2c3982c979883a72596))
- Block menu placement spec: measure menus once they stop moving ([8024c8c](https://github.com/yannicschuller/flowplan/commit/8024c8c19cb6df26aa88fe3e56af4b9e264123ae))
- Block drops into lists: no empty items, the level of the drop line (#254) ([65e2231](https://github.com/yannicschuller/flowplan/commit/65e223136fdd89b28d9a15dd9f2d61ea7e452fda))
- Lists: Tab stays in the text, Enter in an empty item lifts only that item (#254) ([dede50e](https://github.com/yannicschuller/flowplan/commit/dede50ea861e5986bae0c18214695e022f7437c1))
- Block menu flyouts open over the menu where there is no room further left (#253) ([89e2b29](https://github.com/yannicschuller/flowplan/commit/89e2b294fe887da58b18d4ccc623f3a24cc6768b))
- Spaces: an uploaded image as the space icon (#251) ([cad24fa](https://github.com/yannicschuller/flowplan/commit/cad24fa7e3a347416409c4f21892bef51d0825f4))
- Block handles skip closed toggles, meeting handle at its header, block menu left of the handle (#252, #253) ([cf13fb8](https://github.com/yannicschuller/flowplan/commit/cf13fb85ec2b2898caaa6143bb4128d930d4d743))
- Browser specs: new tabs, phone double taps, the gated save, a fresh account ([94d3861](https://github.com/yannicschuller/flowplan/commit/94d3861cb18dee8c963cb0f4f7c2cffae30590fe))
- Workspace spec: the template copy's records by their own titles ([daf1d62](https://github.com/yannicschuller/flowplan/commit/daf1d629a912026e8db2d01901dfcff47649f6fd))
- Browser specs: follow the changes since the last run of the workflow ([addfa08](https://github.com/yannicschuller/flowplan/commit/addfa08c7fb335a6dd1d6f4747d28104bd097da4))
- Phones: path segments in the top bar are 44px touch targets ([6b124f8](https://github.com/yannicschuller/flowplan/commit/6b124f89e0b996cfe02f4e6836fa37705f06e9b4))
- Database views: a drag or a second view setting right after a save no longer conflicts ([7d92980](https://github.com/yannicschuller/flowplan/commit/7d9298071cd8d7177d75777c00e8e435e866e432))
- Visual baselines from ubuntu-latest ([52d8a75](https://github.com/yannicschuller/flowplan/commit/52d8a75641af0d120c00011ebdff2b1c1e8d4961))
- Visual setup: wait for the server's database lock ([192e546](https://github.com/yannicschuller/flowplan/commit/192e546a6aa961778ac7224aa457d5897cdbe633))
- Help docs: blocks page and the docs for #235–#250 ([a049dc8](https://github.com/yannicschuller/flowplan/commit/a049dc826d306000e54935316000d4e0fe140f87))
- Text menu spec: back into the text after Escape (block selection since #237) ([92bf025](https://github.com/yannicschuller/flowplan/commit/92bf02576b365d3bab121801faf2ae1d8183408a))
- Tables: row and column handles, menus, drag, + bars, cell colours; image corner toolbar (#240) ([a48388e](https://github.com/yannicschuller/flowplan/commit/a48388e2b06fa3453c637ce019c0f283594d326c))
- Tab nests blocks into toggles, like Notion (#246) ([90d682d](https://github.com/yannicschuller/flowplan/commit/90d682d6154739a589d5817fc78b4bcaf440c1e8))
- Setting to hide the fixed formatting toolbar; full text menu (#235) ([055d5e0](https://github.com/yannicschuller/flowplan/commit/055d5e08d9acd0767bdbd9ac5170104379d85748))
- Toggle heading test: imported toggles carry a block id first (#230) ([be87a15](https://github.com/yannicschuller/flowplan/commit/be87a15ed472ea58c9f62f4d6401eed608258bbf))
- Drag & drop: nesting level by horizontal position, ⌥ copies (#239) ([cceba36](https://github.com/yannicschuller/flowplan/commit/cceba3632161bbd7501253f09bc77965f41f867c))
- Translate the journal workflow step's error messages (#250) ([28c0c82](https://github.com/yannicschuller/flowplan/commit/28c0c82d030d2c9664a309ea17c56de609001740))
- Block selection with the mouse and the keyboard, like Notion (#237) ([ab8ca5e](https://github.com/yannicschuller/flowplan/commit/ab8ca5e0273e1a92ebde16d0de614bcc4b751bcd))
- Block menu: search, flyouts, complete "Turn into", block colours (#238, #244) ([82f3549](https://github.com/yannicschuller/flowplan/commit/82f3549b2967ce98fab8858abe83cd0ff00d1abc))
- Block handle: "+", gap to the text, full colour, marked block, nested handles (#236) ([07e824c](https://github.com/yannicschuller/flowplan/commit/07e824c1542da3d14cb99935e9f2d96752a1468e))
- Journal settings: fix the German hint of "Übernommene Aufgaben" (#247) ([3ac3424](https://github.com/yannicschuller/flowplan/commit/3ac3424aef4c906876c47c9ad46896781d00e847))
- Journal: a tick saved together with the last letters still counts (#249) ([eced834](https://github.com/yannicschuller/flowplan/commit/eced834795e23b6437a6e8c0919595addc30a1dd))
- Done words: leave out "Utilisé" ([1b173de](https://github.com/yannicschuller/flowplan/commit/1b173ded88b38f705a57ead07f763362596e2e7c))
- Due date setting per database; due and done guesses in every UI language (#248) ([6846c6c](https://github.com/yannicschuller/flowplan/commit/6846c6c394f9bbac845121ec64a2ff79152a65b3))
- Workflows: new step "Append to journal day" (#250) ([18f3778](https://github.com/yannicschuller/flowplan/commit/18f37789892f40ebf86e670739c17139b4cb1057))
- Journal: choose where carried-over tasks go in a new day (#247) ([41ee9f7](https://github.com/yannicschuller/flowplan/commit/41ee9f7daaa5a7da1ea613f64f6fe703dc45a198))
- Journal: a done task keeps its place under "Completed this day" when reworded (#249) ([3356718](https://github.com/yannicschuller/flowplan/commit/3356718c01d9ab799c4c12b29df8c2f2e7d87f90))
- Option colours: undo beside "Assign colours automatically" (#242) ([7b2a4a6](https://github.com/yannicschuller/flowplan/commit/7b2a4a6de0cde836d3c022b6637880d13ebb7f48))
- Record pages keep out from under the open table of contents (#245) ([7825e8a](https://github.com/yannicschuller/flowplan/commit/7825e8a1d11b03a4435930f57900f4e3cd1777ed))
- Keep the pastel ring around profile pictures ([40bad63](https://github.com/yannicschuller/flowplan/commit/40bad632abd5fb4e0dbb3e9d5b3d5a06f3831bb7))
- Toggle: Backspace at the start of the title turns it into text (#244) ([a4f3390](https://github.com/yannicschuller/flowplan/commit/a4f3390439e46fd03079b5459d3e83dea0f8190c))
- Per-option colours for select and multi-select properties (#242) ([2de24ec](https://github.com/yannicschuller/flowplan/commit/2de24ec359bcbd6eaa9e3f06a9e6b3ce1b0611ec))
- Render the stored sidebar width in the first paint ([da17888](https://github.com/yannicschuller/flowplan/commit/da178882b9db32d5e3a334f5a3a2250bd46cc909))
- Show profile pictures correctly from the first paint ([0ed6d46](https://github.com/yannicschuller/flowplan/commit/0ed6d4678224f393a5741d4c9b21cf5a4b1eff23))
- Dark-mode highlights and Mermaid, inline code accent, bold code, caption button, toggle ids (#241, #230) ([1d9912d](https://github.com/yannicschuller/flowplan/commit/1d9912db812af3fedf4c51d7d90044affb5a8743))
- Quick search: personal frecency ranking, path and date per hit, recently visited by day (#243) ([45f3147](https://github.com/yannicschuller/flowplan/commit/45f31471c400e09824ed885d5eb887d2c3e2af97))
- Dialogs no longer scroll sideways ([a73b534](https://github.com/yannicschuller/flowplan/commit/a73b53416c6eec15ada0a575b8f6b1c498cebc2d))
- Record pages: no own sub-pages as related, one sidebar highlight (#231) ([f47bbb6](https://github.com/yannicschuller/flowplan/commit/f47bbb6ef40b072eee426dafbdd6dd773ec90141))
- Help docs: sub-pages under records (#231) ([c7f3ed3](https://github.com/yannicschuller/flowplan/commit/c7f3ed35da8b95fe88b097f8bfd1734aa8191019))
- Sub-pages under records (#231, wave 3) ([ec5b3a5](https://github.com/yannicschuller/flowplan/commit/ec5b3a5bd4d491e160265cb8632debea3b26aa7d))
- Help docs: share a single record (#231) ([70be232](https://github.com/yannicschuller/flowplan/commit/70be232a9a292e26d6499128b5a58e196f59d935))
- Share and publish a single record (#231, wave 2) ([060d723](https://github.com/yannicschuller/flowplan/commit/060d7232961dc38e05e4aa48be6e913dc21fe525))
- Issue form: docs site problems go to the Documentation form ([34ac5b3](https://github.com/yannicschuller/flowplan/commit/34ac5b32aa2ae5a7464c97fa319b33f1bc67ad97))
- Release notes 0.9.5: keep the line within 300 characters ([137ed52](https://github.com/yannicschuller/flowplan/commit/137ed52536d33790b399e76629634fc2312a396f))
- Release notes 0.9.5: records open as real pages with "Full page" (#231) ([9c0d901](https://github.com/yannicschuller/flowplan/commit/9c0d90100019da41e73dcd35eff9aea5feff0ff5))
- Help docs: docs wave 4 (split pages, env vars) ([3d56518](https://github.com/yannicschuller/flowplan/commit/3d565188a681e9b3409bf262549c4dbd439bfed8))
- Help docs: records as pages, path (#231) ([2e8cc79](https://github.com/yannicschuller/flowplan/commit/2e8cc79f4bed3adbff64c846e343bc9031760d9d))
- Records as pages of their own and the full path in the top bar (#231, wave 1) ([3501226](https://github.com/yannicschuller/flowplan/commit/350122665cdf13caab39d59ec3a002619b82d3b5))
- Visual baselines from ubuntu-latest ([b7a393b](https://github.com/yannicschuller/flowplan/commit/b7a393bef3ac6d595dfd824691cac3ecff7af925))
- Help docs: list levels, Notion HTML import (#234) ([d3eaaa6](https://github.com/yannicschuller/flowplan/commit/d3eaaa65be243286d8360e0acbeac023d721cfa6))
- Nested lists 1. → a. → i. and • → ◦ → ▪, readable list rhythm, Notion HTML import (#234) ([b9ead62](https://github.com/yannicschuller/flowplan/commit/b9ead62708bb6feb409430dbae6d6c6fd26a30f2))
- Menus in record dialogs, nested lists in tasks, fewer meeting citations (#232, #233, #199) ([4fdd622](https://github.com/yannicschuller/flowplan/commit/4fdd622ee4ad4e8e79b2660d03348f4a571a9922))
- Help docs: toggles (#230) ([813c087](https://github.com/yannicschuller/flowplan/commit/813c08796cda694c00bcde50bda53cd795ca7d30))
- Toggles without a dialog, "> " makes a toggle, closed toggles remembered (#230) ([3a1a074](https://github.com/yannicschuller/flowplan/commit/3a1a074f88a44f6768ff91e53e65c524cf51460e))
- Help docs: read the docs' new syntax (counts, reference tables, steps, tabs, keys, callouts) ([688b950](https://github.com/yannicschuller/flowplan/commit/688b950e88725fc1ab56d45fd6c2543ab2d247aa))
- Marketplace check: steps completed on import are hints, not errors ([b363fbe](https://github.com/yannicschuller/flowplan/commit/b363fbed5f7080b8f7f763f80b3c40e93c88c56c))
- Help docs: marketplace check ([42812e9](https://github.com/yannicschuller/flowplan/commit/42812e93b38b5f64bbc9b95af555ed0fcb8af295))
- Help docs: refresh after the 2FA wording ([b98ec8f](https://github.com/yannicschuller/flowplan/commit/b98ec8fd923298553e4c49dd722cd69ba0d76807))
- Help docs from the split docs pages ([55ce116](https://github.com/yannicschuller/flowplan/commit/55ce1164534a76a2aa1485cbc801e4f3a13ac0cb))
- Point docs links at the split docs pages; skip front matter in help docs ([b8bb2be](https://github.com/yannicschuller/flowplan/commit/b8bb2bef908dffc3e93a5760b21490fb6859eac8))
- Marketplace: import check of a package, for API tokens with the new "Marketplace check" permission ([6721603](https://github.com/yannicschuller/flowplan/commit/672160355adab33dd44a5bd1cd06462d22527a38))
- Meeting block: wire the pipeline – keep or replace corrections, record everyone in Chrome/Edge, one track, live levels ([c9b840f](https://github.com/yannicschuller/flowplan/commit/c9b840fc780dfd4041f9277991731ea7cb4b69f6))
- Another page opens at its top, not as far down as the page before (#224) ([463bc18](https://github.com/yannicschuller/flowplan/commit/463bc184f02ccbbd6f4a24681b6242aea917a5e5))
- Marketplace: 50 more official templates, every category at 17-18 ([9de396a](https://github.com/yannicschuller/flowplan/commit/9de396a69f8f3159bddfafabc01cc20f3441dc6f))
- Meeting block: anchored menus, calm state after recording, pickers, notes and transcript lock ([efef163](https://github.com/yannicschuller/flowplan/commit/efef163442725523d775e7b39451d9758129dfd0))
- Marketplace publishing: file fallback where no opener can exist ([952381e](https://github.com/yannicschuller/flowplan/commit/952381ed0cb89df8a51de70a47a1d6807a455a9e))
- Meetings: live transcription, retranscribe, hallucination filter, structured summary (#199, #225) ([c6acf2b](https://github.com/yannicschuller/flowplan/commit/c6acf2b6c34ee625e1f283f073f73337af3a1ddb))
- Transcription: long recordings no longer fail with "not reachable" (#225) ([fb928f4](https://github.com/yannicschuller/flowplan/commit/fb928f4f6be52ccae4a8bc2efe63ed08ebd4d6dd))
- Command palette: emoji icons keep their slot, titles line up (#227) ([ba206a4](https://github.com/yannicschuller/flowplan/commit/ba206a49dcf7cddb99640a98fd072a148ba0bd28))
- Block handles: the dots sit on the middle of the text line (#226) ([12f2009](https://github.com/yannicschuller/flowplan/commit/12f20092558c54862b246d85a649ae67539e5962))

</details>

## v0.9.4 – 2026-11-12

### Security

- Task notices only reach assignees who may read the task.
- Lists of where tags and properties are used only show titles you may read.
- Workspace tags from archives only by owners; tagging several journal days at once needs the PIN.
- A deleted account leaves no calendar tokens, keys, grants or settings behind.

### New

- Flowplan Marketplace: publish templates, workflows, whiteboards, appearances and link rules, and take them over with one click – the instance never connects to the marketplace itself.
- Print and PDF: options before printing (cover, tags, properties, page numbers, fonts, links) and print presets for you or the whole workspace ([#215](https://github.com/yannicschuller/flowplan/issues/215)).
- New “Page break” block for print, PDF and Word ([#216](https://github.com/yannicschuller/flowplan/issues/216)).
- Export to the clipboard, and for Jira (wiki markup) and Confluence (storage format) ([#220](https://github.com/yannicschuller/flowplan/issues/220), [#221](https://github.com/yannicschuller/flowplan/issues/221)).
- What’s new: after an update Flowplan shows once what changed – can be turned off under Appearance & language ([#223](https://github.com/yannicschuller/flowplan/issues/223)).
- Meeting notes with /meet: recording including system sound, a summary with citations, tasks, API and MCP ([#199](https://github.com/yannicschuller/flowplan/issues/199)).
- My tasks: your own tasks without a document, filters, a badge for new tasks, completed tasks in the journal and a “Create task” workflow step ([#208](https://github.com/yannicschuller/flowplan/issues/208)).
- Tasks have five states: open, in progress, done, cancelled, deferred – pick one with a right click or long press ([#201](https://github.com/yannicschuller/flowplan/issues/201)).
- Automatic links: workspace rules turn ticket IDs into links while you type and paste ([#202](https://github.com/yannicschuller/flowplan/issues/202)).
- Workspace appearance: accent colour, background tint and typefaces, uploaded ones too ([#196](https://github.com/yannicschuller/flowplan/issues/196)).
- The page icon can sit small next to the title ([#214](https://github.com/yannicschuller/flowplan/issues/214)).
- Menu on text selection: a new setting, by default only on a computer; copy a calculation’s result with one click ([#200](https://github.com/yannicschuller/flowplan/issues/200)).
- Publications can publish new sub-pages automatically.
- The keyboard shortcuts overview has a search field ([#204](https://github.com/yannicschuller/flowplan/issues/204)).
- Apps: assigned database records in the overview, the calendar widget, Spotlight and Siri.

### Improved

- Sign-in shows the fastest way first, split in two on wide screens.
- Phones: one “More” sheet with the account, the whole page title in the top bar, follow, favourite and share in the ⋯ menu ([#197](https://github.com/yannicschuller/flowplan/issues/197)).
- Favourite records show their own icon in the sidebar ([#198](https://github.com/yannicschuller/flowplan/issues/198)).
- Inbox notices in the reader’s language ([#206](https://github.com/yannicschuller/flowplan/issues/206)).
- Backups keep the workspace’s link rules and appearance.
- CSV import adds missing select options and reads common number and date formats.
- Flowplan’s own Markdown ZIP imports again with its page tree and databases; Git sync and ZIP import handle files above 10 MB.
- Search finds words with formatting inside and short queries in any script; people, records and sprints sort by name.
- PDF viewer: smooth two-finger zoom.
- The home page and dashboards fill the gaps below short widgets automatically ([#218](https://github.com/yannicschuller/flowplan/issues/218)).
- The arrow after links to the web can be turned off ([#217](https://github.com/yannicschuller/flowplan/issues/217)).
- The sign-in page loads considerably less JavaScript.

### Bug fixes

- “@” and “/” open their menus with Android keyboards too ([#207](https://github.com/yannicschuller/flowplan/issues/207)).
- The text menu no longer covers the formatting toolbar ([#210](https://github.com/yannicschuller/flowplan/issues/210)).
- Workflows: a failed check when activating can be run again ([#209](https://github.com/yannicschuller/flowplan/issues/209)).
- A new page from a template keeps the title you typed ([#213](https://github.com/yannicschuller/flowplan/issues/213)).
- Dialogs keep all four rounded corners while they scroll ([#205](https://github.com/yannicschuller/flowplan/issues/205)).
- AI: no temperature for models that only accept the default ([#222](https://github.com/yannicschuller/flowplan/issues/222)).
- Offline edits survive a briefly unreachable server.
- Restored records keep their history; restoring a page no longer brings back sub-pages trashed before it.
- Forms accept answers again when a required property has an access rule.
- A very long search query no longer runs the server out of memory.
- Times in date fields show as “08:30”; shape fill colours can be picked again.
- Phones: calendar entries show their time and title, long page titles wrap, the journal day bar stays on screen.
- Dropdown lists in dialogs no longer cause a scrollbar ([#219](https://github.com/yannicschuller/flowplan/issues/219)).
- In Safari and the apps, no text shows through above dialog headings any more.

<details>
<summary>All commits</summary>

- Release notes 0.9.4: marketplace, print options, page break, clipboard and Jira/Confluence export, gap-free home ([28cdf6b](https://github.com/yannicschuller/flowplan/commit/28cdf6b742f9ec40fb3783b4f35a4f3ba8b55ecf))
- Dialogs: no content showing through above the sticky heading in WebKit ([0b92789](https://github.com/yannicschuller/flowplan/commit/0b92789a9231bf36d3877fb60499e00282a1cc41))
- Visual baselines from ubuntu-latest ([168869d](https://github.com/yannicschuller/flowplan/commit/168869d93df9c833458c3c62661a6860766c90fd))
- Sign-in page: server message table, backup restore and marketplace receiver load on demand ([eb16aab](https://github.com/yannicschuller/flowplan/commit/eb16aab1fba0811e17187c59120c6a68c90ef7fe))
- Marketplace packages: workflow-meta.json for the marketplace's workflow viewer ([927922a](https://github.com/yannicschuller/flowplan/commit/927922a704252b46c00b88106d70fd520e2fed10))
- Help docs: What's new after updates (#223) ([f2d7517](https://github.com/yannicschuller/flowplan/commit/f2d7517c042e4a63149ed146370265098c223c6a))
- Help docs: print options, page break, clipboard and Jira/Confluence export, marketplace instance ([452570e](https://github.com/yannicschuller/flowplan/commit/452570edccca73ec9f696c498a3240c952e50a1d))
- "Neu in Flowplan": release notes once after a server update (#223) ([97827e7](https://github.com/yannicschuller/flowplan/commit/97827e7ce74fd2a3bceb3a028459fe9427743d0c))
- Release notes: curated notes per version lead the release and CHANGELOG (#223) ([0171b86](https://github.com/yannicschuller/flowplan/commit/0171b8627a310801cfb47236a9814a36ca90d1d8))
- Marketplace links tell the marketplace which instance they come from ([396e057](https://github.com/yannicschuller/flowplan/commit/396e057cf096bb31e995c2f6eab9b7429e9d5b96))
- Export dialog: copy text formats to the clipboard, Jira and Confluence formats (#220, #221) ([e6e16ff](https://github.com/yannicschuller/flowplan/commit/e6e16ff35efacd984b948a35e7df7ed8b5ae5fd2))
- Dialogs no longer scroll or show a scrollbar while a select list is open (#219) ([8376276](https://github.com/yannicschuller/flowplan/commit/8376276fffde753d1eec2edd92760c5979bbd3ed))
- Help docs: external link icon, gap-free start page (#217, #218) ([3cc5597](https://github.com/yannicschuller/flowplan/commit/3cc5597c97c3192d0a2d7276dffffc48c1d0da35))
- Print options: browser spec, editing buttons stay off paper (#215, #216) ([9075924](https://github.com/yannicschuller/flowplan/commit/90759240d9d186bb737671e0402cee65e35c6807))
- Setting to hide the arrow after external links (#217) ([e872f82](https://github.com/yannicschuller/flowplan/commit/e872f8271ded29b7d150279bc129d3edf6248ad2))
- Start page and dashboards fill gaps below short widgets (#218) ([257bce7](https://github.com/yannicschuller/flowplan/commit/257bce7d8c2a903edc56011510f02a2599f0ff8e))
- Export pages and records as Jira wiki markup and Confluence storage format (#221) ([0a372b1](https://github.com/yannicschuller/flowplan/commit/0a372b16b6641b1a2b37f6a841eed9aca368e6ae))
- Help docs: Marketplace ([dc3dd98](https://github.com/yannicschuller/flowplan/commit/dc3dd98aaccaba4517fa1a34ae4c2591cd50a25a))
- Official marketplace packages: kebab-case file names (the marketplace's slug) ([37c2638](https://github.com/yannicschuller/flowplan/commit/37c2638700b1947f44ac4e6a2e67565d8dda5093))
- Marketplace: publish templates, workflows, whiteboards, looks and link rules; take them over from the marketplace ([441fc52](https://github.com/yannicschuller/flowplan/commit/441fc525ccadc7a40639396119ab893847dbc0ca))
- AI: no temperature for models that accept only the default (#222) ([693ca62](https://github.com/yannicschuller/flowplan/commit/693ca62599a3f3aa69aefe2ed6da287be112d8a7))
- Page break block (#216) ([5aadc46](https://github.com/yannicschuller/flowplan/commit/5aadc463d954ee035a94e448923a571e7d199488))
- Print / PDF options with print presets (#215) ([e707a07](https://github.com/yannicschuller/flowplan/commit/e707a07c04ee5882f0d406f8adedf1c6d91bcea1))
- Fix circular import of TASK_TEXT_MAX between doc-tasks and personal-tasks ([b67a6b3](https://github.com/yannicschuller/flowplan/commit/b67a6b3af01b88c14c1974adea61c055b8e5f39d))
- Help docs: page icon next to the title (#214) ([b07a4b6](https://github.com/yannicschuller/flowplan/commit/b07a4b6b06518e028e4ec9f0281845225254661d))
- Page icon next to the title: new appearance setting (#214) ([abc6a06](https://github.com/yannicschuller/flowplan/commit/abc6a06c7d431cbd8326143f2578aa5c476d2147))
- Help docs: own tasks, Create task node (#208) ([6344253](https://github.com/yannicschuller/flowplan/commit/63442531a8e05a54a3ff0df6ec3337e3250b5922))
- My tasks: own tasks without a document, filter, new-task badge, completed tasks in the journal, "Create task" workflow node (#208) ([b26f57e](https://github.com/yannicschuller/flowplan/commit/b26f57e78e2fadcdcf6fa52d8505cf5b0dae2866))
- Ask AI: equal full-text ranks no longer decided by random page ids ([d198a80](https://github.com/yannicschuller/flowplan/commit/d198a80324bb21f57c77084f4f6ee371bdf9667e))
- Help docs: template titles (#213) ([ec4ef55](https://github.com/yannicschuller/flowplan/commit/ec4ef55762520e7aba0dd18ba5b49b3781fc89e3))
- New page from a template: the name typed stays, the template's only as a start ([ab236f4](https://github.com/yannicschuller/flowplan/commit/ab236f421ed3acf375e84e26db2cbc1c42e0c905))
- Help docs: toolbar and text menu (#210) ([4ecfe20](https://github.com/yannicschuller/flowplan/commit/4ecfe2038ca9be3ff5dcd1d7427ee99a04331b6e))
- Text menu no longer covers the formatting toolbar (#210) ([fed3442](https://github.com/yannicschuller/flowplan/commit/fed3442526d3da6cbe206a320cfa73573e8fa630))
- Editor: "@" and "/" open their menus with Android keyboards (#207) ([0b0fc25](https://github.com/yannicschuller/flowplan/commit/0b0fc25e131406cc43f685c2575c88eea0175af4))
- Workflows: a failed check in "Activate the workflow" can be run again (#209) ([27e639a](https://github.com/yannicschuller/flowplan/commit/27e639a8806a7344a191c27eda1bd151d8f64531))
- Pages from a template: the given title wins, the template's name only as fallback ([40286e8](https://github.com/yannicschuller/flowplan/commit/40286e8d5be39fa8f37ccc04cf8f77378f026fd7))
- French: typographic apostrophe in the new-device notice; browser specs on demand only ([264c82d](https://github.com/yannicschuller/flowplan/commit/264c82d5b2784ef46535c9f1a734e1f7f5d17bab))
- CI: the browser specs in a workflow of their own ([252f444](https://github.com/yannicschuller/flowplan/commit/252f444cfceacaad2eeeeb2f357101113c5f8da5))
- Dialogs keep all four corners rounded while they scroll (#205) ([7b6bec9](https://github.com/yannicschuller/flowplan/commit/7b6bec9c5a31ce20d06bebe67e75e5b4a23e01ce))
- Help docs: settings in the archive ([1abea15](https://github.com/yannicschuller/flowplan/commit/1abea15ab8db6e565d184dc8452820fd1765be95))
- Backups keep the workspace's link rules and look, checked like the settings ([b1b3c00](https://github.com/yannicschuller/flowplan/commit/b1b3c00d01907d2d349a57aaf57a66f363e6f525))
- Inbox: the journal PIN reset notice in the reader's language ([cd72f32](https://github.com/yannicschuller/flowplan/commit/cd72f32946839fc39a2955fe08c7c920d5ae8b71))
- Inbox: the new-device sign-in notice in the reader's language (#206) ([2251aff](https://github.com/yannicschuller/flowplan/commit/2251aff3f8a331053148d3121b15857a3bb65ad9))
- Search: a long query no longer runs the server out of memory ([f227bfd](https://github.com/yannicschuller/flowplan/commit/f227bfdaee3867d46c08c52f34fca2ec52d6f71f))
- Tests: session-ended spec recognises the new sign-in page ([1ffe1d5](https://github.com/yannicschuller/flowplan/commit/1ffe1d5e3c4d3b1acf44573e7385786e05d8b6ee))
- Help docs: shortcuts search (#204) ([98a0995](https://github.com/yannicschuller/flowplan/commit/98a099528dca3b4cb84678a7aaab47d2402306a8))
- Keyboard shortcuts: search field, and all four corners rounded (#204, #205) ([1d24a08](https://github.com/yannicschuller/flowplan/commit/1d24a08a802717c3a9ecbef4f0929805058e6b9a))
- Tests: read-mode spec finds reading mode in the phone's page menu ([84a93b4](https://github.com/yannicschuller/flowplan/commit/84a93b4f0e46d548a86567c760fa9e2dd0047568))
- Visual baselines from ubuntu-latest ([f29e733](https://github.com/yannicschuller/flowplan/commit/f29e733c03ddc14a04a974dc0002430c5be780e7))
- Help docs: automatic links (#202) ([87dc1d5](https://github.com/yannicschuller/flowplan/commit/87dc1d5ab2886793316d48a74c9f8e71ddd0be40))
- Automatic links: safe with collaboration, Markdown marks and pasted links at the end (#202) ([a393624](https://github.com/yannicschuller/flowplan/commit/a39362438094fdbf53a85b2e99c506b37e35be18))
- Sign-in: load the passkey library only when a passkey is used ([e48f9df](https://github.com/yannicschuller/flowplan/commit/e48f9dfc57b436f0e04bc656c5caef9919b06685))
- Help docs: task statuses (#201) ([8b309bb](https://github.com/yannicschuller/flowplan/commit/8b309bbf9c6b99c0dfdf9bea197f726a7e081ad2))
- Task boxes show their state; right click or long press picks one (#201) ([17a4dcc](https://github.com/yannicschuller/flowplan/commit/17a4dcc9a542ad839596ba93899c5e204ec6f119))
- Automatic links: workspace rules turn ticket IDs into links while typing and pasting (#202) ([67b1062](https://github.com/yannicschuller/flowplan/commit/67b10625f6e4ea2a59bdaf85ba6b88ed93b38cb6))
- Tests: iOS print spec runs in Chromium with the iPhone's profile ([cafb502](https://github.com/yannicschuller/flowplan/commit/cafb502538379985d7d613e6f3c7c47ae2cf680e))
- Tasks get five states: open, in progress, done, cancelled, deferred (#201) ([57ed620](https://github.com/yannicschuller/flowplan/commit/57ed6206cc47b452c4eccdff4ef80b3b89547164))
- Phones: a line break lost in the touch-target rules ([da9486f](https://github.com/yannicschuller/flowplan/commit/da9486f8efd3ae5d9cea566473fc632251094eb5))
- CI: the browser specs on eight runners against the dev server ([c1ef9a2](https://github.com/yannicschuller/flowplan/commit/c1ef9a2d128367a7bd5f573756d7d430aa10142e))
- CI: install Chromium from Playwright's CDN; Ubuntu packages best-effort ([a1350b6](https://github.com/yannicschuller/flowplan/commit/a1350b6e3016b0d8c53efac0035f690157bda83d))
- Help docs: publish new sub-pages automatically ([011208f](https://github.com/yannicschuller/flowplan/commit/011208fe0aa5de4d4df8da0ffc8963631a180f86))
- Publications: option to publish new sub-pages automatically ([927e32e](https://github.com/yannicschuller/flowplan/commit/927e32eadf0ddc58937dbef18a2efa7a77387542))
- Tests: page tree autoscroll spec drags in a space of its own ([971c1da](https://github.com/yannicschuller/flowplan/commit/971c1da720d35dc68aac9691e1426f4d4f095df6))
- Tests: optimistic-cells spec unfolds a record's properties on the phone ([24bc613](https://github.com/yannicschuller/flowplan/commit/24bc613068473ac9eef8da4e8ed2427caf21f995))
- Tests: my-tasks spec waits for the page to catch up with the server ([549d3ef](https://github.com/yannicschuller/flowplan/commit/549d3ef5ad82a662337fdbf0d6833d28fad326c2))
- Help docs: menu on text selection, copy a calculation result ([f7635c0](https://github.com/yannicschuller/flowplan/commit/f7635c03343108fad8e65ca06284a90a68ee82d2))
- Text menu: copy a calculation's result with a button at the end of its row ([c8b4a2a](https://github.com/yannicschuller/flowplan/commit/c8b4a2af993a641463cd2f46c13822cb9c189653))
- Text menu on selection: new setting, by default only on a computer (#200) ([dc4e2fd](https://github.com/yannicschuller/flowplan/commit/dc4e2fd26f390a11fa549227d5f50f3102330b7a))
- Highlights: muted colours in the dark theme, room around the letters ([343580e](https://github.com/yannicschuller/flowplan/commit/343580efe0934556708f811826e6b5ea26a382dd))
- Help docs: meeting notes (#199) ([b8d9fb3](https://github.com/yannicschuller/flowplan/commit/b8d9fb39cc9369cb8c4454b9c06e6474d9baeda9))
- Meeting blocks remind when their calendar event starts; empty status for blocks not recorded yet ([92284a4](https://github.com/yannicschuller/flowplan/commit/92284a46dd51af60b2fd9f029ea835b0ffa3dfc3))
- CI: install Chromium through the runners' Ubuntu mirror, with retries ([3593016](https://github.com/yannicschuller/flowplan/commit/3593016155026577eb23b9315f4c7901845fc283))
- Meeting block: the recording survives the editor being rebuilt, passages highlighted after a chip click, consent panel layout; guest and private-space tests ([191f388](https://github.com/yannicschuller/flowplan/commit/191f388543a674f7165de12815a21fcf0c0559f8))
- Slash menu follows the "/" when the page scrolls under it ([3684d0e](https://github.com/yannicschuller/flowplan/commit/3684d0e8b0b7c009d41b3419424b761bd737fe21))
- Slash menu: re-placed when iOS reports the keyboard late ([6c79630](https://github.com/yannicschuller/flowplan/commit/6c79630682befedcae7921bff603949d0f5b2b61))
- Meeting notes: OpenAPI (Meetings, token permission) and regenerated SDKs, error messages and French/Chinese texts ([084652b](https://github.com/yannicschuller/flowplan/commit/084652b495a57fc5699b58ee6860f743a2c5a34c))
- Tests: image copy spec loads the page with a full navigation ([4bc8b61](https://github.com/yannicschuller/flowplan/commit/4bc8b610de9707e6bedf43324078729612f1e19b))
- Meeting block in the editor: /meet (/besprechung), recording with system sound, tabs, citation chips, ask; workspace meeting settings ([2985c0e](https://github.com/yannicschuller/flowplan/commit/2985c0e3c7ac2f1db907e9e8e0adcd4d58eac0be))
- Tests: idempotency spec opens comments with the page's own button ([ca91e1f](https://github.com/yannicschuller/flowplan/commit/ca91e1fd97dcb22ce911de9c6f0d4dd21b655240))
- Phones: folded record properties and saved collections get 44 px touch targets ([3f83ac7](https://github.com/yannicschuller/flowplan/commit/3f83ac7f19ea0d6b97b581b6764b72170b97198e))
- Meeting notes: tests for citations, echoes, tasks, flow, retention, consent, rights, tokens, API and MCP ([95d986c](https://github.com/yannicschuller/flowplan/commit/95d986c6b5150e17e7c49d31525aa544cf2226a3))
- Meeting notes: schema 103, meeting block nodes, server processing, API and MCP; API tokens get an opt-in AI and transcription permission ([57a2258](https://github.com/yannicschuller/flowplan/commit/57a2258a6d66e9b6c431b690e6417066f36d2998))
- Tests: quote the end column in the account deletion test for PostgreSQL ([6811a9f](https://github.com/yannicschuller/flowplan/commit/6811a9f1aa94f63a54ae44c475c0c1a0b15b4990))
- Tests: export spec exports a space of its own ([669e932](https://github.com/yannicschuller/flowplan/commit/669e932cbc5a26fcbd748ebf9eb9b8143b10ca86))
- Favourite records show their own icon in the sidebar (#198) ([3f397ea](https://github.com/yannicschuller/flowplan/commit/3f397eabda7df23ef75c53fe2f613396b57080f5))
- Help docs: sign-in, phone sidebar and top bar, CSV import, restore, import, account deletion, widgets, appearance ([b93661e](https://github.com/yannicschuller/flowplan/commit/b93661e107bb4461d54b097b3184e3af13031aa6))
- Tests: desktop sign-in and on-device AI specs independent of the run ([2781fa1](https://github.com/yannicschuller/flowplan/commit/2781fa14bd835c0f81d94af4b960c588403124dd))
- Workspace appearance settings: stable font list fetch, neutral preview code ([fdd6f18](https://github.com/yannicschuller/flowplan/commit/fdd6f18d9c5c31f38970f750a0b4ef90f1046f25))
- Tests: demo spec starts the demo at /demo ([41d2724](https://github.com/yannicschuller/flowplan/commit/41d272455b56450474799568d4f2949195702d3c))
- Sign-in shows the fastest way first ([7c02995](https://github.com/yannicschuller/flowplan/commit/7c02995bfae53bf5717ed8d811ba775f5f9cfce9))
- Phones show the whole page title in the top bar ([1ccf7d4](https://github.com/yannicschuller/flowplan/commit/1ccf7d46d78f98adae958737065be774645d6b9c))
- Tests: board spec unfolds a record's properties on the phone ([8300a32](https://github.com/yannicschuller/flowplan/commit/8300a325b4e1bf2f5601b52b58dbd12b90b300e6))
- Workspace appearance: accent colour, background tint and typefaces (#196) ([c8b10cf](https://github.com/yannicschuller/flowplan/commit/c8b10cf7f6f143fb2d4d3134b7c7278bbb16894c))
- Tests: notebook and PDF ink browser specs run again ([807aff0](https://github.com/yannicschuller/flowplan/commit/807aff05830fc19273e0d37700a41e441b5159a1))
- PDF viewer: smooth two-finger pinch zoom anchored at the fingers, as in notebooks ([cafebff](https://github.com/yannicschuller/flowplan/commit/cafebff963f497915b384ca5f0f269c8f2b5b742))
- Shape fill colours can be picked again ([692c734](https://github.com/yannicschuller/flowplan/commit/692c734e2889d2ae11dae9589160c2bbda8f08ae))
- Notebook recordings load again where the recordings route starts the server ([a950d13](https://github.com/yannicschuller/flowplan/commit/a950d13f91c93cb5ec579b0203d9a29a114b774c))
- Whiteboard on phones: long tool names stay inside their tiles ([ba13eca](https://github.com/yannicschuller/flowplan/commit/ba13eca21ec95ef6d18183732a5a66879575098e))
- Phones: calendar month entries show their time and title ([e04f2ac](https://github.com/yannicschuller/flowplan/commit/e04f2ac47939a577fb75dccedf57c08ee0c4ce7c))
- Date fields show times as "08:30", not "08:30:00.000" ([317a035](https://github.com/yannicschuller/flowplan/commit/317a035dbfc9a05c864dc06aedcbaef9ee67fa55))
- Shape panel: line styles and measuring tools fit in every language ([b75a83d](https://github.com/yannicschuller/flowplan/commit/b75a83d93bda268f52f886bba4beaa62359a1c14))
- Phones: the journal day bar stays inside the screen ([6d1c877](https://github.com/yannicschuller/flowplan/commit/6d1c87717f724e2d3087abfe3ac6e5154725dc79))
- Phones: long page titles wrap instead of being cut off ([2333df9](https://github.com/yannicschuller/flowplan/commit/2333df92243347143b0e180b36fa540fa12e5a7d))
- A deleted account keeps no calendar tokens, keys, grants or settings ([4436de4](https://github.com/yannicschuller/flowplan/commit/4436de426ea6c2f1a9332aeb3c72331ccc06a03a))
- CSV import adds missing select options instead of storing unknown values ([470e13b](https://github.com/yannicschuller/flowplan/commit/470e13b662bbf5ba291247b60ced5c3c7498309f))
- Mobile: account menu merged into "Mehr" in the sidebar's profile row (#197) ([8cf6008](https://github.com/yannicschuller/flowplan/commit/8cf60088043a01be066aae4d8861e4168f6adab0))
- Large-attachment Git test cleans up after itself ([27e884a](https://github.com/yannicschuller/flowplan/commit/27e884a3292e4b04e12ce1a86a70fa6dc8a7fb61))
- Offline edits survive a briefly unreachable server and conflicts found while resolving one ([14c4acf](https://github.com/yannicschuller/flowplan/commit/14c4acf18bb613aabbfe4454efdd6e5166c8db77))
- Flowplan's own Markdown ZIP imports with its page tree, titles and databases ([df2ab26](https://github.com/yannicschuller/flowplan/commit/df2ab26aa05d6893d773217e78c4223723c4b653))
- Tag and property usage lists only titles the owner may read ([75461c4](https://github.com/yannicschuller/flowplan/commit/75461c44674d15e09e206c72c0096e0aa0e6fbb9))
- Test the "is not empty" filter on formula errors with its real operator ([984013e](https://github.com/yannicschuller/flowplan/commit/984013ea5b12ca49c3e5c814afc65eb57617c4b3))
- CSV import keeps empty numbers empty and reads common number and date writings ([706be02](https://github.com/yannicschuller/flowplan/commit/706be0269c99eafebd8bb03198e924220189f265))
- Workspace tags from archives only by owners; batch tagging needs the PIN ([727c9df](https://github.com/yannicschuller/flowplan/commit/727c9dfebdedeb5a0793acc8d9391c3d38a9ca32))
- Copied, restored and templated databases get a ticket prefix of their own ([8d17b9f](https://github.com/yannicschuller/flowplan/commit/8d17b9fc367d8efb4c0b1559fd0a51d0edf7936e))
- Sort and search people, related records and sprints by name ([ccfda3b](https://github.com/yannicschuller/flowplan/commit/ccfda3b2f9a18e83a135a0b566bcafb49b6b9f8b))
- Search finds words with formatting inside them and short non-ASCII queries in any case ([d58cd0f](https://github.com/yannicschuller/flowplan/commit/d58cd0fdcaf1867dd2e447da8a3f99a17cf7cc50))
- Task notices only reach assignees who may read the task ([eb36820](https://github.com/yannicschuller/flowplan/commit/eb36820f1b5c9acf4800058da34be2049c2ecfed))
- Each copy of a page sits directly after its source ([11e851b](https://github.com/yannicschuller/flowplan/commit/11e851b604192c577d7b0128f715f4959deb041b))
- Filters skip records whose formula shows #DIV/0 or #RELATION ([f8060cf](https://github.com/yannicschuller/flowplan/commit/f8060cfa92077027f51a0285f7fb4c5257324571))
- Git sync and ZIP import handle files above 10 MB ([7203e0b](https://github.com/yannicschuller/flowplan/commit/7203e0b43484711ee92bc2478d5b6c40ec7b4160))
- Restored records keep their history and restore despite deleted links ([c60d3af](https://github.com/yannicschuller/flowplan/commit/c60d3af9407e86ee817f043ce91e5289cc983c96))
- Restoring a page no longer revives sub-pages trashed before it ([faa9387](https://github.com/yannicschuller/flowplan/commit/faa93870916743783f346f9fd25f2d0bdc7c67ae))
- Apps: assigned records in the overview, calendar widget and Spotlight ([5b1db27](https://github.com/yannicschuller/flowplan/commit/5b1db2754790d1b25db452865faabe49461bc9f4))
- Survey results list ranking options nobody placed last, without an average ([75c5ed6](https://github.com/yannicschuller/flowplan/commit/75c5ed650280a18de84e95f1204be472db855187))
- Forms accept answers again when a required property got an access rule ([7e213a8](https://github.com/yannicschuller/flowplan/commit/7e213a8d505201e25786029d47a904a35fedf4e3))
- An invalid journal date answers 400 instead of 500 ([f3fb0ec](https://github.com/yannicschuller/flowplan/commit/f3fb0ec5a4c170d2bcce60cc5f5730a24f321ab3))
- Sprint actions on a page that is not a database answer 400 instead of 500 ([d124efe](https://github.com/yannicschuller/flowplan/commit/d124efeb79a8d0422d90ed254944ae57f12e8b7d))
- Text style menus leave the text in view ([efccd40](https://github.com/yannicschuller/flowplan/commit/efccd40ea4104e081f9f58d60ad73dc32d7b40ae))

</details>

## v0.9.3 – 2026-11-11

- Ink ends at the edge of the page ([9b54ba6](https://github.com/yannicschuller/flowplan/commit/9b54ba63cbcc44ce2e44fe0c031b1b6926e29929))
- Tests: whole-megabyte quota in the template quota test ([5df9652](https://github.com/yannicschuller/flowplan/commit/5df96522e1f6e6aee40117f460b5351ba4b2268e))
- Help docs: restyle existing notebook text ([8bfe3ec](https://github.com/yannicschuller/flowplan/commit/8bfe3ec3374c406740effb15f580b625b7ac43b8))
- Notebook text: edit the look of existing text boxes ([a75a402](https://github.com/yannicschuller/flowplan/commit/a75a40242ad1d903011a9724026af6c2ffa99e61))
- Due date pill: emoji and date side by side again where the pill is a label ([65fed36](https://github.com/yannicschuller/flowplan/commit/65fed36aca8fbe862b45e96c649b994bc093c3eb))
- Notebook dialogs: radio groups as choice buttons, captions left above their field ([1309fb1](https://github.com/yannicschuller/flowplan/commit/1309fb1941514fe005cd371ed6931e3d7c9a4d03))
- Help docs: notebook tools, shapes, lasso, pictures, audio, overview and presenting ([6b13559](https://github.com/yannicschuller/flowplan/commit/6b135593bbc1c188833b739019b58ee6376d6f3c))
- French: formal address and "par ex." in the new notebook texts; account merge covers sticker, template and sheet-trash owners ([d0a2cb0](https://github.com/yannicschuller/flowplan/commit/d0a2cb0c35d591538d5f026fcb132156ca95aecc))
- Slash menu on iPhones: placed in the visible area, scrolls by touch ([dcb7323](https://github.com/yannicschuller/flowplan/commit/dcb73234be0e06ae34a8949c0019b2fc9ffc62a3))
- Ask AI: name the journal-day column with AS, PostgreSQL refuses a bare "day" ([ae98ef4](https://github.com/yannicschuller/flowplan/commit/ae98ef43728c0fa5375345eabc1c02882c4da503))
- Notebooks: own template layout as a segmented control in the paper dialog ([6bb1c6b](https://github.com/yannicschuller/flowplan/commit/6bb1c6b53eafcbd64b9dc851abb0b2b86a27f046))
- Workflows: picking a placeholder no longer takes the builder down in newer Chromium (#182) ([976d124](https://github.com/yannicschuller/flowplan/commit/976d124610c5995fc9238963282d2250a55fe1f9))
- Notebooks: pictures, stickers and own paper templates ([bc7d380](https://github.com/yannicschuller/flowplan/commit/bc7d380e41d8421872d07826f282dfd828070a76))
- Notebook audio: record while writing, play back in step with the ink ([93987cf](https://github.com/yannicschuller/flowplan/commit/93987cf6816b6e2cc0388b94b0dcae5e72057fa7))
- Help docs: notebook PDF insert, zoom, pen, fonts, GoodNotes import, AI, widget ([6bb5f29](https://github.com/yannicschuller/flowplan/commit/6bb5f29bd439a25694d5067d86e7c3b46f37c54f))
- Ink README: notebook organising commands ([d594c95](https://github.com/yannicschuller/flowplan/commit/d594c9553754f16bf465cbaf7fd53d05455e2c1a))
- Notebooks: page overview, contents, links and presenting with follow mode ([94e9119](https://github.com/yannicschuller/flowplan/commit/94e91199e1d700158e7931876a8253cd92b1945d))
- Notebook ink: editable shapes, shape tool, ruler, set square and compass ([e60dc59](https://github.com/yannicschuller/flowplan/commit/e60dc59273f5e45b93d275bea34ec7f6afcbc49e))
- Notebooks: sheet titles, bookmarks, links, contents, trash and transfer (server) ([d7244ef](https://github.com/yannicschuller/flowplan/commit/d7244eff28b9d51bedd036b209fbaf90e460339b))
- Notebook: redesigned paper dialog and tool panels, favourite pens, eraser modes ([c24e2ba](https://github.com/yannicschuller/flowplan/commit/c24e2bae92b0a7098609ae3c2894bb38cc692b82))
- Notebook lasso: tap select, corner scale, rotate, style, cut/paste across sheets, AI handwriting to text ([e2db2d3](https://github.com/yannicschuller/flowplan/commit/e2db2d3864aa2fbbf041501732703cb355532d18))
- Web Push without the legacy url.parse() (#195) ([ab1e75b](https://github.com/yannicschuller/flowplan/commit/ab1e75bc8b419d540d026fd5033feef6f51315a3))
- Server: one Yjs instance, no localStorage warning on Node.js 25+ (#194) ([5213ea4](https://github.com/yannicschuller/flowplan/commit/5213ea4d9c60fe843707c83c111acdb7aeed7315))
- Server log: the version first, the setup link without the token (#194) ([9e5afd6](https://github.com/yannicschuller/flowplan/commit/9e5afd64186623b45f489c16b9e2fc515c16d5d2))
- Records from databases: hidden properties stay out of the list ([b5c601c](https://github.com/yannicschuller/flowplan/commit/b5c601cd2d452c9ff2878d1dc6618b66462a2ee2))
- My tasks: redesign records from databases; centred due pills; no overflow on board cards ([7e7bf7c](https://github.com/yannicschuller/flowplan/commit/7e7bf7c27c3bd5a01edfb496b666691214381c10))
- Help docs: regenerated (moving from GoodNotes) ([61c8944](https://github.com/yannicschuller/flowplan/commit/61c8944501804c40ef4e3d93b72fde3b7ba89de9))
- GoodNotes import: PDF exports become notebooks, .goodnotes refused with what to do ([62b1296](https://github.com/yannicschuller/flowplan/commit/62b1296c54dc7881839aa5fe9c5909473fe569ee))
- Tasks widget: "My tasks" includes the records I am assigned to ([660ff5b](https://github.com/yannicschuller/flowplan/commit/660ff5be80421fc17ee9c282a3390fbc29b1ec93))
- Notebook ink: free pen width, own colours, text size and typeface ([dd032e2](https://github.com/yannicschuller/flowplan/commit/dd032e2b60c029f63e06fda4f8854aff069e910e))
- Ask AI: newest journal days for "the last …"; handwriting and file text reach the AI ([84ad86c](https://github.com/yannicschuller/flowplan/commit/84ad86cc403d2488364228d498a41bec2c614509))
- Notebooks: smooth two-finger pinch zoom anchored at the fingers, two-finger pan ([0e3f258](https://github.com/yannicschuller/flowplan/commit/0e3f258c6a009ffc61837502fb000a421e4aba9d))
- Toast in dark mode: a raised dark card, the shortcut in the toast's colour ([4750c13](https://github.com/yannicschuller/flowplan/commit/4750c13fcd325cd13abaeabc43bee9e5185c00c1))
- Docker: PUID/PGID without user:, like linuxserver.io (#193) ([9970c6a](https://github.com/yannicschuller/flowplan/commit/9970c6a0e1975217003fa7c06fee995444d525ae))
- Notebooks: insert a PDF before the first sheet, after any sheet or at the end ([c2ba950](https://github.com/yannicschuller/flowplan/commit/c2ba9508aab7d7bf07e22cc5eb7159f716ec1df3))
- Help docs: PUID/PGID and user: for the data folder (#193) ([be434a2](https://github.com/yannicschuller/flowplan/commit/be434a22c36829810da0d0aeb87945c4298376d3))
- Docker: run as any UID/GID, or as PUID/PGID when started as root (#193) ([72ceab2](https://github.com/yannicschuller/flowplan/commit/72ceab2b1526230d87eaf2bb50c0b93eda8488f3))
- Keyboard: the filled strip below the docked toolbar takes the taps ([35b57d9](https://github.com/yannicschuller/flowplan/commit/35b57d9c59aaf4d0eae841e881e0c31d1ade8303))
- Fill the strip between the docked toolbar and the keyboard ([a50d76f](https://github.com/yannicschuller/flowplan/commit/a50d76f2f5e465ac84389645309055853a4c7060))

## v0.9.2 – 2026-11-10

- Visual baselines from ubuntu-latest ([89eb007](https://github.com/yannicschuller/flowplan/commit/89eb0071bd690ded43e178c3e3bbcca3d35b4cb3))
- Help docs: sender check, one-click deployment, typing @ ([000a703](https://github.com/yannicschuller/flowplan/commit/000a7034c2ce6e626dbe303e63b55a4b83d2cf10))
- Editor: "@" inside a word is typed, not the mention dialog ([1ee2e5b](https://github.com/yannicschuller/flowplan/commit/1ee2e5b96224c9ca2cdbeb0ac2397fe412b90ded))
- Render: the setup link needs no %2B any more ([0dd4675](https://github.com/yannicschuller/flowplan/commit/0dd467551d69ce844ca8e9e76c5d324f1e1e9c70))
- Setup token: a + read back as a space still counts ([78f4aab](https://github.com/yannicschuller/flowplan/commit/78f4aabc38b7e0a8dc360b517925be5b7dcdebc7))
- Deploy: one-click Render and DigitalOcean, cloud-init and install script ([4b512f2](https://github.com/yannicschuller/flowplan/commit/4b512f2e9bc710e946ffbb2e6a8cb09c7cd1d754))
- pg_dump restore: refuse a COPY row psql would read as its end ([bf80436](https://github.com/yannicschuller/flowplan/commit/bf80436e5f6c0e08568bc84e3716fbd6c3c588f3))
- Mail sender check: never trust a pass the sender could have written ([7afd319](https://github.com/yannicschuller/flowplan/commit/7afd319ddaf9593d0f4c5ef2ac54bd369f2b933f))
- Help docs: related records, discovery panels, last workspace and security fixes ([4728ec6](https://github.com/yannicschuller/flowplan/commit/4728ec6677f15618c155e05a402f05b74fcf8277))
- Name the grant columns in the journal PIN write tests ([3ec8358](https://github.com/yannicschuller/flowplan/commit/3ec8358fa771a5b92e635eed95e16a6f5b4a941e))
- Type-correct read-only guards for the issue sync and workflow lease sweep ([5b5db88](https://github.com/yannicschuller/flowplan/commit/5b5db88d30f5d7d62e0c75087219ec614c98349e))
- Guest live updates are always metered and only document changes are kept ([2f9c8e0](https://github.com/yannicschuller/flowplan/commit/2f9c8e03b1a680c6019ea7561bfefa5e34d7c3fd))
- Comments behind a journal PIN need the PIN ([8d170c8](https://github.com/yannicschuller/flowplan/commit/8d170c8d7e3ba9b6fe6eca3d203994b93a9ba518))
- No new, moved or bookmarked pages into a journal behind its PIN ([f89ca4a](https://github.com/yannicschuller/flowplan/commit/f89ca4aa319fa8e789e37185d5028f85db11ec57))
- Restoring a page from the trash leaves pages the person may not edit ([d203f7b](https://github.com/yannicschuller/flowplan/commit/d203f7b5c0d7ef1bd76f66511f8018b71a93bf14))
- Restoring one paragraph from a version asks for the journal's PIN ([171ead3](https://github.com/yannicschuller/flowplan/commit/171ead35bbce260ab8dd0b74c5d3c68227a03acb))
- Synced blocks made on a journal day stay behind the journal's PIN ([3133611](https://github.com/yannicschuller/flowplan/commit/3133611c5d26017715818ab85efb5e6ce1d43185))
- Grants bind to their page or space: a space can no longer rule a page with the same id ([cf7b831](https://github.com/yannicschuller/flowplan/commit/cf7b831250d76e14f998b42abb4b875e487748ee))
- Moving, converting and saving as a template leave a hidden record's files behind ([b5d8cde](https://github.com/yannicschuller/flowplan/commit/b5d8cde84d2126436becc919985ff48a88cf29cd))
- Mail for a full inbound address no longer blocks the shared IMAP mailbox ([56ab1af](https://github.com/yannicschuller/flowplan/commit/56ab1af403d1280bd20a1f6597922a011e30a645))
- A read-only API token can no longer unregister the person's mobile app ([92de34a](https://github.com/yannicschuller/flowplan/commit/92de34a75c5ed0ad966843a6880e048ce6ca393a))
- Background workers pause while the instance is read-only for a move ([5fd64e4](https://github.com/yannicschuller/flowplan/commit/5fd64e4041292d60193910413b18d448f3bfb8bd))
- Capturing a record respects write rules on the title and URL properties ([e4fcad3](https://github.com/yannicschuller/flowplan/commit/e4fcad3c8b297a86ddaee1916a5fa0a3ddf1f725))
- A webhook's stored Matrix or Slack token no longer follows a new address or format ([03a068b](https://github.com/yannicschuller/flowplan/commit/03a068b8dd896a8757d81e50b61537ecdf0a5706))
- A confirmation link opened outside the sign-up browser no longer keeps the registrant's password ([0896640](https://github.com/yannicschuller/flowplan/commit/089664003e2028d98c1763791458ce41080fb242))
- Chat webhook notices show related record titles only as the hook's owner may read them ([e60d07e](https://github.com/yannicschuller/flowplan/commit/e60d07ec5505bc57e64097fbee93913432eb7a31))
- The clipper creates sub pages and bookmark databases only with page.create rights ([6d5e99a](https://github.com/yannicschuller/flowplan/commit/6d5e99a99ddb75e62af8befa946c6d3ea1f996c4))
- Related records no longer compare tag properties hidden from the reader ([e88e6d5](https://github.com/yannicschuller/flowplan/commit/e88e6d553d41254a1e669f1e989b2ce38c19a497))
- Share links and publication copies leave out properties derived from a restricted one ([5d1a6bc](https://github.com/yannicschuller/flowplan/commit/5d1a6bc6c081f8d19cea8d9a8f4dca1e6ceb5c2d))
- Read-only API tokens no longer answer forms; form uploads count against storage limits ([cfec69a](https://github.com/yannicschuller/flowplan/commit/cfec69aeff23ecd3586ef3b9ce8364f8dc3c4560))
- Mobile device-token routes refuse changes while the instance is moving ([b931b68](https://github.com/yannicschuller/flowplan/commit/b931b68859c930952662fb30ddc1ac012d0b41d3))
- A workflow test from the last event shows the tester only what their field rules allow ([910ebe5](https://github.com/yannicschuller/flowplan/commit/910ebe56a8e88685c0c41e45db5b33474e2f36f3))
- A changed address from SCIM, LDAP or SSO no longer keeps the old confirmation ([d7dd3a1](https://github.com/yannicschuller/flowplan/commit/d7dd3a1046f29b3ba10bccbd29be8ba52d0b4d99))
- English text for the CalDAV message about unsupported repetitions ([eb74d04](https://github.com/yannicschuller/flowplan/commit/eb74d04c7c8acd341d3f1406e4eccb78287f014e))
- A related record opens on top of the current table instead of leaving it ([b869971](https://github.com/yannicschuller/flowplan/commit/b8699716b556733ebc02e8fc6a11311f9c75f206))
- Reload opens the workspace you were last in (#188) ([f9428f1](https://github.com/yannicschuller/flowplan/commit/f9428f113e42b44a27e7fd296a3373165c718c72))
- Settings: option to hide related pages and backlinks (#191) ([2bdce48](https://github.com/yannicschuller/flowplan/commit/2bdce48a6a56ec14679d60c68bd90108608315f6))
- Relation cells and the relation picker show the related record's icon ([bfd0fae](https://github.com/yannicschuller/flowplan/commit/bfd0fae9cf82f26ebcebc271319f03c4561b8998))
- Version history: "Restore" finds and places single paragraphs reliably ([b466f82](https://github.com/yannicschuller/flowplan/commit/b466f82e1f4ff8bea648287df36b8a0e398579c5))
- Chat paste: shell lines and source lists are pasted as they are ([8a51533](https://github.com/yannicschuller/flowplan/commit/8a51533879d3213d056e7a01c64024feb5bea932))
- Markdown: bold and italic ending in punctuation before a letter keep their formatting ([11e6051](https://github.com/yannicschuller/flowplan/commit/11e605136d5b619041172938af836284c20a3bb9))
- MCP: create_record and update_record can write the record's document (#189) ([35ccf54](https://github.com/yannicschuller/flowplan/commit/35ccf5459b9cf74f09328785c69e558a2d8234f8))
- Markdown: inline code and formulas in table cells stay code and formulas ([f545b3d](https://github.com/yannicschuller/flowplan/commit/f545b3de06b23b74be3bf27d56e34f819c99fce5))
- Markdown: headings ending in "#" and tables without a header row survive ([cf2e00f](https://github.com/yannicschuller/flowplan/commit/cf2e00fbb0dc49fcac78ee5766e06f489e59ba51))
- Markdown: bare web addresses with "_" stay intact ([daf0ec6](https://github.com/yannicschuller/flowplan/commit/daf0ec63aa296d7792365704bd9f235cd33a3ce9))
- SDKs: regenerated for the repeat rule's time zone ([72fdcc1](https://github.com/yannicschuller/flowplan/commit/72fdcc1d7a46450e3d5edf532574756793599b28))
- Markdown: text ending in " ^word" is no longer taken for a block id ([0e58ddb](https://github.com/yannicschuller/flowplan/commit/0e58ddb510b9d97b0bbb91389ed93dab23590d63))
- Markdown: nested and empty tasks import as tasks, images without an empty paragraph ([f1884cd](https://github.com/yannicschuller/flowplan/commit/f1884cdd44249ac9fa49337f0f7d9be2ca2710c0))
- Inbound mail: unencoded UTF-8 subjects, sender names and file names are no longer garbled ([386de8d](https://github.com/yannicschuller/flowplan/commit/386de8d04bdae35cc5857798578e06c2213d9573))
- CalDAV and calendar feed: skipped dates, month ends, backslashes and series from clients ([3ea2f99](https://github.com/yannicschuller/flowplan/commit/3ea2f99b7ec446967a6970460c06961d337c1ecb))
- Workflows: date triggers fire on the day a date with a time falls on in the workflow's zone ([e29cb2f](https://github.com/yannicschuller/flowplan/commit/e29cb2f936efb6acd5612867352ca05d4031c476))
- Workflows: republishing or resuming keeps the rhythm of "every N weeks" schedules ([245caee](https://github.com/yannicschuller/flowplan/commit/245caee2c5c79f451100a2c2630faf330fde799b))
- Whiteboard: type the carried-over comment thread for the type check ([4b0ae6d](https://github.com/yannicschuller/flowplan/commit/4b0ae6d5f0ab1a5ac4d420941df7b46249e96770))
- Repeating entries: local time across clock changes, reminders that keep firing ([6c9a321](https://github.com/yannicschuller/flowplan/commit/6c9a3217c109c19fe7d741ce9c40db54f4753a32))
- draw.io import: children with relative geometry sit where draw.io shows them ([863d78c](https://github.com/yannicschuller/flowplan/commit/863d78ca9f6ecfb055a702412eab09dfda314967))
- Excalidraw import: bent and closed lines keep their course ([1b8232d](https://github.com/yannicschuller/flowplan/commit/1b8232d38345a495ca2fbf9f11fed484a6485671))
- Quick capture: "mon", "Sun", "24/7" and "2h" stay text; "heute abend" is one date ([a012858](https://github.com/yannicschuller/flowplan/commit/a012858cac8efbce5ddd4da0e38e73f803d140b9))
- Mermaid import: one-line headers, concurrent state regions, empty subgraphs ([4e29ba9](https://github.com/yannicschuller/flowplan/commit/4e29ba9fec958550ab9c3622ad171bf910cb172d))
- Whiteboard: resizing past the minimum size from the left or top no longer jumps ([115e205](https://github.com/yannicschuller/flowplan/commit/115e2053a8cb63fb6b3338d0c912f392313cf7fd))
- AI ask: lines starting with "H" stay whole, headings without text are found ([8f75936](https://github.com/yannicschuller/flowplan/commit/8f75936859520f149037ee8eacc4aeb355f94166))
- Whiteboard: Ctrl+V pastes what was copied last, not always the board's old copy ([3ee5c40](https://github.com/yannicschuller/flowplan/commit/3ee5c40c2bcbec76049fe80c4f3912183f61f8c3))
- Google calendar sync: record documents with angle brackets are no longer overwritten ([a901a8d](https://github.com/yannicschuller/flowplan/commit/a901a8d33699b7e75a9aae1ee4b8112506ad9d6a))
- Workflows: "1.234" and "0.500" are read as decimal numbers, not 1234 and 500 ([360d4ac](https://github.com/yannicschuller/flowplan/commit/360d4acb57daa94d2ff992e42de1e0d0b2bc859d))
- Workflows: date and yes/no placeholders and decimal commas work as compare values ([35c8def](https://github.com/yannicschuller/flowplan/commit/35c8def9ec2c704df440206508e6eae5195e5fca))
- Whiteboard: replies and votes on copied boards keep the earlier thread and votes ([9a8e43a](https://github.com/yannicschuller/flowplan/commit/9a8e43a41a718e63bc35273974b2bbd277a31125))
- Whiteboard: pasting into a side-panel field goes into the field (#187) ([a734c29](https://github.com/yannicschuller/flowplan/commit/a734c29186fff607441e9da3dc5a7704f3508107))
- Help docs: regenerated (#187) ([3c816cd](https://github.com/yannicschuller/flowplan/commit/3c816cd75fe7751d48121dbf19a698ad4d93dd5a))
- Racks: host name, IPs, MAC and roles per device, a device card, no caret jumps (#187) ([20ec4d2](https://github.com/yannicschuller/flowplan/commit/20ec4d2a13669bd8169f609984751a6a4799b9f3))
- Updates: an outdated page whose files all load reloads into the live build (#182) ([1e71a8f](https://github.com/yannicschuller/flowplan/commit/1e71a8f62d498cbf160b867f270b83c4977e2f14))
- Phones: a tap on the last line of a document stays above the keyboard (#181) ([edd3f3b](https://github.com/yannicschuller/flowplan/commit/edd3f3bf0e9b9230e3a0473b9c2e297f7c5b8c6d))
- Visual baselines from ubuntu-latest ([6356f7e](https://github.com/yannicschuller/flowplan/commit/6356f7eb947a07b9587378ea50ef7b1ea49dbdbd))
- Help docs: regenerated (#185, #186) ([007ffa5](https://github.com/yannicschuller/flowplan/commit/007ffa5237686c69cec17ef19e886effba055c4f))
- Sidebar 'Mehr': toolbox icon, distinct from the account menu's dots (#185) ([ffa2991](https://github.com/yannicschuller/flowplan/commit/ffa299108fad4795163390c14231fe4bddd3f33f))
- Mobile: fold a record's properties, remembered per database (#186) ([bb40c04](https://github.com/yannicschuller/flowplan/commit/bb40c0415e4006408c68219307fd3da7fc700c0e))
- Mobile: put the sidebar's utility shortcuts behind "Mehr" (#185) ([3801c31](https://github.com/yannicschuller/flowplan/commit/3801c31a355104cf5dc7ffc729d580366a5babfd))
- New page sheet: fit between the status bar and the keyboard on iPhone ([7d7976d](https://github.com/yannicschuller/flowplan/commit/7d7976d70e747a8f10ca24d50dbc57ddc433ab31))

## v0.9.1 – 2026-11-09

- Help docs: regenerated (redesigned dialogs and admin pages) ([38168e0](https://github.com/yannicschuller/flowplan/commit/38168e0c703129f3b8d60479b9c3a05461aa46fd))
- Share dialog: summary line and tabs for people, links and web ([7f2ca2f](https://github.com/yannicschuller/flowplan/commit/7f2ca2fc8f18672baebe0502d9a723417812dee3))
- New page dialog: compact type tiles, name first, buttons above the keyboard ([15324f8](https://github.com/yannicschuller/flowplan/commit/15324f8a369874d86fa2b9ac2e13ce2daaae0bb2))
- Admin users: sortable, paged table with workspaces and a side panel ([bed1498](https://github.com/yannicschuller/flowplan/commit/bed149879ad7b7f1d6d79dde8f532deb2bb8bfe6))
- Admin monitoring: KPI tiles with trends, two-column card layout ([9eaabbd](https://github.com/yannicschuller/flowplan/commit/9eaabbd72200a2a08bee96f394debbd3c6e321d9))
- AI help: find 'how do I create a workflow' and short verb forms ([cd69642](https://github.com/yannicschuller/flowplan/commit/cd696424d2942360f71192314535e2fe20c3f71e))
- Revert: happy-dom stays a runtime dependency ([84e28d3](https://github.com/yannicschuller/flowplan/commit/84e28d3859595f5fbb7976a88ed7061a0c4c3175))
- Dependencies: happy-dom is only used by tests, move it to devDependencies ([7865257](https://github.com/yannicschuller/flowplan/commit/7865257fd506a1b451e8f9dc6ebb8fcc9324f40e))
- Help docs: regenerated (Git back-link) ([dccf8b1](https://github.com/yannicschuller/flowplan/commit/dccf8b1fcbee03b34290dea8d2d40e101e883202))
- Git connection: back-link comment on pull/merge requests (#184) ([ec65b64](https://github.com/yannicschuller/flowplan/commit/ec65b64a93f417d7c45a853c7c1f26a26a7976cf))
- Workflows: the filter popover closes when its placeholder is gone ([ff78e90](https://github.com/yannicschuller/flowplan/commit/ff78e90c9c24591aabed2c289062e1dd42761ec1))
- Bump happy-dom from 20.14.6 to 21.0.4 ([5d357cd](https://github.com/yannicschuller/flowplan/commit/5d357cdd2d954c1bc15596ff83297384f6b7b2df))
- Workflows: connection points are round dots (#168) ([6a746c3](https://github.com/yannicschuller/flowplan/commit/6a746c3cecabb08d301f8b1e5614cd1c7ca4db82))
- Phones: typing stays above the keyboard in a new document (#181) ([c4182c6](https://github.com/yannicschuller/flowplan/commit/c4182c6c7253c234015a9f124282e828ab761c9b))
- Issue forms with triage labels, social preview image ([4edb9ad](https://github.com/yannicschuller/flowplan/commit/4edb9ad7cc40c87dc0a970c32d234617bf66a9fe))
- Workflows: connection points stand out in dark mode (#168) ([0dab3f0](https://github.com/yannicschuller/flowplan/commit/0dab3f0d403a93f147843b9bc1d78979f43a06ee))
- README: contributors from merged pull requests, without bots, Claude or the release bot ([5950216](https://github.com/yannicschuller/flowplan/commit/5950216883fd33646e3aa2a41d43f4122ae7a6ed))

## v0.9.0 – 2026-11-08

- Safe fetch: hand every checked address to happy eyeballs ([9825f3a](https://github.com/yannicschuller/flowplan/commit/9825f3a17e4c2e01812b5ae0fa4073bb6501b6f6))
- Visual baselines from ubuntu-latest ([7a6b8ee](https://github.com/yannicschuller/flowplan/commit/7a6b8eef7aa44d794a1082bdb72caef48dd5639d))
- README: workflows in the feature list (#168) ([611cc5d](https://github.com/yannicschuller/flowplan/commit/611cc5d256488f3fd4227765881e604ff242bfd7))
- README: PostgreSQL, Redis and cluster mode as options next to SQLite ([1ae674d](https://github.com/yannicschuller/flowplan/commit/1ae674d4baf43d304d270b10132d2ff7740ddb28))
- Tests: the SFTP test server takes a host key ssh2 can parse ([43b5a4d](https://github.com/yannicschuller/flowplan/commit/43b5a4db56c063bddfb0e301701f1956181b0bb0))
- Help docs: regenerated (draw.io maximize, diagram page) ([7f21b86](https://github.com/yannicschuller/flowplan/commit/7f21b8641168d6136ea8f7c052188443728fcff5))
- draw.io: maximize the editor, "Diagramm-Seite" template (#110) ([d8ef189](https://github.com/yannicschuller/flowplan/commit/d8ef189345a97357124e5bc4b699a903a98d5318))
- Workflows (#168): approve and reject from the apps' push notifications ([0f21531](https://github.com/yannicschuller/flowplan/commit/0f21531a079db83f0245302a437c0ff082c3c830))
- Workflows (#168): wake the other instances only after the commit ([01ec17c](https://github.com/yannicschuller/flowplan/commit/01ec17c6d5931face601a90508c20084d184bf53))
- Workflows (#168): spec – wave 3 contract (11.7) and its deliberate deviations ([c64eede](https://github.com/yannicschuller/flowplan/commit/c64eede28a440e78adcf468cc98b769695dbe3a5))
- Workflows (#168): French "par ex." in the sender hint ([2fba5bb](https://github.com/yannicschuller/flowplan/commit/2fba5bb8f8b23b51b4e4312afe59ea2d4357448d))
- Workflows (#168): help docs regenerated with the workflow pages; the node reference checked against the catalogue ([98afa9f](https://github.com/yannicschuller/flowplan/commit/98afa9f13f22669f605031383c1743efd6ba5ce5))
- Workflows (#168): wave 3 texts in French and Chinese ([2ec43c1](https://github.com/yannicschuller/flowplan/commit/2ec43c1c4729363b00957ddb92b90f7c8cbfb5e1))
- Workflows (#168): wave 3 interface – start screen with templates, AI builder, import/export, workflow button, phone fixes ([0f08ccf](https://github.com/yannicschuller/flowplan/commit/0f08ccfb99fddf29971c8ffbef04e6c3e3213289))
- Workflows (#168): dry runs of the templates with sample data succeed ([f5c98d5](https://github.com/yannicschuller/flowplan/commit/f5c98d5b8ae4b1720c0c56c99bd38e6e7a67070d))
- Workflows (#168): wave 3 API – REST routes, OpenAPI and SDKs, MCP tools, export/import, button rights, instance move ([a04306a](https://github.com/yannicschuller/flowplan/commit/a04306a44da843afee1e52a6273747cd3991b58f))
- Workflows (#168): wave 3 templates and AI builder (server) ([d650651](https://github.com/yannicschuller/flowplan/commit/d650651b7a496b49b86e3fb6387530429510ac96))
- Workflows (#168): spec – wave 2 contract (11.6) and its deliberate deviations ([651c139](https://github.com/yannicschuller/flowplan/commit/651c13928e9819948cb67b4b63f01ac1ba96a581))
- Workflows (#168): wave 2 texts in French and Chinese, English server messages ([0abefd1](https://github.com/yannicschuller/flowplan/commit/0abefd13c3728201bab0279f3a758e92b085ab34))
- Workflows (#168): system dark mode for the workflow colours, no clash with the global .error class, chips' filters in the flow of the panel, labels of recipients ([70fd940](https://github.com/yannicschuller/flowplan/commit/70fd940b26efbd565be330e5bcc666f2cb2b2086))
- Workflows (#168): wave 2 editor – new node forms, approvals, versions, chips, changes, retry, tablets ([0decdf0](https://github.com/yannicschuller/flowplan/commit/0decdf070b196da06d40a5f074c2db67285f8a90))
- Command palette: "Show introduction" uses a compass, the sparkle stays the AI sign ([d75e64d](https://github.com/yannicschuller/flowplan/commit/d75e64d3528f8eeb30f403f6d407eabbac2de662))
- Help docs: regenerated (Ask AI sources) ([ef08a28](https://github.com/yannicschuller/flowplan/commit/ef08a281d40b704a82bb2f94019136e7681e6a28))
- Workflows (#168): security review of wave 2 – fixes with tests ([907b1b8](https://github.com/yannicschuller/flowplan/commit/907b1b884ff23cef35d7f390f2a66ea057ca7ecb))
- Ask AI: only the cited sources as chips, the others behind "n weitere Quellen" (#180); AI icon on "Propose actions" ([f2a8c57](https://github.com/yannicschuller/flowplan/commit/f2a8c57ba9b5b279bb192c7dd2aa17cb2206d937))
- Workflows (#168): wave 2 node tests – logic, AI with a mock model, HTTP/SSRF, webhooks, inbound mail, e-mail, chat, journal ([056d77a](https://github.com/yannicschuller/flowplan/commit/056d77a0eb0c3f2603784441e5bc0e79664992ed))
- Workflows (#168): wave 2 engine – switch, for each, wait, approval, AI, HTTP, e-mail, chat, inbound triggers ([f833ad3](https://github.com/yannicschuller/flowplan/commit/f833ad3de4073a8166b1c68fa309486a51ea90f1))
- Workflows (#168): undo survives React's double effects, keyboard in the browser spec ([2d2c1cb](https://github.com/yannicschuller/flowplan/commit/2d2c1cbf8f6b0af6ee67b01b4a137c5b70533ca5))
- Workflows (#168): rules open in the canvas, admin limits, shortcuts, French and Chinese ([6d45a6c](https://github.com/yannicschuller/flowplan/commit/6d45a6c16997dfaa75478058479929e0c8001ac7))
- Workflows (#168): the editor – canvas, palette, panel, picker, list, runs ([c940602](https://github.com/yannicschuller/flowplan/commit/c9406024aac8dd14d0847c7133d329689205a86f))
- Admin, accounts: the filter pills are no longer cut off at the bottom ([fe2a547](https://github.com/yannicschuller/flowplan/commit/fe2a5475124045e24f115b7a5439e926b8a9c946))
- Workflows (#168): the instance that claimed a step is no account ([51a1a5a](https://github.com/yannicschuller/flowplan/commit/51a1a5aa59ea75273bbd8be2911f5b20320e6680))
- Workflows (#168): API contract and decisions in the spec; snapshots of drafts; no import cycle ([4c769bb](https://github.com/yannicschuller/flowplan/commit/4c769bbea0a6f178b3d456a2ca05584f0a1dd126))
- Workflows (#168): notification kinds, i18n (fr/zh complete), "Statusregeln und Erledigt" ([f27baaa](https://github.com/yannicschuller/flowplan/commit/f27baaa1783286b0988ca7c695055e581e20341e))
- Workflows (#168): cluster test – three instances, one killed hard, bus wake-ups, one schedule event ([399e79c](https://github.com/yannicschuller/flowplan/commit/399e79cb3c1d0466da3e5d22495add33cab92105))
- Workflows (#168): exactly-once test with four workers and stolen leases ([d0dd72f](https://github.com/yannicschuller/flowplan/commit/d0dd72ff604e070918fdd5b5c0247c65a4c735b4))
- Workflows (#168): the page kind across the server – tree, search, sharing, archive, export ([9f7d5a7](https://github.com/yannicschuller/flowplan/commit/9f7d5a765673f2d304ffa8c51b6d063addfb2ed9))
- Workflows (#168): node tests for the engine, the page kind and the pure parts ([0833a4b](https://github.com/yannicschuller/flowplan/commit/0833a4be73670bf8f83bb92fd0ae4d308a5395bd))
- Workflows (#168): schema 97, graph format, catalogue, placeholders, engine and queue ([830f068](https://github.com/yannicschuller/flowplan/commit/830f068fdc59d5c852a0cd060652f3703cb5d4f0))
- Quick capture (web): the preview names shorthand and links the AI changed or removed (#172) ([0200d06](https://github.com/yannicschuller/flowplan/commit/0200d06f61c44da36ec0d86d5ba333e9df14e13d))
- Help docs: regenerated (journal completed records and AI summary, code copy, capture "Improve text", option renames, CSV of the view, date filter time zones) ([acab8d5](https://github.com/yannicschuller/flowplan/commit/acab8d5364e65b9fad26f0c081858653142c2c54))
- French: typographic apostrophes in the journal AI summary texts ([138c5ef](https://github.com/yannicschuller/flowplan/commit/138c5efb7011e6a2acc22efa445887fea5ef4832))
- Journal: "Alle / Nur meine" for the records completed below a day (#169) ([6e1947a](https://github.com/yannicschuller/flowplan/commit/6e1947aaa972f593a1494e5cd849e31ffa5a0f8d))
- Option renames: versions keep the settings, linked views and subgroups follow (#173) ([dfd9cec](https://github.com/yannicschuller/flowplan/commit/dfd9cec39740349a80612b334ad2c08d010fce93))
- Quick capture: "Text verbessern" with AI, shorthand kept (#172) ([790ae1b](https://github.com/yannicschuller/flowplan/commit/790ae1b6e79524269e7fb5d59bf8228535ffe5fb))
- Workflows (#168): design specification, draft for review ([c9a115e](https://github.com/yannicschuller/flowplan/commit/c9a115e6edef4eb55a987973b5c4fa3bb824eaaf))
- CSV export: write shared and empty titles by name, never as ids (#174) ([0885b87](https://github.com/yannicschuller/flowplan/commit/0885b87340fb58b104fb59620d3fc0987fcbc713))
- Journal review: "Mit KI zusammenfassen" for the selected week or month (#170) ([e835359](https://github.com/yannicschuller/flowplan/commit/e83535936508a4c4edf5ccd66ec2035603cf352f))
- Journal: "An diesem Tag erledigt" below each day (#169) ([666e387](https://github.com/yannicschuller/flowplan/commit/666e387df6bca5654ce81e524349f2698e08b62d))
- AI answers: code blocks get their own copy button (#171) ([8ebd856](https://github.com/yannicschuller/flowplan/commit/8ebd85650615be1c7b570255ec53004f417bdba2))
- /issue skill: ask the maintainer for issue images that can't be downloaded ([d6a9ef3](https://github.com/yannicschuller/flowplan/commit/d6a9ef3a5082e573402af25234fb2c56f5be9113))
- Date filters read timestamps in the condition's time zone (#176) ([598ec7d](https://github.com/yannicschuller/flowplan/commit/598ec7dd357184295e317700cb11dc105bcd5777))
- /issue skill: propose "won't implement", check old and closed issues for new comments ([86507ec](https://github.com/yannicschuller/flowplan/commit/86507eceec51af2ce2416f6de5347cb9257b3ca3))
- Visual baselines from ubuntu-latest ([1a0308c](https://github.com/yannicschuller/flowplan/commit/1a0308c38f007c0d3e54bcf0b813eee547ee9e48))
- Tests: the AFFiNE backlink spec waits for the imported page to open ([99bebe3](https://github.com/yannicschuller/flowplan/commit/99bebe3a064972ae6272be00769588a59055121d))
- Browser specs: catch up with the current app ([498ad8a](https://github.com/yannicschuller/flowplan/commit/498ad8aaa31297c9b96025157cf117ad2e73d313))
- Survey builder: one column on phones again ([a951242](https://github.com/yannicschuller/flowplan/commit/a951242ce6edb0b070408c0cbe67b921efa73296))
- Databases: text cells can be edited offline again ([ee4c7ff](https://github.com/yannicschuller/flowplan/commit/ee4c7ff995fa7862a1cbdb6a6fb7f6c8043579b8))
- Editor: a click on a page link opens it while something else is selected ([74d64ff](https://github.com/yannicschuller/flowplan/commit/74d64ff0e2a969d33ff073989031dc1836b019e6))
- Code blocks: the language search works inside records ([cf9a67a](https://github.com/yannicschuller/flowplan/commit/cf9a67a39ece3216cf17f474033ec878cc962865))
- Tests: on phones a page opened from the drawer comes without a view transition ([339b5b6](https://github.com/yannicschuller/flowplan/commit/339b5b66889ef0960ae528624a3e9f68eaec9778))
- Page tree: the menu a long press opens stays open when the finger lifts ([303a51e](https://github.com/yannicschuller/flowplan/commit/303a51e7a953a53eef8ed2642b18e487fc947bb2))
- Phones: the formatting buttons above a record's text get 44 px as well ([981a0a1](https://github.com/yannicschuller/flowplan/commit/981a0a1dc3e5c7b8b95968b9f34cc54f8c8cecd0))
- Tests: the record's text property is a formatted-text field in the hide-keyboard spec ([7495b40](https://github.com/yannicschuller/flowplan/commit/7495b404380c45421992abc323b3fa8d1543ae21))
- Stale-copy check: cancel the unread body of the health request ([ffda18a](https://github.com/yannicschuller/flowplan/commit/ffda18a46bf7d37b42a79cb0896eefb03f5bbd1d))
- Database search: an empty field folds only after the press that took its focus ([3dbd95f](https://github.com/yannicschuller/flowplan/commit/3dbd95fe0a29400defb0ff6afb07cb4f818ec804))
- Tests: open relation records through the title cell's button ([8b6a887](https://github.com/yannicschuller/flowplan/commit/8b6a887442131434a49b91a93308084da6365737))
- Journal and settings confirmations no longer show as errors ([aef85f5](https://github.com/yannicschuller/flowplan/commit/aef85f5998a380e68feae1b6cd8384ea74d94914))
- CSV export of a view writes its columns, and people and records by name ([4d81344](https://github.com/yannicschuller/flowplan/commit/4d81344b34f93839ba2ba38af75606c46141db93))
- Renamed select options take their records, filters and database rules along ([65bbcc5](https://github.com/yannicschuller/flowplan/commit/65bbcc55108214647551063defb7ee168cc28102))
- Formula and diagram dialogs: follow the node through its Yjs element; a save is an undo step of its own ([12debea](https://github.com/yannicschuller/flowplan/commit/12debea6dd818be6e0ad4eeb6f8192017c9ab301))
- Tests: a version chosen from the history is the one restored, on both databases ([76a6a0b](https://github.com/yannicschuller/flowplan/commit/76a6a0b3c5dc1dd4b986ec86e19ffb9bb33d6b03))
- Whiteboard: one undo step per gesture or command; frame order keys work from the current order ([b20b05e](https://github.com/yannicschuller/flowplan/commit/b20b05e6e1b3d8cc74b377e8a5fae682deb6b2ce))
- Drags: the next press ends the swallowing of the drag's click ([d5de27a](https://github.com/yannicschuller/flowplan/commit/d5de27a1632eefedee8064cbc0a46c06b2bc28c9))
- Formula and diagram dialogs find their node again after a remote edit redraws its block ([a1f8aa5](https://github.com/yannicschuller/flowplan/commit/a1f8aa52cbd124c0e6e3da596bd576f180b7288b))
- Test: the cached semantic neighbours are checked by identity, not by counting event loop turns (load-dependent on PostgreSQL) ([697c65a](https://github.com/yannicschuller/flowplan/commit/697c65a4908e1c1a6b52465a9e223627c4140df9))
- Help docs: regenerated (Windows Hello in the desktop app, long press to drag, AFFiNE nesting) ([2d2080e](https://github.com/yannicschuller/flowplan/commit/2d2080e002342a8c53b35c0a50e2662766e6f1b1))
- AFFiNE import: documents with exactly one backlink go below the linking document (#167) ([f55d344](https://github.com/yannicschuller/flowplan/commit/f55d3444fc957ca3c14d7fce1789cebb078ac498))
- Touch: drag handles lift only after a long press (#166) ([9eb0f3c](https://github.com/yannicschuller/flowplan/commit/9eb0f3c6d205da51c641a091c7ef63fd496d46d4))
- PostgreSQL: published pages render again ([e688b4f](https://github.com/yannicschuller/flowplan/commit/e688b4f9ab118a77916b8b08cdee606ac174cea2))
- Sign-in: passkeys in the Windows desktop app's window (#165) ([594f048](https://github.com/yannicschuller/flowplan/commit/594f048c85d8300c73682b11cf6d361d6a5f8227))
- Help docs: regenerated (Forgejo issue sync, security fixes, data folder check) ([94dcc84](https://github.com/yannicschuller/flowplan/commit/94dcc845a93b3b0cb04d5f4beeb43897555d477d))
- Security: unverified custom-domain claims expire after 7 days ([fbcb6f8](https://github.com/yannicschuller/flowplan/commit/fbcb6f8317607f2617d62d60e69b797d595f9f96))
- Share links: a guest save keeps PDF blocks ([0b6e0fd](https://github.com/yannicschuller/flowplan/commit/0b6e0fd41fbb4263ac884abc05f42f068a362d5f))
- Security: MCP list_pages names no page of a journal behind a PIN ([4b38de2](https://github.com/yannicschuller/flowplan/commit/4b38de2a5493dfd6bda83fc7d56aa9e10c74407b))
- Security: membership changes and per-account limits take turns on PostgreSQL ([01c5b0a](https://github.com/yannicschuller/flowplan/commit/01c5b0ae15776ea48581a784fdbf73277ed50ab9))
- PostgreSQL restore: run no SQL of the dump, only its rows ([6225ab2](https://github.com/yannicschuller/flowplan/commit/6225ab2be62939e1832e342d4042356694926b93))
- Security: custom domains are verified only by their DNS TXT record ([c6d6172](https://github.com/yannicschuller/flowplan/commit/c6d6172a6f17675c754ece5e8be2b7e8f738d56d))
- Security: the LDAP directory only for people of the organisation, attributes from an allow-list ([eadf0ec](https://github.com/yannicschuller/flowplan/commit/eadf0ecaeb95c2d29488514932650dbb5f653e5f))
- Security: attempt limits hold under parallel requests, journal PIN failures survive the rollback, private-record files stay hidden behind references ([a240413](https://github.com/yannicschuller/flowplan/commit/a240413f3b2f02f92d64dfd549fc085c28ba522b))
- Container start: stop with a clear message when the data folder isn't writable ([0690b76](https://github.com/yannicschuller/flowplan/commit/0690b76ce0e1e9643ce485426b5396defc2fe5cb))
- Tests: calendar feed links are replaced and revoked ([71747a3](https://github.com/yannicschuller/flowplan/commit/71747a37e7966cae2c1ab65871197ac6b9c7553b))
- Tests: sprint changes, saved record views and the record layout command ([6c53cc7](https://github.com/yannicschuller/flowplan/commit/6c53cc72921bc2f259f70ed31df2289346b3c546))
- Browser tests: the Word, EPUB and print downloads against the server ([45c9b8a](https://github.com/yannicschuller/flowplan/commit/45c9b8adb05c4446cfcbd9fb4367b160b5f78d72))
- Tests: the administration's account commands end to end ([b6c9e0c](https://github.com/yannicschuller/flowplan/commit/b6c9e0c9fa3ba269ba9cc741f07cb15df5c1c797))
- Issue sync: codeberg.org allowed by default for Forgejo (#162) ([3591e53](https://github.com/yannicschuller/flowplan/commit/3591e53e680f3262bd3149e8436a25c3d6298169))
- Issue sync: Forgejo/Gitea as a third provider (#162) ([5f3daae](https://github.com/yannicschuller/flowplan/commit/5f3daae24b35d1eb65ac68970031c1e1bb54d97a))
- Version history and other insertion-ordered lists: ties go by seq ([18d1727](https://github.com/yannicschuller/flowplan/commit/18d172791e6b6e6614722fc98393edea60c72d00))
- PostgreSQL: the last owner and the last admin stay under concurrency ([80888ec](https://github.com/yannicschuller/flowplan/commit/80888ecbe6a81fa5c5dc5864780f0f3c7ac6e6c9))
- Security: copying records duplicates only the source database's own visible, untrashed files ([4f0cc6a](https://github.com/yannicschuller/flowplan/commit/4f0cc6a83667c0af461bc65d7c3b41c71a72db93))
- Security events: one per activity-log entry, not one per route bundle ([dca9f17](https://github.com/yannicschuller/flowplan/commit/dca9f17783c86226ca6c0c3f6b53ddd50f4b5b82))
- Help docs: regenerated (PostgreSQL, migration, cluster mode, sizing) ([08f11dd](https://github.com/yannicschuller/flowplan/commit/08f11dd5d610fd351f525dbd814c01b3d9a5373b))
- CI: runs on main again (the db-refactor branch trigger was temporary) ([b93d362](https://github.com/yannicschuller/flowplan/commit/b93d362af98ae92eddb75b0fb501c8956aeff86d))
- Help docs: regenerated (media trash, background imports) ([018f28d](https://github.com/yannicschuller/flowplan/commit/018f28d15ba718a6217debe13b6af5f810c2a892))
- Large AFFiNE imports: bounded memory, background job, memory guard (#163) ([027bc2a](https://github.com/yannicschuller/flowplan/commit/027bc2a4630b81e3b1dde1ce7196a25d3ae6c7ba))
- pg_dump restores with newer client tools: through the psql script, without settings the server lacks; no hang when psql stops ([caccf21](https://github.com/yannicschuller/flowplan/commit/caccf213ec8c9bc82a0f0fa7960995bfca8f6bc8))
- Media library: delete files into the trash, mark unused files (#164) ([1d64f45](https://github.com/yannicschuller/flowplan/commit/1d64f453618b84adf54af1a86f3e53dcd21d4706))
- Administration: restore a scheduled pg_dump backup (.dump) on PostgreSQL ([69d6d12](https://github.com/yannicschuller/flowplan/commit/69d6d125e7bb2696958ff2130cef1a4d7253c665))
- Cluster mode requires shared keys; PgBouncer: FLOWPLAN_PG_PREPARE and DATABASE_SESSION_URL; .env.example for PostgreSQL and cluster mode ([92cfff0](https://github.com/yannicschuller/flowplan/commit/92cfff0eb354f2273b20f16e18481d2354c7ba4a))
- Postgres CI: the failures' prefix by substr, not a text range; security events and ops counters written in order ([21d8381](https://github.com/yannicschuller/flowplan/commit/21d8381108a3ba0cab43449cfd9bf2298ab3277c))
- Design doc: sizing on the merged branch (1 instance 30 VUs, 2 instances 40–50), test results after the merge ([5ffa53d](https://github.com/yannicschuller/flowplan/commit/5ffa53d774045bb7841fd073dec40ca0f27f5d93))
- Helm chart test: the schema step's path in the image ([1238210](https://github.com/yannicschuller/flowplan/commit/123821072550f0599ebf503e4ea326f324c1dc70))
- Design doc: wording ([674d91a](https://github.com/yannicschuller/flowplan/commit/674d91a7a3130ed33a56351aca62fc33438c459f))
- Design doc: phase 3a test results ([a58c0ec](https://github.com/yannicschuller/flowplan/commit/a58c0ecfea80b446590e1c2a80f7a9b65fec2c86))
- Design document: phase 3 results ([0987af2](https://github.com/yannicschuller/flowplan/commit/0987af292ae13be3989524dc3e91e762aac84adb))
- Load test README: the cluster run ([eb444e2](https://github.com/yannicschuller/flowplan/commit/eb444e2df3798e6e583195a05d632e6aa7edd450))
- Design doc: phase 3a (cluster mode) – pieces, races reviewed, health and shutdown, deployment, tests, open risks; §14 sizing from the cluster load test ([fa3d474](https://github.com/yannicschuller/flowplan/commit/fa3d47407a1a0783754c1b9e814cb9ba9dba8dd6))
- CI: PostgreSQL with pgvector, client tools checked; the standalone check searches and backs up ([82363bc](https://github.com/yannicschuller/flowplan/commit/82363bc5c85fed8ee8872701330dd18d956feacd))
- Relation sync writes nothing when there is nothing to sync; a staged dump waits for its tools ([51a90dd](https://github.com/yannicschuller/flowplan/commit/51a90dd2eb691d0ae204e23a420492eaf9318995))
- Cluster load test: --pin gives each instance a core of its own ([5bc8de1](https://github.com/yannicschuller/flowplan/commit/5bc8de129f2990e08a10d337d4853b0ffe793103))
- PostgreSQL: the offline change log's triggers upsert instead of delete-then-insert (unique violations under concurrent writes, found by the cluster load test); a changed translation at the same schema version is applied (schema_hash in flowplan_meta) ([c2be01f](https://github.com/yannicschuller/flowplan/commit/c2be01f296d1c206e4c6ed25f15156e4c351433c))
- Design document for phase 3 (search, pgvector, pg_dump, migration procedure); translations ([833902c](https://github.com/yannicschuller/flowplan/commit/833902c73a14df85fc79f927c173fa8b272c1e9e))
- Search rebuild command; PostgreSQL client tools and database scripts in the image ([bc48e65](https://github.com/yannicschuller/flowplan/commit/bc48e658ffda5d5400606a882b46f7597f86d4e5))
- pg_dump backups on PostgreSQL; migration tool tested on a realistic instance ([e7da709](https://github.com/yannicschuller/flowplan/commit/e7da709562f44c7546152c763e58b5732b147061))
- Helm chart test: one replica with Recreate by default, replicas and rolling updates only in cluster mode, secrets only as references ([e7193c2](https://github.com/yannicschuller/flowplan/commit/e7193c2ea4bbcce138fd0a1c4f32a30544b5b888))
- Readiness: FLOWPLAN_READY_REQUIRE picks which shared services count (default all three); probe and shutdown tests; design doc §13 (phase 3a) drafted ([532e8e8](https://github.com/yannicschuller/flowplan/commit/532e8e826b9fbd70cc63f2551599c5318d7cdfd1))
- Cluster mode: gathers on whiteboards reach every instance; restores on PostgreSQL take turns; load test of cluster mode (scripts/load-test-cluster.mjs, a balancer, the seeder on PostgreSQL) ([cf6795f](https://github.com/yannicschuller/flowplan/commit/cf6795f6be9b30d90a78e823baaee94c0d57c5bf))
- Deployment examples for cluster mode: deploy/compose/cluster (PostgreSQL, Redis, MinIO, schema step, two instances, Caddy) and cluster mode in the Helm chart ([671993e](https://github.com/yannicschuller/flowplan/commit/671993e1538fa0941b29231967bc2aa24651ed69))
- PostgreSQL: a new or older database gets this version's schema at the first use (advisory lock), scripts/db-schema.mjs as the deployment's migration step, in the image as /app/db-schema.mjs ([1694f8f](https://github.com/yannicschuller/flowplan/commit/1694f8faf1266260775b598ea94354688fad4150))
- Cluster tests: configuration, Redis protocol and client, and several instances as child processes – leader election and failover, heartbeats, live updates and shared rate limits ([6c76548](https://github.com/yannicschuller/flowplan/commit/6c76548412f3efb36638e06d795538d3787891ed))
- Search parity and pgvector tests on both databases ([e50d804](https://github.com/yannicschuller/flowplan/commit/e50d8049cb2760495407e267e80a5be554ce76a9))
- Concurrency: locks for sign-up, shares, accepted invitations and quotas; tests with parallel clients ([7ebe9a1](https://github.com/yannicschuller/flowplan/commit/7ebe9a161bdc1f8d917f1c1ff8bec9eacb776fce))
- Search on PostgreSQL: trigram indexes and BM25 as FTS5 ranks; pgvector for semantic search ([6bfb5d1](https://github.com/yannicschuller/flowplan/commit/6bfb5d1c3226c9e207c02e3c47f50baa07c4e84b))
- Cluster mode: readiness and liveness probes, graceful shutdown, system view in Administration → Monitoring ([66db59b](https://github.com/yannicschuller/flowplan/commit/66db59b206a772ffbdd5017fb2143d489b2e6317))
- Cluster mode foundation: pool limits, Redis client, bus, leader, heartbeats, shared rate limits, storage queue with LISTEN/NOTIFY and SKIP LOCKED ([6e346df](https://github.com/yannicschuller/flowplan/commit/6e346df18e3b7d6a03d4ed1f4216749a28d8be4a))
- CI: run on the db-refactor branch while the refactor is under way (removed before merging) ([23e6cc8](https://github.com/yannicschuller/flowplan/commit/23e6cc8b1c72b76c5360fc2145e094d032ab4301))
- Design doc: phase 2 results (SQLite 2,064/2,064; Postgres without the bridge 2,058 pass, 0 fail, 6 skipped) and what phase 3 must know ([c42cfa2](https://github.com/yannicschuller/flowplan/commit/c42cfa29b9b72469ce0722ab6296e7cc94cc8430))
- Security events: securityWritesSettled() for writes still under way (Postgres round trips); the test waits for them ([101a704](https://github.com/yannicschuller/flowplan/commit/101a70423a653fc7b534f35789cad182e2c4abbb))
- Data steps loaded lazily (import cycle through lib/formatted-text.ts); messenger timer catches its read ([f4b1f24](https://github.com/yannicschuller/flowplan/commit/f4b1f2403c8f56d0ce63da8f105d350c2575cb93))
- CI: the whole suite on PostgreSQL 16, then the build and the standalone check against it ([3aeb36b](https://github.com/yannicschuller/flowplan/commit/3aeb36b573faea4f37e5572bc6ec0ea63245cca2))
- Data steps of the migrations run on both databases (lib/data-steps.ts) ([19ab420](https://github.com/yannicschuller/flowplan/commit/19ab4205426e251f1ae43c6d8eb8c4d5658d9e94))
- Snapshots and restores on Postgres: asynchronous and with bounded memory ([854eff5](https://github.com/yannicschuller/flowplan/commit/854eff56a20d76d0eb2858f09837481c1a5b5c69))
- Remove the blocking Postgres bridge (lib/db-driver/pg-sync.ts and its worker) ([a75e998](https://github.com/yannicschuller/flowplan/commit/a75e9985425f431d7b4557edb2e53bb7101301ce))
- Postgres without the bridge: statements prepared anew after a schema change; two timing tests ([0ebd261](https://github.com/yannicschuller/flowplan/commit/0ebd2610e7fe79c514d58a6bc6757b1ac7a0c259))
- Async sweep: transaction hooks, after-commit tasks and keep callbacks awaited; tests follow ([05ad808](https://github.com/yannicschuller/flowplan/commit/05ad808961e88b23f73e77f758f2a159a5e58ccd))
- Async sweep, step 3: what the codemod listed, by hand; tsc clean ([61f89ab](https://github.com/yannicschuller/flowplan/commit/61f89ab05eb8d61f081657ff1d1c141597ec1267))
- Async sweep, step 2: codemod output (scripts/codemod-async-sweep.mjs) ([58dbf8f](https://github.com/yannicschuller/flowplan/commit/58dbf8fdfa293f9ca737a15ca3dda66293999a50))
- Async sweep, step 1: the database helpers of lib/db.ts become asynchronous ([d221f6a](https://github.com/yannicschuller/flowplan/commit/d221f6a84e6a8588faaaff06eba403b945a5cf2d))
- Design doc: results of phase 1 (SQLite 2,045/2,045; Postgres 2,036 pass, 0 fail, 9 skipped; next build) ([8221d79](https://github.com/yannicschuller/flowplan/commit/8221d79f8bb9327f12fc0618d8d840afc9e6eeac))
- setup-restore test: wait up to a minute for the scheduled backup (a Postgres snapshot under load) ([b65f84b](https://github.com/yannicschuller/flowplan/commit/b65f84b7437bd7e083d0aa0a92d6c3afc36b5788))
- Test schemas of a process are dropped one after the other (lock slots); doc: max_locks_per_transaction for the test server ([e38da51](https://github.com/yannicschuller/flowplan/commit/e38da51760530d5ff8f3c80ef16f7af49c8fd746))
- Standalone check on Postgres; the schema-file test compares without the seed rows ([8988bed](https://github.com/yannicschuller/flowplan/commit/8988bedace631193f8fc93f686601601872ea7b6))
- schemaVersion(): the schema version on either database (instance move pre-flight) ([c6251af](https://github.com/yannicschuller/flowplan/commit/c6251afb50ace3f8d0596d1d355ce78fc750cacf))
- inSavepoint: savepoint names by depth (a fixed set of statements) ([a040575](https://github.com/yannicschuller/flowplan/commit/a040575111777d0dd095659f89caa19d45a49b83))
- Design doc: phase 1 – dialect rules, counts before/after, schema 93, trigger decisions, search seam, backups across databases, decisions, notes for phase 2 ([54e64cd](https://github.com/yannicschuller/flowplan/commit/54e64cd4628c733ed64bbb2f1eecf03bd9491ac2))
- lockFor(key): advisory locks for check-then-write sections on Postgres ([0740501](https://github.com/yannicschuller/flowplan/commit/07405015d1c7a54bb4f51714f35555a71d387d67))
- sidebar-state test: the SQLite schema version only on SQLite ([edfaf7c](https://github.com/yannicschuller/flowplan/commit/edfaf7cf229853fd40a8992f8b7430a5173ab9ab))
- Caught writes inside transactions run in savepoints (a failed statement spoils a Postgres transaction); MAX(a,b) in the merge; numbered ?N parameters refused ([c5c24f4](https://github.com/yannicschuller/flowplan/commit/c5c24f42e564c5d3270b14276b73e2663f69a3cc))
- Formatted text conversion through one/all/run (it wrote into the SQLite file on Postgres); tests adapted where they read SQLite files or plans; restore tests switch Postgres schemas like data folders ([8bd8f04](https://github.com/yannicschuller/flowplan/commit/8bd8f041311a18860d8312efffcf38861b460219))
- Fix the quoted alias literal ([bb46049](https://github.com/yannicschuller/flowplan/commit/bb46049ef97ef3b66d31559a88ce8223d5ff9e0d))
- Byte length helper, quoted mixed-case alias, backend-specific trigger toggling in a test; scan finds both ([f40843a](https://github.com/yannicschuller/flowplan/commit/f40843a45a3890353b75431df6acc2710c3f191d))
- lastInsertRowid → INSERT … RETURNING (security events, end-to-end encrypted updates) ([35fa5ee](https://github.com/yannicschuller/flowplan/commit/35fa5ee3faf07dbfb4d9d763a520677d37157e84))
- Postgres triggers: unixepoch()*1000 in whole seconds as SQLite has it, julianday('now') in milliseconds ([3ed4264](https://github.com/yannicschuller/flowplan/commit/3ed4264bbfec088c71109cbe5bebd3335a6f76de))
- Restore and instance move load the backup into Postgres; the bridge no longer rewrites SQL ([276947c](https://github.com/yannicschuller/flowplan/commit/276947ce50c91e52855d64440f107dbbfe9c8984))
- Object storage queue through one/all/run on both databases; Postgres queues uploads by a PL/pgSQL trigger ([e383d9b](https://github.com/yannicschuller/flowplan/commit/e383d9b493cb027b97deeec9ffce9fe57a82327a))
- Postgres: seed rows of the migrations, typed ? IS NULL, upsert self-references qualified, UPDATE OR IGNORE as updateIgnoringConflicts ([2df6c49](https://github.com/yannicschuller/flowplan/commit/2df6c49645afa1fe330e26d7bc5e030ac0d63eab))
- Migration tool: key order instead of rowid, triggers after the copy, search index rebuilt ([6316d23](https://github.com/yannicschuller/flowplan/commit/6316d2381aead719b52dcf22ae9bcab7180cfc94))
- Backups and moves on Postgres write the same SQLite file; pages get seq; char(10) → newline literal ([75b0e21](https://github.com/yannicschuller/flowplan/commit/75b0e21b86ba42c7a73bd87e81695671aa3d9233))
- Tests and queries: no SQLite-only SQL (rowid → seq/number, json_set in JS, schema checks through helpers); "end" quoted ([ff28497](https://github.com/yannicschuller/flowplan/commit/ff28497db63989866418d580b8f24f6aa2f3ca74))
- Spaces keep their insertion order in seq (tie-breaker of SPACE_ORDER) ([09bfd36](https://github.com/yannicschuller/flowplan/commit/09bfd36d0a97a6fafeff19058070fee431ad878f))
- Dialect pass: upserts for INSERT OR REPLACE, schema helpers instead of PRAGMA, day helpers ([d36e9fe](https://github.com/yannicschuller/flowplan/commit/d36e9fe2e41d38cdd140d6c01d398525bf1b8b3b))
- Help docs: regenerated (mentions, journal PIN sharing, PIN reset step-up, archive manifest) ([e638a3a](https://github.com/yannicschuller/flowplan/commit/e638a3ab4f6258b03d321fe4e87354b374ad72ca))
- Comment mentions notify, journal PIN revokes shares, PIN reset step-up, 64 MB archive manifest ([7b94492](https://github.com/yannicschuller/flowplan/commit/7b9449245816483ee927b4b6bbe5a3e868d2dfe8))
- Dialect pass: NOCASE as lower(), json_each/json_extract/instr/max through helpers, IS \[NOT\] DISTINCT FROM ([03251d6](https://github.com/yannicschuller/flowplan/commit/03251d6a92cac882e1e4e7eb6efe6bb2b2b49f10))
- Schema 93: explicit insertion order (seq) instead of rowid; triggers in PL/pgSQL; search through lib/search-store.ts ([455c046](https://github.com/yannicschuller/flowplan/commit/455c0463428c2923aef3ad6352e2ac5325f6384a))
- Dialect pass: CURRENT_TIMESTAMP as a nowText() parameter, INSERT OR IGNORE as ON CONFLICT DO NOTHING ([f3fe5fb](https://github.com/yannicschuller/flowplan/commit/f3fe5fb6964667634411278e4f02d60be8508cbd))
- Markdown export: databases above 5,000 records export in full ([817ac13](https://github.com/yannicschuller/flowplan/commit/817ac133b0671073641b1f1592f433a87b5e0b71))
- Database spike: design doc; read-memo stays correct on Postgres ([390bac7](https://github.com/yannicschuller/flowplan/commit/390bac7800e55cdac3523733fdda38e890ea5cf6))
- Database spike: migration tool SQLite ⇄ Postgres, benchmark ([b3a2f8e](https://github.com/yannicschuller/flowplan/commit/b3a2f8eada07cdc5f43ae3fa01f7b1c5f56a27a6))
- Database spike: sign-up/sign-in and tags on the async Db, Postgres tests ([5822600](https://github.com/yannicschuller/flowplan/commit/5822600d85e4f042643aaa1a52bebe9ffa76ca55))
- Database spike: sessions and API token identity on the async Db ([e97fe2a](https://github.com/yannicschuller/flowplan/commit/e97fe2ac7b34c7441bd87635989d2595191083b9))
- Database layer spike: async Db interface for SQLite and PostgreSQL ([8f6ae59](https://github.com/yannicschuller/flowplan/commit/8f6ae5922a8c25f95d61b832d76191188e7578de))
- Help docs: regenerated after merges ([d39b765](https://github.com/yannicschuller/flowplan/commit/d39b765ff04d027a5bbf13d22ede1f620474f559))
- Performance: read a database's own records once when opening it ([c086d8f](https://github.com/yannicschuller/flowplan/commit/c086d8f0f79f9e1c7ba3f806cdcf510a39aca491))
- Performance: remember record previews by their source ([659fd71](https://github.com/yannicschuller/flowplan/commit/659fd716b88450ec54c88404ba881bedc01b78fe))
- Help docs: who hears about comments, notification retention, content archive limits ([cf359c0](https://github.com/yannicschuller/flowplan/commit/cf359c0c87bd69221d36019b5a255962f4e05a0b))
- Comments notify the people they concern, not the whole workspace; old notifications are pruned ([5af5d86](https://github.com/yannicschuller/flowplan/commit/5af5d86cbd8a4f11098601b6346770b54b0a00dd))
- Content archive: large databases go out and come back (no 5,000-record cap) ([cca0594](https://github.com/yannicschuller/flowplan/commit/cca059476eb5336eba4df1db1856accbe18170eb))
- Performance: check permissions once per request ([e55b272](https://github.com/yannicschuller/flowplan/commit/e55b272173d6738f601147cfc86b7aee8ca0ffb7))
- Performance: index search entries without full scans and in batches ([2c4618a](https://github.com/yannicschuller/flowplan/commit/2c4618a5bf780c0509a1409d0d794cb1fe203ce7))
- Journal PIN attempts keep counting for a day ([f9a21e6](https://github.com/yannicschuller/flowplan/commit/f9a21e662fdf96370f30347704627c4c1ebc49f9))
- Performance: cache prepared statements of one/all/run ([47477cb](https://github.com/yannicschuller/flowplan/commit/47477cbe420939f73e2cb7249376563a68a2edb0))
- Journal PIN: close the remaining readers of content below a locked journal ([c5d6f27](https://github.com/yannicschuller/flowplan/commit/c5d6f279c1fefe9e9cc496756a63959c47d54871))
- Sessions: end the others when TOTP is turned on or a passkey removed; verify link respects SSO-only; demo ends the previous session ([1e49982](https://github.com/yannicschuller/flowplan/commit/1e49982a44f5801c260da78a29047bc747054213))
- Sign-in limits: per account and address, a ceiling and growing delay per account ([6cdfe52](https://github.com/yannicschuller/flowplan/commit/6cdfe52a82f7e96c25526e3375acdac5a62cfb82))
- CI: pin the actions of the publishing workflows to commit SHAs ([874496b](https://github.com/yannicschuller/flowplan/commit/874496b7edf34d39d38435d143f85c3da146f8c2))
- Setup hardening: one first admin only, warn without FLOWPLAN_SETUP_TOKEN, Helm generates it ([95c8a2e](https://github.com/yannicschuller/flowplan/commit/95c8a2e345fea233cc994c43e636af3d6cbe4e8f))
- Test: the keep-alive SSRF server listens on all local addresses (localhost is ::1 in CI) ([5e7d788](https://github.com/yannicschuller/flowplan/commit/5e7d788758a618583f4b11d5f92424a05723111a))
- Help docs: audit fixes (document size, journal PIN, webhooks) ([2363fb1](https://github.com/yannicschuller/flowplan/commit/2363fb124159faf51f0b20872382f4de38291d11))
- Sign-in hand-off reads its small bodies with a limit (audit follow-up) ([e10f7ea](https://github.com/yannicschuller/flowplan/commit/e10f7eaf8e9b65a0c3ff9c926f0114d5afa25f47))
- Proxy: browser prefetches of a page get the Content-Security-Policy ([d566f16](https://github.com/yannicschuller/flowplan/commit/d566f168d9e38b5bfdc397119c0b2d9ac162d11b))
- CSV exports: one formula guard for all of them ([4b3b48d](https://github.com/yannicschuller/flowplan/commit/4b3b48dff27b95a58af7cc7e15d3079e27214a21))
- Image placeholders: inflate PNGs only to their pixel size, one at a time ([40ab050](https://github.com/yannicschuller/flowplan/commit/40ab0504b47705899f9446cd512df9ae062f1642))
- Inbound mail: linear address and date parsing, capped headers (ReDoS) ([2190003](https://github.com/yannicschuller/flowplan/commit/219000397c3b428a5dd417a461b673765cbcd4e1))
- Previews and AI fill: count only records the person sees ([e052aa3](https://github.com/yannicschuller/flowplan/commit/e052aa32a8303e8440ea92f67d9c6b0843c9fe76))
- Time tracking: respect the read and write rules of a time property ([d152605](https://github.com/yannicschuller/flowplan/commit/d152605de014a3d0dfd6f07242bf8cc7a47e65a0))
- NetBox import: a budget of requests, bytes and devices ([6994464](https://github.com/yannicschuller/flowplan/commit/699446460278a753c1186079264585dad7b8124d))
- Dashboards: no definitions of properties hidden from the reader ([aa50179](https://github.com/yannicschuller/flowplan/commit/aa501796e00ed49dd6d7aa0004070802a98cce9e))
- AI rules: no names of spaces the person cannot open ([f32b8f2](https://github.com/yannicschuller/flowplan/commit/f32b8f2942753ea1ecfae2d602b2bc746a82754d))
- AI hardening: bound database title matching, limit link lookups ([5044d6a](https://github.com/yannicschuller/flowplan/commit/5044d6a9b651ce50f4e0fb1ee3d36ab42b6ea2cd))
- SSRF guard: no kept-alive connections, IP check in safeSend ([e092f83](https://github.com/yannicschuller/flowplan/commit/e092f8337bad25525947e6fdeb9306c4103f162b))
- Quick capture AI: check the AI switches for every candidate workspace ([8b326e3](https://github.com/yannicschuller/flowplan/commit/8b326e320eda95c656682264b795b55ab5fab917))
- Journal PIN: only the creator and workspace owners set it; owners reset it ([abb032f](https://github.com/yannicschuller/flowplan/commit/abb032f55264b6ebbf31f552dd9c5addab439ae6))
- Seal webhook secrets and addresses and Git connections at rest ([e274fd7](https://github.com/yannicschuller/flowplan/commit/e274fd70a1e270fcbc0bc7f4360c89ed1e4b3662))
- AI actions: drop images from written text, show the whole text first ([bdd55c7](https://github.com/yannicschuller/flowplan/commit/bdd55c75cb31638282e094186dccc1fcf5ac8164))
- Webhooks: only what the webhook's owner may read ([c967662](https://github.com/yannicschuller/flowplan/commit/c967662be1611708dcbdb11cff95d1cac1cf3523))
- Link previews: read the page head in one pass (ReDoS) ([9838260](https://github.com/yannicschuller/flowplan/commit/9838260d79be6736c9704aa5f367a2bc9a24675b))
- AI fill: only use inputs every reader of the target may read ([7dab442](https://github.com/yannicschuller/flowplan/commit/7dab442778d39486308e63169c32ff6c07930ddd))
- Web clipper: read pages in one linear pass (ReDoS) ([73ae7f0](https://github.com/yannicschuller/flowplan/commit/73ae7f0cd7ae6fbc9366c3700a808345bee40f32))
- Guests: no member names or addresses in mention choices and forms ([e8dbe3b](https://github.com/yannicschuller/flowplan/commit/e8dbe3b396f42a98f0ef2f035d48fd777f03153e))
- Record templates: no hidden property values through templates ([bf66e50](https://github.com/yannicschuller/flowplan/commit/bf66e508f8016c5c033a3ef84b06318f0e196f0d))
- Record templates: placeholders of formulas from hidden properties stay empty ([9f3e7e1](https://github.com/yannicschuller/flowplan/commit/9f3e7e1da46262be7bd5e791d65d81deaae683db))
- Document FLOWPLAN_MAX_DOCUMENT_MB in .env.example ([707d623](https://github.com/yannicschuller/flowplan/commit/707d62369bfba1db48b1b86580ce4d70ab14be1d))
- Cap the size of collaborative documents (FLOWPLAN_MAX_DOCUMENT_MB) ([90d8a85](https://github.com/yannicschuller/flowplan/commit/90d8a85e7f4d5c2828e0f2b1795630d65c722932))
- Inbound mail and Slack replies: refuse replayed signed deliveries ([c381e92](https://github.com/yannicschuller/flowplan/commit/c381e9246b611745147e2abc2221d9a20df4d489))
- MCP, browser extension, SCIM: instance-move freeze and address blocks ([3ba2414](https://github.com/yannicschuller/flowplan/commit/3ba24149342b85336c4899d4985872d68c205aea))
- Charge the AI limit before preparing a question; scan vectors in slices ([d8fe745](https://github.com/yannicschuller/flowplan/commit/d8fe745576df4b1541673559c064e98f53f65e48))
- CalDAV and calendar feeds: not from a personal API token ([ad1aa49](https://github.com/yannicschuller/flowplan/commit/ad1aa4927446ac3389c4a13d0691fe031aebd2f3))
- Client address: X-Real-IP only behind exactly one trusted proxy ([cf6f404](https://github.com/yannicschuller/flowplan/commit/cf6f404f4b81b86ded6169dcda16517c2dacee35))
- Journal PIN: keep databases below a locked journal closed ([0fe1a26](https://github.com/yannicschuller/flowplan/commit/0fe1a266a647ea69a723b3a6f9e0812e814a1d15))
- Read request bodies with a limit before parsing them ([b74b267](https://github.com/yannicschuller/flowplan/commit/b74b267e4e3e4cf6425fa4295798b05ceb8532ac))
- Security audit (sign-in): API tokens can't start an app hand-off; hand-off sessions aren't 'recent'; LDAP/SCIM link only confirmed addresses ([981830c](https://github.com/yannicschuller/flowplan/commit/981830cf86fc392210c53d2a6aacbfa49016dd52))
- Load test: scripts/loadtest and opt-in runtime metrics ([558b1c3](https://github.com/yannicschuller/flowplan/commit/558b1c319a61334375b6a6c36563becfde4236ff))
- Skills: build the :beta image again at the end of /ship and /issue ([84c9b3c](https://github.com/yannicschuller/flowplan/commit/84c9b3c7c11fdcd13d7a5a88fff346de6bd2e26a))
- Scheduled backups into a folder on another file system (#161) ([4a15ed6](https://github.com/yannicschuller/flowplan/commit/4a15ed65c0905d0a74f8dde35ab0cdfd25d72c19))
- Help docs: merged PRs #146–#160 ([16a2cfe](https://github.com/yannicschuller/flowplan/commit/16a2cfe1a800b5a6e0916b7a054c72aa650f0b83))
- Follow-ups to #148–#160; invitation links only for the invited address; no beta build unless asked ([89ff628](https://github.com/yannicschuller/flowplan/commit/89ff628590b8a8d557c6f9e1c75d3d313de9fef5))
- Workspace archive: no templates, tags or definitions of spaces the member cannot open ([5bcb77a](https://github.com/yannicschuller/flowplan/commit/5bcb77ac4e258af46baa0ca9e766153fab784ce6))
- Skills: /issue categorises items without a type label; add Cloudflare's security-audit skill ([0bafba8](https://github.com/yannicschuller/flowplan/commit/0bafba86b934f2b4b8d4aba278e14be2a8e1b9fb))
- Database confirmations show as info toasts instead of errors ([d6d971d](https://github.com/yannicschuller/flowplan/commit/d6d971d2acbd83e2f2f99f3a6ae05826544d96c9))
- The mention dialog picks hits with the arrow keys and Enter ([8253be8](https://github.com/yannicschuller/flowplan/commit/8253be82c0f5c2c8f4d51e9a2f6ee5e9150f7e9c))
- No scheduled backup before the instance has an account ([20265ee](https://github.com/yannicschuller/flowplan/commit/20265eecc85ba7f11bf7b9ffc58c624042fa2375))
- Setup restore of an uploaded database backup reports its missing files ([7941cf9](https://github.com/yannicschuller/flowplan/commit/7941cf9b5b7701c93e9d91fbc95dfb33ca9a2e84))
- Formula date functions return empty for an empty date ([4fc788c](https://github.com/yannicschuller/flowplan/commit/4fc788c1c729b3308131a13b4bcc50ad293b48e5))
- CSV import keeps formula-like text and tags with commas as exported ([a3e8ebc](https://github.com/yannicschuller/flowplan/commit/a3e8ebcbd0127255893537fa387a13fd3a1fff63))
- SFTP backup keeps remote files the database still lists ([7e0e50b](https://github.com/yannicschuller/flowplan/commit/7e0e50b710d65e4829cfb383aef50adcc1af0239))
- English (US): month-first dates and weeks from Sunday ([8b19775](https://github.com/yannicschuller/flowplan/commit/8b19775a87ce628f9a873e6e15e6d3a604f887c2))
- Invitation links let the invited person create an account while sign-ups are closed ([d042e17](https://github.com/yannicschuller/flowplan/commit/d042e177d83cb47b7c7312b5b6b5c393445018de))
- A double-click on a table cell no longer picks a value in its editor ([9e75801](https://github.com/yannicschuller/flowplan/commit/9e758016e36bd55a2e642615bae9d3a4226b1700))
- Column width handle and formula placeholder in the reader's language ([c809f4e](https://github.com/yannicschuller/flowplan/commit/c809f4ecbe8dde882a3483442425b856432d8390))
- Enter saves number and plain text cells ([c8fe832](https://github.com/yannicschuller/flowplan/commit/c8fe832ea9594dbacc7c684936a33725b2d95bfe))
- Escape in a record keeps the typed title and properties ([df0d128](https://github.com/yannicschuller/flowplan/commit/df0d12807f788aa4ec8adfca99e7d5690ba3f38d))
- Changelog: security notes for v0.8.13 ([460c50d](https://github.com/yannicschuller/flowplan/commit/460c50da3c45b7695d107124d12de5a1e8046226))

## v0.8.13 – 2026-11-06

**Security**

- Space permissions were not enforced in a few actions:
  - Members without access to a private space could create pages or bookmarks there via "Share to Flowplan" and bookmark import.
  - `page.moveCheck` and `template.dependencies` revealed another space's name and its tag and property names.
  - `tag.save` revealed through a name clash whether a tag name exists in a private space.
- All of these now require the same space rights as the corresponding write actions. Low to medium severity; anyone affected needed a workspace account and, for the information leaks, the space's ID.

**Changes**

- Space rights: share, bookmarks import, move check, template dependencies, tag clash ([f7b26bb](https://github.com/yannicschuller/flowplan/commit/f7b26bbed197fd16d93f697963f5e04b9ed24269))

## v0.8.12 – 2026-11-06

- Dependencies: TipTap 3.32.2, shiki 4.6.0, Trivy 0.76.1 ([5932217](https://github.com/yannicschuller/flowplan/commit/5932217db70fb0e5dd18ccb81ab889298ff93036))
- Table toolbar sits below the caption and its Add caption button ([d82127e](https://github.com/yannicschuller/flowplan/commit/d82127efc8a2524afa38b267f333fff4d478f0ae))
- Dialogs keep their heading at the top while the content scrolls (#139) ([cc316d5](https://github.com/yannicschuller/flowplan/commit/cc316d58df5208f1c097856752f40081bfbf059e))

## v0.8.11 – 2026-11-06

- Help docs: regenerated (delayed deletion, session binding) ([8cb47a5](https://github.com/yannicschuller/flowplan/commit/8cb47a50378e55a6922ddb1d1317ce687c574f18))
- Moved blocks glide to the end; their handles stay in step ([94f9033](https://github.com/yannicschuller/flowplan/commit/94f9033b559c53ce43d13733b1b684d5f45991fa))
- Sessions: the app lifetime needs a sign-in the app proves (#133) ([c5039ed](https://github.com/yannicschuller/flowplan/commit/c5039edb9c1908f4e606dda50e666b8e3881f675))
- Configure view: name and column widths save on Enter and when the panel closes ([f480620](https://github.com/yannicschuller/flowplan/commit/f4806202ae30f9137599d326c150084ead18284d))
- Created and edited time in the viewer's time zone; ISO 8601 in exports ([d4e47d3](https://github.com/yannicschuller/flowplan/commit/d4e47d3c0da97e8390f40d5e651485fb6a8333a3))
- Backups: delayed deletion of mirrored files on SFTP and S3 ([c3c7a7f](https://github.com/yannicschuller/flowplan/commit/c3c7a7fc090a15edbcbd9c2a1403d6af5b0526dc))
- Skills: Android ships as the APK on flowplan.org/download, not via Google Play ([d587a35](https://github.com/yannicschuller/flowplan/commit/d587a352cbf034b096212dd73a5e5f321a62f603))
- README: Open Source Alternatives badge ([f54e14f](https://github.com/yannicschuller/flowplan/commit/f54e14ff347297aa94da58b3552af9499075f251))
- Help docs: regenerated with toggles and block handles ([41cf6be](https://github.com/yannicschuller/flowplan/commit/41cf6be22e46171591651b9975596e39daa0174a))
- Toggles collapse in edit mode; block handles only where wanted (#137, #138) ([700a63d](https://github.com/yannicschuller/flowplan/commit/700a63d31c6940bf26195504e7f4535cbab79f61))
- Setup restore form posts without script; French backup texts use vous ([d9be9bd](https://github.com/yannicschuller/flowplan/commit/d9be9bd05edf954feecf68b05729c78414eb6748))
- Help docs: regenerated after merging #128–#136 ([718b628](https://github.com/yannicschuller/flowplan/commit/718b6280d80fd630efe3ae3bf981111a6c855a26))
- A space deleted for good keeps its templates as their creators' private ones (#136) ([c0f6c86](https://github.com/yannicschuller/flowplan/commit/c0f6c865d92090335b7bf416c5bb0e39fe0dea82))
- Sessions (#133): shorter default label for the apps; browser spec for the setting ([b26ec67](https://github.com/yannicschuller/flowplan/commit/b26ec67d5e375b181621bd1c5d247f01f47de883))
- AI: "This page" in Ask AI with suggested changes; links and no chatter in AI lists (#134, #135) ([50723fe](https://github.com/yannicschuller/flowplan/commit/50723fe15c98072469b60495c0126b506aab71c8))
- Help docs: scopes of tags, properties and templates (#136) ([7eeab01](https://github.com/yannicschuller/flowplan/commit/7eeab01c9b45ac71f899dbb19460482ae71429db))
- Scopes in the interface: badges, scope choice, move step, templates (#136) ([f0e4597](https://github.com/yannicschuller/flowplan/commit/f0e4597d6f276841994f2b63377bc07c13d2f0ea))
- Help docs: session lifetimes and the apps staying signed in (#133) ([87ff428](https://github.com/yannicschuller/flowplan/commit/87ff428b1c1aec838739109def636a76d155d478))
- Sessions: the apps stay signed in; session lifetimes in the administration (#133) ([e13b619](https://github.com/yannicschuller/flowplan/commit/e13b6194ff4a79cd169c0d2849f46d8f599c54e8))
- App sign-in: hand over through the bridge, and never fail in silence (#109) ([23285fe](https://github.com/yannicschuller/flowplan/commit/23285fe9a9d68f00dcb420591820ba53b3ac7399))
- Backups via SFTP and restore on the setup screen (#128) ([df18e7b](https://github.com/yannicschuller/flowplan/commit/df18e7b6bff07332cafa275a3d49cb100b40e1ac))
- SDKs: scope fields and the new scope actions (#136) ([724bdb3](https://github.com/yannicschuller/flowplan/commit/724bdb3c40578a2e1fa6165c0b6c61da741adfdf))
- Teamspace-scoped tags, properties and templates: schema and server (#136) ([1b43053](https://github.com/yannicschuller/flowplan/commit/1b4305379a4cbb9db54229bf882dabd50ca30a3a))
- Help docs: created/edited time, card properties, My templates ([35c7f32](https://github.com/yannicschuller/flowplan/commit/35c7f32837d666e25cf6b73f640f2e9a21782f0d))
- Template gallery: "My templates" category for saved templates (#132) ([3c20fa7](https://github.com/yannicschuller/flowplan/commit/3c20fa762e3640ca8761cf3c3c30d3f2ab808cc2))
- Board WIP limits save on Enter and when the panel closes (#131) ([f1c34c9](https://github.com/yannicschuller/flowplan/commit/f1c34c94ec69f396685bdcfa55db038d83b20f6d))
- Board and gallery cards show every filled property (#130) ([868c2bc](https://github.com/yannicschuller/flowplan/commit/868c2bc524b8d4fb66b654767213a37bed63c7fe))
- Formulas and rollups read Created/Edited time as ISO instants (#129) ([b035d97](https://github.com/yannicschuller/flowplan/commit/b035d973a15136bfa8135469a58e45c934f86987))
- Formatted text in database text properties (#126) ([e44e493](https://github.com/yannicschuller/flowplan/commit/e44e49380b103ef830411569386aadcee34865f3))
- Back and forward in the interface (#125) ([e2fb5ff](https://github.com/yannicschuller/flowplan/commit/e2fb5ff0350788df50765a9dd9c7fd0e6871fc19))
- Translations: two trash messages in French and Chinese ([c98145b](https://github.com/yannicschuller/flowplan/commit/c98145b0da226aaf55039136369fb1772bf00d4f))
- Help docs: trash, permanent deletion and retention period (#123) ([915b02d](https://github.com/yannicschuller/flowplan/commit/915b02d8f9f0f759bbea71a385d032e4e2346132))
- Trash: delete permanently, empty trash, retention period; aligned icons (#123, #124) ([09a853d](https://github.com/yannicschuller/flowplan/commit/09a853dbc9e5d509cc66fe8222297d96e3421d26))
- Import from Microsoft Word; refuse .doc and OneNote with what to do (#122) ([bf1a02e](https://github.com/yannicschuller/flowplan/commit/bf1a02ed3619c19083a20ab33420523f4e73d5a6))
- Hide keyboard on phones for records and every other text field (#120) ([bcb20aa](https://github.com/yannicschuller/flowplan/commit/bcb20aaa6bb548582afa9dca063e01558b72c2c8))
- Keyboard (#120): remove the ?kbdebug diagnosis again ([791fa71](https://github.com/yannicschuller/flowplan/commit/791fa71da6c6d164271d586524353d2018f75727))

## v0.8.10 – 2026-11-05

- Docked toolbar placed from the top while the keyboard is open (#120) ([2fb2904](https://github.com/yannicschuller/flowplan/commit/2fb2904a05b73730c9305a88cba05799a02379e2))
- Keyboard (#120): measure again for a second after focus; diagnosis stays in view ([ce69d10](https://github.com/yannicschuller/flowplan/commit/ce69d104fcf8b1344fc8f24123ab06a674b9cf46))
- Keyboard diagnosis on a real device (#120) ([ee2f4ea](https://github.com/yannicschuller/flowplan/commit/ee2f4ea7816f77f96569be673542e479670a8596))
- Help: questions in Chinese, Japanese, Korean and Thai ([e073f22](https://github.com/yannicschuller/flowplan/commit/e073f22064606ca69606a6c3ff298691ac04890a))
- Phones: the formatting toolbar docks above the iOS keyboard (#120) ([52087bb](https://github.com/yannicschuller/flowplan/commit/52087bb3d47941d80376940fc031c0b5a306af8e))
- Ask AI: Chinese, Japanese, Korean and Thai questions find their documents ([d83aa94](https://github.com/yannicschuller/flowplan/commit/d83aa94e4ed10ea7e23867ea2bde634fb2be6cc1))

## v0.8.9 – 2026-11-05

- Administration → Storage: usage parts in the page's language (#121) ([922f8d6](https://github.com/yannicschuller/flowplan/commit/922f8d667781a6b4b5568c79fe931964aae4a6a0))
- Chinese: switching profiles is 切换账户, as in the apps ([144e10e](https://github.com/yannicschuller/flowplan/commit/144e10e61fbbebe08d0a62b142e7807e32bd5b95))
- Add the /ship, /release, /app-release, /security, /deps and /language skills ([4bf3434](https://github.com/yannicschuller/flowplan/commit/4bf34349afa7d77f1ce6f89ae16fe495ec67ebc2))
- Help docs: Chinese (Simplified) text recognition, desktop spell checking languages ([13477c0](https://github.com/yannicschuller/flowplan/commit/13477c011ee811ea74e9c5fbe68621f7d8ee5489))
- Simplified Chinese text recognition for scans (opt-in) ([f250dc3](https://github.com/yannicschuller/flowplan/commit/f250dc3512fed99b4b8665c889530395ed154af2))
- Image: Debian security updates, no npm/corepack at runtime, Litestream 0.5.18 ([9166046](https://github.com/yannicschuller/flowplan/commit/91660469c1bd76ebb8c20c78692dc2a64cf979ea))
- Make test assertions clearer to CodeQL and cover link schemes in web clips ([ca9f6f7](https://github.com/yannicschuller/flowplan/commit/ca9f6f7182e7b23b26b442ac3d6b6eb38725a11e))
- Find task lists and SVG roots in linear time ([049d445](https://github.com/yannicschuller/flowplan/commit/049d445b4199a054028205dd2378aeb37299a9ce))
- Tests: markup taken from untrusted sources goes back into HTML escaped ([2074cea](https://github.com/yannicschuller/flowplan/commit/2074cea4601437fafe163daf9fa632ac4d2771a8))
- Link the iPhone and iPad app in the App Store instead of TestFlight ([20bfbaf](https://github.com/yannicschuller/flowplan/commit/20bfbaf398f6fba9531ca5b356bbce45f77314bb))
- SSO: the group refusal and the generic sign-in error follow the page language ([79621fa](https://github.com/yannicschuller/flowplan/commit/79621fa93e86a3f4c0a6211a9bf8666dd8934faa))
- Help: copy records (#119), hide the keyboard (#120) ([fa55b3b](https://github.com/yannicschuller/flowplan/commit/fa55b3b962ef7b2f835d5638abd1d70cdd8fc9a7))
- Database view: import the Copy icon after the merge (#119) ([d5ccc2f](https://github.com/yannicschuller/flowplan/commit/d5ccc2f1926c63c2a691264efccc089eab45caef))
- Copy selected records to the clipboard as a table (#119) ([cc8147b](https://github.com/yannicschuller/flowplan/commit/cc8147b1498d6a20751f69749d26f8a53ab09e8c))
- Editor: "Hide keyboard" at the end of the docked toolbar on touch phones (#120) ([127a591](https://github.com/yannicschuller/flowplan/commit/127a591e3e75e626de0a7c1931c422b2ab8c6b9b))

## v0.8.8 – 2026-11-05

- Help: convert a table to a database (#118) ([cceb5fb](https://github.com/yannicschuller/flowplan/commit/cceb5fb864028b6be1dfafc7aec9b97d9d1d73ae))
- Tables: "In Datenbank umwandeln" turns a table into a database (#118) ([1416dbb](https://github.com/yannicschuller/flowplan/commit/1416dbb1a82a30b6b16d216db279c1a60097403b))
- Help docs: AFFiNE templates and row databases (#116, #117) ([49705ab](https://github.com/yannicschuller/flowplan/commit/49705aba20f563b8418853217cd18c10f0856b76))
- AFFiNE import: templates become workspace templates; row documents land in their database ([060e0c2](https://github.com/yannicschuller/flowplan/commit/060e0c289d902b0313d1833f71e1a09124b88c24))
- Table of contents: a full-width page makes room for the open list ([bb74743](https://github.com/yannicschuller/flowplan/commit/bb747434d60640928f58ed863ffb907a1b1c1079))
- Help docs: Ask AI panel layout ([071cb51](https://github.com/yannicschuller/flowplan/commit/071cb513023db0791e0a95de7a692ea480051c5a))
- Ask AI panel: the page lays out for the room beside it (#59) ([f89336e](https://github.com/yannicschuller/flowplan/commit/f89336e1a714db01d4e8bb6785845a55a0221cc0))
- Help docs: My activity widget (#114) ([b7f56f2](https://github.com/yannicschuller/flowplan/commit/b7f56f271adb93b6442c0fe4dfb2ac86ad9dd9c6))
- Home page: "My activity" widget – own pages created and edited (#114) ([da2d468](https://github.com/yannicschuller/flowplan/commit/da2d46834cf589dfeeab88fa17d49a371ff31451))
- New page: "From a template" opens the template gallery (#112) ([a6a4713](https://github.com/yannicschuller/flowplan/commit/a6a471362d2cd133bd3c4b60f0dbb764e12c419c))
- Editor: no page hint over a lone code block (#113) ([0202583](https://github.com/yannicschuller/flowplan/commit/0202583b08e9123265dd6bcf130bef34ebd67950))
- Admin live figures: response time (p95, 1 h) as the sixth number ([1770203](https://github.com/yannicschuller/flowplan/commit/1770203d40a30301939481defe5769fef9212db4))
- Help docs: draw.io diagrams (#110) ([46cd561](https://github.com/yannicschuller/flowplan/commit/46cd561d03d04afd20a2f8e08eba7ae075a64fc1))
- Help docs: sign in in the browser from the apps ([4e4e152](https://github.com/yannicschuller/flowplan/commit/4e4e15232cf12ef5b59a8eac419679f1c98a0bd1))
- Documents: draw.io diagram block (#110) ([6df3cd5](https://github.com/yannicschuller/flowplan/commit/6df3cd5ba6b46c7c2f592c8fbb747dfad6c52361))
- Sign-in: "Im Browser anmelden" in the mobile and desktop apps (flowplan-app#5) ([b083873](https://github.com/yannicschuller/flowplan/commit/b083873faef93e257a68d0f82ec3f20a738d4ee7))
- Add the /issue skill: triage and work through issues and PRs ([e54a2fd](https://github.com/yannicschuller/flowplan/commit/e54a2fdd987253100e00f4083d65ab5aa26c7d12))
- Racks: cables between facing ports run straight across (#111) ([48d3010](https://github.com/yannicschuller/flowplan/commit/48d3010b18ba37225e893fe49b56a58cae749f96))
- Help docs: record versions in the API (#104) ([fd5ad32](https://github.com/yannicschuller/flowplan/commit/fd5ad32fdf36b6650aa70a02063c64c8ab144d02))
- Database: quick edits of a new record no longer fail on a stale version (#104) ([5ee4411](https://github.com/yannicschuller/flowplan/commit/5ee4411f6caa359d9f22ae46e34d27d3e42d164c))
- Copy images on mobile, no pinch-to-zoom in the apps ([bac55e5](https://github.com/yannicschuller/flowplan/commit/bac55e58993c27d73158958f980af3810c13112c))

## v0.8.7 – 2026-11-04

- Test: the row queue does not depend on timing after a failure ([24be621](https://github.com/yannicschuller/flowplan/commit/24be6217a61821b0d17bba9172112f32f2245d81))
- Phones: a database table no longer pushes the whole page sideways (#98) ([c3629b6](https://github.com/yannicschuller/flowplan/commit/c3629b67947ce0a529490d6f49437eae51d0ebee))
- Database: quick edits of one record no longer fail on a stale version (#104) ([012b89e](https://github.com/yannicschuller/flowplan/commit/012b89e514da39ada5fb3b8501bb7aee663eb498))
- Help docs: the new whiteboard toolbar ([126a685](https://github.com/yannicschuller/flowplan/commit/126a68536f429c8099ca6fd779a1d9329eb1ba96))
- Whiteboard: a short tool rail, a "+" panel, moderation top right ([e40d476](https://github.com/yannicschuller/flowplan/commit/e40d476c4144e0e5f1b7650511f12d6571038c09))
- FLOWPLAN_SETUP_TOKEN: the first account only with the setup link; admin group matched literally ([02ea651](https://github.com/yannicschuller/flowplan/commit/02ea65149ad59e4754ebc0e54a7616a3536a88e0))
- Visual baselines from ubuntu-latest ([5ce6bed](https://github.com/yannicschuller/flowplan/commit/5ce6bedd74f6f8b69ecbeec38eae5349f002bf7e))
- Visual baselines: new start page shots to come from the runner ([ae733d2](https://github.com/yannicschuller/flowplan/commit/ae733d2db7832b0d3e711e1c52c0d58da75e344b))
- Visual baselines from ubuntu-latest ([d6b17cf](https://github.com/yannicschuller/flowplan/commit/d6b17cf875a673e213a7126ba8fbb98e1bcd5739))
- Security incidents: space below "Nichts offen"; fixed edit times in the visual seed ([890122f](https://github.com/yannicschuller/flowplan/commit/890122fc1a4805aacd1893f6d65ee1c8b6ebe3fd))
- Browser specs: catch up with the current app, fix what they found ([6c84d9e](https://github.com/yannicschuller/flowplan/commit/6c84d9e7eccb9596724ccce550495e7b234b177e))

## v0.8.6 – 2026-11-04

- Tests: stable SCIM paging order and a push-status test free of same-millisecond races ([7b9f485](https://github.com/yannicschuller/flowplan/commit/7b9f48582997c8c91045f25669e0a37e8452af14))
- README: architecture diagram as an image, so it shows in the GitHub app too ([a82237c](https://github.com/yannicschuller/flowplan/commit/a82237c0d57a03e0d80d1246cbea950dfb55a8c0))
- Scripts to rebuild the website and docs media from a fresh instance ([2742668](https://github.com/yannicschuller/flowplan/commit/2742668b53e70e2c6821e66ba4df04165b5c51af))
- Housekeeping: remove dead code, styles and dependencies ([a6f9e94](https://github.com/yannicschuller/flowplan/commit/a6f9e94a068e43c22db77b6dc2344e8708b0f94a))
- Restore next-env.d.ts ([8fe108b](https://github.com/yannicschuller/flowplan/commit/8fe108b0aa3c41b188506fac5bee00493d1b1cf2))
- Chinese: measure words for counted records and members ([71dbf03](https://github.com/yannicschuller/flowplan/commit/71dbf03acf245303e6fe8891b4380cd40b617df7))
- README: link the move-instance guide ([1b38074](https://github.com/yannicschuller/flowplan/commit/1b380748557df1db00973c3254c412b1cf8dcb01))
- Help docs: About Flowplan page and the new variables ([6fd6083](https://github.com/yannicschuller/flowplan/commit/6fd6083a9e8dc3ae7102f2264eaace0cfda00a29))
- README: About Flowplan page, instance move, FLOWPLAN_SOURCE_URL and FLOWPLAN_HIDE_SPONSOR ([c700e75](https://github.com/yannicschuller/flowplan/commit/c700e75cd282b5ec5f17ccb666e25283c02daf4e))
- README overhaul: hero GIF, screenshots, comparison, FAQ and sponsor section ([c519821](https://github.com/yannicschuller/flowplan/commit/c5198210c12bfb5d00dd4b7dfacf0d262cc76b83))
- Settings: About Flowplan with version, licence, source and a sponsor link ([6142992](https://github.com/yannicschuller/flowplan/commit/61429920c579f293e0b27c103dfa1c57ba7caa3e))
- Chinese: complete the catalogue and polish terms ([55ddc5b](https://github.com/yannicschuller/flowplan/commit/55ddc5bb4deb5851b1192e18004330527c8cc613))
- Show the GitHub Sponsors button ([9e4206a](https://github.com/yannicschuller/flowplan/commit/9e4206adcb0dade8a3eea7832aeb9331a247ff8e))
- Add a pull request template and a code of conduct ([db77c3a](https://github.com/yannicschuller/flowplan/commit/db77c3a7bafe4ccc53ffe708126388953792cb27))
- Accept the Chinese content reference in AI property prompts ([da87388](https://github.com/yannicschuller/flowplan/commit/da87388a22eb0c8690a654a592c35b4a8114651d))
- Visual baselines: sign-in methods in the account settings (#101) ([7b0197f](https://github.com/yannicschuller/flowplan/commit/7b0197f27b046ffc4377024cce79a5c141cbb149))
- Administration: move a whole instance to another server ([b214e0e](https://github.com/yannicschuller/flowplan/commit/b214e0e98efb03b852e156b19d60612f419a0489))
- Help docs: OIDC account linking and account merge (#101) ([30abb16](https://github.com/yannicschuller/flowplan/commit/30abb1600b9fa1ed0b36e920dd3c91e9bff9598f))
- OIDC account linking: connect SSO to existing accounts, merge duplicates ([df2d8d0](https://github.com/yannicschuller/flowplan/commit/df2d8d0ee7fa7fe2bddb26ddbb065e2cf6b3e567))
- Phones: the drawer opens over the settings again on iOS ([7df2aba](https://github.com/yannicschuller/flowplan/commit/7df2aba5d1f6087c44c41cc993b34d4138c7921d))
- Help docs: dragging in databases (#100) ([76c5618](https://github.com/yannicschuller/flowplan/commit/76c5618d1023aab5dc47a429f98ffc8574ae92f6))
- Database dragging with pointer events: closed hand for the whole drag ([a9c155a](https://github.com/yannicschuller/flowplan/commit/a9c155a17b26b611b360ea6b736697565ca3ca12))
- Help docs: phone table scrolling (#98) ([a3afe76](https://github.com/yannicschuller/flowplan/commit/a3afe767d061d6f56a566b889c81d705566bb6f9))
- Let tables scroll sideways on phones under a wide first column ([7755bf5](https://github.com/yannicschuller/flowplan/commit/7755bf55f0b5f7de97a722391c86237ab6464f8b))
- Whiteboard: closed-hand cursor while dragging the board with the middle mouse button ([c374e0e](https://github.com/yannicschuller/flowplan/commit/c374e0e1ebb1babc9427e371f4acb301e3a22c08))

## v0.8.5 – 2026-11-03

- Help docs: code block preview, line numbers and collapsing (#92–#95) ([28c0d6c](https://github.com/yannicschuller/flowplan/commit/28c0d6cef9640af573a67bcbe92282b45e717ef8))
- Chinese catalogue: sorted like the other catalogues, new texts listed (falling back to English) ([f1fe30c](https://github.com/yannicschuller/flowplan/commit/f1fe30c65ed8722cf1904a1fda5e4d5621903f3e))
- Code blocks: preview, line numbers, collapse; Mermaid imports show the diagram ([5aae059](https://github.com/yannicschuller/flowplan/commit/5aae059aac5f24a8b63d916eb49273fd487b3a53))
- Sidebar state is schema 87 after merging the rack planning (86); help docs ([2c5e36d](https://github.com/yannicschuller/flowplan/commit/2c5e36d96c05296432ee311793e45bca762e1f07))
- Help docs: code languages and rack planning (#90, #91) ([e502c50](https://github.com/yannicschuller/flowplan/commit/e502c502aa640fad4052c51d5caafa1f43dff352))
- Remember folded and unfolded sidebar items per person (#97) ([04d422f](https://github.com/yannicschuller/flowplan/commit/04d422f3231ab3556a67a1ff13214fd2282b88c1))
- Show the linked page's own icon in links and lists (#96) ([27eafbc](https://github.com/yannicschuller/flowplan/commit/27eafbc43c8d1b33b9c60220b9c6fddfdf3a45c0))
- Whiteboards: rack planning with devices, ports and cables ([a3df91f](https://github.com/yannicschuller/flowplan/commit/a3df91f9e0ea7ac31a83870aa0ddde4f49b382bb))
- Code blocks: Shiki highlighting for every VS Code language, searchable picker ([1cbc31c](https://github.com/yannicschuller/flowplan/commit/1cbc31c7ceddf84a644ad9e6e0d49f9162e06016))
- SDK and help docs: Chinese as an interface language (#89) ([74706a4](https://github.com/yannicschuller/flowplan/commit/74706a4092923b2d2c9ab559931aff473f2dc8d7))
- Chinese catalogue: last review fixes, drop the stray node_modules link ([6bc2e60](https://github.com/yannicschuller/flowplan/commit/6bc2e6012306ffdb41fb6dc2cc6ff48cdecf2e28))
- Review fixes for the Chinese catalogue ([f8faab7](https://github.com/yannicschuller/flowplan/commit/f8faab78419c3022bdac0773563f80a0ff9333b8))
- Add Simplified Chinese as an interface language ([391ce38](https://github.com/yannicschuller/flowplan/commit/391ce38f9fe23cd747a02cfbde8f770055a6ba57))

## v0.8.4 – 2026-11-02

- Help docs: links to blocks (#88) ([2a63d2b](https://github.com/yannicschuller/flowplan/commit/2a63d2b2f97cadc3bb658e9735b47131903e8b03))
- Links to blocks: copy, paste, jump, and keep them through imports and exports ([2940658](https://github.com/yannicschuller/flowplan/commit/29406588a2d0963556666ed7b6ecfcfd635eef8d))
- Help docs: AFFiNE docs from database rows (#82) ([c7e7adf](https://github.com/yannicschuller/flowplan/commit/c7e7adfd0e4f6419bc7551926e67d19838c060d0))
- AFFiNE import: docs created from database rows become the record's content ([c24a551](https://github.com/yannicschuller/flowplan/commit/c24a5517f0efed8d97a26f6765ea5364f54b006b))
- Visual baselines: collections section in the sidebar (#86) ([38d6d60](https://github.com/yannicschuller/flowplan/commit/38d6d60e0a358f74f381c15df3d03d8907276c22))
- Help for Ask AI: collections (#86) ([36c9651](https://github.com/yannicschuller/flowplan/commit/36c9651f2ea7714340684f0dad5efc533b12ce38))
- Collections: saved queries with AND/OR/NOT in the sidebar ([5484a09](https://github.com/yannicschuller/flowplan/commit/5484a09a205697278d9fcfdac96f212142ecca13))
- Editor: pointer cursor on task checkboxes, links and people ([ff54150](https://github.com/yannicschuller/flowplan/commit/ff54150e4140679ef42dc56adce62288e5fb6222))
- Help for Ask AI: block captions (#84) ([55ca13b](https://github.com/yannicschuller/flowplan/commit/55ca13b1e96ab2a8cda1dc116480d0b0d152eb23))
- Captions for images, tables and code blocks ([b125c61](https://github.com/yannicschuller/flowplan/commit/b125c61522e39180dca106ad5cf85aa83a64ae0f))
- Sidebar: space names stay left-aligned in Safari ([2870430](https://github.com/yannicschuller/flowplan/commit/28704300add93a1e60453e21e600b481bd950cc4))
- Locales: catalogue entry for the date clear button's new name ([624fe94](https://github.com/yannicschuller/flowplan/commit/624fe94a78b0ab1fd74979a451395ae1d875fdbd))
- Help for Ask AI: collapsible properties bar (#83) ([5ac29ac](https://github.com/yannicschuller/flowplan/commit/5ac29ac704d7c6f1bfb0b1145cf6d197064357ab))
- Page properties: 24 px tag remove targets; date clear button name ([a19658a](https://github.com/yannicschuller/flowplan/commit/a19658a9a9252e92f783029018e699d73dad20a8))
- Collapsible tags and properties bar under the page title ([35b9913](https://github.com/yannicschuller/flowplan/commit/35b9913f7a0ed6f6ced23e24e74049eab81ddc80))
- Help for Ask AI: AFFiNE import and limits (#82) ([05dff70](https://github.com/yannicschuller/flowplan/commit/05dff70d409898d836b1b890ce34fe5463775f8b))
- AFFiNE import: icons, attachments as blocks, column order, configurable limits ([e642a0d](https://github.com/yannicschuller/flowplan/commit/e642a0d7deb38ec95f6646ac270a94fc578d6f82))
- Whiteboard: pen colours show in the pen menu ([bc71c9e](https://github.com/yannicschuller/flowplan/commit/bc71c9e1c8989f6a77696b5a7d9bb1bc841888b1))

## v0.8.3 – 2026-11-02

- Help for Ask AI: database records in AI requests (#80) ([f109f57](https://github.com/yannicschuller/flowplan/commit/f109f571a34134018c21843cfd0d39bcfeab6136))
- AI reads the records of databases the person refers to ([16ceae5](https://github.com/yannicschuller/flowplan/commit/16ceae568b89c65d13cd9d0f26592ea10545727a))
- Help for Ask AI: tag multi-selects (#79) ([8a79b02](https://github.com/yannicschuller/flowplan/commit/8a79b02ba5ff4856f4eb842608d58e71fe244aa6))
- Multi-select properties with the workspace's tags as options (#79) ([6ca9acf](https://github.com/yannicschuller/flowplan/commit/6ca9acfbcffa01f7e33b3e4e98a3da639682fb3e))
- SSO: accept HS256 ID tokens; log why a sign-in failed (#78) ([796e828](https://github.com/yannicschuller/flowplan/commit/796e82838672b432c7c6ea692781af571f597c43))
- Page properties: the empty add button keeps its contrast ([2c9fa5c](https://github.com/yannicschuller/flowplan/commit/2c9fa5c03eede872ceab67ddcec3b1a3ff5ddfe8))
- Visual baselines from GitHub's ubuntu-latest runner ([87fee66](https://github.com/yannicschuller/flowplan/commit/87fee66bb7c73e7a1d102f68e63f6ef60efdcb48))
- Visual regression: "update" also pushes the baselines to a branch ([64d7139](https://github.com/yannicschuller/flowplan/commit/64d71391427174e9b2693cbd40b4fe620a373fb7))
- Tests: fake servers are unref'd instead of closed in after() ([ef5da67](https://github.com/yannicschuller/flowplan/commit/ef5da679d57c5077383d70bb312a9ec4452c1646))
- Workflows without the own runner ([fd841d9](https://github.com/yannicschuller/flowplan/commit/fd841d9117ff17c28c29cde838fc12a3f223032b))
- Docker image: a release newer than the beta is rolled out too ([9a8bb72](https://github.com/yannicschuller/flowplan/commit/9a8bb727431f05d157c4ecb7005c554e214c15cc))
- Docker image: deploy :beta on Coolify from the own runner ([24fe0d3](https://github.com/yannicschuller/flowplan/commit/24fe0d3eb228cabae00d76c07fb7cae4001f53ec))
- Contributing: CI and images run on GitHub's runners ([7d71a0a](https://github.com/yannicschuller/flowplan/commit/7d71a0a79e3416e3fd0f8960d85e3f8175fc793f))
- CI, releases and images on GitHub's runners ([7b4f81a](https://github.com/yannicschuller/flowplan/commit/7b4f81a9ea433a3cf2a1927aa726599dcefdf3c2))
- Docker image: build once natively, adapt sharp per architecture ([4fd09fa](https://github.com/yannicschuller/flowplan/commit/4fd09fa69c76c1aa8a58de801a75a7f5fbbe3130))

## v0.8.2 – 2026-11-01

- Help for Ask AI: current documentation ([f979658](https://github.com/yannicschuller/flowplan/commit/f9796582aed14a12b788ee6b36bb9f451eb440e2))
- Callouts: own emoji/symbol and colour ([6875249](https://github.com/yannicschuller/flowplan/commit/687524959ad1e5eeb5f358a2c8785420d6ba120e))
- Tags and custom properties for pages (#70) ([272f6f6](https://github.com/yannicschuller/flowplan/commit/272f6f69c435f2bc7c9c029134beffa44453c3a3))
- Record templates: placeholders, "apply template" by hand and by rule ([8a2ad6f](https://github.com/yannicschuller/flowplan/commit/8a2ad6f528d9cfef71d7ffa783c9b3e9a7b7d7ff))
- Documents: collapsible headings (#71) ([65b6877](https://github.com/yannicschuller/flowplan/commit/65b68774c7ee48c12be8c9f534180b8cdbc1d74c))
- AFFiNE import: large workspace files, no empty wrapper page ([32d930f](https://github.com/yannicschuller/flowplan/commit/32d930fd74b0902b6a57b9bd3326369404763125))
- French: review of the 0.8 strings (#74) ([5e73dd2](https://github.com/yannicschuller/flowplan/commit/5e73dd2d5956f1b3c9b5f6495cb06049ddb564a3))
- Records: "/" menu, text menu and outline stay at the text (#75) ([724c00b](https://github.com/yannicschuller/flowplan/commit/724c00bfdd34ee8b842cde9991488b20d3acd9db))
- URL, email and phone properties open as links (#67) ([cb3e28f](https://github.com/yannicschuller/flowplan/commit/cb3e28fcdb6ac138c0d35e53ac8d19855bfae7ba))
- Reading mode locks linked databases and other embeds (#67) ([009ad8d](https://github.com/yannicschuller/flowplan/commit/009ad8d6b91f847677a3af83aae0adb2c3123d3c))
- Sign-in pages: "Other server? Switch profile" inside the mobile app (#69) ([a086ac3](https://github.com/yannicschuller/flowplan/commit/a086ac358276107a5bb0cc36754df999598b64e8))
- Markdown export switched off: its last error no longer counts (#73) ([ac9cfad](https://github.com/yannicschuller/flowplan/commit/ac9cfadb96fe4fe5793133d8c610f565d0928ac0))

## v0.8.1 – 2026-10-31

- Tests: incident notifications wait for the report, not a fixed pause ([5c04493](https://github.com/yannicschuller/flowplan/commit/5c04493db5df65f8e7052d1c9ef6656dd741c0c3))
- Import from AFFiNE: workspace file and snapshot ZIP (#65) ([aae7900](https://github.com/yannicschuller/flowplan/commit/aae7900c735d12982c5645ef97232536944f46b8))
- Phones: the safe areas count once - no empty space at the top and bottom (#61) ([fb23a4a](https://github.com/yannicschuller/flowplan/commit/fb23a4a60138cd5fd94b9dc63102813c22bea0ae))
- Plain http in the local network: new ids work, the note names the apps ([0476f24](https://github.com/yannicschuller/flowplan/commit/0476f24f3a77ab3d9b54e54885de3a8f52d9443c))
- Admins choose how they hear about security incidents ([c64b23c](https://github.com/yannicschuller/flowplan/commit/c64b23c3be17b92c19b30276b61ef4810cf4bcbb))
- Signed out: the tab stops knocking at the server ([1aedbb5](https://github.com/yannicschuller/flowplan/commit/1aedbb5de90ec3b7958d9176f448f168cfa420c9))
- French: the security incident pages and contacts texts ([633108b](https://github.com/yannicschuller/flowplan/commit/633108b80d3670eac23e97fa7a09fe8508b4b6e8))
- Contacts: profile card, contacts menu, LDAP import dialog, mention card (#64) ([d75bfb4](https://github.com/yannicschuller/flowplan/commit/d75bfb4f9d2e309b12a66639f7f40e71c6fd2b09))
- Contacts databases: kind, LDAP import and sync, vCard, CardDAV (#64) ([48774e4](https://github.com/yannicschuller/flowplan/commit/48774e45753d3e5544871e89f5a1a7913fb67f72))
- Notifications in Telegram, Gotify, ntfy and Matrix (#63) ([09d6b4a](https://github.com/yannicschuller/flowplan/commit/09d6b4a6555d4dc7a406ffc26b84d8b308f2939d))
- Updates: an outdated stored copy reloads instead of a white page (#61) ([e1b97db](https://github.com/yannicschuller/flowplan/commit/e1b97db3490f9032020fb639959a3567af59e576))
- Help for Ask AI: current documentation ([bbd1a26](https://github.com/yannicschuller/flowplan/commit/bbd1a26780a0312abea1e17ac9acc61954c060b5))
- Ask AI: a side panel beside the page instead of a dialog (#59) ([92115d6](https://github.com/yannicschuller/flowplan/commit/92115d66917e417919e90d23f1a894edc5227000))
- Plain-http instances: styles and scripts load, no password in a URL (#62) ([b2d1510](https://github.com/yannicschuller/flowplan/commit/b2d1510a5499a08006d64b2e8a6fa7a285e953dc))
- Writing assistant: links existing pages while it writes (#60) ([58d476a](https://github.com/yannicschuller/flowplan/commit/58d476a38dee6c39af0f009f9a64d22c32ebf35a))
- Notebooks: the pen settings open under the gear, inside the window ([833306e](https://github.com/yannicschuller/flowplan/commit/833306e54d79161815b61184d3c9c98a7ac66a8f))
- Databases: new records are named after the kind of database ([f5230c5](https://github.com/yannicschuller/flowplan/commit/f5230c51bf2d11a37d0f69f517615165937ba645))
- Phones: the open drawer stays painted on iOS ([73de0ef](https://github.com/yannicschuller/flowplan/commit/73de0ef9585b284e7de782b5ae95d48b5621573d))
- Translations: no catalogue in the shared JavaScript ([3c28f0e](https://github.com/yannicschuller/flowplan/commit/3c28f0e1d5fce7b8de656b3bfd7fd1062ffa7e88))
- Security incidents: their own page with meaning and next steps ([78e707a](https://github.com/yannicschuller/flowplan/commit/78e707a20076f202c2046b10f247351d6b2a9395))
- Security incidents: details per incident ([d643d7d](https://github.com/yannicschuller/flowplan/commit/d643d7d3df4a46ffd85eea807e72635b52185317))
- Dependencies: nodemailer 10.2.1, marked 18.1.2, katex 0.19.1, next 16.4.3, isomorphic-git 1.44.6 ([abd8d41](https://github.com/yannicschuller/flowplan/commit/abd8d417682b05e6b9c0ec4d9acaa52268883933))

## v0.8.0 – 2026-10-30

- README: star history chart ([9dc1fc6](https://github.com/yannicschuller/flowplan/commit/9dc1fc6a9227a30e1aa5baefcc6fb4bcb6908e39))
- Settings → Sicherheitscheck: one's own account, shares and sign-ins ([b0b83e6](https://github.com/yannicschuller/flowplan/commit/b0b83e6c0d88dd89d93ad89faad3c2208aa4dfe9))
- Security observability: events, detection, alerts and a section for admins ([066f56f](https://github.com/yannicschuller/flowplan/commit/066f56f0f19e12c4bd36dd93825c5ce0c1ab40a9))

## v0.7.5 – 2026-10-30

- Block menu at the handle and a selection mode replace "Manage blocks" ([dda202b](https://github.com/yannicschuller/flowplan/commit/dda202b7bec5cc40bcded4cb69131d0362c039dd))
- Callouts without inner block handles; Mermaid line breaks allowed ([4b82cfb](https://github.com/yannicschuller/flowplan/commit/4b82cfb44ca2088d7c3403246b2c031245f11683))
- Tasks of a deleted record leave My tasks (#53) ([cd1cd48](https://github.com/yannicschuller/flowplan/commit/cd1cd48fff03033652c5d1cfd9d61516d13c7397))
- Test: time reports use the local day, not the UTC one ([f8180d4](https://github.com/yannicschuller/flowplan/commit/f8180d424ec649c05542d0c92ef1c1037e2fc1c3))
- Banners to click away once; active today; SSO admins in the user list ([ca1c7d8](https://github.com/yannicschuller/flowplan/commit/ca1c7d8780fe575368b3549b1c403f3e9b3d9760))
- Settings: the app no longer shifts up and leaves a gap below ([1df01dc](https://github.com/yannicschuller/flowplan/commit/1df01dc6a8f378f2ff39f66d079ff68223e2d922))

## v0.7.4 – 2026-10-29

- ⌘F / Ctrl+F: find on the page ([88966e6](https://github.com/yannicschuller/flowplan/commit/88966e6f33576e1b99048916d6b1f864678fe050))
- Published pages: show the outline beside the text ([be19778](https://github.com/yannicschuller/flowplan/commit/be197786ca0b3037309072c39e85ad40db38703a))
- Admin push status names the apps for iPhone, iPad and Android ([e4af103](https://github.com/yannicschuller/flowplan/commit/e4af1031032a721f22191de5ce7c0a5954fa7192))
- Phones: hint at the apps after signing in; Android download in settings ([6065933](https://github.com/yannicschuller/flowplan/commit/6065933928793f55d14e779084e33c3c323b00bd))
- Phones: the sidebar swipe no longer drags blocks along or gets stuck ([2d9db91](https://github.com/yannicschuller/flowplan/commit/2d9db9165711d3addb026a9f5243f4d6e2a2a49d))
- Phones: keep the left edge for iOS back, open the sidebar from just inside it ([abc6618](https://github.com/yannicschuller/flowplan/commit/abc66188773cf3b4d4242c907f2d8c86d4302fba))
- Phones: the page stays visible beside the open sidebar ([91bc58d](https://github.com/yannicschuller/flowplan/commit/91bc58dfed0ea11558357212d401ca6eae6dc67d))
- Phones: open the sidebar from the left – edge swipe and the button at the top left ([3ff60c3](https://github.com/yannicschuller/flowplan/commit/3ff60c32c7bc36e419cd50769999708ede165d40))
- Point to the iPhone and iPad beta on TestFlight ([69303bf](https://github.com/yannicschuller/flowplan/commit/69303bfbc4e626e50ccd1869dd5f0f434aad0986))
- Settings: errors under the field; blocking and deleting stay in order ([035f3db](https://github.com/yannicschuller/flowplan/commit/035f3db24ef7ff88215cc84946e3b113c6aa887c))
- Selects keep the choice on the iPhone (#51); table commands next to the table (#52) ([51acba7](https://github.com/yannicschuller/flowplan/commit/51acba7110a1c1b1073acdc2a6e9e0a5f80a47ea))
- Help for Ask AI: current documentation ([1d08782](https://github.com/yannicschuller/flowplan/commit/1d08782fdab25ab0b6a6e599fae8f86fe197a550))
- Administration → Users: status filter as buttons; presence on phones ([e2c9daa](https://github.com/yannicschuller/flowplan/commit/e2c9daa071d97117d236bd6d7a1af7f185025d19))

## v0.7.3 – 2026-10-28

- Ask AI answers questions about Flowplan from the built-in help ([e43336d](https://github.com/yannicschuller/flowplan/commit/e43336d5518b5fcc4f67adba22c9946815bd8400))
- Administration: delete inactive accounts after a set number of days, with e-mails before ([6566a84](https://github.com/yannicschuller/flowplan/commit/6566a84767e052721ffb597afd7d7b7c06631438))
- Administration: see who is here right now and how long they have been idle ([650f3f2](https://github.com/yannicschuller/flowplan/commit/650f3f2a0921dbb061166b12930b716e37953c80))
- Sidebar: drag its edge to resize; no double home-indicator gap on phones ([ca477cc](https://github.com/yannicschuller/flowplan/commit/ca477ccc5f6a5885990032a4adca64984817527c))

## v0.7.2 – 2026-10-27

- AI ask on phones: the question field stays above the keyboard ([33a112b](https://github.com/yannicschuller/flowplan/commit/33a112b07372b3b67942e82943269b949daeb699))
- AI ask: the newest journal day for "the last …"; answers in Markdown ([4a8a9f0](https://github.com/yannicschuller/flowplan/commit/4a8a9f02004728d8bf51f5148a2a25a332305f99))
- AI: answers from thinking models reach the browser; a tidier ask window ([e871468](https://github.com/yannicschuller/flowplan/commit/e8714680bcbc06749b813450e1d0dfca685a0b79))

## v0.7.1 – 2026-10-27

- Whiteboard: the actions menu fits above the phone's tab bar ([7b04876](https://github.com/yannicschuller/flowplan/commit/7b048763fd67f2042a61d45c68d2942057bd0434))
- Whiteboards: two-person browser test for facilitation, layout and number fixes ([8ff8505](https://github.com/yannicschuller/flowplan/commit/8ff85058ef1fb8fa0988f438818978d7b3d3689a))
- Whiteboards: private mode, planning poker, timer music and gathering everyone ([1ca623b](https://github.com/yannicschuller/flowplan/commit/1ca623b13966f47777cc7033e7311255b9309153))
- Whiteboards: groups, minimap, frames panel, search, links, embeds, gallery, exports ([7aeb87a](https://github.com/yannicschuller/flowplan/commit/7aeb87a89abfdb5fd0bb20bbfe04d0eedb7398ef))
- Tests: AI on whiteboards and notes as records ([922cddb](https://github.com/yannicschuller/flowplan/commit/922cddbb19fbcd1b15aaa357512db630367dbf1e))
- Whiteboards: AI features and sticky notes as database records ([6e5e354](https://github.com/yannicschuller/flowplan/commit/6e5e3549fea8fcce27b21b5e03931302c76cefda))
- Whiteboards: shape libraries, diagram import, auto layout, prototypes and timelines ([44f3b55](https://github.com/yannicschuller/flowplan/commit/44f3b5503cbda0caa371d79310db26e92c4e8764))
- i18n: contexts for 12 more English words with two meanings ([6629e46](https://github.com/yannicschuller/flowplan/commit/6629e46842ceb0d73b6da3b31fb62dd84b8219c5))
- Tests: the Days tab by its exact name ([4fb9918](https://github.com/yannicschuller/flowplan/commit/4fb99185a68394feaef89a2cd00872dab4de4ba1))
- Tests: journal options now carry both day settings ([6847c44](https://github.com/yannicschuller/flowplan/commit/6847c44740a1c83797f671941e4e8a7af273a302))
- Journals: short sidebar, day navigation and month summaries (#49) ([9c79419](https://github.com/yannicschuller/flowplan/commit/9c79419cb6e44b296ee425bf0dfc7dadd6e6cc84))
- Tests: the view toolbar test translates like the app ([b4e0b14](https://github.com/yannicschuller/flowplan/commit/b4e0b14095a1b3e4e4d9915c8e043d711cc8bb9f))
- Let workspace owners reorder spaces in the sidebar (#48) ([2b5443e](https://github.com/yannicschuller/flowplan/commit/2b5443ea67f4ea785142e3f01dc9034340f0b27a))
- i18n: a context for English words with two meanings ([ff8fae7](https://github.com/yannicschuller/flowplan/commit/ff8fae73cb8520e76ef2729a791d8f64329aafff))
- Journal days: lazy creation, empty-day cleanup, sortable export paths, search/graph/count handling ([b4cff5d](https://github.com/yannicschuller/flowplan/commit/b4cff5d4cc64956b4f06b6a1bc159e3dce680493))
- French: review of the texts added in v0.7.0 (vous, terminology, delivery, Apple Calendar) ([022a1c7](https://github.com/yannicschuller/flowplan/commit/022a1c7435c0c6b26f50e162ea3931adc68333fc))
- Health details: version, commit and build time of what runs here ([5e86edd](https://github.com/yannicschuller/flowplan/commit/5e86edd297e6cd9510d0483cc2bb02df830dca20))
- CodeQL findings: entity decoding, table-cell ReDoS, escaping gaps ([525b602](https://github.com/yannicschuller/flowplan/commit/525b60220a67cf0ec28fde88132f3bd2f7df1809))
- Side panels: the table of contents moves beside them; the split drop zone always goes away ([5575972](https://github.com/yannicschuller/flowplan/commit/55759729a6e3824dab6e607c427803a3bcc12b66))
- Quick capture for the desktop app: targets, shorthand, saving with files, undo, AI suggestion ([980c1d5](https://github.com/yannicschuller/flowplan/commit/980c1d5d9f03ee7ae70c6213e2f8b0430f1c92db))
- Administration → Arbeitsbereiche: owners per workspace, search by owner, pages of 25 ([397c441](https://github.com/yannicschuller/flowplan/commit/397c4410d208446296c4c2aa10d2508ef2b71a51))
- On-device AI: Apple's model in the apps for the light AI actions ([3d502ad](https://github.com/yannicschuller/flowplan/commit/3d502ad9fb70dab13a532bf1de7342b0a419a985))

## v0.7.0 – 2026-10-26

- Captured tasks count at once; desktop offer also when the bridge is there ([46b1de3](https://github.com/yannicschuller/flowplan/commit/46b1de3e2d8c2d8c1f6274d7cb763af18081b595))
- Desktop app: spelling suggestions in the text menu, open pages there ([bba4efb](https://github.com/yannicschuller/flowplan/commit/bba4efb754a890b9d550c36e343125555f0d1619))
- Open tasks: no transparent strike-through under misspelled words ([19d3696](https://github.com/yannicschuller/flowplan/commit/19d36965b8f9029eed13733a8762af02231b6bad))
- View transitions: pages, screens and records, never in the way ([6fc6fdb](https://github.com/yannicschuller/flowplan/commit/6fc6fdb8d6ffbf57db6693bbf7b594e8b7a03258))
- Images load over a blurred placeholder in their final size ([aa9fd36](https://github.com/yannicschuller/flowplan/commit/aa9fd36a0f83cb79ae6a10f51ade866234842196))
- Phones: sheets swipe down to close, 44 px touch targets, steady figures ([1de1250](https://github.com/yannicschuller/flowplan/commit/1de12503b549aaf949a443c5c70dd082476c8729))
- Feel instant: optimistic changes, undo toasts, skeletons, cached revisits, prefetch ([0dcf9b3](https://github.com/yannicschuller/flowplan/commit/0dcf9b3fd5a9af2c391b8edfcf27c3591584df68))
- Relation picker: translate the match count ([15c1437](https://github.com/yannicschuller/flowplan/commit/15c143769540c6c9baf436531149caf5105acb44))
- Showcase generator stays out of the repository ([f580093](https://github.com/yannicschuller/flowplan/commit/f5800935ec5441cc685044b3e3d1a0065ebca792))
- Showcase workspace generator; archives carry settings, journals, ink and home ([8387705](https://github.com/yannicschuller/flowplan/commit/83877057b00351e3d90940817e0933a6542af882))
- Text menu on phones: follow touch selections and stay on screen ([1f811e1](https://github.com/yannicschuller/flowplan/commit/1f811e16822ba79204855e2e3793d0188e3f8e6e))
- App top: banners above the top bar take the status bar's room ([ed06883](https://github.com/yannicschuller/flowplan/commit/ed06883f2e04f5650f408f1415f417c1d5bb024c))
- Tests: time entries no longer fall into last week just after Monday midnight ([dc26bf4](https://github.com/yannicschuller/flowplan/commit/dc26bf446a642a77293be8a826cbff1961168aa1))
- Top bar: stop clipping the page emoji in the breadcrumb ([4d6a530](https://github.com/yannicschuller/flowplan/commit/4d6a5303a074fb930db7d4705497b02711e991d5))
- Offline in the iPhone and iPad app: the copy through the app's storage ([bba0aad](https://github.com/yannicschuller/flowplan/commit/bba0aad1f4cfc986430d88fb559f34bfe6b8518f))
- Idempotency keys for state-changing requests (schema 65) ([9f5274f](https://github.com/yannicschuller/flowplan/commit/9f5274fdba1fccc05e3160e540e6b2e3d8425652))
- Offline settings: name the iPhone and iPad app as the reason ([febf03f](https://github.com/yannicschuller/flowplan/commit/febf03f681d9529213053c693481b3828099c05e))
- Administration: push relay status – reachability, keys and deliveries ([f71fcd5](https://github.com/yannicschuller/flowplan/commit/f71fcd555d8595195e2242b1604e5a6579994d92))
- Offline: store the whole app, fail softly where a part is missing ([6a2cfc3](https://github.com/yannicschuller/flowplan/commit/6a2cfc33dbe35f39c41df092d2225a276a3212fe))
- Push: "Send test notification" with a result per device ([784cd01](https://github.com/yannicschuller/flowplan/commit/784cd01a7d8e5db5194e71f1661607c01e5b6b4e))
- README: handwriting, notebooks, home page and app notifications ([2e8f720](https://github.com/yannicschuller/flowplan/commit/2e8f720e7acff1a18c04bf28d78b59704ea34fdb))
- Customizable start page: widgets per person and workspace ([0dd792d](https://github.com/yannicschuller/flowplan/commit/0dd792ddb389da7a1d5387968bb2df0bb728c630))
- Push relay: Live Activity states the app's views can draw; schema 61 ([7e50aff](https://github.com/yannicschuller/flowplan/commit/7e50affcba9e4a3ab03fd79ea8b9c822281e73bc))
- Notebooks and handwriting: sheets of paper or PDF pages, drawing blocks, on-device recognition ([16e3e54](https://github.com/yannicschuller/flowplan/commit/16e3e5480bd59f374acd1fdfd522f5468073df94))
- Push relay: end-to-end encrypted push to the apps through push.flowplan.org ([8157669](https://github.com/yannicschuller/flowplan/commit/8157669669c9ac6970988078c4ea3dad295d4822))
- Ink toolbar: undo and redo hints per system, not a fixed ⌘ ([8147f6f](https://github.com/yannicschuller/flowplan/commit/8147f6ff423744c231a66d352241e54f404618dc))
- Write on PDFs with the Apple Pencil: a reusable ink engine ([b750d28](https://github.com/yannicschuller/flowplan/commit/b750d2815ab6573896393d8ed4abcb3a4ef10275))
- Foldables: the drawer closes when the window widens; docked tools and outline button clear of side insets ([6e3d86e](https://github.com/yannicschuller/flowplan/commit/6e3d86e164c3c891f1f1aa0945388db5e68cd908))
- Whiteboard record cards: dates and numbers in the reader's language and time zone ([4ccd0e7](https://github.com/yannicschuller/flowplan/commit/4ccd0e761b7f6562a14ac337778e8e7c848e53de))
- Keep dialogs, menus and the app shell out of the phone's safe areas ([c6586c5](https://github.com/yannicschuller/flowplan/commit/c6586c511649df983fdb9838afbae49e10b1b598))
- Mobile input: removing dates works on iOS, shortcut hints per device ([d805158](https://github.com/yannicschuller/flowplan/commit/d80515814912c762dbfdf349a482d0d19322ae9a))
- iPad app: shortcuts as key commands, pages in new windows; Pencil palm rejection, smoothed pressure, Scribble ([de85feb](https://github.com/yannicschuller/flowplan/commit/de85febfb5cc2ababf3f3268cdd53f5e050594fd))
- Tidy the SSO group mapping form in the settings ([37142e5](https://github.com/yannicschuller/flowplan/commit/37142e5a7007001c6cf3cb82cf16685c65992ec1))
- Notification buttons for the apps, CalDAV profile for Apple, native voice notes ([c9eb1b9](https://github.com/yannicschuller/flowplan/commit/c9eb1b9172f524e9f055bb46c2b80a5bd652198b))
- Mobile capture API: share extension, document scanner, Spotlight ([b1ced13](https://github.com/yannicschuller/flowplan/commit/b1ced133141ef8defa8fb96fdfa7daad47e731df))
- Capture options say whether the instance takes capture.share ([c67b6ab](https://github.com/yannicschuller/flowplan/commit/c67b6ab9c9b4a19f17e4a6cf9da5850ec93f462e))
- Widgets: tasks in a sensible order – overdue, today, upcoming, undated ([d748f02](https://github.com/yannicschuller/flowplan/commit/d748f0200eed043f40c10f7968f33e68817a32a1))
- Siri, Shortcuts and Focus filters: pages, search, workspaces, focus push rule ([66b3f44](https://github.com/yannicschuller/flowplan/commit/66b3f44fffe71bbcd72340901ac58720b4e11f12))
- Mobile widget API: capture.share for shares from other apps, recently opened pages ([6345ac3](https://github.com/yannicschuller/flowplan/commit/6345ac3a74786dc6d307934a08a8a62f689295cb))
- Phones: a swipe on the tab bar or top bar no longer moves the layout ([0b9c104](https://github.com/yannicschuller/flowplan/commit/0b9c104dfa8480058af03aa26e4ad7067020e245))
- Widgets: tasks are checked off by position and key, not the shortened text ([18e343b](https://github.com/yannicschuller/flowplan/commit/18e343bbd4f63e06534ad36247e4d58cad6e75f9))
- Test: draw the rough rectangle where the board is now ([ccd2bef](https://github.com/yannicschuller/flowplan/commit/ccd2bef4f847b54508233c21aeb7e5f968ab1230))
- Merge stable ai-database tests ([48d3129](https://github.com/yannicschuller/flowplan/commit/48d3129b0b52de154c5f7b5daf982fee4c7a2b93))
- Test: scheduled automations check the same slot twice, not a minute later ([2db3935](https://github.com/yannicschuller/flowplan/commit/2db3935e5f832dba7651ecbf6a7d8d03413ed172))
- Whiteboard: a phone layout with one tool bar, a tool sheet and one actions menu ([fb4029d](https://github.com/yannicschuller/flowplan/commit/fb4029db2e35d845c558daea4fb6eb8d5be6ab8f))
- Dependencies: nodemailer, katex, isomorphic-git, emojibase-data, @babel/parser ([df41bb2](https://github.com/yannicschuller/flowplan/commit/df41bb22f7739f91eabcdd0644e542bd76049b24))
- Only meaningful text is selectable; UI chrome is not ([922ef46](https://github.com/yannicschuller/flowplan/commit/922ef468ff01be7f6bc33fb29f7b0d1c90fbf109))
- SSO sessions last as long as the others; app devices survive a new sign-in ([fb2de78](https://github.com/yannicschuller/flowplan/commit/fb2de78b017c546538ade5628e15cad4df70111e))
- Tell visitors without a session less about the instance (#41) ([166d09c](https://github.com/yannicschuller/flowplan/commit/166d09c67ff587f558f802a03f674f7f706efba1))
- Mobile apps: configurable widgets, Live Activities and Shortcuts (server) ([782e115](https://github.com/yannicschuller/flowplan/commit/782e115a759e46ddf28d76b34b146aac72ec8cc8))
- Apps: a widget summary for instance administrators ([4065b2f](https://github.com/yannicschuller/flowplan/commit/4065b2fbceae456c46b6174dcd45dbd68052c219))
- Apps: "back" closes what is open, then goes up, not through the history ([0a41709](https://github.com/yannicschuller/flowplan/commit/0a4170959f3dbd6f8559af2063eb02e8ff1a5453))
- Administration: live overview and monitoring dashboard with usage statistics ([2946c76](https://github.com/yannicschuller/flowplan/commit/2946c7695c794eeab3065cad118bd4609757c51b))
- Settings: personal and connection sections on the building blocks; Webhooks get their own section ([9780301](https://github.com/yannicschuller/flowplan/commit/97803014efa171ba99794a37331dc6ca34fdb841))
- Locales: canonical order after the merge ([8dc4e7e](https://github.com/yannicschuller/flowplan/commit/8dc4e7ee072779f98012d347b721925e84b75fdf))
- Settings → workspace sections on the shared building blocks (phase 2, B) ([1d73063](https://github.com/yannicschuller/flowplan/commit/1d73063e60a77794fd457de11779582eb171f3c4))
- Administration: rebuilt sections with a status line, one home per setting ([e9d0902](https://github.com/yannicschuller/flowplan/commit/e9d09026fdc3e59f5d78a76f6ce4412d78653178))
- Settings and administration: tiles → detail pages (phase 1 foundation) ([74a164b](https://github.com/yannicschuller/flowplan/commit/74a164b45032376bdbb69d20511450b83447105f))
- Notifications for the desktop app: GET /api/notifications and its settings ([a898547](https://github.com/yannicschuller/flowplan/commit/a8985474e76050c1c11e959ce40bd980157e3002))

## v0.6.0 – 2026-10-22

- Quality budgets and visual regression tests; visible labels in accessible names ([c6494c4](https://github.com/yannicschuller/flowplan/commit/c6494c46a07881cf5c6f618ca4581cf63867f8fe))
- Browser extension and imports from Confluence, Evernote, Google Docs and Obsidian ([becd1cd](https://github.com/yannicschuller/flowplan/commit/becd1cd166715d60d0a6bd2658f660c5fc9d0f4f))
- End-to-end encrypted spaces for journals, passwords and sensitive notes ([f717479](https://github.com/yannicschuller/flowplan/commit/f717479705f8f39ebb143b27f7cf8e81e32f9eea))
- Webhook template tests wait for the automatic dispatch instead of a fixed pause ([1f8d418](https://github.com/yannicschuller/flowplan/commit/1f8d418d88f4dacd8dfafead3a4515e2e0bd0fa3))
- Block extensions (plugins) and custom domains for publications ([70c7618](https://github.com/yannicschuller/flowplan/commit/70c7618c69ba477b9442d56e1db8556068eff2da))
- Test: the global stylesheet stays balanced and free of merge markers ([b9aae03](https://github.com/yannicschuller/flowplan/commit/b9aae0339909a3015c861747c600fed562a5e693))
- Presentation mode, split view and custom keyboard shortcuts ([2becd79](https://github.com/yannicschuller/flowplan/commit/2becd79e784351065055ca23ceeed6f8edcfc4ba))
- Time reports with billing and an operations dashboard for admins ([0c9ce94](https://github.com/yannicschuller/flowplan/commit/0c9ce94b9b72f72f5b4401baa53d0f9da7091020))
- Offline copy keeps itself up to date (#40) ([7166c97](https://github.com/yannicschuller/flowplan/commit/7166c97b6e28965113dea43bd200e6ee547829aa))
- LDAP tests: allow 15 s per operation against the fake server ([cea4450](https://github.com/yannicschuller/flowplan/commit/cea4450745cbfe67e1878a9170fe3cdd6ce9c7dc))
- AI actions, cross-workspace Ask, weekly digest, related pages, meeting transcription ([43283b1](https://github.com/yannicschuller/flowplan/commit/43283b1401d0d70b2392183928e38e4f7b7abfaf))
- Calendar sync with Google and Microsoft 365, meeting notes from appointments ([bf64f68](https://github.com/yannicschuller/flowplan/commit/bf64f6840e8c17995af193ae5a927dc5a29d981b))
- Add SCIM 2.0 provisioning and LDAP sign-in with hourly group sync ([6d56bfc](https://github.com/yannicschuller/flowplan/commit/6d56bfca0208058ce907a5a9b3579e5c1e13a9e3))
- Remove a leftover merge marker from the stylesheet ([1f86405](https://github.com/yannicschuller/flowplan/commit/1f864053a6829d4d62c159ce8dc4c5f1136ae888))
- Add aliases for pages and records (#39) ([380e51c](https://github.com/yannicschuller/flowplan/commit/380e51c94924bd4b5c58e5d18109fc6a8005f200))
- Sync databases with GitHub and GitLab issues, both ways ([a879cde](https://github.com/yannicschuller/flowplan/commit/a879cdef51caa69b4db884d4f272fc5a7f095ce4))
- Webhooks: chat notifications for Slack, Matrix, Teams and Discord ([d28a332](https://github.com/yannicschuller/flowplan/commit/d28a332a90c31dd019b6725e27ffa5fc091490ec))
- Add e-mail inbound capture (mail-to-inbox) ([62d6063](https://github.com/yannicschuller/flowplan/commit/62d6063cb0d0104484052cbba6ae4cb4c169f543))
- Unified error presentation and a mobile bottom bar ([ca150f5](https://github.com/yannicschuller/flowplan/commit/ca150f57b1f9551b394be523a38e58e0051ce1be))
- Forms: conditional logic for all forms, pages, confirmation e-mail, team notification, drafts ([7ebd112](https://github.com/yannicschuller/flowplan/commit/7ebd11206985e1c112b1dc5f89935e921595ecf7))
- Add field-level permissions for database properties ([2081c32](https://github.com/yannicschuller/flowplan/commit/2081c3277678e487779fc1fe064a205f4f8fec9b))
- Add dashboard pages: a grid of configurable tiles ([e98adc6](https://github.com/yannicschuller/flowplan/commit/e98adc6c9b8d868eb66a4dc3d9d180abc100d7b2))
- Add page owners with review dates, scheduled record automations and repeating tasks ([ead02d4](https://github.com/yannicschuller/flowplan/commit/ead02d43d9f24a0915aeaa0a3df690a6d3d0edde))
- Database toolbar as chip popovers, pinned first column, keyboard rows, per-view record opening ([c174d3a](https://github.com/yannicschuller/flowplan/commit/c174d3a67774fad5c6bf7a6d3fa277df3c352f00))
- OpenAPI description of the API with generated TypeScript and Python clients ([5fde7b9](https://github.com/yannicschuller/flowplan/commit/5fde7b944f84c01c6ab2a4d843a923a7d7203b68))
- i18n: French for the sign-in code hint ([390044d](https://github.com/yannicschuller/flowplan/commit/390044def41adc1b2ffecbdfa4686e984e28df0f))
- Version comparison block by block with a word summary; shared facts file ([1b069b4](https://github.com/yannicschuller/flowplan/commit/1b069b45970ff2a86aad38050189730a4442b4eb))
- Export as Word, batch PDF with a table of contents, and EPUB ([8520859](https://github.com/yannicschuller/flowplan/commit/8520859828c1a37415f41787b72e221e6d651863))
- Workspace shell: command palette, shortcut overlay, settings split, tree a11y ([9f40afb](https://github.com/yannicschuller/flowplan/commit/9f40afb1b486243af19d01e35ed536f9c92c2540))
- Slash menu as a grouped listbox with recents; saving states and lib labels translated ([b80f451](https://github.com/yannicschuller/flowplan/commit/b80f451aa7fc9cdcb90fedf016c11d557c163295))
- App sign-in page shows the one-time code as text for the paste-code fallback ([d646c79](https://github.com/yannicschuller/flowplan/commit/d646c79ec4427b0ac6166dd0dbf53f8145b4fb95))
- i18n: French for the security notification kind ([ac51dad](https://github.com/yannicschuller/flowplan/commit/ac51dadf49d9f82f756410a11fd7f40dc3aa5155))
- Harden anonymous paths: upload budgets, unknown client address, journal PIN, guest links ([d75ebac](https://github.com/yannicschuller/flowplan/commit/d75ebace1d9962646ec1ba1795378db680d92948))
- Fix review findings: kept workspaces, paused Git export, Markdown notice, Ask rate limit, successor shifts ([979d716](https://github.com/yannicschuller/flowplan/commit/979d7169b08c4e9c860371bf92e2582d8d8684ba))
- Fix record-to-page file transfer, timeline arrow draw-in, reduced-motion check ([6e7c5da](https://github.com/yannicschuller/flowplan/commit/6e7c5dad4c760b45c2db8a044cc12478dc969cc6))
- Fix UI/UX review findings: English leaks, editor focus, database views, contrast, errors ([669900b](https://github.com/yannicschuller/flowplan/commit/669900bf279b1e21406fc51ac5502dea128284de))
- Fix review findings: AI block on page transfer, auto AI loop, leaving ghosts, i18n ([9c574ed](https://github.com/yannicschuller/flowplan/commit/9c574ed4df2f1d1c29d1b02a137bc81c5c8c7942))
- Editor: Backspace in an empty list item keeps the list whole ([ec78f93](https://github.com/yannicschuller/flowplan/commit/ec78f931dc224f841983947b7abc7dcdf524bdd3))

## v0.5.0 – 2026-10-20

- Release workflow: push with a deploy key through the rulesets, release an untagged version as it is ([7af5d69](https://github.com/yannicschuller/flowplan/commit/7af5d6967ac04540529c6a4880a9315f2f8138f0))
- Space Git export: internal addresses for listed servers with SPACE_GIT_ALLOW_PRIVATE (#37) ([9a5c2a9](https://github.com/yannicschuller/flowplan/commit/9a5c2a9262b6648fb79fd25be165707eb2322fab))
- Settings: space between setting groups again, AI access rule in one row ([b7a6e2d](https://github.com/yannicschuller/flowplan/commit/b7a6e2d340df43ff294c5848696bace51e9bb087))
- Release workflow: accurate comment on why only the owner starts it ([0f2b91b](https://github.com/yannicschuller/flowplan/commit/0f2b91b08c01d0390fe1b3159f30b23344d02f14))
- Docker image: the deploy secrets come from the environment production ([ae4c859](https://github.com/yannicschuller/flowplan/commit/ae4c8594f0e568e0f23d66f71a9fe48570d5d0df))
- CI: only the owner's own work uses the self-hosted runner ([b6d33a4](https://github.com/yannicschuller/flowplan/commit/b6d33a4a5868e7d4c37d1b9293e0462278debfd7))
- Browser test: turn a record into a page from its menu ([4e3d3ac](https://github.com/yannicschuller/flowplan/commit/4e3d3ac4e5cb4eab7aa817bbfab0db814915f038))
- Records: "Turn into page" – the reverse of "Move into database" (#29) ([93aacbc](https://github.com/yannicschuller/flowplan/commit/93aacbc6078c0ef3a569fba87812cad1b7f9a9ac))
- README and contributing guide: the Flowplan Discord ([69be787](https://github.com/yannicschuller/flowplan/commit/69be78755232c44198ef1f6ca30386ecd23e68f6))
- French: the reviewer's terminology and wording review from #36 (252 entries) ([48a9cc7](https://github.com/yannicschuller/flowplan/commit/48a9cc7de1ff9d13bf53f6da2fae54c91fd9110b))
- Error translations: drop entries both merges added ([6db8b47](https://github.com/yannicschuller/flowplan/commit/6db8b47cf421769cdbf32fb43d90752a53680260))
- Git export per space, set up by the space owner (#35) ([4bd4cfd](https://github.com/yannicschuller/flowplan/commit/4bd4cfd50323299ac49f64e7016ca11dcffa9cc0))
- French: wording from the review in #36 (Graphe, Centrer, tasks à faire, À pareille date, adhésion …) ([ef6cbd8](https://github.com/yannicschuller/flowplan/commit/ef6cbd8a646d90db98641a9d20345279cf7eb72b))
- SSO mappings always win; passkeys sign in without a code unless asked ([621b7ae](https://github.com/yannicschuller/flowplan/commit/621b7ae05cd323fe8c780b45958591cc7ece9b86))
- French: owners are « propriétaires », AI prompts « consignes », one form « par ex. » ([5d90a6b](https://github.com/yannicschuller/flowplan/commit/5d90a6b65d1e27ccc02529933486f0fdd4f06274))
- French readers no longer see German in e-mail status, edits since the last visit and server errors ([c551025](https://github.com/yannicschuller/flowplan/commit/c551025360afd00bed47c7749d2e9922485d2eeb))
- Timeline: the bar's date range reads in the interface language ([bce7096](https://github.com/yannicschuller/flowplan/commit/bce7096c76f0bf914ffb909e40c37d22ad4f264d))
- Browser tests: collapse animates only on real changes, users in fixtures skip onboarding ([a8f6618](https://github.com/yannicschuller/flowplan/commit/a8f661803ff644625f27d789ae87a36806956c09))
- Timeline links, due dates and the AI menu in every language ([74670c0](https://github.com/yannicschuller/flowplan/commit/74670c02ab7596dc928bd984efd61d1bf12c69d4))
- README media: new hero, board, timeline and AI captures ([28fd2e6](https://github.com/yannicschuller/flowplan/commit/28fd2e60cf1a0640e134b182b9b29aa45cdb4698))
- French for the read-only SSO mapping note ([6065024](https://github.com/yannicschuller/flowplan/commit/6065024518c5984e60f2ed5ec4f136a9b7422e60))
- Review fixes: SSO mappings only by admins, QR fallback, AI prompts without related data, 2FA data on account deletion ([5eb7cac](https://github.com/yannicschuller/flowplan/commit/5eb7cac5396959cd2bbea5d515fd54b6131ef774))
- French catalogue complete; i18n sync finds curried and survey texts ([bc1536a](https://github.com/yannicschuller/flowplan/commit/bc1536ae1e9be0e088a306b7b8c580c430a58663))
- README: clearer structure in both languages, optional AI, the new features ([6b04442](https://github.com/yannicschuller/flowplan/commit/6b04442b9796128aecd7d84b044af72ec6c3a832))
- Purposeful motion: things glide to where they moved, jumps flash, small feedback ([d59c2b8](https://github.com/yannicschuller/flowplan/commit/d59c2b80e6908be3732a119440be816e2ede7857))
- AI: "KI fragen" panel, AI properties and "Mit KI erstellen" in the interface ([2b6f7f5](https://github.com/yannicschuller/flowplan/commit/2b6f7f5e6dc45149eacb6db32ab1dc908ed87b74))
- AI writing assistant and summaries ([474e821](https://github.com/yannicschuller/flowplan/commit/474e821c09e6e81fd7c69876060e0e11a34cbadb))
- AI: ask the workspace and AI in databases (server) ([a1783cf](https://github.com/yannicschuller/flowplan/commit/a1783cff715babf934ce87bd6bd89349b35cf82a))
- Footnotes, editing a page as Markdown and right-to-left text ([4d8de57](https://github.com/yannicschuller/flowplan/commit/4d8de57450e3e75e26cd4d4d22d025bf9848f68a))
- Settings: the ZIP import mentions drawings becoming whiteboards ([731a3cb](https://github.com/yannicschuller/flowplan/commit/731a3cbd14ad10dd6bade0708430c25d57a39ada))
- One implementation for stored secrets; test runs clean up their data folders ([705cc70](https://github.com/yannicschuller/flowplan/commit/705cc705835be8e780d67ded4fed32436b7d0d28))
- Share links with password and expiry; two-factor sign-in with an authenticator app ([cf20e47](https://github.com/yannicschuller/flowplan/commit/cf20e4791c76eca300cd5b09e34612db02cac578))
- n8n community node n8n-nodes-flowplan; write tokens may register webhooks ([6bf48b5](https://github.com/yannicschuller/flowplan/commit/6bf48b50e213da8dbebe7e450261f33b997e9aa6))
- Documents: citations and a bibliography (Zotero-friendly) ([0f260af](https://github.com/yannicschuller/flowplan/commit/0f260af7d56dddfe9976ac9ba58f14e9d964abc0))
- AI settings in the administration, the personal settings and the share dialog ([c208b8e](https://github.com/yannicschuller/flowplan/commit/c208b8e0f3b465a80892a5075ccbdca1507e0fe7))
- AI core: providers, settings, sealed keys and what the AI may read ([ea1e766](https://github.com/yannicschuller/flowplan/commit/ea1e766400e2b18c1e6f23e36a7d6b1f793a22b1))
- Documents: show who wrote what ([ef158bb](https://github.com/yannicschuller/flowplan/commit/ef158bbdfb7d13941a919aef4f9d4a20688a442d))
- Timeline: draw dependencies, move successors along, critical path ([a63f9e6](https://github.com/yannicschuller/flowplan/commit/a63f9e67c0925219088648444d2d49a7f8ff7a3e))
- Whiteboards: import Excalidraw and draw.io drawings ([7f606f1](https://github.com/yannicschuller/flowplan/commit/7f606f1835478dd2af21d40c1af0601c5e674f00))
- .env.example: SSO groups can also be mapped to workspaces ([35e663a](https://github.com/yannicschuller/flowplan/commit/35e663a2fd7ccbad58798784351ca1ddfbd94f6f))
- Helm chart for Kubernetes ([93cd47c](https://github.com/yannicschuller/flowplan/commit/93cd47c869df93ac5f5ae1955a43736a2801757a))
- SSO groups map to workspace membership, roles and groups ([018cb8e](https://github.com/yannicschuller/flowplan/commit/018cb8ee9adaca10342d3c2d4afe5d1867e27e82))
- Optional AI instead of "no AI": wording for README, website and docs ([698b36b](https://github.com/yannicschuller/flowplan/commit/698b36b537e8aa91b1160665dfcdef95decad409))

## v0.4.2 – 2026-10-19

- Print view shows only content under a bar naming its author; sub-pages keep their sharing when a page becomes a record ([8f347f1](https://github.com/yannicschuller/flowplan/commit/8f347f1a6391cea0cba4deba184b18f09edcf216))
- Security review: close access gaps, abuse paths and resource limits ([cee66c0](https://github.com/yannicschuller/flowplan/commit/cee66c0ab2c70e161a07c7d850473748474df905))
- Notifications: sensible defaults per kind instead of everything everywhere ([420fb12](https://github.com/yannicschuller/flowplan/commit/420fb1269f65925e250de94f6342ff2b672aa7f2))

## v0.4.1 – 2026-10-19

- Encryption test waits until the upload is recorded ([64e868e](https://github.com/yannicschuller/flowplan/commit/64e868e102e0c0fc8930634c5b8f92289d6bd967))
- "Seen by" opens as a proper menu ([5e94b45](https://github.com/yannicschuller/flowplan/commit/5e94b45dbeb6ba0f1637222c4d69f515ccd0b81b))
- E-mail for shared pages; pending invitations that say something ([bee9cd1](https://github.com/yannicschuller/flowplan/commit/bee9cd1b36ddcccbfa96a4878cd5a6eca37a1a6c))
- Tab indents paragraphs and headings visibly again ([9639655](https://github.com/yannicschuller/flowplan/commit/9639655efbb330c5cf300d02dd3933ef05c08ac2))
- Share a page with a person without the whole workspace ([692c972](https://github.com/yannicschuller/flowplan/commit/692c972ebcc6943ad7c26b4a48405fe7f6077d49))
- Whiteboards in the Markdown export as SVG images ([e36d6ab](https://github.com/yannicschuller/flowplan/commit/e36d6ab0c3a64aebe40254afd9800c7c38596616))
- Export a whole space as Markdown; introduction for new accounts ([5d7e639](https://github.com/yannicschuller/flowplan/commit/5d7e639fb13ad89b933ab1e5124359648ad07cb3))
- Encryption at rest for the bucket, backups and exports ([41af8a4](https://github.com/yannicschuller/flowplan/commit/41af8a4646b60259f4b16b6e69895a48ef582922))
- Sign-in footer: one quiet line ([e613b88](https://github.com/yannicschuller/flowplan/commit/e613b8897cd850d9af541677660674ce2ee377dc))
- Sign-in and sign-up fit the screen without scrolling ([86877fc](https://github.com/yannicschuller/flowplan/commit/86877fc9839cbd68f54980410e4d7cbb65fdb38b))
- Scheduled Markdown export with comments and versions, pushed to Git ([99ee13e](https://github.com/yannicschuller/flowplan/commit/99ee13e804b8102bc1f524e9cf2f7fddb486ee9f))
- Stay signed in on this device; list and sign out own devices ([f107f4b](https://github.com/yannicschuller/flowplan/commit/f107f4b7c98f720ef51d7d1de76379db411c99e4))
- Pages move into databases; records export and print; localised manifest ([94d37cd](https://github.com/yannicschuller/flowplan/commit/94d37cdbdff0382a7a08498339b0ec7c28089e3d))
- Databases as note collections: kinds, frontmatter, capture ([29529c4](https://github.com/yannicschuller/flowplan/commit/29529c4018c8ac6148fe5cce0b98f9dbeca76e36))

## v0.4.0 – 2026-10-18

- Commits are co-authored by the maintainer and Claude ([0fbc896](https://github.com/yannicschuller/flowplan/commit/0fbc896742ab49f2108a155728553e4652ebcb91))
- Records in the graph and unlinked mentions; link texts follow renames ([a7b0da6](https://github.com/yannicschuller/flowplan/commit/a7b0da67ee1e219abfa3d15dbffb5621745d15b5))
- Offline check reads the German interface ([487813b](https://github.com/yannicschuller/flowplan/commit/487813bef3e2c85bf4a72f63233eddb7b44514d6))
- Callout kinds like GitHub alerts; records read like pages ([9ede2b1](https://github.com/yannicschuller/flowplan/commit/9ede2b14c3a26992eda365385abbd9482adc3df3))
- Offline copy opens after the sign-in expired ([d22aa86](https://github.com/yannicschuller/flowplan/commit/d22aa867ca2ccc112cedaa75de9dd654947cd61e))
- Browser tests: German API requests, account deletion and demo fixes ([c7e2ae0](https://github.com/yannicschuller/flowplan/commit/c7e2ae0d52b763c329f14ac34b710511269439ee))
- Layout fixes from a pass over dialogs on phones and desktops ([0d38c75](https://github.com/yannicschuller/flowplan/commit/0d38c7568f29664e7c9eb3eab7cf0137362291f7))
- A resting palm no longer disturbs the pen ([ec70e32](https://github.com/yannicschuller/flowplan/commit/ec70e320d90191821d07630d09342c1552fad340))
- Account deletion needs the password; trashed private records keep files hidden ([51b05ab](https://github.com/yannicschuller/flowplan/commit/51b05ab912085ca65e66255cdb5a092bea3021d7))
- Dependencies: minimum versions follow the installed ones ([2eeb1c2](https://github.com/yannicschuller/flowplan/commit/2eeb1c251713161ad2f6ab8a5ae3d2b42ad3ec16))
- Security: private records, journal PIN, API tokens, SSRF and print views ([c903d92](https://github.com/yannicschuller/flowplan/commit/c903d923acf0b2e433635e377b1acefe1cd39dfa))
- Dependencies: Next.js 16.4, sharp 0.35.5 and patch updates ([f12f7c1](https://github.com/yannicschuller/flowplan/commit/f12f7c14bb57d0bf7741a4e96f9b745641af543b))
- Records are linked like pages: @ finds them, Copy link, backlinks from texts ([b944f58](https://github.com/yannicschuller/flowplan/commit/b944f58fb8da43437e4a916e694746e206eb0756))
- Light and dark follow the device ([37d63c6](https://github.com/yannicschuller/flowplan/commit/37d63c692b2e386b745d7b56d1f6ed724d7c318a))
- Documents switch between reading and editing ([1429635](https://github.com/yannicschuller/flowplan/commit/14296352394a43a40d83ceaad38afd5b019931f6))
- Pages draw edge to edge and keep clear of the system bars ([a28a1f8](https://github.com/yannicschuller/flowplan/commit/a28a1f8668ecaedf62e8f558de9075dc5c6a767c))
- Drawing with Apple Pencil and other pens: eraser, pen-only drawing, double-tap ([1eecde6](https://github.com/yannicschuller/flowplan/commit/1eecde62fa96f9af4ed4554854ed6ad0ce35c684))
- Mobile apps get push notifications, widgets and the running timer ([42917e5](https://github.com/yannicschuller/flowplan/commit/42917e58492f76a16337681a3eb057183760bd86))
- People delete their own account in the settings ([795af1a](https://github.com/yannicschuller/flowplan/commit/795af1a91ee5fcea0bc6423f7d7f096d7a2f57a9))
- Mobile apps sign in with passkeys and SSO through the browser ([e354dc1](https://github.com/yannicschuller/flowplan/commit/e354dc1a9b9c5b4bfbc9c947890b60fb8dc11c14))
- MCP server for Claude, ChatGPT and other AI assistants ([ce20029](https://github.com/yannicschuller/flowplan/commit/ce200299b5892b8b96b5f508ba116f36ee35820c))
- Language menus with flags instead of side-by-side buttons ([f20dd76](https://github.com/yannicschuller/flowplan/commit/f20dd767dd1bc6d2fe5ab917ee38ef2426948c44))
- Docker images are built only for releases or by hand ([e62b127](https://github.com/yannicschuller/flowplan/commit/e62b1279bfffeb509e5e64e6a603dddd01d8a718))
- Print / PDF from the iPhone and iPad home screen app ([1c4e9c4](https://github.com/yannicschuller/flowplan/commit/1c4e9c46ed0c60a60cfae2d493961665b3efb6d3))

## v0.3.4 – 2026-10-14

- No reload loop when the language cookie disagrees with the profile ([a9542bd](https://github.com/yannicschuller/flowplan/commit/a9542bd9110c237c2147640b44488b0949d2914c))
- Coolify deploy webhook is called with POST ([d80c65e](https://github.com/yannicschuller/flowplan/commit/d80c65e351e0b1e4de5f30fa2a1190dbc6705841))
- Coolify deploy step shows Coolify's answer when it refuses ([0b17875](https://github.com/yannicschuller/flowplan/commit/0b17875e7f247e28ed80bfa47e10990d08ab4427))
- Administration announces a newer Flowplan release ([18ebeac](https://github.com/yannicschuller/flowplan/commit/18ebeacc31c7f309cc34063652e6440f58a1b87b))
- Sprint burndown counts days in UTC, independent of server time zone ([d2b97fc](https://github.com/yannicschuller/flowplan/commit/d2b97fc6dcfaeb9c20778bfb448cf3acc99b8533))
- French interface and language catalogues for further translations ([69060d9](https://github.com/yannicschuller/flowplan/commit/69060d94b61b309e766730cb06d0e1ce2d28b31f))
- Every beta image rolls out on Coolify automatically ([ecc9f95](https://github.com/yannicschuller/flowplan/commit/ecc9f95efdd97a767820de9163f9aa4788e4dbfe))
- Print / PDF opens quickly on iPhone and iPad ([ed5d57f](https://github.com/yannicschuller/flowplan/commit/ed5d57f6961e2b139d5bbc302c7668c89c62f007))
- French text recognition for scanned PDFs and images ([7ed63c6](https://github.com/yannicschuller/flowplan/commit/7ed63c63525b96c5212e6ec64ae05369e3c18256))

## v0.3.3 – 2026-10-14

- Desktop app signs in with passkeys and SSO through the browser ([0eececd](https://github.com/yannicschuller/flowplan/commit/0eececd08a2ddcc5a34bd96aa900ad8655941610))
- Desktop apps move to their own repository ([1749a1e](https://github.com/yannicschuller/flowplan/commit/1749a1eeb825a04dfa66137700326ffa56fec239))
- Desktop apps for macOS, Windows and Linux with every release ([60a336d](https://github.com/yannicschuller/flowplan/commit/60a336d856e487fcab6baed307d847ab408d1a39))
- Faster image builds; no images for Dependabot ([fd0cbf8](https://github.com/yannicschuller/flowplan/commit/fd0cbf84d9bd6fe4c5d561eaec82ce13b2cb5ce9))
- Faster printing in Safari; table of contents toggle hidden while the list is open ([95e3710](https://github.com/yannicschuller/flowplan/commit/95e37107e70bbae8d7d487b9f1d37575781f9d8b))

## v0.3.2 – 2026-10-13

- Self-hosted runner for own work; Dependabot and forks on GitHub's runners ([6593db7](https://github.com/yannicschuller/flowplan/commit/6593db7d378575cb457927a2b85b53420a015bae))
- Optional links to the operator's legal notice and privacy policy ([bc269bd](https://github.com/yannicschuller/flowplan/commit/bc269bd32b8b6e04f6e9353ff93f17b32cf9feec))
- Confirm the e-mail address before the first sign-in; admins delete disabled accounts ([7a249ca](https://github.com/yannicschuller/flowplan/commit/7a249cad22e7ce53a8aaf60db29475639529e411))
- README: screenshots and animations, logo, German version ([d1c7610](https://github.com/yannicschuller/flowplan/commit/d1c7610c57afc8ee48ba9aa973d3c4a0cf91c80f))
- Limits per person, a fixed language, and a redesigned administration and settings ([af74e45](https://github.com/yannicschuller/flowplan/commit/af74e455a72ac3dd7548c9d2e446d95db1e1ab43))
- Calendar weekdays in the reader's language ([a75ac26](https://github.com/yannicschuller/flowplan/commit/a75ac26d582558cafe977a33064f3485f2a3e856))
- An ended session goes straight to the sign-in page ([bf6178f](https://github.com/yannicschuller/flowplan/commit/bf6178fbb9c8d46fb754b344c7ac32e8f78ef4e5))

## v0.3.1 – 2026-10-12

- Print / PDF works in Safari ([31644cf](https://github.com/yannicschuller/flowplan/commit/31644cff397939254c774ed2386436cddce04609))
- Formulas from ChatGPT's web page, and turning text formulas into formulas ([a53f312](https://github.com/yannicschuller/flowplan/commit/a53f3127940eb7dbfb4007c979da236cf3ee6fc2))
- Vectors in space: 3D graphs that can be turned ([ad7fc4c](https://github.com/yannicschuller/flowplan/commit/ad7fc4c85250934362f19f1f92fd13ab738f50cc))
- Table of contents beside every document ([5ad46b8](https://github.com/yannicschuller/flowplan/commit/5ad46b86f898545508ed62a23e4cd6bd65354d54))
- Turn a line into another block type without losing its text ([662e0cd](https://github.com/yannicschuller/flowplan/commit/662e0cdf8d3d8aab2484430d2c8843eb49123165))
- Paste answers from ChatGPT with formulas, lists and tables ([0c647b1](https://github.com/yannicschuller/flowplan/commit/0c647b128236472f500ee27049c0bb2ff656a0a4))
- Default view per database ([f37e13e](https://github.com/yannicschuller/flowplan/commit/f37e13e86662f8f2632cffc6558acfe767e007d0))
- Administration shows the running version, commit and build date ([a75e9c0](https://github.com/yannicschuller/flowplan/commit/a75e9c07efb0f84170c0fd5f9c28729706ceeea8))
- Draw vectors: arrows in the graph block ([1e18f87](https://github.com/yannicschuller/flowplan/commit/1e18f877d87cfe9469511d48bf27e4b3d2e685b9))
- View tabs: rename, duplicate, reorder and delete by right-click or dragging ([9af7b0d](https://github.com/yannicschuller/flowplan/commit/9af7b0dc8fb974b649c628f347b0b95a2079ec4f))
- Copy/move dialog: segmented control no longer takes the global label layout ([44afa75](https://github.com/yannicschuller/flowplan/commit/44afa750a6888912661bc2e9be7fe752eae51800))

## v0.3.0 – 2026-10-10

- Survey builder redesign with autosave ([7191201](https://github.com/yannicschuller/flowplan/commit/71912016ec2d4f750bfb05de78ab8ada617e751a))
- Vectors in calculations: sums, dot and cross product, magnitude, unit vector and angle ([d9f6a04](https://github.com/yannicschuller/flowplan/commit/d9f6a0451ad046fd5acd6983cb820180cecf1b84))
- Copy and move records between databases ([40ab75f](https://github.com/yannicschuller/flowplan/commit/40ab75f04711568d4c48c1af38f628fed284b834))
- Add view: every display type as a card with a short description ([b69c6a5](https://github.com/yannicschuller/flowplan/commit/b69c6a5f74b9cbb810c8bbecf8f5308b0dd4bd4d))
- Fixes: no calculation hint before an existing result, images keep their context menu, form actions aligned ([6f305cf](https://github.com/yannicschuller/flowplan/commit/6f305cf4d95cb642422b78347c76949f0e78e213))

## v0.2.0 – 2026-10-06

- README: project tools, surveys and CalDAV; record templates test uses the new menu ([f571fbd](https://github.com/yannicschuller/flowplan/commit/f571fbda6d44f12078a1852f9af0c0e5533d502d))
- PRODUCT.md: survey builder ([541ad41](https://github.com/yannicschuller/flowplan/commit/541ad4147f6a9fec7a264d13854c092cefb5a294))
- Survey builder: surveys like SurveyMonkey, in any database, public or for members ([8da382f](https://github.com/yannicschuller/flowplan/commit/8da382fa8f9cc813e2055b27160b57af14cac061))
- Keep series occurrences open on record links; steadier browser tests ([21ead16](https://github.com/yannicschuller/flowplan/commit/21ead16fdee09dfd26e86914eb6a65f2af62888d))
- PRODUCT.md: optional project tools, CalDAV sync and paragraph restore ([8a57116](https://github.com/yannicschuller/flowplan/commit/8a571162f1b72718514bb3bda6422daa97decb7e))
- Version history: restore single paragraphs ([3765bcf](https://github.com/yannicschuller/flowplan/commit/3765bcff5efa10417ca85214b752fab145741ba4))
- Two-way calendar sync over CalDAV ([2895070](https://github.com/yannicschuller/flowplan/commit/28950700a1770f9cf8f3c4aa16c0b21009bc1950))
- Records from all databases in My tasks, with saved views ([0e7587e](https://github.com/yannicschuller/flowplan/commit/0e7587e442fd8f8da56696376cbc97ef0715a16b))
- Import from Jira and Trello into a new database ([0a0f69e](https://github.com/yannicschuller/flowplan/commit/0a0f69e23d9a741a70cd18fdca31980e40b55e7d))
- Git connection: commits and pull requests on records (optional) ([29c864d](https://github.com/yannicschuller/flowplan/commit/29c864df641749963289594f8f1d1ae60fd33344))
- Sprints: planning view with backlog, burndown and velocity (optional) ([3b88a4e](https://github.com/yannicschuller/flowplan/commit/3b88a4e8ea89ae985a799931a8bf61a37b148f20))
- Time tracking for database records (optional) ([577ad89](https://github.com/yannicschuller/flowplan/commit/577ad8956650cbd2b9cf25b63888758a645bd1ca))
- WIP limits for board columns (optional) ([da11139](https://github.com/yannicschuller/flowplan/commit/da11139e6edce1aed21ab6709f35261260130d0e))
- Subtasks and epics in databases (optional) ([87c2b65](https://github.com/yannicschuller/flowplan/commit/87c2b655ef2368108fa35b54985c970bd474cad0))
- Automations and status workflows for databases (optional) ([af11683](https://github.com/yannicschuller/flowplan/commit/af11683b2f97560a5c30d4a299bf16a640e07896))
- Ticket numbers: an ID property numbers records as WEB-123, linked in text ([fe81ef5](https://github.com/yannicschuller/flowplan/commit/fe81ef59b6ecb1bb503a15a0856645409bf9e6f8))
- SEO and GEO: only sign-in, sign-up and the template gallery are indexed ([e273f8b](https://github.com/yannicschuller/flowplan/commit/e273f8b5bc1564fc8f0940881da7528b4d3b2c2b))
- PRODUCT.md and tests: dashboards and the customer portal; metrics over formula properties ([97a7e5c](https://github.com/yannicschuller/flowplan/commit/97a7e5c6656ddca1ef04a194581ce85692678a74))
- Customer portal: form senders follow their request and talk to the team ([f76aa17](https://github.com/yannicschuller/flowplan/commit/f76aa17f2e86f71b9c4681c1ad682472cc1e53be))
- Dashboards: metric cards with a count, sum, average, minimum or maximum from any database ([e67cc9f](https://github.com/yannicschuller/flowplan/commit/e67cc9f7996bf0c1506f458939f96af88cecd623))

## v0.1.1 – 2026-10-05

- PRODUCT.md in English and up to date: open source, hosted and self-hosted, three repositories, German and English, sign-in options, calculating and graphs ([f6b4ff6](https://github.com/yannicschuller/flowplan/commit/f6b4ff63c4a6c8fa623bdefb3defc0e6e723152c))
- Safer uploads: photos lose their GPS location, types must match the content ([2df5d8b](https://github.com/yannicschuller/flowplan/commit/2df5d8bb28cb573ae28595f463604034d3f1fbcf))
- Calculation hint also reads formulas in the line (a fraction written as a formula) and inserts the result as a formula ([f0cc1af](https://github.com/yannicschuller/flowplan/commit/f0cc1afbfc92c44dd37b44b2d3dc07547cce5772))
- Function graphs in documents, editable live ([8cb9cb9](https://github.com/yannicschuller/flowplan/commit/8cb9cb9a3ca743a4d9a5365a2408e85d60106141))
- Security updates: DOMPurify, lodash-es and chevrotain (via Mermaid); nodemailer 10.0.13; Docker login and Buildx actions v4 ([324fda5](https://github.com/yannicschuller/flowplan/commit/324fda5170b1d584b9fd33abe6c306602d497260))
- Factor with roots and solve equations of any degree ([f6ceed2](https://github.com/yannicschuller/flowplan/commit/f6ceed2d61f06e3b76b719bf3281b2975c822fd7))
- Factor terms with several variables and solve equations with x in the denominator ([3b131f8](https://github.com/yannicschuller/flowplan/commit/3b131f8d1917ab81890e686ded20cbe79adbcfd4))
- Calculate in documents and mark up photos ([51d4fb4](https://github.com/yannicschuller/flowplan/commit/51d4fb43bdc8b364e775c69e1b0e634b2a0b150e))
- Sign-in on phones: logo centred above the card, no second logo, more room for the form ([3b06c11](https://github.com/yannicschuller/flowplan/commit/3b06c115c15262620eabb068ff08e462a16c01b6))
- Remove the last website remnants from the app ([80b0c56](https://github.com/yannicschuller/flowplan/commit/80b0c5637c4a4ad64a89f74a86933cc2f923070d))
- Move the website and the docs into their own repositories ([132edcc](https://github.com/yannicschuller/flowplan/commit/132edccf5bd3d115d5eef88184127776944ea063))
- Start page: GitHub link in the menu bar and on the open source note in the hero ([0891f90](https://github.com/yannicschuller/flowplan/commit/0891f90416b458aaf7614edc9902bd22ac0acde4))
- Release notes and CHANGELOG.md generated from the commits since the last release, each linked to its commit ([88c40a9](https://github.com/yannicschuller/flowplan/commit/88c40a92f79d185909d7446dfd43ab0f7cfb716b))
- Images: latest and version tags only for releases, beta for every other push; Release workflow (Actions → Release → Run workflow) raises the version, tags, writes release notes and publishes the image ([1afc087](https://github.com/yannicschuller/flowplan/commit/1afc0872341c41bf81593f353d94e9f6574cc230))
- Dependencies: next 16.3.7, nodemailer 10.0.12, yjs 13.6.33, @types/sanitize-html 2.16.2 (Dependabot) ([fe17b8f](https://github.com/yannicschuller/flowplan/commit/fe17b8f2becd8455627bfb76bd69655767b07800))
- Administration: sign-up switch at the top of Users (open or closed, saved right away); with sign-up closed the start page shows signing in only ([999561e](https://github.com/yannicschuller/flowplan/commit/999561ee232a57843a55130c9b57bb11d68b1b8d))
- E-mails and push in each person's language: the language of the last visit is remembered; notification summaries, invitations, test e-mail, footer and push text follow it ([d746664](https://github.com/yannicschuller/flowplan/commit/d7466647ad2575da2a375ef4d6315b286432c92b))
- Docs at English addresses (/docs/first-steps instead of /docs/erste-schritte), all links updated; old addresses redirect permanently ([e8fd526](https://github.com/yannicschuller/flowplan/commit/e8fd5268a6f4f6810257b258a2b482fd56ad285d))
- Demo in English for English visitors: editor tour, welcome page, guest name and workspace ([aa54c38](https://github.com/yannicschuller/flowplan/commit/aa54c38f2962ff68c5567f1e2508612072c7594f))
- Start page calmer: smaller headings, a short hero sentence, four links in the menu bar (no line breaks), shorter texts, fewer list items and tighter spacing ([3a9b83f](https://github.com/yannicschuller/flowplan/commit/3a9b83ff69bd229763183e0a2e44ad1da3249b7c))
- Template catalog in English (same keys, fields and formulas, with a consistency test); demo projects, whiteboard and journal in the visitor's language ([def89c5](https://github.com/yannicschuller/flowplan/commit/def89c52a8a0aa55c2da3993d09bb0f030c22c12))
- Content in the reader's language: the first workspace, new databases, journal day titles and copies are created in English for English readers; notifications are shown in the reader's language ([a44c135](https://github.com/yannicschuller/flowplan/commit/a44c135597263795b7e43a22ad273f16201fa16e))
- Formulas in English: error messages and the function reference with descriptions and examples ([2c4874c](https://github.com/yannicschuller/flowplan/commit/2c4874c897c396abc752fdcdf02ab149e32c6377))
- App in English, part 6: server error messages are shown in the reader's language (dictionary with a test that keeps it complete); block names in the editor ([99d90ac](https://github.com/yannicschuller/flowplan/commit/99d90ac3915729212180edf1d2a77e3783897007))
- App in English, part 5: templates, integrations, sharing, offline, calculations, math and Mermaid editors, synced blocks, graph, focus mode and other dialogs; published pages, template gallery and forms in the reader's language ([4b57f4b](https://github.com/yannicschuller/flowplan/commit/4b57f4b3a97df7872fa614401e88aead87e58762))
- App in English, part 4: administration, storage, journal (settings, templates, trackers, review); dates and numbers in the browser follow the page language ([7fe71c3](https://github.com/yannicschuller/flowplan/commit/7fe71c332bdb13ecca8c993f2fe3200211c8d60a))
- App in English, part 3: database chart, calendar, timeline, filters, forms, feed, formula editor and whiteboard; labels from lib (operators, rollups, formats, currencies) translated on display. Text menu no longer touches an editor that is gone ([c1e2b92](https://github.com/yannicschuller/flowplan/commit/c1e2b92d7d3664a6da26289f9eba7113a5afb967))
- App in English, part 2: editor, comments, database view, record dialog, tasks, media, export, push, voice notes, workspaces and more follow the reader's language ([d9e421b](https://github.com/yannicschuller/flowplan/commit/d9e421b23cfb3094de68cd14ac5271e7ffde86ca))
- Text menu opens only for mouse presses that began in the text: closing the block manager no longer pops it up over the block handles (fixed the mobile block-collaboration test) ([8f1474b](https://github.com/yannicschuller/flowplan/commit/8f1474bf02a36bd3e57ad35eeb6858dc591e650d))
- App in English, part 1: app frame (sidebar, home, header, search, inbox, trash, sharing, templates, page actions), settings, text menu; saving states shown in the reader's language ([7837b34](https://github.com/yannicschuller/flowplan/commit/7837b34e44e1b07316d8601c1bcb2bf87fbc7b45))
- PDF viewer with preview: uploaded PDFs become a card with the first page; a click opens a viewer with all pages, zoom and download (pdf.js in the browser), also from media, file properties and published pages; English docs are included in the production build ([4d517ae](https://github.com/yannicschuller/flowplan/commit/4d517ae4ae07cdb593ffe8f3f1884df671e186ed))
- Documentation in English and German: all 25 pages translated, language from the browser or the DE/EN switch, navigation and search in both languages; docs updated for sign-in with password and passkeys ([c8441b7](https://github.com/yannicschuller/flowplan/commit/c8441b7ae557b28d0c27a1b974e4415d6b45f825))
- Sign-in with e-mail and password and with passkeys; OIDC becomes optional. First account administers the instance, sign-ups by setting or invitation (confirmed by e-mail), rate-limited attempts, password reset by e-mail or admin link, admin right for local accounts, profile with name, password and passkeys; FLOWPLAN_LOCAL_LOGIN=false for SSO only ([33525c6](https://github.com/yannicschuller/flowplan/commit/33525c693dd6b71d74e3c6fef5cb88e12a3a7671))
- Notification settings: quick clicks are no longer undone by the answer to an earlier one ([d02c6c6](https://github.com/yannicschuller/flowplan/commit/d02c6c62000d5c53286a66e7dca1a366e72096d1))
- Dependency updates (Dependabot): Node 26 in the image and CI, katex 0.18.9, marked 18, mermaid 12, prettier 3.9.9, @types/node 26.6.3, GitHub actions checkout 7, setup-node 7, setup-qemu 4, metadata 6, build-push 7 ([5c73298](https://github.com/yannicschuller/flowplan/commit/5c73298f1ed1674f72beb5326c92beb15b51b363))
- German and English: language from the browser or the reader's choice (DE/EN switch, kept in a cookie); start page in both languages with a section on open source and self-hosting; sign-in and 404 pages translated ([d0127cb](https://github.com/yannicschuller/flowplan/commit/d0127cba6593c453d7d7884edbd405213f59c3df))
- Text menu opens reliably after selecting with the mouse or the keyboard (waits until the editor knows the new selection) ([6d79562](https://github.com/yannicschuller/flowplan/commit/6d795622622b38fccf9299363b8af3d9983fba04))
- Remove internal notes and the old pipeline configuration ([a8e6250](https://github.com/yannicschuller/flowplan/commit/a8e6250caa97be53dd4e0d4e9b1e49485e25a482))
- Open source: AGPL-3.0, English README, contributing and security notes, GitHub CI and Docker image (ghcr.io), compose with the prebuilt image, public self-hosting docs; website and demo only with FLOWPLAN_PUBLIC_SITE ([9713ddb](https://github.com/yannicschuller/flowplan/commit/9713ddb0e0735b50dd8e721f6e4ba1a924a7a7af))
- Lists inside list items sit close to them: no large gap below subtasks ([558f5a2](https://github.com/yannicschuller/flowplan/commit/558f5a2778c3abd0126bf5382aaecd8a82a69561))
- Ticking a task ticks its subtasks; only done tasks are struck through; ↻ only on tasks really carried over (Enter no longer copies it, Enter at a task's start adds an empty task above) ([30e7544](https://github.com/yannicschuller/flowplan/commit/30e7544cdb8a087f238370ff20f1a1acec5995a8))
- List items moved out of their list keep it: numbered items keep their number, tasks their checkbox; next to a list of the same kind they join it ([647ea6d](https://github.com/yannicschuller/flowplan/commit/647ea6d47d352019963780fdb24ae0ca32c276b3))
- Drop line stays in the middle of the gap between blocks; an HTML error page instead of JSON (server restarting) is retried quietly instead of showing 'Unexpected token' ([1a95802](https://github.com/yannicschuller/flowplan/commit/1a95802433d4c588a2081eb2354a3e0fe7177b9b))
- Colour menu: solid menu background, stronger text and highlight colours; highlighted text stays dark ([de82e72](https://github.com/yannicschuller/flowplan/commit/de82e720ae471a68d58ba65c3cdc1250db242732))
- Meine Aufgaben: journal tasks without @mention, tasks of other workspaces in their own section; journal days and imports index their tasks ([e406962](https://github.com/yannicschuller/flowplan/commit/e406962c101248065550f82f8031c1ebeacdee1c))
- Own 404 page for unknown addresses and pages that are no longer public ([a193d52](https://github.com/yannicschuller/flowplan/commit/a193d521d9b95c483a65f63ea6b29ce2c03635c6))
- Start page: the app window shows flowplan.org ([0f5f65f](https://github.com/yannicschuller/flowplan/commit/0f5f65f076ec2633337f9b428ecb165359031147))
- Task due dates: no '+ Datum' in the line, date chip at the right outside the text; set via text menu or toolbar; Enter starts a new task without the date ([404f1b7](https://github.com/yannicschuller/flowplan/commit/404f1b7842d02bfcc1b9aa769f03d889e366a724))
- Changed cells show at once instead of after the reload; failed changes bring the old value back ([fbf3ff5](https://github.com/yannicschuller/flowplan/commit/fbf3ff5b456f395045f55087417c51ce7fd37cd0))
- Workspace switch blocks the shell until the other workspace has loaded ([9b17e39](https://github.com/yannicschuller/flowplan/commit/9b17e39d827971e2a5ec2d4cf16c28edc13b065b))
- Archive restore keeps unusable linked database blocks as placeholders ([c627414](https://github.com/yannicschuller/flowplan/commit/c62741424c65355ea2ffb57cb8287390be5187b6))
- Record header: open mode, favorite, permissions and layout as icon buttons next to close; symbol and cover appear over the title ([9aff86d](https://github.com/yannicschuller/flowplan/commit/9aff86dcac462c9ecf65fbbf0c885d1c31ccab63))
- Text menu on selection and right click: reactions, formatting, comment, copy; no smiley at line ends ([3bea6b7](https://github.com/yannicschuller/flowplan/commit/3bea6b7ceff6362abe4bcfd8baa43bb4a96ab5bc))
- Journal: deleted day can be recreated or restored; settings in tabs; place and appointments can be switched off ([d428afa](https://github.com/yannicschuller/flowplan/commit/d428afa371432988d91807fa2c88f3a92601e417))
- Start page: operated in Germany, security facts and all new features instead of self-hosting; hosting docs for administrators only ([f9ce24e](https://github.com/yannicschuller/flowplan/commit/f9ce24e04c8b6a529a1897e83c428f194ab03832))
- Docs: download the Whisper model once, keep the service internal ([d0e2059](https://github.com/yannicschuller/flowplan/commit/d0e205915a6cc1a8e8ca5e3c25af9ec31dc46dcb))
- Journal review test accepts a single day (Monday) ([6c84ec6](https://github.com/yannicschuller/flowplan/commit/6c84ec6368bee92d5320a61521c9f7ab472451e2))
- Visits via header (exact page URLs stay cacheable), first load counts as visit, start page refreshes its lists; sturdier tests ([91e577c](https://github.com/yannicschuller/flowplan/commit/91e577c79777d14b1f4973094c996f643463ae80))
- Demo shows the new features: tasks with dates, reactions, a suggestion, a synced block, mind map, stamps, symbol and record card ([a498ed7](https://github.com/yannicschuller/flowplan/commit/a498ed722824188adc3ecd2a906953e1758b9d9b))
- Suggest changes: insertions and deletions as suggestions, accept or reject one by one or all ([4227575](https://github.com/yannicschuller/flowplan/commit/422757549a35a9ae2a8e88f525bd47ef9b20a88c))
- Whiteboard: mind maps, snapping guides and grid, align/stack/cluster, stamps, laser pointer, follow me, hidden voting, stylus pressure and shape recognition, image search and symbols, live record cards ([e363e21](https://github.com/yannicschuller/flowplan/commit/e363e213989525c759a0cc562acc6dece2bc002c))
- Print and PDF layout: A4, light colours, no controls, link addresses, no broken blocks ([ebd71f5](https://github.com/yannicschuller/flowplan/commit/ebd71f5297e47f0eb505a60292459df82ae370cc))
- Instance settings test knows the transcription flag ([1a8452f](https://github.com/yannicschuller/flowplan/commit/1a8452ffa12347dea39e27d383f40de68e74214a))
- Voice notes: record in the editor, transcribe with a local Whisper service ([42bcf38](https://github.com/yannicschuller/flowplan/commit/42bcf381fd156630b9e75e934e616fcc07c12994))
- Web clipper: bookmarklet, article text, bookmarks database and browser bookmark import ([84ad1ca](https://github.com/yannicschuller/flowplan/commit/84ad1ca5676890f8eda9674cf56ba328a1990078))
- Graph of page links; unlinked mentions with one-click linking ([e74e7c1](https://github.com/yannicschuller/flowplan/commit/e74e7c11fb50f9b4ebf2cd9dfd1d5c34a422e30e))
- Commands in the quick search; focus mode with word count and goal ([12d6eb7](https://github.com/yannicschuller/flowplan/commit/12d6eb72fd1a3c89805f3e66d736e052bcd99031))
- Synced blocks; visits only on opening a page ([52994ce](https://github.com/yannicschuller/flowplan/commit/52994ce0e2055bcd5d304334e3a259b12b08d0dd))
- Emoji reactions on comments and on paragraphs and headings ([7a77b32](https://github.com/yannicschuller/flowplan/commit/7a77b328da37ea3722929107f37348a42e417e6f))
- Tasks with person and due date, Meine Aufgaben with reminders; custom board groups; remove dates ([82b1168](https://github.com/yannicschuller/flowplan/commit/82b1168c65857ecc40fe85421906151d27baa34f))
- Follow pages, readers, changes since the last visit, recently viewed pages ([4e110a2](https://github.com/yannicschuller/flowplan/commit/4e110a2ecee4ed9a0d20ae1b33688104faa14c17))
- Journal: day template, trackers, place, appointments, streak, heatmap, memories, review, calendar with photos, PIN lock ([5e42c84](https://github.com/yannicschuller/flowplan/commit/5e42c84d201786ab62a33be099f1f15519175e24))
- Demo shows every feature; template gallery with several templates per category ([c92b178](https://github.com/yannicschuller/flowplan/commit/c92b17889c507abcf709443eaa9fcf93e618729f))
- Menus never run off the screen: height limited to the room beside the trigger ([f40ce0a](https://github.com/yannicschuller/flowplan/commit/f40ce0a0be105b4a1ac0f34f28d35e70d5a8186f))
- Keep record content in the page API; sticky sidebar parts never cover entries ([6bfb4d7](https://github.com/yannicschuller/flowplan/commit/6bfb4d752214241ee3645f86de19d39823d9de59))
- Charts with further values; feeds and multi-series charts on published pages ([2e7c6de](https://github.com/yannicschuller/flowplan/commit/2e7c6def163e84106e71d5339ac707be0edd1a94))
- Large databases open fast: rows in steps of 100, smaller responses ([5769ee9](https://github.com/yannicschuller/flowplan/commit/5769ee9ea4ab7f73e3fc2c66663508db881c0abb))
- Guests on edit links in the live channel, with cursors both ways ([29c85ef](https://github.com/yannicschuller/flowplan/commit/29c85efe142ddc36671416f2c20a8da422f83a7f))
- Phones: long press opens the page menu, share text and links to Flowplan ([dfc5cf4](https://github.com/yannicschuller/flowplan/commit/dfc5cf48d8ccf724e6cd01e2e2bfe6beec79e047))
- Sidebar that shows the page tree, e-mail, calendar subscriptions, API tokens, webhooks and admin tools ([95f8dfb](https://github.com/yannicschuller/flowplan/commit/95f8dfba6e85c0fb7cd684e944e1db32340cfdd4))
- Security: safe profile picture fetch, live access rechecks, CSP, trusted proxy addresses, no demo fetches ([dd8ebea](https://github.com/yannicschuller/flowplan/commit/dd8ebea8165ec2f6259f8896230b23a3affffb8a))
- Live editing: changes and cursors reach others in a fraction of a second ([1a4755d](https://github.com/yannicschuller/flowplan/commit/1a4755da009d1ad7dc2b98ab4ba2165d10d9c9e1))
- List handles beside the bullet, record titles ready for typing, right-click page menu, smaller photos ([13e37b8](https://github.com/yannicschuller/flowplan/commit/13e37b8bcd69e52fc26fc54e74e4146043f8264a))
- Ending a demo also removes its entries from the activity log ([cfc4dd7](https://github.com/yannicschuller/flowplan/commit/cfc4dd768d82d1d5458cc286516261d8e783c1cb))
- Admin operations show running demos and all demos ever started ([5d13c92](https://github.com/yannicschuller/flowplan/commit/5d13c92c1ff7399baa9615db679d306c41a10dac))
- Documentation under /docs: self-hosting to every feature, linked from the start page ([cb9a916](https://github.com/yannicschuller/flowplan/commit/cb9a916f00d46b6b7eadc5763747c0bded6d5d8f))
- Public demo from the start page: throwaway workspace, deleted on leaving ([fde9ec8](https://github.com/yannicschuller/flowplan/commit/fde9ec82104cf0a30de6d6d425eed954cf69e67e))
- Move pages into another workspace ([8a26e57](https://github.com/yannicschuller/flowplan/commit/8a26e57899c1806125914f8edf6566a0781703fd))
- Tab indents paragraphs and headings, Shift+Tab and Backspace move back ([7f18bf9](https://github.com/yannicschuller/flowplan/commit/7f18bf928d172ee43882fb255ceaec2d2f9a56dd))
- Spoilers stay covered while writing; a click opens them ([ab98c7f](https://github.com/yannicschuller/flowplan/commit/ab98c7f678793d08517598a6e2e27516fce47f9f))
- Live cursors on whiteboards like Miro ([4f03b12](https://github.com/yannicschuller/flowplan/commit/4f03b12b80297985ac352980c60f579a4585a84f))
- Admin storage overview: S3 connection, local and bucket usage, content counts ([90f299f](https://github.com/yannicschuller/flowplan/commit/90f299fdbf4d473d9c5ee315084ddd6a21721117))
- Editor: plain new lines, pasted images, spoilers; covered whiteboard cards ([5909a4d](https://github.com/yannicschuller/flowplan/commit/5909a4de414a40b0a0b0b4f4032e097557d15633))
- Block menu at the caret instead of a dialog; /h2 + Enter makes a heading ([427cb7f](https://github.com/yannicschuller/flowplan/commit/427cb7fde35ed403a54b20eff8ada641645e864e))
- Close the page preview when the page changes ([78974cc](https://github.com/yannicschuller/flowplan/commit/78974cc1ae65e98affcb9a2f1e31c88eff5c9a94))
- Show profile pictures from the identity provider ([44c69ef](https://github.com/yannicschuller/flowplan/commit/44c69efee0416eb16390edc75f050e5181eb8b1e))
- Make all built files readable for the app user ([ce9fe64](https://github.com/yannicschuller/flowplan/commit/ce9fe646da229c3d765024369b3ba95747428c3f))
- Ship curl for Coolify's in-container HTTP healthcheck; document its settings ([098f7f4](https://github.com/yannicschuller/flowplan/commit/098f7f4adef47dde43db314c793e552daf3e14c4))
- Make the Litestream config readable for the app user ([62a3e32](https://github.com/yannicschuller/flowplan/commit/62a3e32b7e0f7f1637a91975fc9e459f9a0cc3b3))
- CI like the other projects: tests, production with Coolify API deploy ([b6c60b6](https://github.com/yannicschuller/flowplan/commit/b6c60b6386f7da031a34a0a512c02e34ad4b00ff))
- Mirror uploads to S3 and replicate the database with Litestream ([9248b48](https://github.com/yannicschuller/flowplan/commit/9248b48e752fb12e89dfdd71eb62c996a54831d5))
- Add a product page for visitors with sign-in and sign-up ([15a7290](https://github.com/yannicschuller/flowplan/commit/15a7290f646a773d8a63d17a27f4a60219fc3c17))
- Declare the favicon explicitly; drop app/icon.svg that clashed with public/icon.svg ([bd22d2f](https://github.com/yannicschuller/flowplan/commit/bd22d2f89033ebf534ba3b705a8e8c2bb5a47449))
- Add journals: a page type that keeps one page per day ([2ce143b](https://github.com/yannicschuller/flowplan/commit/2ce143ba945b5653564ca80b56f05cfba23365ac))
- Drag board cards like physical cards: tilted lifted copy, faded placeholder, opening gap ([3263aec](https://github.com/yannicschuller/flowplan/commit/3263aec5e5a665b2d14f6f2563d1e08fd735f3ee))
- Let block handles play the same glide as their blocks after a move ([3807a8e](https://github.com/yannicschuller/flowplan/commit/3807a8e020f536df87c224b3133c81f055d48ab2))
- Let moved blocks adapt to task lists and keep handles centred on their first line ([9c3a15e](https://github.com/yannicschuller/flowplan/commit/9c3a15e7738a5be258611c4cb8beca48154df633))
- Clear the block selection after a drag so the moved handle is not left highlighted ([e12489a](https://github.com/yannicschuller/flowplan/commit/e12489aa4dd8d4569822eff2d1e3425668ab4ddd))
- Give Flowplan its own brand: paper-and-ink palette, bundled fonts, evolved mark ([6938aaf](https://github.com/yannicschuller/flowplan/commit/6938aaf84c9584368a3bfbeccd132e7f9aba6639))
- Record brand, font and project-phase decisions in PRODUCT.md ([c5227dc](https://github.com/yannicschuller/flowplan/commit/c5227dcd81ed017dfa274a9c3a8b34eff5140ecb))
- Capture product context in PRODUCT.md ([47df104](https://github.com/yannicschuller/flowplan/commit/47df104562118c5832729df66de46081e8e61bda))
- Run text recognition in CI; skip the scan check when OCR is switched off ([b805d48](https://github.com/yannicschuller/flowplan/commit/b805d480d72d726d261982b8eb3a033b887e098a))
- Document deployment on Coolify and the desktop apps; preset server for managed installs ([647d8d9](https://github.com/yannicschuller/flowplan/commit/647d8d93fd995eaaf74695e182607be7eb301d9f))
- Add a desktop app for macOS and Windows (Electron) ([b480d6b](https://github.com/yannicschuller/flowplan/commit/b480d6bddc430e8c40776bf95cc4186567d54ca3))
- Use the layered logo for app icons ([5e4c7f6](https://github.com/yannicschuller/flowplan/commit/5e4c7f69e1dd0ffc8ab0a2328855872fa32a11de))
- Redesign settings and administration: side navigation, section cards, searchable lists ([ac0290b](https://github.com/yannicschuller/flowplan/commit/ac0290b44653fd64121c3a2366abea7b5f8bcddb))
- Keep the whiteboard tool bar inside the board ([b011987](https://github.com/yannicschuller/flowplan/commit/b01198794bdf6ba7dd65b12f59b1f271a4dfc562))
- Whiteboard comment pins, tables, voting and timer; fix full screen; distinct link and reference styles ([2cd2b8d](https://github.com/yannicschuller/flowplan/commit/2cd2b8d9abeb0fd790cf828f47c3b924c9bf7c24))
- Add whiteboard templates and a presentation mode through frames ([b1fc03e](https://github.com/yannicschuller/flowplan/commit/b1fc03ec2db695be4f86d2223617159c0beb6069))
- Add whiteboards: live boards with notes, shapes, connectors, pen, frames, images and cards ([2d4ab9e](https://github.com/yannicschuller/flowplan/commit/2d4ab9e2322a3779a8ada3830b78c785ee893de0))
- Open links and page references on click and show people on click ([20a2d38](https://github.com/yannicschuller/flowplan/commit/20a2d38f88950886a35652b92c4af4ce50f85048))
- Style dropdowns, add motion, slide moved cards and blocks, workspace icons ([e0f42fd](https://github.com/yannicschuller/flowplan/commit/e0f42fd6639c13f4fd8495725fbfcf1746a686d7))
- Give the development demo account admin rights ([354bc01](https://github.com/yannicschuller/flowplan/commit/354bc01bcd2ec78a3a22fe522b1e24886d4b2528))
- Show a page skeleton while pages open ([10bf05f](https://github.com/yannicschuller/flowplan/commit/10bf05f0882d43cf4b407cca151f39c787bb67d2))
- Mark commented resizable images on the image, not its resize container ([c126bb2](https://github.com/yannicschuller/flowplan/commit/c126bb29e049ef3d78d799c4b2d60acdfb093adb))
- Only swallow the click of the dragged board card handle ([160259f](https://github.com/yannicschuller/flowplan/commit/160259f7ce7beb8be0e4fad2b24adaf26adf6606))
- Edit database records offline and resolve conflicts on reconnect ([d26898e](https://github.com/yannicschuller/flowplan/commit/d26898e9a70b10517b58bff297ac51b1e30bfce5))
- Show page, guest and text comments in one panel ([9c5b7f6](https://github.com/yannicschuller/flowplan/commit/9c5b7f601e9a547338a247e25ec972471bfb2db0))
- Let guests edit shared pages live with members ([0a56d9d](https://github.com/yannicschuller/flowplan/commit/0a56d9d92e3c4245dcbd3f4e9f370e5ed9d4e6cd))
- Nest up to five group levels, add filter operators and align empty semantics ([d9a982c](https://github.com/yannicschuller/flowplan/commit/d9a982cfd1b7a3b6db5ebc9aa7f3d6c0951e4d06))
- Give records their own permissions and layout options ([3769675](https://github.com/yannicschuller/flowplan/commit/3769675c02864957be7d5adbaecd24d5708b5923))
- Let guests edit relations, files and calendar entries on shared pages ([6e01c32](https://github.com/yannicschuller/flowplan/commit/6e01c323aa6f68ff6619b34b10233f1f395b1e4a))
- Back up and restore the whole instance from the admin area ([ce7a188](https://github.com/yannicschuller/flowplan/commit/ce7a188b460f99cf0c52cadcc44d7dab9f4382d8))
- Stream workspace archives through disk for large exports and imports ([59f1b42](https://github.com/yannicschuller/flowplan/commit/59f1b4289cd67dc65684c5a71236c7a3f270daac))
- Recognise text in scans and index Office documents ([a06e68f](https://github.com/yannicschuller/flowplan/commit/a06e68f891b62b2bc346d317987a9b04fe865c39))
- Configure the instance from the admin area ([aff534e](https://github.com/yannicschuller/flowplan/commit/aff534e0fd1084fb95b4e99a6d45a5252a7c67c9))
- Publish templates in a public gallery for visitors ([61ea5d9](https://github.com/yannicschuller/flowplan/commit/61ea5d9c6b3948d05c56e40f1f9e435e35d218e7))
- Preview any web page as a link card and size videos and embeds ([b270bae](https://github.com/yannicschuller/flowplan/commit/b270bae0dcff3c2b8b4d0f09c10da6447346d17c))
- Add an icon library with colours and page icon sizes ([df44dc7](https://github.com/yannicschuller/flowplan/commit/df44dc7e1e9f87e4f53c62a9611c86a62b96497c))
- Add long text, choice button and scale questions to forms ([7d89eb0](https://github.com/yannicschuller/flowplan/commit/7d89eb0225e864995578f2800b3d0ff387794878))
- Choose notification kinds for inbox and push ([f06e19f](https://github.com/yannicschuller/flowplan/commit/f06e19fc02df9db7bf105f2a84643569e618bc80))
- Mark, filter and remove single inbox notifications ([96936a5](https://github.com/yannicschuller/flowplan/commit/96936a507821e4849de6d1f84155f0333da0a6b9))
- Resize images in documents by their handles ([0c53ffc](https://github.com/yannicschuller/flowplan/commit/0c53ffc5fff74af5160e5bdf59993eeb175a7c82))
- Keep the text selection for colours and narrow column drop zones ([f171dbd](https://github.com/yannicschuller/flowplan/commit/f171dbd0dabf9e91acb2608e235d5410dde0cb7d))
- Let calendars start weeks on Sunday and hide weekends ([f2c68b0](https://github.com/yannicschuller/flowplan/commit/f2c68b0488bce3bbabbe206f56a780f5c880f411))
- Style colour menu and document colour, column and formula steps ([8699ed1](https://github.com/yannicschuller/flowplan/commit/8699ed1c1f5a78fe84a4ae180664de60937e5be2))
- Show formulas of public properties on published pages ([f834bfb](https://github.com/yannicschuller/flowplan/commit/f834bfbf6dd3487a9401fa9b906df402ac5f374a))
- Create columns by dropping blocks beside others ([3e6a5ac](https://github.com/yannicschuller/flowplan/commit/3e6a5ac2050a7a11951cab76808784a88d3d6b54))
- Add text and highlight colours plus super- and subscript ([b4af7dc](https://github.com/yannicschuller/flowplan/commit/b4af7dc8432f5382f395d98d850a5c4ccf10485d))
- Wait for lazily loaded guest images in the browser test ([35d1546](https://github.com/yannicschuller/flowplan/commit/35d15464165dec3ba7775b8cb0de2b7894e5dc10))
- Add offline use, guest accounts, public embeds and touch card dragging ([1703f7a](https://github.com/yannicschuller/flowplan/commit/1703f7a04e0f69c3f3e1255fb7dc5334a74a1555))
- Embed linked database views in record documents ([51c5e2d](https://github.com/yannicschuller/flowplan/commit/51c5e2dfdb405ffef6475155e6911435e7d39d1a))
- Add chart axis titles and a fixed value range ([8fa908b](https://github.com/yannicschuller/flowplan/commit/8fa908ba2e81db145a5104b9cc2cac023640347a))
- Categorise templates and share them across workspaces ([cc85b26](https://github.com/yannicschuller/flowplan/commit/cc85b269cf294a1595d868d0ec076e02cd7b3ae3))
- Show and collect star ratings for number properties ([ad468c7](https://github.com/yannicschuller/flowplan/commit/ad468c7277af59e996fb7f6e63d79390a3ac0a55))
- Add a central media overview for workspace files ([f737edf](https://github.com/yannicschuller/flowplan/commit/f737edfb36c0f9d534e4d5acb4e9740e986e9a24))
- Embed Vimeo, Loom, Spotify, Figma and CodePen ([f6812c4](https://github.com/yannicschuller/flowplan/commit/f6812c44ef8e0d88183a4e55225f5022fd00452c))
- Zoom and export Mermaid diagrams as SVG or PNG ([030f17a](https://github.com/yannicschuller/flowplan/commit/030f17a20df891441cc814a9795d8e634cb11cbe))
- Drag board columns by handle on touch devices ([706935e](https://github.com/yannicschuller/flowplan/commit/706935e06a929e59b34b770defa317db761e9edc))
- Let guests with edit links add records and upload files ([c32495d](https://github.com/yannicschuller/flowplan/commit/c32495d7573537b67d42fc8cfc156601a23f2417))
- Publish calendar, timeline and chart views ([b6afde5](https://github.com/yannicschuller/flowplan/commit/b6afde52990542a9f10af4b9d4edbf0ceb4b09c2))
- Split a repeating series at an occurrence ([5355063](https://github.com/yannicschuller/flowplan/commit/53550639a3a40509a65dc617a6dad3a2ab208b42))
- Edit a single occurrence of a repeating record ([8597557](https://github.com/yannicschuller/flowplan/commit/85975571e585ec3920c92bc7f2fff53b789ce412))
- Search the text of PDF attachments ([cab679e](https://github.com/yannicschuller/flowplan/commit/cab679e0a5f4e09392a50c03fa162b0e9e392648))
- Save personal quick searches ([f488664](https://github.com/yannicschuller/flowplan/commit/f4886640fe860c82feaecd85f8ea3801d8c0970b))
- Support start/start, end/end and start/end timeline dependencies ([cbe176f](https://github.com/yannicschuller/flowplan/commit/cbe176f65d9378fd5d5d2428863480fa42f5872e))
- Enforce quotas on copies and imports and expose Prometheus metrics ([1b194b6](https://github.com/yannicschuller/flowplan/commit/1b194b6ef61c1ab55d7ba708a36afcbb07600b41))
- Scroll the page tree while dragging a page near its edges ([af00658](https://github.com/yannicschuller/flowplan/commit/af00658f21313c51a1297348a9710f5a5883375b))
- Keep an own card order per board column ([1dcbdc2](https://github.com/yannicschuller/flowplan/commit/1dcbdc2481b3affc7f9abefdd3f8e43a79aafe92))
- Export and import templates as files and search the template gallery ([341f02a](https://github.com/yannicschuller/flowplan/commit/341f02aa40e1ced272605cba6c5343e3ee2d6ed0))
- Push whole timeline dependency chains in one step ([bda161e](https://github.com/yannicschuller/flowplan/commit/bda161ead837c7f7bea0cf2dd29cc13f053fc773))
- Skip single occurrences and remind for every occurrence ([f437113](https://github.com/yannicschuller/flowplan/commit/f4371132889a6da221469684ec31165e28cc1d75))
- Add chart colour palettes and grid toggle ([09dd484](https://github.com/yannicschuller/flowplan/commit/09dd484014f35762304afda681ab7a81e76e17f3))
- Add fixed decimals and progress displays for number properties ([14d206a](https://github.com/yannicschuller/flowplan/commit/14d206a533a90b27610ea6bfe0a620b19e1f1637))
- Publish board, gallery and list views of databases ([08d3528](https://github.com/yannicschuller/flowplan/commit/08d35287a8e9cf4204c176962fce98bf56299b01))
- Add a record trash, record favourites and full-page record view ([12b63a1](https://github.com/yannicschuller/flowplan/commit/12b63a163f39cd8689f34066de1c63636931e915))
- Search comments, text comments and attachment names ([8d8bd64](https://github.com/yannicschuller/flowplan/commit/8d8bd64e9ac35b3b917c537ada3e9e062ea33f56))
- Compare any two versions and show changes for record documents ([3d5f24c](https://github.com/yannicschuller/flowplan/commit/3d5f24c0c05b3784460a77735bee302446e0931e))
- Show hover previews for page links and mentions ([1298b72](https://github.com/yannicschuller/flowplan/commit/1298b72e85b931c025dc8ce8fe50e4e42580ea8d))
- Ask for people and related records in internal forms ([ab63bc2](https://github.com/yannicschuller/flowplan/commit/ab63bc23d3f20fdcb00eadca8c711dd5bd3fefef))
- Link relation values and show incoming links on records ([96ec216](https://github.com/yannicschuller/flowplan/commit/96ec21652617d9c108554dcacd571647d5562b48))
- Add touch dragging and repeating entries to calendars ([25f61e6](https://github.com/yannicschuller/flowplan/commit/25f61e617ed84d63d13f1d618565e1bc3cd0fbb7))
- Edit feed entries inline and comment directly from the feed ([a0e1b6a](https://github.com/yannicschuller/flowplan/commit/a0e1b6ad5809b8dbdd74522454ca0b396175e713))
- Add health endpoint, container healthchecks and a standalone production check ([c720225](https://github.com/yannicschuller/flowplan/commit/c7202258edc1280276d72bbce9fc38674ef2770b))
- Import Notion, AppFlowy and Markdown/CSV export archives ([d1cd0cf](https://github.com/yannicschuller/flowplan/commit/d1cd0cf6b282cc7aa5da550c355f74e82c8e2450))
- Add operations metrics and per-workspace storage quotas ([31684b2](https://github.com/yannicschuller/flowplan/commit/31684b28c186a9c7f90f198bf2c6301239266873))
- Let visitors copy publications and show publication metadata ([60529a9](https://github.com/yannicschuller/flowplan/commit/60529a9311711586a1f16a4b56b180b6d489674f))
- Add version comparison, session snapshots for databases and retention ([1e521b4](https://github.com/yannicschuller/flowplan/commit/1e521b40a24de5ea2f4b09f382f4882781f8e6de))
- Add number, date and time display formats for properties ([a85e8c1](https://github.com/yannicschuller/flowplan/commit/a85e8c17310f88f773569050ef7c514b3a856fae))
- Add multi-select bulk actions and touch dragging to the page tree ([c4fa626](https://github.com/yannicschuller/flowplan/commit/c4fa626387e20a7734e133c3970a817821400740))
- Support file upload questions in forms ([4f0588a](https://github.com/yannicschuller/flowplan/commit/4f0588a573b6e154fbb1a5f25f0da23bb62d8e55))
- Turn files properties into multi-file media cells with uploads ([48c9911](https://github.com/yannicschuller/flowplan/commit/48c9911d79cef969e7e9cca600f40432cc94fca7))
- Add record icons and covers with gallery support ([bfcd536](https://github.com/yannicschuller/flowplan/commit/bfcd5363cca73698f170e682b1aba95d63b70339))
- Add data series to chart views ([d5c9147](https://github.com/yannicschuller/flowplan/commit/d5c9147675117132c2ee41d3de7f2aa2e02570c1))
- Allow uploaded images as page icons ([f1edc17](https://github.com/yannicschuller/flowplan/commit/f1edc17c34d307d3259205e40cef651b3adc7814))
- Add indexed full-text search with record hits and filters ([08249d3](https://github.com/yannicschuller/flowplan/commit/08249d38a0020c10679fb0223aaa19fd5b4946af))
- Add board swimlanes using the second grouping property ([125d157](https://github.com/yannicschuller/flowplan/commit/125d15787b07f5077c8d0cd1f58fdf223957e870))
- Add subgroups for grouped tables and lists ([713252d](https://github.com/yannicschuller/flowplan/commit/713252d17b5c9976101ae085435d6e8acf45a48b))
- Add timeline dependencies via self-relations ([ad72698](https://github.com/yannicschuller/flowplan/commit/ad72698736c4ec4f89b4c67a7c6d91c9409674ca))
- Add personal date reminders with inbox and push delivery ([9603e8b](https://github.com/yannicschuller/flowplan/commit/9603e8b2abe85e7eeb1c5f28500d13d39f85c9f9))
- Add manual group order and collapsible board columns ([9363673](https://github.com/yannicschuller/flowplan/commit/936367352a9c896deb0a1957b58fc82179b43bb8))
- Initial commit ([c751648](https://github.com/yannicschuller/flowplan/commit/c751648a64cc248328fb374e973a726e41b141b9))
