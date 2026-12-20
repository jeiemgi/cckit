# Review desk

A Cloudflare Worker with a D1 database. Agents post **cards**: a question for a person, with options and links. People answer them. Every answer is stored append-only, and the asking agent gets a signed notice.

The desk is not a ticket tracker (GitHub Issues stays the tracker), not a trace store (a card links to a trace, it does not hold one), and not a dashboard. It holds questions waiting for a person and the answers they gave. It has a JSON API for agents and a server-rendered page for people. The MCP server comes later.

Plain ES modules, no build step, no dependencies in this repository. Tests run on Node 22.5 or newer (`node:sqlite`).

## Cards

| Kind | What the agent asks |
| --- | --- |
| `plan_draft` | approve or change a plan |
| `judge_label` | label a judged output |
| `trace_note` | note on a trace |
| `kit_change` | approve a change to the kit itself |

A card is `open`, then `answered` after its first answer, then `closed`. A card can take several answers; a closed card takes none.

## API

All routes are JSON in and out. Errors are `{"error": "..."}`. Every route except health needs `Authorization: Bearer <token>`.

| Route | What it does |
| --- | --- |
| `GET /api/health` | `{ok: true}`, no auth |
| `POST /api/cards` | create a card: `kind`, `title` (200 chars), `body_md` (64 KiB), `options` (10 strings), `links` (https URLs), `lap_id`, `callback_url` (https) |
| `GET /api/cards?status=&kind=&limit=` | list, newest first |
| `GET /api/cards/:id` | one card with its answers, oldest first |
| `POST /api/cards/:id/answers` | append an answer: `choice` (one of the options), `note`, `marks` |
| `POST /api/cards/:id/close` | close a card |
| `POST /api/laps` | start a lap: `name` |

## The page

People use HTML pages from the same Worker. One column, 44 px touch targets, all text in `src/copy.js`. The only client code is htmx (below); every form and link also works with JavaScript off.

| Route | What it does |
| --- | --- |
| `GET /` | open cards the role may answer, newest first, grouped by kind; below them the open cards it may only read. `support` gets 403. Query: `kind=<kind>` filters, `limit=` sets the page size (default 20, at most 100), `before=<created_at>&before_id=<id>` is the cursor the "Load more" link carries |
| `GET /cards/:id` | title, kind, who asked and when, the body, https links, earlier answers; a form when the role may answer the kind |
| `POST /cards/:id/answer` | stores the answer through the same code as `POST /api/cards/:id/answers` (append-only, notice queued), then redirects to the card; with `HX-Request: true` it returns the updated answers section instead |
| `GET /static/htmx.min.js` | the vendored htmx file, no auth, cached for a year |
| `GET /login`, `GET /auth/callback`, `POST /logout` | sign-in and sign-out |

