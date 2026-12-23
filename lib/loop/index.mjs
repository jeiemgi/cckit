#!/usr/bin/env node
// cckit loop — dispatch by folder name (#722).
// A later issue adds or replaces lib/loop/<subcommand>/index.mjs. This file stays put.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NAME = /^[a-z][a-z0-9-]*$/;

const USAGE = `cckit loop <trace|send|pr-traces|judge|rule-judge|evidence-judge|bench|lap|open-coding|groups> [args]
cckit loop bench <run|quality|report|gate|stop-check|checkpoint|checkpoints|check|page|verbs>`;

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    return 0;
  }
  if (!NAME.test(cmd)) {
    console.error(`cckit loop: unknown subcommand '${cmd}'`);
    console.error(USAGE);
    return 2;
  }
  const entry = path.join(HERE, cmd, 'index.mjs');
  if (!existsSync(entry)) {
    console.error(`cckit loop: unknown subcommand '${cmd}'`);
    console.error(USAGE);
    return 2;
  }
  const mod = await import(pathToFileURL(entry).href);
  const fn = typeof mod.run === 'function' ? mod.run : mod.commands?.[cmd];
  if (typeof fn !== 'function') {
    console.error(`cckit loop: ${cmd} has no runner`);
    return 1;
  }
  return fn(rest);
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const rc = await main();
  process.exit(rc);
}
