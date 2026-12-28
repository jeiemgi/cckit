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
import protoNotes from '../static/proto-notes.js';
import appJs from '../static/app.js';
import appCss from '../static/app.css';
import appBoardJs from '../static/app-board.js';
import appMode from '../static/app-mode.js';
import appBoardCss from '../static/app-board.css';
import protoPins from '../static/proto-pins.js';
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
import navbarCss from '../static/vendor/daisyui/navbar.css';
import dockCss from '../static/vendor/daisyui/dock.css';
import menuCss from '../static/vendor/daisyui/menu.css';
import collapseCss from '../static/vendor/daisyui/collapse.css';
import listCss from '../static/vendor/daisyui/list.css';
import fieldsetCss from '../static/vendor/daisyui/fieldset.css';
import labelCss from '../static/vendor/daisyui/label.css';
import inputCss from '../static/vendor/daisyui/input.css';
import selectCss from '../static/vendor/daisyui/select.css';
import checkboxCss from '../static/vendor/daisyui/checkbox.css';
import toggleCss from '../static/vendor/daisyui/toggle.css';
import loadingCss from '../static/vendor/daisyui/loading.css';
import dividerCss from '../static/vendor/daisyui/divider.css';
import statusCss from '../static/vendor/daisyui/status.css';
import linkCss from '../static/vendor/daisyui/link.css';
import skeletonCss from '../static/vendor/daisyui/skeleton.css';
import dropdownCss from '../static/vendor/daisyui/dropdown.css';
import { DESK_THEMES } from './desk-theme.js';
import { createHandler } from './index.js';
import { sandboxOptions } from './mcp.js';

export default createHandler({
  htmx,
  annotate,
  annotateCore,
  protoNotes,
  protoPins,
  appJs,
  appCss,
  appBoardJs,
  appMode,
  appBoardCss,
  theme,
  refresh,
  live,
  copyScript,
  daisyui: [themesCss, DESK_THEMES, buttonCss, badgeCss, alertCss, textareaCss, radioCss, tabCss, cardCss, navbarCss, dockCss, menuCss, collapseCss, listCss, fieldsetCss, labelCss, inputCss, selectCss, checkboxCss, toggleCss, loadingCss, dividerCss, statusCss, linkCss, skeletonCss, dropdownCss].join('\n'),
  attach,
  offline,
  icons: { 180: icon180, 512: icon512 },
  makeExecutor: (env) => new DynamicWorkerExecutor(sandboxOptions(env)),
});
