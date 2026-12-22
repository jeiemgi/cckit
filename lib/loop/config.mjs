// loop config — defaults for the `loop` block in cckit.config.json (#722).
// Later issues read these keys; they do not add schema fields.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const LOOP_DEFAULTS = {
  traceRetention: 14,
  scrubber: 'lib/core/secret-guard.sh',
  legacyPrefix: 'loop',
  langfusePublicKeyEnv: 'LANGFUSE_PUBLIC_KEY',
  langfuseSecretKeyEnv: 'LANGFUSE_SECRET_KEY',
  langfuseBaseUrlEnv: 'LANGFUSE_BASE_URL',
  briefSection: 'Loop',
  bodySection: 'Loop',
  judgeModels: [],
  builderModel: '',
  lapSize: 20,
  deskUrl: '',
  deskTokenEnv: 'DESK_TOKEN',
};

function findConfig(start) {
  let dir = path.resolve(start);
  for (;;) {
    for (const rel of ['cckit.config.json', path.join('.claude', 'kit.config.json')]) {
      const candidate = path.join(dir, rel);
      if (existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function gitCommonDir(cwd) {
  try {
    const out = execFileSync('git', ['-C', cwd, 'rev-parse', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return path.resolve(cwd, out);
  } catch {
    return path.resolve(cwd, '.git');
  }
}

export function defaultTraceDir(cwd = process.cwd()) {
  return path.join(gitCommonDir(cwd), 'traces', 'sessions');
}

export function loadLoopConfig(cwd = process.cwd()) {
  const file = findConfig(cwd);
  let block = {};
  if (file) {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (raw && typeof raw.loop === 'object' && raw.loop) block = raw.loop;
  }
  return {
    ...LOOP_DEFAULTS,
    traceDir: defaultTraceDir(cwd),
    ...block,
    configPath: file,
  };
}
