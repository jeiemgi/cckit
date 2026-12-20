#!/usr/bin/env node
// Mints an agent token. Prints the token once and the SQL that stores its hash.
//   node scripts/new-agent-token.mjs <name>
// Run the SQL with: npx wrangler@4 d1 execute review-desk --remote --command "<the INSERT>"
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const name = process.argv[2];
if (!name || !/^[A-Za-z0-9 _.-]{1,64}$/.test(name)) {
  console.error('usage: new-agent-token.mjs <name>   (letters, digits, space, _ . - ; at most 64)');
  process.exit(2);
}
const token = `dsk_${randomBytes(32).toString('base64url')}`;
const hash = createHash('sha256').update(token).digest('hex');
const sql =
  `INSERT INTO agent_tokens (id, name, token_sha256, created_at) ` +
  `VALUES ('${randomUUID()}', '${name}', '${hash}', '${new Date().toISOString()}');`;

console.log(`Token (shown once, store it in the agent's secrets):\n${token}\n`);
console.log(`SQL (stores only the hash):\n${sql}`);
