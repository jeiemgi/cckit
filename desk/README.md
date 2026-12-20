# Review desk

A Cloudflare Worker with a D1 database. Agents post **cards**: a question for a person, with options and links. People answer them. Every answer is stored append-only, and the asking agent gets a signed notice.

The desk is not a ticket tracker (GitHub Issues stays the tracker), not a trace store (a card links to a trace, it does not hold one), and not a dashboard. It holds questions waiting for a person and the answers they gave. This version has the API only; the page and the MCP server come later.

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

```bash
npx wrangler@4 deploy
```

Then add a custom domain (for example `desk.example.com`) in the Cloudflare dashboard under the Worker's Settings, Domains and Routes.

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

## Test

```bash
bash desk-test.sh
```

The tests run the API against a real SQLite database through a D1-shaped adapter (`test/d1-sqlite.mjs`). The script skips with a note when Node is missing or has no `node:sqlite`.
