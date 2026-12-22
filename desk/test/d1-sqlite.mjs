// A D1-shaped adapter over node:sqlite: prepare().bind().first/all/run, batch, exec.
// Applies migrations/*.sql in name order to an in-memory database.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));

const plain = (row) => (row ? { ...row } : null);
const norm = (v) => (v === undefined ? null : v);

class Statement {
  constructor(sqlite, sql, params = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    // Like D1: an undefined value is refused (D1_TYPE_ERROR), so a missing default fails here too.
    if (params.includes(undefined)) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
    return new Statement(this.sqlite, this.sql, params.map(norm));
  }

  // Synchronous core, so a batch cannot interleave with another request.
  syncRun() {
    const stmt = this.sqlite.prepare(this.sql);
    if (/^\s*select/i.test(this.sql)) {
      const results = stmt.all(...this.params).map(plain);
      return { success: true, results, meta: { changes: 0 } };
    }
    const r = stmt.run(...this.params);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async first(column) {
    const row = plain(this.sqlite.prepare(this.sql).get(...this.params));
    if (!row) return null;
    return column ? row[column] : row;
  }

  async all() {
    return this.syncRun();
  }

  async run() {
    return this.syncRun();
  }
}

export function createD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) sqlite.exec(readFileSync(MIGRATIONS + f, 'utf8'));
  return {
    sqlite,
    prepare: (sql) => new Statement(sqlite, sql),
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1 };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((s) => s.syncRun());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