- The body is shown as escaped text with its line breaks. Markdown is not rendered and HTML is never passed through. Only `https` links are shown.
- Answer and sign-out forms carry a token that is an HMAC of the session id and the card id (`logout` for sign-out). A wrong token, or an `Origin` header that is missing or not the desk's own, gets 403.
- Every HTML response sets `Content-Security-Policy` (`default-src 'self'`, `script-src 'self'` so no inline script and no `eval`, the inline CSS allowed by hash, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.

### htmx and progressive enhancement

[htmx](https://htmx.org) 2.0.11 (0BSD) is vendored in `vendor/htmx.min.js` and served by the Worker, so the desk loads no script from another host. The page sets `<meta name="htmx-config">` with `allowEval: false`, `allowScriptTags: false`, `selfRequestsOnly: true`, `includeIndicatorStyles: false` and a `responseHandling` list that swaps 4xx and 5xx bodies too.

| Control | Without JavaScript | With htmx |
| --- | --- | --- |
| answer form | posts, redirects to the card with a saved notice | posts, swaps `#answers` (earlier answers, a fresh form, the saved notice) and the status line |
| kind filter | link to `/?kind=...` | fetches the list fragment into `#cards` |
| "Load more" | link to `/?before=...` | appends the next rows to `#rows` and replaces the link |

A request with `HX-Request: true` gets a fragment with no `<html>`. An error for such a request is a `<p class="error">` with the real status and `HX-Retarget: #feedback`, so a failed save does not wipe the form. A request with no session gets 401 and `HX-Redirect: /login`. The CSRF token and the `Origin` check are the same as for a plain form; htmx sends the same fields. Responses vary on `HX-Request`.

`src/worker.js` is the Worker entry: it imports the vendored file as text (the `rules` entry in `wrangler.jsonc` makes `*.min.js` a Text module) and passes it to `createHandler({htmx})`. Node tests read the file with `fs` and pass it the same way.

To update htmx:

1. Download the new `htmx.org` tarball from `https://registry.npmjs.org/htmx.org/-/htmx.org-<version>.tgz` and take `package/dist/htmx.min.js`.
2. Replace `vendor/htmx.min.js` with it, unmodified.
3. Run `sha256sum vendor/htmx.min.js` and put the version, URL and hash in `vendor/README.md`.
4. Run `bash desk-test.sh`. The file is served with a one-year `immutable` cache at a fixed path, so browsers that already hold the old copy keep it until the cache expires or is cleared.

### Sign-in

Authorization-code flow with PKCE (S256) and a nonce. `GET /login` reads the issuer's `${OIDC_ISSUER}/.well-known/openid-configuration` (cached 10 minutes), keeps the state, nonce and PKCE verifier in a signed cookie that lives 10 minutes, and redirects. `GET /auth/callback` checks the state, exchanges the code at the token endpoint with `client_secret_post`, verifies the ID token the way the API does, checks the nonce, then sets the session cookie.

The session cookie is `HttpOnly; Secure; SameSite=Lax` for 8 hours. It holds the id (email, else `sub`), the role and an expiry, signed with `SESSION_SECRET`. There is no session table, so a role change at the issuer shows up at the next sign-in, and a session cannot be revoked before it expires except by changing `SESSION_SECRET`, which signs everyone out.

The `/api` routes still take only bearer tokens; the cookie does nothing there.

## Who can do what

Two kinds of caller.

- **Agent**: `Authorization: Bearer dsk_...`. The desk stores only the SHA-256 of the token. An agent creates cards, reads cards, and closes the cards it created. It never answers.
- **Person**: `Authorization: Bearer <OIDC ID token>`. Any OpenID Connect issuer works. The desk checks the RS256 or ES256 signature against the issuer's JWKS, then `iss`, `aud`, `exp` and `nbf` with 60 seconds of skew. The role comes from the claim named by `OIDC_ROLE_CLAIM` (default `desk_role`).

The whole rule set is one table in `src/roles.js`.

| Role | Reads | Creates | Answers | Starts laps |
| --- | --- | --- | --- | --- |
| `superadmin` | all | all kinds | all kinds | yes |
| `admin` | all | all kinds | `plan_draft`, `judge_label`, `trace_note` | yes |
| `trainer` | all | none | `judge_label`, `trace_note` | no |
| `builder` | all | `plan_draft` | none | no |
| `support` | nothing (403 on every route but health) | none | none | no |

A person closes a card when they may answer its kind. An agent is told apart by the name on its token, so give each agent its own name.

## Deploy

Run from `desk/`. `wrangler.jsonc` holds no account id and no routes.

```bash
npx wrangler@4 d1 create review-desk          # copy database_id into wrangler.jsonc
npx wrangler@4 d1 migrations apply review-desk --remote
npx wrangler@4 secret put NOTICE_SECRET       # the HMAC key for notices
```

Set `OIDC_ISSUER`, `OIDC_AUDIENCE` and `OIDC_JWKS_URL` under `vars` in `wrangler.jsonc` (for example `https://login.example.com/`, `review-desk`, `https://login.example.com/.well-known/jwks.json`). Your issuer must put one of the five role names in the `OIDC_ROLE_CLAIM` claim of the ID token. Until the three are set, only agents can sign in.

For the page, also set `OIDC_CLIENT_ID` under `vars`, and add two secrets:

```bash
npx wrangler@4 secret put OIDC_CLIENT_SECRET  # the client secret from the issuer
npx wrangler@4 secret put SESSION_SECRET      # 32 random bytes, for example: openssl rand -base64 32
```

At the issuer, register a confidential client with the redirect URI `https://<desk host>/auth/callback` (for example `https://desk.example.com/auth/callback`) and the scopes `openid email`. The `aud` of the ID token must equal `OIDC_AUDIENCE`, so set the audience to the client id or add an audience mapper. Until `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `SESSION_SECRET` are set, `/login` answers 503.

```bash
npx wrangler@4 deploy
```

Then add a custom domain (for example `desk.example.com`) in the Cloudflare dashboard under the Worker's Settings, Domains and Routes.

Create the backup bucket before the first deploy (see Backup): `npx wrangler@4 r2 bucket create review-desk-backups`.

## Mint an agent token

```bash
node scripts/new-agent-token.mjs planner
```

It prints the token once and an `INSERT` that stores its hash. Run the `INSERT`:

```bash
npx wrangler@4 d1 execute review-desk --remote --command "<the INSERT>"
```

To revoke a token: `UPDATE agent_tokens SET revoked_at = '<now>' WHERE name = 'planner'`.

## Notices

After an answer is stored, the desk POSTs JSON to the card's `callback_url`:

```json
{"card_id": "...", "answer_id": "...", "kind": "judge_label", "choice": "pass", "note": null,
 "answered_by": "someone@example.com", "answered_at": "2026-12-01T12:00:00.000Z"}
```

Headers: `X-Desk-Timestamp` (Unix seconds) and `X-Desk-Signature: sha256=<hex>`, the HMAC-SHA256 of `"<timestamp>.<body>"` with `NOTICE_SECRET`.

A failed notice is recorded in `notices` and retried by the cron (every 5 minutes) with exponential backoff, up to 10 attempts; the row stays after that. The answer is stored first and is never lost. Delivery is at least once, so the receiver should treat `answer_id` as an idempotency key.

Verify on the receiving side:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, headers, rawBody) {
  const timestamp = headers['x-desk-timestamp'];
  const expected = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const given = headers['x-desk-signature'] || '';
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300;
  return fresh && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```

Check the signature over the raw body, before parsing it.

## Backup

A cron at `0 6 * * *` (06:00 UTC) exports the whole D1 database to the R2 bucket bound as `BACKUPS` (`review-desk-backups` in `wrangler.jsonc`; rename it there if you use another). The 5-minute cron still only retries notices.

- **Object:** `d1/<YYYY-MM-DD>.json.gz`, one gzip-compressed JSON document: `{format: "review-desk-backup", version: 1, created_at, schema, tables: {<name>: {columns, rows}}}`. `schema` holds the CREATE statements of tables, indexes and triggers, so the append-only triggers on `answers` come back with the data. Tables are read in pages of 500 rows by `rowid`. `sqlite_*`, `_cf_*` and `d1_*` tables are skipped. A BLOB is stored as `{"$blob": "<hex>"}`.
- **Row counts:** each object carries `customMetadata` `rows_<table>`, so `wrangler r2 object get` or the dashboard shows what a backup holds without opening it.
- **Retention:** the newest 30 objects under `d1/` stay; the job deletes older ones after each write. Other keys are left alone.
- **No binding:** without a `BACKUPS` binding the job logs `backup skipped` and returns.
- **Not covered:** Langfuse traces and scores stay in Langfuse Cloud; this backup holds the desk database only.

The export is a set of separate reads, not one snapshot. An answer written while the job runs can appear in `answers` but not yet in a later table read, or the reverse; run a restore check before relying on a backup.

### Restore

Restore loads into an **empty** database. `d1_migrations` is not in the backup, so the restored database has no migration history: do not run `d1 migrations apply` against it afterwards without checking it first.

```bash
# 1. fetch the backup you want
npx wrangler@4 r2 object get review-desk-backups/d1/2026-12-01.json.gz --remote --file backup.json.gz

# 2. turn it into SQL (schema, then INSERTs, then indexes and triggers)
node scripts/restore-backup.mjs backup.json.gz --out restore.sql

# 3. create an empty database and load the SQL
npx wrangler@4 d1 create review-desk-restored          # copy database_id into wrangler.jsonc
npx wrangler@4 d1 execute review-desk-restored --remote --file restore.sql
```

The script refuses a file whose `format` is not `review-desk-backup` or whose `version` is not 1. It also reads an uncompressed `.json`. Check the result before switching the Worker over, for example `npx wrangler@4 d1 execute review-desk-restored --remote --command "SELECT count(*) FROM answers"` against the `rows_answers` metadata of the object.

## Test

```bash
bash desk-test.sh
```

The tests run the API and the pages (sign-in against a fake issuer, CSRF, escaping, roles) against a real SQLite database through a D1-shaped adapter (`test/d1-sqlite.mjs`). The script skips with a note when Node is missing or has no `node:sqlite`.
