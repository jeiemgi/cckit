import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultTraceDir, loadLoopConfig } from './config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CCKIT = path.join(ROOT, 'bin', 'cckit');

function cckit(args) {
  return spawnSync(CCKIT, args, { encoding: 'utf8', cwd: ROOT });
}

describe('loop stubs', () => {
  it('cckit loop trace names #724 and exits 1', () => {
    const r = cckit(['loop', 'trace']);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /not built yet, coming in #724/);
  });

  it('cckit loop trace --help exits 0', () => {
    const r = cckit(['loop', 'trace', '--help']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /cckit loop trace/);
  });
});

describe('loop bench', () => {
  it('cckit loop bench report --dry matches cckit bench report --dry on stdout', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'loop-bench-'));
    const out = path.join(dir, 'RESULTS.md');
    const loop = cckit(['loop', 'bench', 'report', '--dry', '--out', out]);
    const loopBody = readFileSync(out, 'utf8');
    const alias = cckit(['bench', 'report', '--dry', '--out', out]);
    assert.equal(loop.status, alias.status);
    assert.equal(loop.stdout, alias.stdout);
    assert.equal(loopBody, readFileSync(out, 'utf8'));
  });
});

describe('loop config', () => {
  it('defaults the trace folder under the git common dir', () => {
    const dir = defaultTraceDir(ROOT);
    assert.match(dir, /traces[/\\]sessions$/);
  });

  it('reads loop.traceRetention from the project config', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'loop-config-'));
    writeFileSync(
      path.join(dir, 'cckit.config.json'),
      JSON.stringify({ loop: { traceRetention: 3 } }),
    );
    const cfg = loadLoopConfig(dir);
    assert.equal(cfg.traceRetention, 3);
    assert.equal(cfg.lapSize, 20);
  });
});
