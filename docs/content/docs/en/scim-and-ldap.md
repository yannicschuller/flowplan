---
keywords: scim, ldap, active directory, ad, memberof, nested groups, group, in chain, 1.2.840.113556.1.4.1941, ldap_user_filter, filter, search account, unreachable, cannot be reached, nicht erreichbar, set up incorrectly, troubleshooting, test connection, strongerauthrequired, invalidcredentials, okta, entra id, provisioning, directory
---

# Users from a directory: SCIM and LDAP

Have the identity provider create and remove accounts via SCIM, or check sign-ins against an LDAP directory such as Active Directory.

## User provisioning (SCIM)

With SCIM 2.0 your identity provider creates accounts in Flowplan, keeps name and address up to date and deactivates accounts as soon as someone leaves – without the person having to sign in first. Flowplan speaks SCIM 2.0 as in RFC 7643/7644 (users and groups, filters, PATCH).

**Setting up**

::: steps

1. **Settings → Instance → Sign-in & SSO → SCIM tokens**: **Create token**. The token starts with `fpscim_` and is shown only once; only its hash is stored. You can revoke it at any time.
2. At the provider, enter the **SCIM base URL** `<APP_URL>/api/scim/v2` and the token as **bearer token**.
3. Assign people and groups to the app at the provider, or turn on "Push Groups".

:::

**What Flowplan does with it**

