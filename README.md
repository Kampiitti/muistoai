# muisto.ai · 2.1.2

Astro 5 on Cloudflare Pages, PostgreSQL on Supabase, Cloudflare Access for editors, private R2 withdrawal markers, Markdown and Decap for publishing. This package is source code. It contains no production secrets, customer data or configured third-party accounts.

## First local run

Use Node 24, npm and an empty working directory. Work from the directory containing package.json.

```sh
npm ci
npm run check
npm test
npm run build
node tests/routes.mjs
npx playwright install chromium
node tests/mobile.mjs
npm run dev
```

Open the address printed by Astro. The homepage, field notes, forms and privacy page work as static pages. The local dev server has the Cloudflare proxy disabled. Without bindings the archive displays a temporary outage and the studio denies access. The tests use isolated PostgreSQL and simulated service responses. Use npm run preview after a build for the local Pages runtime with test bindings. For a test origin set SITE_ORIGIN exactly, including the port and no final slash.

View the donation flow at /archive/new/. Preview a memory and save the receipt before sending. You can edit the preview repeatedly without changing the saved code. The browser sends the digest for creation and the code over HTTPS for status or withdrawal. Retrying in the same page reuses the saved code. After a reload, check the saved code at /archive/manage/ before starting over. A new form creates a new code. A duplicate with changed credit, consent or text returns 409. Never submit the code through contact.

## Visibility and expiry

The archive listing and individual entries intentionally set noindex,noarchive. People with the link can still read, quote and share a published memory. Search directives are a request to compliant crawlers, not access control. AI-export permission is independent and off by default. Field notes remain indexable. Review both archive templates and the public consent copy before changing discoverability.

The studio lists pending entries and inbox messages oldest first. Each shows its UTC deletion date and a warning during the final seven days. The 90-day timer starts at submission even if the message is unread. Reading does not reset it. Review those queues at least weekly.

## Staging setup

