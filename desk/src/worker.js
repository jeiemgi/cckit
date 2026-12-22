// The Worker entry. It is the only module that imports the script files as text: wrangler.jsonc turns
// *.min.js and static/*.js into Text modules, which Node cannot do, so tests build the handler with
// createHandler instead.

import htmx from '../vendor/htmx.min.js';
import annotate from '../static/annotate.js';
import annotateCore from '../static/annotate-core.js';
import theme from '../static/theme.js';
import refresh from '../static/refresh.js';
import copyScript from '../static/copy.js';
import attach from '../static/attach.js';
import { DynamicWorkerExecutor } from '@cloudflare/codemode';
import { createHandler } from './index.js';
import { sandboxOptions } from './mcp.js';

export default createHandler({
  htmx,
  annotate,
  annotateCore,
  theme,
  refresh,
  copyScript,
  attach,
  makeExecutor: (env) => new DynamicWorkerExecutor(sandboxOptions(env)),
});
