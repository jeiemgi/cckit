# Vendored files

| File | Version | Source | License | SHA-256 |
| --- | --- | --- | --- | --- |
| `htmx.min.js` | 2.0.11 | `https://registry.npmjs.org/htmx.org/-/htmx.org-2.0.11.tgz`, file `package/dist/htmx.min.js` | 0BSD | `d6fdc75f204e6bdefa99b69bf1e6d4ac69b8a364f77929f45c13476b4000f717` |

The file is saved unmodified. `test/htmx.test.mjs` compares the served bytes with the hash above, so a changed file fails the tests until this table changes too. Update steps are in `desk/README.md`.

## highlight.js

Syntax colors for fenced code blocks, run on the server (`src/highlight.js`). Source: `https://registry.npmjs.org/@highlightjs/cdn-assets/-/cdn-assets-11.13.0.tgz`. License: BSD-3-Clause, Copyright (c) 2006, Ivan Sagalaev; the full text is in `highlight/LICENSE`.

| File | Version | File in the tarball | SHA-256 |
| --- | --- | --- | --- |
| `highlight/core.mjs` | 11.13.0 | `package/es/core.min.js` | `5a22403901f1dd2b8c1d3e38792c197fc5a05cbad9ee34d1e0fda8465d072284` |
| `highlight/languages/bash.mjs` | 11.13.0 | `package/es/languages/bash.min.js` | `995517f5d89031cc176069b44289f76ee6f4d5652d32cfbf8881b774145cf53a` |
| `highlight/languages/diff.mjs` | 11.13.0 | `package/es/languages/diff.min.js` | `72e4c790a627e0217f1d4982120761d3c6c8ba716e7132f7199a4aedea946dab` |
| `highlight/languages/javascript.mjs` | 11.13.0 | `package/es/languages/javascript.min.js` | `6feabc4fba1813e507a42d879f4c9f63e7b956f8d4626b88663af30cad75165e` |
| `highlight/languages/json.mjs` | 11.13.0 | `package/es/languages/json.min.js` | `dd4c2be1d823c2f070684a9b050caf8946cd360bb6ef273f55f7d051a5ffebc8` |
| `highlight/languages/plaintext.mjs` | 11.13.0 | `package/es/languages/plaintext.min.js` | `c5727f48ad716e49e4ffa425258cca638441c0e7957f46ebec98a371a6240cbd` |
| `highlight/languages/shell.mjs` | 11.13.0 | `package/es/languages/shell.min.js` | `054da8b2ebba21e82b2d5af4131153414d20dcc0592491ca121f02f61dcb0b5a` |
| `highlight/languages/sql.mjs` | 11.13.0 | `package/es/languages/sql.min.js` | `3be5bd95017cf1a1f1cf6b8217acd19a7f7d353c311af17ac78b5c7d3a1b4adb` |
| `highlight/languages/typescript.mjs` | 11.13.0 | `package/es/languages/typescript.min.js` | `0dde74c913fd633c695c9682b0b4ac735ff4e0971645531b1ac03066ea0cfe35` |
| `highlight/languages/yaml.mjs` | 11.13.0 | `package/es/languages/yaml.min.js` | `036f81efb13a856dafb418983704d93697b91041298108d788d520a8f397a0b0` |

The files are saved unmodified; only the name changes, from `.min.js` to `.mjs`, because `wrangler.jsonc` loads `*.min.js` as text. `test/code-blocks.test.mjs` compares each file with its hash above.