- **Accounts**: a new SCIM account is an SSO account. If an account with the same confirmed e-mail address exists, it is linked instead of duplicated; an address someone only typed in at sign-up on an instance without e-mail does not count – the addresses of admins and the setup account do {since=0.15.0}. At the first OIDC sign-in the person takes over the prepared account – by the `externalId` (= the provider's `sub`) or a verified e-mail address.
- **Deactivating**: `active: false` disables the account like **Block** under **Settings → Instance → Users** – all sessions end at once, API tokens stop working. `active: true` enables it again. **Deleting** (DELETE) deactivates and unlinks; the content and the account itself stay, final deletion is still up to the admins. The last admin account with a password cannot be deactivated over SCIM.
- **Groups**: SCIM groups do not create groups in Flowplan. Their **display name** counts like an SSO group from the token: the [SSO group mappings](/sso-oidc#map-sso-groups-to-workspaces) give the role and workspace groups, and all rules from there apply (the mapping always wins, the last owner stays). Membership changes take effect at once, not only at the next sign-in. A person's OIDC groups and SCIM groups are combined.
- Accounts with e-mail and password can be linked and deactivated, but mappings do not change their memberships.
- The **last SCIM requests** with their status are listed under **Settings → Instance → Sign-in & SSO → SCIM tokens** – useful when the provider reports errors.

Not supported: bulk, sorting, `/Me` and password changes (Flowplan stores no password for SCIM accounts).

### Read whether an address is confirmed {since=0.17.1}

A service that relies on an account's address sees on every user whether it is confirmed:

    "urn:ietf:params:scim:schemas:extension:flowplan:2.0:User": { "emailVerified": true }

- `true` means: the person opened the link in the confirmation e-mail, an admin confirmed the address, or the SSO provider or sign-in proxy vouches for it. The address of the setup account counts too. An address that was only typed in or only comes from SCIM or LDAP is `false`, and so are an accepted invitation on its own and an account without an address.
- The field is read-only. If a client sends it, it is ignored. When the address changes over SCIM, it goes back to `false`.
- `filter`, `attributes` and `excludedAttributes` know it by its full name, e.g. `filter=urn:ietf:params:scim:schemas:extension:flowplan:2.0:User:emailVerified eq true`. `/Schemas` describes it. Older servers do not send it: without the field, nothing is known about the address.

### SCIM with common providers

- **Okta**: app integration (SAML or OIDC) → **Provisioning** → "SCIM connector base URL" = `<APP_URL>/api/scim/v2`, "Unique identifier field for users" = `userName`, authentication mode **HTTP Header** with the token. Under "To App" turn on *Create Users*, *Update User Attributes* and *Deactivate Users*; add groups under **Push Groups**.
- **Microsoft Entra ID**: enterprise application → **Provisioning** → mode *Automatic*, "Tenant URL" = `<APP_URL>/api/scim/v2`, "Secret Token" = the token, **Test connection**. Keep `userPrincipalName` → `userName` and `objectId` → `externalId` in the attribute mappings; set the scope to "Sync only assigned users and groups". Entra works in cycles of about 40 minutes.
- **Authentik**: **Applications → Providers → create a SCIM provider**, URL `<APP_URL>/api/scim/v2`, enter the token; attach the provider to the Flowplan application as **backchannel provider**. Groups are sent with their names.
- **Keycloak**: Keycloak has no SCIM client of its own; install a SCIM extension (e.g. "keycloak-scim") or use LDAP or OIDC groups.

## Sign-in with LDAP

With `LDAP_URL` set, the password field of the sign-in page checks names against an LDAP directory (OpenLDAP, 389 DS, Active Directory, …). The field is then called **E-mail address or user name**.

- **Accounts with e-mail and password** keep signing in with their Flowplan password. Every other name is searched with the search account (`LDAP_BIND_DN`) and `LDAP_USER_FILTER` below `LDAP_BASE_DN`, and the password is checked by binding as that person. Empty passwords are never sent; the name is escaped as in RFC 4515, so `*` or `)` in a name do not change the filter.
- An LDAP account is a directory account like an SSO account: the first time it is created by its DN or linked to an existing SSO/SCIM account with the same address. An account with e-mail and password of the same address is never taken over.
- **Groups** come from `LDAP_GROUP_ATTRIBUTE` (default `memberOf`): Flowplan takes the group's name (the first RDN, usually the CN, e.g. `flowplan-admins`) **and** the full DN. Either can be used in the [SSO group mappings](/sso-oidc#map-sso-groups-to-workspaces) and as `OIDC_ADMIN_GROUP`.
- **Hourly sync**: Flowplan reads all LDAP accounts again – groups, name, address. Whoever is missing from the directory or locked there (Active Directory `userAccountControl`, 389 DS `nsAccountLock`, OpenLDAP ppolicy `pwdAccountLockedTime`) is disabled; once they are back, they are enabled again. Accounts disabled by an admin stay disabled. A run that would disable more than half of the accounts (at least five) stops – that is more likely a wrong configuration.
- **Two-factor sign-in** applies as for passwords: LDAP accounts can set up an authenticator app, and the instance's policy ("admins" or "everyone") applies to them too.
- **Settings → Instance → Sign-in & SSO → LDAP directory** shows the status, **Test connection** and **Sync now** with the last result.

| Variable | Default | Meaning |
| --- | --- | --- |
| `LDAP_URL` | *empty* | `ldap://host:389` or `ldaps://host:636`. Without it, no LDAP. |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | *empty* | Search account. Without it, the search is anonymous. |
| `LDAP_BASE_DN` | – | Where people are searched, e.g. `ou=people,dc=example,dc=org`. |
| `LDAP_USER_FILTER` | `(\|(uid={user})(mail={user}))` | `{user}` is replaced by the escaped name. Active Directory: `(\|(sAMAccountName={user})(userPrincipalName={user})(mail={user}))`. |
| `LDAP_GROUP_ATTRIBUTE` | `memberOf` | Attribute with the person's groups. |
| `LDAP_TLS_CA` | *empty* | CA certificate for `ldaps://` or StartTLS (file path or PEM text). |
| `LDAP_TLS_SERVERNAME` | *empty* | The name the certificate is checked against when `LDAP_URL` uses an IP address or another name (e.g. `dc1.corp.local`). {since=0.9.7} |
| `LDAP_TLS_REJECT_UNAUTHORIZED` | *empty* (verify) | `false` turns certificate verification off – only this value; Flowplan then warns at startup, under Sign-in & SSO and in the security overview. Better: `LDAP_TLS_CA` and `LDAP_TLS_SERVERNAME`. Also applies to contacts from the directory. {since=0.9.7} |
| `LDAP_STARTTLS` | `false` | `true`: encrypt `ldap://` with StartTLS. |
| `LDAP_TIMEOUT_MS` | `8000` | Time limit per LDAP operation. |

### Examples

**OpenLDAP** (with the `memberof` overlay):

    LDAP_URL=ldaps://ldap.example.org
    LDAP_BIND_DN=cn=flowplan,ou=services,dc=example,dc=org
    LDAP_BIND_PASSWORD=…
    LDAP_BASE_DN=ou=people,dc=example,dc=org

**Active Directory**:

    LDAP_URL=ldaps://dc1.corp.example.com
    LDAP_BIND_DN=CN=svc-flowplan,OU=Service,DC=corp,DC=example,DC=com
    LDAP_BASE_DN=OU=Staff,DC=corp,DC=example,DC=com
    LDAP_USER_FILTER=(&(objectCategory=person)(|(sAMAccountName={user})(userPrincipalName={user})(mail={user})))

**Keycloak** as the source: Keycloak itself is no LDAP server – connect Flowplan to the same directory Keycloak uses through "User Federation", or use OIDC.

**Authentik**: create an LDAP outpost (provider "LDAP", base DN e.g. `dc=ldap,dc=goauthentik,dc=io`), a service account with "Search full LDAP directory" as `LDAP_BIND_DN` (`cn=<name>,ou=users,<base>`), `LDAP_USER_FILTER=(|(cn={user})(mail={user}))`. Groups are in `memberOf`.

### Only members of a group (Active Directory) {since=0.12.4}

To let only members of one group sign in, add the group to `LDAP_USER_FILTER`. A complete example for Active Directory – sign-in with the account name, the UPN or the e-mail address, only for members of the group `Flowplan`:

    LDAP_URL=ldaps://dc1.corp.example.com
    LDAP_BIND_DN=CN=svc-flowplan,OU=Service,DC=corp,DC=example,DC=com
    LDAP_BIND_PASSWORD=…
    LDAP_BASE_DN=OU=Staff,DC=corp,DC=example,DC=com
    LDAP_USER_FILTER=(&(objectCategory=person)(objectClass=user)(|(sAMAccountName={user})(userPrincipalName={user})(mail={user}))(memberOf=CN=Flowplan,OU=Groups,DC=corp,DC=example,DC=com))

`memberOf=…` counts **direct** members only. To include members of groups inside `Flowplan` (nested groups), use Active Directory's "in chain" matching rule `1.2.840.113556.1.4.1941` in place of the last part:

    (memberOf:1.2.840.113556.1.4.1941:=CN=Flowplan,OU=Groups,DC=corp,DC=example,DC=com)

- The value is the group's full DN, exactly as in its `distinguishedName` attribute; the group may lie outside `LDAP_BASE_DN`. Inside a filter, `(`, `)`, `*` and `\` are written `\28`, `\29`, `\2a` and `\5c` – a group `CN=Sales\, EU` becomes `CN=Sales\5c, EU`.
- Flowplan checks `LDAP_USER_FILTER` at start and writes a broken one to the server log; **Test connection** checks it too ([LDAP troubleshooting](#ldap-troubleshooting)). Before 0.12.4 the `:1.2.840.113556.1.4.1941:` form was not understood and every sign-in showed "cannot be reached".
- The in-chain rule is evaluated by the domain controller and can be slow in large directories with deep nesting; `LDAP_TIMEOUT_MS` applies.
- The group mappings and `OIDC_ADMIN_GROUP` see the groups in `memberOf`, i.e. the direct ones: map the groups people are directly in.
- In a shell or `docker run -e`, put the filter in single quotes; in a Compose `.env` file or `environment:` list, write it as it is.
- OpenLDAP and 389 DS have no in-chain rule: there, filter on a group the people are in directly.

### LDAP troubleshooting {since=0.12.4}

Start with **Test connection** under **Settings → Instance → Sign-in & SSO → LDAP directory**: it connects, signs in with the search account, reads `LDAP_BASE_DN`, checks `LDAP_USER_FILTER` and names the cause. For every failed sign-in that is not a wrong password, the server log has a line starting with "LDAP", without the name of the person. After changing a variable, restart the container.

| What you see | Cause | Fix |
| --- | --- | --- |
| Sign-in: "The directory service (LDAP) cannot be reached right now." | No answer from the LDAP server or the connection broke off: wrong host or port, firewall, DNS, certificate, timeout. The log line "LDAP sign-in failed" has the details. | Run **Test connection** and follow the rows below. |
| Sign-in: "Sign-in through the directory (LDAP) is set up incorrectly – please contact your administrator." | `LDAP_USER_FILTER` is invalid, or the directory refuses the search account. Log: "LDAP_USER_FILTER is invalid: …" or "LDAP search account rejected (LDAP_BIND_DN/LDAP_BIND_PASSWORD)". | Fix the variable named in the log. |
| Sign-in: "E-mail address or password is wrong." | The person's password is wrong – or the filter finds nobody (not in the group, another attribute, outside `LDAP_BASE_DN`) or several entries (log: "matches more than one entry"). | Check the filter with the name in a tool such as `ldapsearch`; make it match exactly one entry. |
| Test: "LDAP_USER_FILTER is invalid: …" | Unbalanced parentheses, an unescaped `(`, `)`, `*` or `\` in a value, or `{user}` missing. | Correct the filter (see above). |
| Test: "The directory refuses the search account (invalidCredentials)" | Wrong `LDAP_BIND_DN` or `LDAP_BIND_PASSWORD`, or the account is locked or its password expired. | Active Directory takes the full DN or the UPN (`svc-flowplan@corp.example.com`). |
| Test: "The directory requires an encrypted connection (strongerAuthRequired)" | The server allows no password sign-in over unencrypted `ldap://` (Active Directory with LDAP signing required). | `ldaps://…:636` or `LDAP_STARTTLS=true`. |
| Test: "The directory does not allow anonymous searches" | `LDAP_BIND_DN` is empty. | Set a search account. |
| Test: "The base DN … was not found (noSuchObject)" | A typo or wrong domain parts in `LDAP_BASE_DN`. | Copy the DN from the directory. |
| Test: "No LDAP server answers … (connection refused)" | Wrong port, or the service does not run. | 389 for `ldap://`, 636 for `ldaps://`. |
| Test: "The LDAP server did not answer in time" | A firewall drops the connection, a wrong host, or a slow server. | Check the route from the container; raise `LDAP_TIMEOUT_MS` if needed. |
| Test: "The host name in LDAP_URL cannot be resolved (DNS)" | The container does not know the name. | Full host name, or `extra_hosts` in Compose. |
| Test: "unable to verify the first certificate", "… altnames" | Private CA or another name in the certificate. | `LDAP_TLS_CA`, `LDAP_TLS_SERVERNAME`. |

### Contacts from LDAP

[Contacts databases](/contacts#contacts-from-the-ldap-directory) import people from the directory and keep them in sync (directory → Flowplan only). Flowplan uses the server, search account and TLS of the LDAP sign-in (`LDAP_URL`, `LDAP_BIND_DN`/`LDAP_BIND_PASSWORD`, `LDAP_TLS_CA`, `LDAP_STARTTLS`, `LDAP_TIMEOUT_MS`). Base and filter can be separate:

| Variable | Default | Meaning |
| --- | --- | --- |
| `LDAP_CONTACTS_BASE_DN` | `LDAP_BASE_DN` | Where contacts are searched; the OU tree of the import dialog starts here. Entries outside it cannot be reached. |
| `LDAP_CONTACTS_FILTER` | `(&(\|(objectClass=inetOrgPerson)(objectClass=user)(objectClass=contact))(!(objectClass=computer)))` | Which entries are people. |
| `LDAP_CONTACTS_SYNC_MINUTES` | `60` | Interval of the sync (15–1440). |
| `LDAP_CONTACTS_ATTRIBUTES` | – | More attributes mappings may use (separated by commas or spaces). Without it only the attributes of the default mapping are allowed. |
| `LDAP_CONTACTS` | on | `off` turns contacts from the directory off. |

For contacts alone, `LDAP_URL` with `LDAP_CONTACTS_BASE_DN` is enough; without `LDAP_BASE_DN`, sign-in with LDAP stays off.

**Settings → Instance → Sign-in & SSO → Contacts from LDAP** shows where base and filter come from and overrides them: base DN, filter, sync every … minutes, **More attributes** (attributes allowed on top of `LDAP_CONTACTS_ATTRIBUTES`, separated by commas) and **Allowed** (off: nobody can import, the sync rests). Stored values take precedence over the environment; empty fields fall back to the environment. **Test connection** checks the bind and the base with what the form holds, also before saving. {since=0.18.0} The search account's password stays in the environment and is never stored. Changes and imports are recorded as the security event “Security-relevant setting changed”.

Who may use the directory: instance administrators, accounts that sign in with LDAP and full members (not guests) of a workspace created by an administrator, an LDAP account or the instance itself – or by someone invited that way in turn {since=0.11.5} –, never guests of the contacts database's workspace and never an API token. Someone with only workspaces of their own, or invited only by people outside the organisation, therefore cannot reach the directory, even though anyone may create workspaces. See [Contacts from the LDAP directory](/contacts#contacts-from-the-ldap-directory).

Limits: at most 500 people per list in the dialog (search for more), 2000 linked contacts and 20 OUs per database; every operation has the `LDAP_TIMEOUT_MS` time limit.
