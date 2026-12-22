// Server-side syntax colors for fenced code blocks: highlight.js core with only these languages (vendored,
// see vendor/README.md). No auto-detection: an unknown or missing tag gets no colors.

import hljs from '../vendor/highlight/core.mjs';
import bash from '../vendor/highlight/languages/bash.mjs';
import diff from '../vendor/highlight/languages/diff.mjs';
import javascript from '../vendor/highlight/languages/javascript.mjs';
import json from '../vendor/highlight/languages/json.mjs';
import plaintext from '../vendor/highlight/languages/plaintext.mjs';
import shellSession from '../vendor/highlight/languages/shell.mjs';
import sql from '../vendor/highlight/languages/sql.mjs';
import typescript from '../vendor/highlight/languages/typescript.mjs';
import yaml from '../vendor/highlight/languages/yaml.mjs';

for (const [name, grammar] of Object.entries({ bash, diff, javascript, json, plaintext, 'shell-session': shellSession, sql, typescript, yaml })) {
  hljs.registerLanguage(name, grammar);
}
// ```shell usually holds plain commands, so it means bash; ```console and ```shellsession keep the prompts.
hljs.registerAliases(['shell'], { languageName: 'bash' });

// The colored HTML for `code` (escaped by highlight.js), or null when `lang` is not a language we color.
export function highlight(code, lang) {
  if (!lang || !hljs.getLanguage(lang)) return null;
  return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
}
