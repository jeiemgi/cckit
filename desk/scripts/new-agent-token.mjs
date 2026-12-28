#!/usr/bin/env node
// Mints an agent token. Prints the token once and the SQL that stores its hash.
//   node scripts/new-agent-token.mjs <name> [--desk <desk id>]
// The token acts on that desk only (default main; see src/desks.js and the DESKS var).
// Run the SQL with: npx wrangler@4 d1 execute review-desk --remote --command "<the INSERT>"
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const at = args.indexOf('--desk');
const desk = at >= 0 ? args.splice(at, 2)[1] : 'main';
const name = args[0];
if (!name || !/^[A-Za-z0-9 _.-]{1,64}$/.test(name) || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(desk ?? '')) {
  console.error('usage: new-agent-token.mjs <name> [--desk <id>]   (name: letters, digits, space, _ . - ; at most 64. desk: lowercase id from DESKS)');
  process.exit(2);
}
const token = `dsk_${randomBytes(32).toString('base64url')}`;
const hash = createHash('sha256').update(token).digest('hex');
const sql =
  `INSERT INTO agent_tokens (id, name, token_sha256, created_at, desk_id) ` +
  `VALUES ('${randomUUID()}', '${name}', '${hash}', '${new Date().toISOString()}', '${desk}');`;

console.log(`Token (shown once, store it in the agent's secrets):\n${token}\n`);
console.log(`SQL (stores only the hash):\n${sql}`);
