// Turns a desk backup into a SQL file for an EMPTY D1 database.
//   node scripts/restore-backup.mjs <backup.json.gz | backup.json> --out restore.sql
//   npx wrangler@4 d1 execute <database> --remote --file restore.sql
// Order: tables, then every INSERT, then indexes and triggers.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const FORMAT = 'review-desk-backup';
const VERSION = 1;

const quoteIdent = (name) => `"${name.replaceAll('"', '""')}"`;

export function sqlValue(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'string') return `'${v.replaceAll("'", "''")}'`;
  if (typeof v === 'object' && typeof v.$blob === 'string' && /^(?:[0-9a-f]{2})*$/.test(v.$blob)) return `X'${v.$blob}'`;
  throw new Error(`cannot write value of type ${typeof v}`);
}

export function parseBackup(bytes) {
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  const doc = JSON.parse(raw.toString('utf8'));
  if (doc === null || typeof doc !== 'object' || doc.format !== FORMAT) throw new Error(`not a ${FORMAT} file`);
  if (doc.version !== VERSION) throw new Error(`unsupported backup version ${doc.version}; this script reads version ${VERSION}`);
  return doc;
}

export function buildRestoreSql(doc) {
  const out = [`-- ${FORMAT} v${VERSION}, created ${doc.created_at}. Load into an empty database.`];
  const stmt = (sql) => {
    let body = sql.trim();
    while (body.endsWith(';')) body = body.slice(0, -1);
    out.push(`${body};`);
  };
  for (const sql of doc.schema.tables) stmt(sql);
  for (const [name, t] of Object.entries(doc.tables)) {
    const cols = t.columns.map(quoteIdent).join(', ');
    for (const row of t.rows) stmt(`INSERT INTO ${quoteIdent(name)} (${cols}) VALUES (${row.map(sqlValue).join(', ')})`);
  }
  for (const sql of doc.schema.indexes) stmt(sql);
  for (const sql of doc.schema.triggers) stmt(sql);
  return `${out.join('\n')}\n`;
}

function main(argv) {
  const outAt = argv.indexOf('--out');
  const file = argv.find((a, i) => !a.startsWith('--') && i !== outAt + 1);
  const out = outAt >= 0 ? argv[outAt + 1] : undefined;
  if (!file || !out) {
    console.error('usage: restore-backup.mjs <backup.json.gz|backup.json> --out <restore.sql>');
    process.exit(2);
  }
  try {
    const doc = parseBackup(readFileSync(file));
    writeFileSync(out, buildRestoreSql(doc));
    const rows = Object.values(doc.tables).reduce((n, t) => n + t.rows.length, 0);
    console.log(`wrote ${out}: ${Object.keys(doc.tables).length} tables, ${rows} rows`);
  } catch (e) {
    console.error(`restore-backup: ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
