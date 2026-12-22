// Docs benchmark under `cckit loop bench` (#722). The harness stays in scripts/benchmark/.
// #728 adds evaluator and kit-change beside this file.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT_ROOT = path.resolve(HERE, '../../..');

const USAGE = `cckit loop bench <run|quality|report|gate|stop-check> [--dry] [--json]
cckit loop bench checkpoint <X.Y.Z> [--passes N] [--from <run.json>] [--model <name>] [--note <text>] [--verbs <timings.json>]
cckit loop bench checkpoints [--json] | check <X.Y.Z> | page [--out <file>] [--check]
cckit loop bench verbs [--runs N] [--checkout <dir>] [--verb "<verb>"] [--json]   (attach: checkpoint <X.Y.Z> --verbs <file>)`;

function benchRoot() {
  const local = path.join(process.cwd(), 'scripts', 'benchmark');
  return existsSync(local) ? local : path.join(KIT_ROOT, 'scripts', 'benchmark');
}

function runBash(script, args) {
  const result = spawnSync('bash', [script, ...args], {
    stdio: 'inherit',
    env: { ...process.env, BENCH_KIT_ROOT: KIT_ROOT },
  });
  if (result.error) {
    console.error(result.error.message);
    return 1;
  }
  return result.status === null ? 1 : result.status;
}

export function runBench(argv) {
  const root = benchRoot();
  const sub = argv[0] || 'report';
  const rest = argv.slice(argv.length ? 1 : 0);
  switch (sub) {
    case 'run':
      return runBash(path.join(root, 'run.sh'), rest);
    case 'quality':
      return runBash(path.join(root, 'run-quality.sh'), rest);
    case 'report':
      return runBash(path.join(root, 'report.sh'), rest);
    case 'gate':
      return runBash(path.join(root, 'gate.sh'), rest);
    case 'stop-check':
      return runBash(path.join(root, 'stop-check.sh'), rest);
    case 'checkpoint':
    case 'checkpoints':
    case 'check':
    case 'page': {
      const local = path.join(root, 'checkpoint.sh');
      const script = existsSync(local) ? local : path.join(KIT_ROOT, 'scripts', 'benchmark', 'checkpoint.sh');
      if (sub === 'checkpoint') return runBash(script, ['record', ...rest]);
      if (sub === 'checkpoints') return runBash(script, ['list', ...rest]);
      return runBash(script, [sub, ...rest]);
    }
    case 'verbs': {
      const local = path.join(root, 'verb-timings.sh');
      const script = existsSync(local) ? local : path.join(KIT_ROOT, 'scripts', 'benchmark', 'verb-timings.sh');
      return runBash(script, rest);
    }
    case '-h':
    case '--help':
      console.log(USAGE);
      return 0;
    default:
      console.error(USAGE);
      return 2;
  }
}

export const run = runBench;

export const commands = {
  bench: runBench,
};
