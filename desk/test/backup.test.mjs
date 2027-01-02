import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { test } from 'node:test';
import { exportDatabase, runBackup } from '../src/backup.js';
import { createHandler } from '../src/index.js';
import { buildRestoreSql, parseBackup } from '../scripts/restore-backup.mjs';
import { createD1 } from './d1-sqlite.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/restore-backup.mjs', import.meta.url));
const T = '2026-12-01T12:00:00.000Z';

function seed(db, { cards = 2 } = {}) {
  db.sqlite.exec(`INSERT INTO laps (id, name, started_at, created_by) VALUES ('lap-1', 'First lap', '${T}', 'agent-a')`);
  const ins = db.sqlite.prepare(
    `INSERT INTO cards (id, kind, title, body_md, created_by_kind, created_by, created_at)
     VALUES (?, 'trace_note', ?, ?, 'agent', 'agent-a', ?)`,
  );
  for (let i = 0; i < cards; i += 1) ins.run(`card-${String(i).padStart(5, '0')}`, `Card ${i}`, '', T);
}

function fakeR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, body, opts) {
      objects.set(key, { body, opts });
    },
    async list({ prefix, cursor } = {}) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + 7);
      const truncated = start + 7 < keys.length;
      return { objects: page.map((key) => ({ key })), truncated, cursor: truncated ? String(start + 7) : undefined };
    },
    async delete(keys) {
      for (const k of [].concat(keys)) objects.delete(k);
    },
  };
}

const dayKey = (n) => `d1/2026-10-${String(n).padStart(2, '0')}.json.gz`;
const gunzipJson = (buf) => JSON.parse(gunzipSync(Buffer.from(buf)).toString('utf8'));

function restoreInto(doc) {
  const fresh = new DatabaseSync(':memory:');
  fresh.exec(buildRestoreSql(doc));
  return fresh;
}

test('export has every table with its rows and the schema, and skips internal tables', async () => {
  const db = createD1();
  seed(db);
  db.sqlite.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
  db.sqlite.exec('CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID');
  const doc = await exportDatabase(db, new Date(T));
  assert.equal(doc.format, 'review-desk-backup');
  assert.equal(doc.version, 1);
  assert.equal(doc.created_at, T);
  assert.deepEqual(Object.keys(doc.tables).sort(), ['agent_token_desks', 'agent_tokens', 'answer_drafts', 'answer_images', 'answer_marks', 'answer_progress', 'answer_reads', 'answers', 'card_postponements', 'card_versions', 'cards', 'desk_members', 'images', 'laps', 'notices', 'oauth_clients', 'oauth_codes', 'oauth_grants', 'settings', 'settings_history', 'slack_invites', 'slack_link_tokens', 'slack_links', 'slack_messages', 'withdrawn_marks']);
  assert.equal(doc.tables.cards.rows.length, 2);
  assert.equal(doc.tables.laps.rows.length, 1);
  assert.ok(doc.tables.cards.columns.includes('title'));
  assert.equal(doc.schema.tables.length, 25);
  assert.deepEqual(doc.schema.triggers.map((s) => /CREATE TRIGGER (\w+)/.exec(s)[1]), ['answers_no_update', 'answers_no_delete', 'answer_marks_no_update', 'answer_marks_no_delete', 'withdrawn_marks_no_update', 'withdrawn_marks_no_delete', 'settings_history_no_update', 'settings_history_no_delete', 'answers_current_version', 'answer_images_no_update', 'answer_images_no_delete', 'card_postponements_no_update', 'card_postponements_no_delete']);
  assert.ok(doc.schema.indexes.some((s) => s.startsWith('CREATE INDEX cards_status_kind')));
});

test('a table of more than 500 rows is exported whole', async () => {
  const db = createD1();
  seed(db, { cards: 1203 });
  const doc = await exportDatabase(db);
  assert.equal(doc.tables.cards.rows.length, 1203);
  const idCol = doc.tables.cards.columns.indexOf('id');
  const ids = doc.tables.cards.rows.map((r) => r[idCol]);
  assert.equal(new Set(ids).size, 1203);
});

test('round trip: restore SQL loads into a fresh database with the same rows and the append-only triggers', async () => {
  const db = createD1();
  seed(db);
  db.sqlite
    .prepare(`INSERT INTO answers (id, card_id, choice, answered_by, answered_by_role, created_at) VALUES ('a1', 'card-00000', 'pass', 'p@example.com', 'trainer', ?)`)
    .run(T);
  const doc = await exportDatabase(db);
  const fresh = restoreInto(doc);
  for (const table of Object.keys(doc.tables)) {
    const want = db.sqlite.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all();
    const got = fresh.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all();
    assert.deepEqual(got, want, table);
  }
  assert.throws(() => fresh.exec("UPDATE answers SET note = 'x'"), /append-only/);
  assert.throws(() => fresh.exec('DELETE FROM answers'), /append-only/);
});

