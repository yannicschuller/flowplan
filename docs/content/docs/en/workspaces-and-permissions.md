---
keywords: invite team, members, roles, guests, groups, permissions, workspace, space, structure, organise, clients, workspace or space, sub-pages, read only, lower rights, page permissions, family, lock, lock page, unlock, read-only page, password, protect, password-protect page
---

# Members, roles and permissions

A workspace belongs to a team: its own members, groups, spaces and templates. Permissions work from the workspace via the space down to the single page and the single record.

**More on this topic:** [Customizing a workspace](/workspace-appearance)

## Workspaces

- **Create**: the name at the top of the sidebar or the quick search → **Create workspace**. The administrators decide whether everyone may do this.
- **Switch**: via the same name; everyone can be a member of several workspaces.
- **Settings → General**: change the name and icon (**Name & icon**). Leaving and deleting are at the end in the **Danger zone**; when a button is greyed out, the text above it says why.

When **leaving**, a last owner has to make someone else an owner first under **Settings → Members**; your own spaces are handed over to a remaining owner of your choice. **Deleting** is only possible once you have another workspace; it removes all content, templates, files and shares for all members and cannot be undone. Both are confirmed with the workspace's name.

### Set it up step by step {since=0.14.1}

A name is enough: **Create** (or <kbd>Enter</kbd>) makes the workspace with one space “Teamspace”. **Continue setting up** adds four steps with a preview of the sidebar; **Skip** leaves one out, **Create now** works on every step.

