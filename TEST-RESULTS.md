# Verification · 2.1.2

The Astro production build and type checks passed locally. The source includes the tests.

| Scope | Verified locally |
|---|---|
| PGlite | 11 tests passed. The new backup role sees private data, cannot update memories or run a purge, and can be provisioned twice. |
| Compiled Worker | 20 HTTP checks with simulated providers. Two signed editor requests fetched one key set and returned 422 for an unknown action. Both notification paths returned before simulated email delivery. |
| Chromium | Six static pages at 320, 390 and 1440 pixels passed overflow checks. Editing before submission and retrying after a lost response kept the same receipt. Withdrawal confirmation remained visible. A simulated HTML block page showed a readable message and preserved contact text. |
| Backup verification | A six-table COPY fixture passed. The same fixture missing a row was rejected. Bash and POSIX shell syntax checked. |

The PostgreSQL 18 Docker recovery job is included but has not run in this sandbox. Docker is unavailable and the local PostgreSQL 17 server could not create a listening socket. PGlite excludes pg_cron. Production Supabase permissions, actual scheduling, Cloudflare routing and Access, R2 marker writes, GitHub OAuth, email, Turnstile and a live encrypted restoration still need staging verification. See README.md.