test('quotes, newlines, unicode, NULL, blobs and numbers survive the round trip', async () => {
  const db = createD1();
  seed(db, { cards: 0 });
  db.sqlite.exec('CREATE TABLE odd (id INTEGER PRIMARY KEY, s TEXT, n REAL, b BLOB)');
  const tricky = "O'Neil said \"hi\"\nline two; DROP TABLE x; -- \u00e9\u4e2d\ud83d\ude00 \\ end";
  db.sqlite.prepare('INSERT INTO odd (s, n, b) VALUES (?, ?, ?)').run(tricky, 1.5, new Uint8Array([0, 1, 254, 255]));
  db.sqlite.prepare('INSERT INTO odd (s, n, b) VALUES (?, ?, ?)').run(null, null, null);
  const doc = JSON.parse(JSON.stringify(await exportDatabase(db)));
  const rows = restoreInto(doc).prepare('SELECT s, n, b FROM odd ORDER BY id').all();
  assert.equal(rows[0].s, tricky);
  assert.equal(rows[0].n, 1.5);
  assert.deepEqual([...rows[0].b], [0, 1, 254, 255]);
  assert.deepEqual({ ...rows[1] }, { s: null, n: null, b: null });
});

test('the restore script reads gzip and plain JSON, writes the SQL, and refuses unknown formats', async () => {
  const db = createD1();
  seed(db);
  const doc = await exportDatabase(db);
  const dir = mkdtempSync(join(tmpdir(), 'desk-restore-'));
  const gz = join(dir, 'b.json.gz');
  const plain = join(dir, 'b.json');
  const bad = join(dir, 'bad.json');
  const out = join(dir, 'restore.sql');
  const { gzipSync } = await import('node:zlib');
  writeFileSync(gz, gzipSync(JSON.stringify(doc)));
  writeFileSync(plain, JSON.stringify(doc));
  for (const input of [gz, plain]) {
    execFileSync('node', [SCRIPT, input, '--out', out]);
    assert.equal(restoreInto(parseBackup(readFileSync(input))).prepare('SELECT count(*) AS n FROM cards').get().n, 2);
    assert.match(readFileSync(out, 'utf8'), /^-- review-desk-backup v1/);
  }
  for (const wrong of [{ ...doc, version: 2 }, { ...doc, format: 'other' }]) {
    writeFileSync(bad, JSON.stringify(wrong));
    assert.throws(() => execFileSync('node', [SCRIPT, bad, '--out', out], { stdio: 'pipe' }), (e) => e.status === 1);
  }
  assert.throws(() => parseBackup(Buffer.from(JSON.stringify({ ...doc, version: 2 }))), /unsupported backup version 2/);
});

test('the daily job writes today\'s gzip object with row counts and keeps the newest 30', async () => {
  const db = createD1();
  seed(db);
  const r2 = fakeR2();
  for (let n = 1; n <= 31; n += 1) r2.objects.set(dayKey(n), { body: new ArrayBuffer(0) });
  r2.objects.set('d1/readme.txt', { body: new ArrayBuffer(0) });
  const key = await runBackup({ DB: db, BACKUPS: r2 }, { now: () => new Date(T) });
  assert.equal(key, 'd1/2026-12-01.json.gz');
  const keys = [...r2.objects.keys()].filter((k) => k.endsWith('.json.gz')).sort();
  assert.equal(keys.length, 30);
  assert.equal(keys[0], dayKey(3));
  assert.equal(keys[29], 'd1/2026-12-01.json.gz');
  assert.ok(r2.objects.has('d1/readme.txt'));
  const stored = r2.objects.get(key);
  assert.equal(stored.opts.customMetadata.rows_cards, '2');
  assert.equal(stored.opts.customMetadata.rows_laps, '1');
  assert.equal(stored.opts.customMetadata.rows_answers, '0');
  const doc = gunzipJson(stored.body);
  assert.equal(doc.format, 'review-desk-backup');
  assert.equal(doc.tables.cards.rows.length, 2);
});

test('scheduled() with the 5-minute cron retries notices and writes no backup', async () => {
  const db = createD1();
  const r2 = fakeR2();
  const handler = createHandler({ now: () => new Date(T) });
  await handler.scheduled({ cron: '*/5 * * * *' }, { DB: db, BACKUPS: r2 }, undefined);
  assert.equal(r2.objects.size, 0);
  await handler.scheduled({ cron: '0 6 * * *' }, { DB: db, BACKUPS: r2 }, undefined);
  assert.deepEqual([...r2.objects.keys()], ['d1/2026-12-01.json.gz']);
});

test('without a BACKUPS binding the daily job returns without throwing', async () => {
  const db = createD1();
  assert.equal(await runBackup({ DB: db }, { now: () => new Date(T) }), null);
  const handler = createHandler({ now: () => new Date(T) });
  await handler.scheduled({ cron: '0 6 * * *' }, { DB: db }, undefined);
});