1. **Purpose**: **Team**, **Project**, **Knowledge base**, **Personal** or **Empty** fills in the next steps – say, Team with chat and calls, Knowledge base as a library.
2. **Features**: the [workspace's features](/feature-assistant), with AI also from a short description.
3. **Spaces & members**: the starter spaces; invitations by e-mail or [invite link](#invite-links-for-several-people) with a role.
4. **Look**: icon or logo, accent colour, library and hidden sidebar places.

What the administrators switched off stays off. Everything is created in one go: if a part fails, nothing is made and the message says why.

### Your own order {since=0.14.0}

The workspace menu lists your workspaces in the order you choose – the same on all your devices and in the apps; nobody else's order changes. New workspaces go to the end.

- **Drag** a workspace in the menu to its place, or move the focused entry with <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>⌥</kbd> <kbd>↓</kbd> (<kbd>Alt</kbd> on Windows and Linux).
- **On phones and tablets**, tap **Arrange** in the menu: each workspace gets a handle to drag; **Done** ends it. The arrows beside it move it up or down. {since=0.18.0}
- **Keyboard**: <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>1</kbd> … <kbd>9</kbd> (<kbd>Ctrl</kbd> <kbd>Shift</kbd> on Windows and Linux) open the 1st … 9th workspace of this order. Hold <kbd>⌘</kbd> <kbd>⇧</kbd> for a moment to see the numbers next to the current workspace and in the open menu ([Keyboard shortcuts](/keyboard-shortcuts#switch-workspaces)).

## Workspace, space or sub-page?

Say you build websites for clients A, B and C. Where does each one go?

- **A workspace** per team or organisation. A workspace is a separate world with its own members, groups, templates and storage quota – a second one only makes sense for a different group of people, such as a club next to your company.
- **A space** per client or area when something differs between them:
  - **who has access** – a private space shared with a [group](#groups) or with the client's people as [guests](#guests),
  - **export** – the [Git export](/markdown-git-export#git-export-of-a-space) and the [export of a whole space](/export#export-a-whole-space) work per space,
  - **encryption** – [encrypted spaces](/encrypted-spaces) are encrypted as a whole,
  - **offline** – [Keep offline](/what-works-offline#keep-offline) can take a whole space onto a device,
  - **tags and page properties** – they can apply to [one space only](/page-tags#scope-workspace-or-space).
- **Sub-pages** in one space when none of this differs. Single pages can still be shared on their own, and you can [focus a branch](/pages-and-spaces#focus-a-branch-in-the-sidebar) in the sidebar.

For clients A, B and C you work on alone: one workspace, one private space "Clients" with a page for each client and the briefs, notes and a tasks database below it. If client B is to read along, or A's pages should go into a Git repository of their own, give that client a space of its own. Pages can be moved into another space later (**Move …** in the page menu), so starting simple costs nothing.

## Roles

| Role | May |
| --- | --- |
| **Owner** | Everything, plus managing members, groups, spaces (including their order in the sidebar), [tags and page properties](/page-tags#tags-and-properties) and the workspace itself |
| **Edit** | Create and change pages, set tags and property values, create new tags, comment, share |
| **View** | Read and comment |
| **Guest** | Only explicitly shared pages and spaces, with view or edit access |

## Invite members

**Settings → Members → Invite member** opens a sheet (from the bottom on phones): e-mail address, role and – if needed – **Invite as a guest**. If e-mail is set up on the instance, the person gets an invitation. They create an account with this address – even if sign-ups are otherwise closed – or sign in with SSO; the workspace appears as soon as the address is confirmed. Without e-mail, afterwards copy the **invitation link** under **Pending invitations** (**Copy link**) and send it to them yourself.

**Invitation link:** the link opens the sign-up form with the invited address already filled in – even if sign-ups are otherwise closed. It creates an account only for that address. Without e-mail the person needs the link; the address alone is not enough then.

**Only confirmed addresses:** an existing account takes over an invitation on its own only when its address provably belongs to it – confirmed with the e-mail link, by an administrator or by the SSO provider. Otherwise (for instance on an instance without e-mail, where any address can sign up) only the invitation link counts: whoever opens it and signs in or signs up accepts the invitation. Give the link only to the person invited.

**Where the invitation arrives:** open invitations are listed under **Settings → Members → Pending invitations** – with role, guest status and shared pages, when and by whom they were invited. There they can be **sent again** (with e-mail) or **withdrawn**. The invited person finds the workspace in the workspace switcher at the top left and a notification in the **inbox** – right away with a new account, with an existing one the next time they open Flowplan (with single sign-on, at the next sign-in). A single page can also be shared without the whole workspace: [Share a page with a person](/sharing#share-a-page-with-a-person).

**Registered people are added right away:** if the address belongs to an account whose address is confirmed, the person becomes a member at once – no pending invitation, they appear under **Members**. Within a few seconds the workspace shows in their switcher, and the inbox says “Ada added you to ‘Team’”, with **Open** and **Leave** (leaving asks for the workspace name, as under **Settings → General**). For you the answer looks the same either way, so inviting doesn't reveal which addresses have an account. Unconfirmed addresses keep the invitation as described above. {since=0.9.8}

### Invite links for several people {since=0.9.8}

**Settings → Members → Create invite link** makes one link for several people: choose the role (**Edit** or **View**, optionally **Join as a guest** – never owner), how long it is valid (**24 hours**, **7 days** or **30 days**) and, if you like, **At most this many joins**. Only owners create links. Whoever opens the link signs in or creates an account – even if sign-ups are otherwise closed – and joins the workspace with the link's role. Opening it again as a member leaves the role as it is and counts no join.

Under **Invite links**, the open links show with their joins (“1 of 5 joins”), expiry and creator; **Copy** copies a link again, **Revoke** ends it at once – people who already joined stay members. An expired, revoked or used-up link says so when opened. Anyone who has the link can join while it is valid, so share it only where it belongs. Administrators can switch invite links off for the whole instance ([Sign-up & access](/user-management#sign-in-sso)).

### Invitations with groups {since=0.13.2}

In **Create invite link** and **Invite member** you can pick one or more [groups](#groups) of the workspace under **Groups**. Whoever joins through the link or takes the invitation gets the role and is also added to these groups – with every permission the groups have. Existing members are added to the groups as well (for a link, while it is valid; no join is counted) and keep their role.

- The field shows only when the workspace has groups. Like the groups themselves, only owners choose them. Groups from SSO, SCIM or LDAP are not offered.
- The lists under **Pending invitations** and **Invite links** show the groups (“Groups: Design, Support”).
- A link's groups cannot be changed later – revoke it and create a new one. Inviting the same address by e-mail again replaces role and groups.
- A group deleted meanwhile is left out quietly; the others still apply.
- An owner never joins a group through an invitation where it would open private content they cannot see – the same as adding them by hand.

**Make guest** turns members into guests, **Make member** turns them back. Guests keep their private spaces; their other spaces go to you. **Removing** somebody hands you all their spaces, even private ones. {since=0.17.1}

**Change name** sets a member's display name, say when they entered only their first name. Since the name applies to the whole account, this works only for people who belong to no workspace you don't own; otherwise the button is greyed out and gives the reason – then the person themselves or the [administrators](/user-management) change the name. Names from SSO, LDAP or SCIM stay locked too. The person gets a notification and can change their name back at any time under **Account & security**; the change is recorded in the activity log. {since=0.14.0}

## Guests

Guests are people outside the team, such as customers or freelancers. They see only what is shared with them, including sub-pages, and cannot create pages, invite anyone or change settings. They do not see the workspace's templates, only their own. For people without any account there are [links with their own permissions](/sharing#links-with-their-own-permissions) instead.

## Groups

**Settings → Groups & permissions**: under **Groups** create a group such as "Design" or "Sales" and tick members with **Manage** (with a search when there are many). Under **Access to spaces** set each space's visibility and below it **View** or **Edit** per group; single pages get a group through **Share**. New members of a group get its permissions right away. Only someone who can see a private space can make it visible or give groups rights on it – owners included (see [How permissions work together](#how-permissions-work-together)). {since=0.11.5}

**Rename and delete:** in a group's dialog (**Manage**) change its name with **Rename**. Shares, space permissions, SSO mappings, AI rules and limits belong to the group itself and keep applying; only an exported [limits file](/account-limits) still names the group by its old name – export it again. **Delete group …** first shows where the group is used – access to spaces, shares of pages and databases, permissions on records, property visibility, SSO mappings, the instance's AI rules and limits – and asks to confirm. What the group granted goes; people keep the access they have in other ways. Properties only this group could see are then visible to the database's owners only. Groups from SCIM, LDAP or SSO – such as the billing service's plan groups – are not workspace groups and cannot be renamed or deleted here: they are managed where they come from. {since=0.13.0}

Who has extra permissions in a space can also be seen and changed in the space itself: `…` → **Space settings …** → **Who has access** (see [Manage spaces](/pages-and-spaces#manage-spaces)). {since=0.13.0}

With single sign-on, groups from the identity provider can maintain members and groups automatically – see [Map SSO groups](/sso-oidc#map-sso-groups-to-workspaces).

Shelves and books of the [library](/library#permissions-for-shelves-and-books) follow the same permissions: a shelf is a space, a book a page. {since=0.11.0}

## How permissions work together

1. The **space** sets the basis: open to all members or private for the people it is shared with. A [sub-space](/subspaces) takes its space's access or has its own, which may be narrower. {since=0.13.0}
2. **Pages** inherit the permissions of their space and parent pages; under **Share**, people or groups are added.
3. **Records** of a database can be made read-only or private (see [Databases](/databases#permissions-per-record)). A detached occurrence and the next record of a [repeating task](/databases#repeating-tasks) keep the original's creator, record permissions and grants. {since=0.11.5}
4. **Properties** of a database can be made visible or editable only for editors, owners or selected groups (see [Property visibility](/properties-and-formulas#property-visibility)).
5. Linked databases, mentions and links never grant additional permissions: whoever may not read the source does not see it embedded either.

**A share can also lower rights on a page.** Whoever is added to a page under **Share → People** gets exactly that role there – even when it is less than their role in the workspace. It applies to the page and its sub-pages, unless a sub-page is shared with them on its own; with several shares on the same page (in person and through a group) the highest counts. For a member, a share never gives more than their role in the workspace. Example: in the family workspace your daughter is a member with **Edit**. As an owner, share the page "Household" with her as **View**: she reads it and its sub-pages but cannot change them, and everything else stays editable for her.

Owners of a workspace also manage other members' spaces, but do not get read access to their private pages that way. They can rename, reorder, trash and restore other members' private spaces and manage the groups. Making such a space visible to the team, giving rights on it or adding themselves to a group with rights on it only works if they can see the space themselves. {since=0.11.5}

Only whoever manages and sees a private space takes content out of it. {since=0.17.1}

The instance's admin rights give no access to content either: admins see only what membership and permissions allow them – what **Settings → Instance** shows about accounts and workspaces is under [What administrators can see](/user-management#what-administrators-can-see).

**Encrypted spaces** go further: there the key decides, not only the server's permission. Without the space key nobody reads anything, not even owners or administrators. See [Encrypted spaces](/encrypted-spaces).

## Locking and protecting pages

Both are in a page's `…` menu and in its right-click menu in the sidebar: {since=0.17.0}

- **Read-only** (padlock) prevents accidental changes. Everyone can still read the page. Up to 0.16 this was **Lock page**.
- **Protect with password** (key) hides the content until someone enters the space's protection password ([Protected pages](/encrypted-spaces#protected-pages)). Up to 0.16 this was **Protect page**.

**Read-only** is a safeguard, not a permission: anyone who may edit the page switches it off in the same menu. It does not cover sub-pages. For several selected pages it is called **Make read-only**.

While a page is read-only:

- its content cannot be changed – text, a database's records, whiteboards, notebooks, the cover,
- neither can its title, icon, appearance and aliases, and it cannot be archived or deleted (greyed out in the menu); it still goes along with its parent. A **duplicate** can be edited, {since=0.17.1}
- it cannot be moved, published or its publication changed; the **Web** tab under **Share** says so,
- editing through [links](/sharing#links-with-their-own-permissions) stops; reading through links and an existing publication keep working,
- PDFs on it cannot be annotated and meetings not recorded, and the [MCP server](/mcp), workflows, quick capture and the web clipper do not write into it.

To protect content further:

- **Permissions:** keep it in a private space or share the page only with chosen people (see above).
- **Journal PIN:** a [journal can be locked with a PIN](/journal#pin-lock).
- **[Encrypted spaces](/encrypted-spaces):** readable only with the space key.
- **For people outside:** share links and publications can have a [password and an expiry date](/sharing#password-and-expiry-date).

## Workflows: permissions and “runs as”

[Workflow pages](/workflows) follow the normal page permissions: readers see the status, the flow and the runs; editors (full members with edit rights) build, test, activate and pause. **Guests** do not see workflow pages and cannot start or approve a workflow. An active workflow **runs as** the person who last activated it – it only sees and changes what they may, and pauses when they lose their rights.

## Storage quota

Every workspace can have a quota. Uploads, copies, templates and imports beyond it are refused. Administrators see the usage under **Settings → Instance → Workspaces**.
