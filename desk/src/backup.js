// Nightly backup: the whole D1 database as one gzip-compressed JSON document in R2.

export const BACKUP_FORMAT = 'review-desk-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_PREFIX = 'd1/';
export const KEEP_DAILY = 30;
const PAGE_SIZE = 500;
const KEY_PATTERN = /^d1\/\d{4}-\d{2}-\d{2}\.json\.gz$/;

const quoteIdent = (name) => `"${name.replaceAll('"', '""')}"`;
const isInternal = (name) => name.startsWith('sqlite_') || name.startsWith('_cf_') || name.startsWith('d1_');
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// D1 returns a BLOB as an array of byte values; node:sqlite returns a Uint8Array. Both become
// {"$blob": "<hex>"}, which JSON can carry and the restore script writes as X'..'.
function encodeValue(value) {
  if (value instanceof ArrayBuffer) return { $blob: hex(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) return { $blob: hex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  if (Array.isArray(value)) return { $blob: hex(value) };
  return value ?? null;
}

async function exportTable(db, name) {
  const info = await db.prepare('SELECT name FROM pragma_table_info(?1) ORDER BY cid').bind(name).all();
  const columns = info.results.map((r) => r.name);
  const rows = [];
  let last = -Infinity;
  for (;;) {
    const page = await db
      .prepare(`SELECT rowid AS __rowid, * FROM ${quoteIdent(name)} WHERE rowid > ?1 ORDER BY rowid LIMIT ${PAGE_SIZE}`)
      .bind(last)
      .all();
    for (const row of page.results) rows.push(columns.map((c) => encodeValue(row[c])));
    if (page.results.length < PAGE_SIZE) break;
    last = page.results[page.results.length - 1].__rowid;
  }
  return { columns, rows };
}

// Returns the backup document: every table with its rows, plus the CREATE statements.
export async function exportDatabase(db, now = new Date()) {
  const master = await db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('table', 'index', 'trigger') ORDER BY rowid")
    .all();
  const kept = master.results.filter((r) => r.sql && !isInternal(r.tbl_name));
  const tables = {};
  for (const t of kept.filter((r) => r.type === 'table')) tables[t.name] = await exportTable(db, t.name);
  const statements = (type) => kept.filter((r) => r.type === type).map((r) => r.sql);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    created_at: now.toISOString(),
    schema: { tables: statements('table'), indexes: statements('index'), triggers: statements('trigger') },
    tables,
  };
}

async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function listBackupKeys(bucket) {
  const keys = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: BACKUP_PREFIX, cursor });
    for (const o of page.objects) if (KEY_PATTERN.test(o.key)) keys.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys.sort();
}

// The daily cron. Writes d1/<YYYY-MM-DD>.json.gz, then deletes all but the newest KEEP_DAILY.
export async function runBackup(env, deps) {
  if (!env.BACKUPS) {
    console.log('backup skipped: no BACKUPS R2 binding');
    return null;
  }
  const now = deps.now();
  const doc = await exportDatabase(env.DB, now);
  const key = `${BACKUP_PREFIX}${now.toISOString().slice(0, 10)}.json.gz`;
  const customMetadata = Object.fromEntries(Object.entries(doc.tables).map(([n, t]) => [`rows_${n}`, String(t.rows.length)]));
  await env.BACKUPS.put(key, await gzip(JSON.stringify(doc)), {
    httpMetadata: { contentType: 'application/gzip' },
    customMetadata,
  });
  const keys = await listBackupKeys(env.BACKUPS);
  const old = keys.slice(0, Math.max(keys.length - KEEP_DAILY, 0));
  if (old.length) await env.BACKUPS.delete(old);
  return key;
}
