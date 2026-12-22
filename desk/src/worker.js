// The Worker entry. It is the only module that imports the script files as text: wrangler.jsonc turns
// *.min.js and static/*.js into Text modules, which Node cannot do, so tests build the handler with
// createHandler instead.

import htmx from '../vendor/htmx.min.js';
import annotate from '../static/annotate.js';
import annotateCore from '../static/annotate-core.js';
import theme from '../static/theme.js';
import refresh from '../static/refresh.js';
import live from '../static/live.js';
import copyScript from '../static/copy.js';
import attach from '../static/attach.js';
import offline from '../static/offline.js';
import icon180 from '../static/icons/icon-180.png';
import icon512 from '../static/icons/icon-512.png';
import { DynamicWorkerExecutor } from '@cloudflare/codemode';
import themesCss from '../static/vendor/daisyui/themes.css';
import buttonCss from '../static/vendor/daisyui/button.css';
import badgeCss from '../static/vendor/daisyui/badge.css';
import alertCss from '../static/vendor/daisyui/alert.css';
import textareaCss from '../static/vendor/daisyui/textarea.css';
import radioCss from '../static/vendor/daisyui/radio.css';
import tabCss from '../static/vendor/daisyui/tab.css';
import cardCss from '../static/vendor/daisyui/card.css';
import { createHandler } from './index.js';
import { sandboxOptions } from './mcp.js';

export default createHandler({
  htmx,
  annotate,
  annotateCore,
  theme,
  refresh,
  live,
  copyScript,
  daisyui: [themesCss, buttonCss, badgeCss, alertCss, textareaCss, radioCss, tabCss, cardCss].join('\n'),
  attach,
  offline,
  icons: { 180: icon180, 512: icon512 },
  makeExecutor: (env) => new DynamicWorkerExecutor(sandboxOptions(env)),
});