1. Create a private GitHub repository. Set the repository name in public/admin/config.yml and push this entire directory, including .github and the lockfile. Keep preview secrets separate from production. Never give untrusted branch builds production access. CI runs on pushes and pull requests.
2. Use a disposable Supabase project first. Run supabase/schema.sql as the database owner. The combined transaction contains the ordered files from supabase/migrations. Run it once per release. The scheduler requires pg_cron. Verify cron.job and cron.job_run_details. An unavailable scheduler should stop the installation.
3. For an existing v2 or v2.1 installation, take a verified backup and use a staging clone first. Stop writes while upgrading. Confirm no duplicate receipt digests, no multiple receipts per memory and no missing receipts. Resolve discrepancies manually with the editor. Verify legacy receipt lookups and audit records. The migration assumes the original constraint names. Old v2 free-text report snippets in the audit detail are scrubbed. Handle already-withdrawn records and old backups as described below.
4. Create a private R2 bucket for recovery markers. Upload a small object named ledger-ready at its root. Set a lifecycle rule deleting objects under removed/ after 40 days. Leave ledger-ready in place. Bind this bucket as WITHDRAWALS to the Pages project. Give no browser or public read access. Donations require the marker. Verify write permissions using a synthetic withdrawal.
5. Connect Cloudflare Pages to the repo. Use npm run build, output dist, Node 24, compatibility date 2026-03-01 or later and nodejs_compat. No runtime image transformations or application sessions are required. The adapter may suggest a SESSION KV namespace, which you can bind if required by the deployment. Bind production and preview independently.
6. Use a stable staging hostname. For each environment configure a single Cloudflare Access self-hosted application covering both /studio/* and /api/admin with the same audience. Allow only the editor account with MFA at its identity provider. The server verifies the signed JWT, issuer, audience and exact editor email on both routes. Missing identity returns 401. Restrict alternate hostnames and previews as well. Never put a shared admin password in the browser. Enable managed edge rate limiting for the public form endpoints.
7. For production, configure the custom domain muisto.ai and redirect www to the canonical hostname. Verify existing DNS and mail records before changing nameservers. Register GitHub OAuth callback https://muisto.ai/api/auth and homepage https://muisto.ai. The gateway deliberately accepts only this production origin. Use a separate app and corresponding code/config changes to test OAuth on a different domain. Decap requires repository write access. Use a dedicated editor identity with limited repository access.
8. Test /admin/ with a draft. Saving opens an editorial branch. Set draft to false before publishing. Four supplied drafts remain unpublished and Hello World is public. Review the narrator’s speculative claims before publishing. Check the post, RSS and sitemap after the production build.

### Configuration

| Name | Location | Value |
|---|---|---|
| NODE_VERSION | Build | 24 |
| PUBLIC_TURNSTILE_SITE_KEY | Build, optional | Public site key. Rebuild whenever changed. |
| TURNSTILE_SECRET | Runtime, optional | Matching verification secret. Set both keys or neither. |
| SITE_ORIGIN | Runtime | Defaults to https://muisto.ai. Exact origin of the current deployment. |
| SUPABASE_URL | Runtime | Project URL |
| SUPABASE_ANON_KEY | Runtime | Public database reader credential |
| SUPABASE_SERVICE_KEY | Runtime secret | Server-only service role credential |
| RATE_SECRET | Runtime secret | Independent random value from openssl rand -hex 32 |
| ACCESS_ISSUER | Runtime | https://YOURTEAM.cloudflareaccess.com without a trailing slash |
| ACCESS_AUD | Runtime | Cloudflare Access application audience |
| EDITOR_EMAIL | Runtime | Exact email returned by the identity provider |
| WITHDRAWALS | Runtime R2 binding | Private marker bucket |
| GH_CLIENT_ID, GH_CLIENT_SECRET | Production runtime | GitHub OAuth credentials |
| RESEND_API_KEY, NOTIFY_EMAIL | Runtime, optional | Link-only notifications. Verify archive@muisto.ai as sender first. |

Do not prefix secrets with PUBLIC_. A startup health request only checks public read availability. Set GitHub Actions repository variable MUISTO_STAGING_ORIGIN to your staging HTTPS origin (without a path or credentials) to enable its daily check before launch. The workflow expects a publicly reachable /api/ping JSON endpoint. Do not remove Access from protected previews for this check. Use an authenticated monitor instead if necessary. Set MUISTO_LIVE to true to check production independently. Remove the staging variable when retiring staging. The check cannot guarantee uptime. Monitor missed cron runs, backup age and withdrawal failures separately.

## Ownership and restoration

The donation, moderation, reporting and withdrawal functions use transactions and a restricted search path. Receipt ownership and stale moderation are checked inside the database. A withdrawal first saves an independent marker, then clears the body, name, year and AI permission and removes related reports. Only a successful database response confirms removal. If R2 or the database fails, the visitor should retry and confirm status. The two services do not share a transaction. An R2 marker surviving a failed database update is treated as a removal request on restoration. Reconcile such failures promptly. Never log receipt codes or form bodies.

New removals retain a minimal tombstone and receipt digest for 35 days plus the nightly sweep. The public page immediately returns 404. Hidden entries remain private until reviewed. Purges delete expired pending, declined and withdrawn entries, old reports, correspondence and audit records. Review hidden entries monthly. For older databases, record every existing removed UUID in the independent ledger before trusting a backup. Historical purges may no longer be reconstructible. Quarantine pre-upgrade snapshots and review manually before restoring any old content.

### Encrypted backups

After schema installation, run ops/backup-role.sql as an administrator authorized to assign BYPASSRLS. In an interactive administrator psql session run `\password muisto_backup` and set a unique generated password privately. Use a fresh role dedicated to this database. Never reuse an existing privileged account. BYPASSRLS skips row policies on any table the role can read. Inspect grants inherited via PUBLIC and do not grant other memberships. If the hosted project blocks role creation, ask its administrator to provision the equivalent role and confirm the check passes. Never switch on --enable-row-security to silence errors.

Use the session pooler connection details for muisto_backup (pooler username typically muisto_backup.PROJECT_REF). Use a URL-encoded password. The job holds a repeatable-read transaction open and imports its snapshot into a second connection. Reserve two session connections. Transaction pooling is unsuitable. The checked dump requires the named role, checks BYPASSRLS, compares all six source counts against COPY records from pg_restore and fails on missing tables or mismatches. Legitimately empty tables are supported. Temporary plaintext exists only on the container RAM filesystem (512 MiB limit). Review capacity and refresh the pinned Docker image digest with each PostgreSQL maintenance cycle.

Create a restricted GitHub environment named production-backups, allowing only the protected main branch. Store DATABASE_URL (the Supabase session pooler URI for muisto_backup described above) and AGE_PUBLIC_KEY in that environment. Keep the private key offline outside the repository. Generate it on a trusted machine with age-keygen -o muisto-backup-key.txt. Store a separate recovery copy securely. The backup workflow runs daily at 04:23 UTC. It checks a six-table pg_dump 18 snapshot and streams it into age before uploading a 30-day artifact. Confirm the database major version is supported and the backup role can read every row. The schema and transient counters are excluded. Retain the matching Git revision independently. Test actual decryption and restoration. Monitor failed or missing scheduled runs.

### Isolated regression tests

Run `bash tests/counts.sh` for the table-count check. With Docker and age installed, `bash tests/recovery.sh` creates an isolated PostgreSQL 18 container, seeds public and private entries, checks backup privileges, encrypts and restores into a second database, and replays a simulated R2 marker. The CI recovery job runs both scripts. It does not test the actual hosting account, pg_cron, production keys or the live R2 bucket.

### Recovery drill

Never run recovery on the live database. Use an isolated, empty project with the matching schema, no public traffic, and scheduled cleanup paused. Use a trusted machine with age, PostgreSQL 18 tools, Python 3 and boto3. Configure RESTORE_URL, AGE_IDENTITY, R2_ENDPOINT, R2_BUCKET, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY using a read-only R2 identity. Verify the marker bucket belongs to the source deployment. Use only a verified backup no more than 30 days old.

```sh
CONFIRM_ISOLATED=YES bash ops/restore.sh /safe/path/muisto-YYYYMMDDTHHMMSSZ.dump.age
```

The script restores data, applies the independent withdrawal markers, hides previously published rows for review and sweeps expired data. If a step fails, keep the target offline and repeat on a fresh isolated database. Check counts, matching receipt hashes, known withdrawals, anonymous access and pending entries. Check removals and declines since the snapshot. Only republish individually verified entries. Re-enable scheduling after verification. Document recovery time and repeat quarterly.

## Launch gate

- [ ] Verify consent copy, editor contact and storage terms in /privacy/ against the actual deployment.
- [ ] Test live editor sign-in and sign-out, rejected identities and alternate hostnames.
- [ ] Submit a synthetic entry on a phone, retry after a lost response and check its saved code.
- [ ] Approve it, report it, hide and restore it. Withdraw and attempt a stale approval. Verify the link returns 404.
- [ ] Check the marker, nightly purge and delivery of link-only alerts.
- [ ] Perform the encrypted restore drill, including a withdrawal after backup.
- [ ] Verify Decap sign-in, draft publication, Turnstile, RSS and mobile layout.

## Source map

- src/pages/api/[route].ts handles archive, contact, receipt, report, health and studio operations. src/pages/api/auth.ts is the Decap callback.
- src/pages/studio/archive.astro renders the authenticated queue, reports and inbox in pages of 20.
- src/styles/global.css and src/layouts/Monitor.astro hold the design. Font licenses are included in public/fonts.
- tests/archive.test.mjs runs the migrations and transaction checks in PGlite. tests/routes.mjs exercises the built Worker with mocked providers. tests/mobile.mjs runs Chromium against built assets.
- Future AI exports must filter for currently published records with consent_ai_export=true. No bulk export is enabled.
