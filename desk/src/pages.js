// The pages people use: the list of cards, one card with its answer form, sign-out.
// Server-rendered HTML. The client code is the vendored htmx file (see vendor/README.md) and static/*.js: with them
// the answer form and "Load more" swap fragments and the open page keeps itself current; without it every one still works as a
// plain link or form. Every value that reaches the page goes through `esc`.

import { readsByCard } from './reads.js';
import { ANSWER_TYPES, MAX_ANSWER_IMAGES, answerImagesByAnswer, readAnswerImages, serveAnswerImage } from './answer-images.js';
import { MissingItemsError, StaleCardError, insertAnswer, loadAnswerableCard, loadCard, loadProgress, saveProgress } from './answers.js';
import { listVersions } from './cards.js';
import { ago, exactTime, originOf } from './card-header.js';
import { HttpError, redirect } from './http.js';
import { MANIFEST_PATH, THEME_COLORS, iconPath } from './install.js';
import { MAX_IMAGE_BYTES, listImages, readCapped, serveImage } from './images.js';
import { renderMarkdown } from './markdown.js';
import { APP_DESK_PATH, handleApp, isAppPath } from './app.js';
import { MAIN, deskBySlug, deskCookie, deskList, deskSlug, mayUseDesk, personDesk, readDeskCookie } from './desks.js';
import { connectClients, signInClients, tokenSetup } from './guide.js';
import { copy, zone } from './lang.js';
import { prototypeUrl, prototypeStamp } from './prototype.js';
import { parseProtoNotes } from './proto-notes.js';
import { markShapes, marksByAnswer } from './marks.js';
import { confirmDraft, discardDraft, loadDraft } from './drafts.js';
import { readProject } from './project.js';
import { checkAuthorize, grantsOf, issueCode, redirectWith, revokeGrant } from './oauth.js';
import { KINDS, canAnswer, canRead, canSetModels } from './roles.js';
import { MODEL_ROLES, clients, emptyScale, idsFor, parseDocument, readDocument, writeDocument } from './settings.js';
import { DEFAULT_THEME, PRESET_IDS, colours, parseTheme, readTheme, themeCss, writeTheme } from './theme.js';
import { SIGNED_OUT_PATH, callback, endSessionUrl, login } from './signin.js';
import { completeLink, linkTokenUser, slackConfigured } from './slack.js';
import {
  SESSION_COOKIE, b64url, clearCookie, csrfOk, csrfToken, getSession, sessionConfigured,
} from './session.js';

// Room for 50 marks of 1000 characters each, URL-encoded, beside the answer's own note.
const MAX_FORM_BYTES = 256 * 1024;
// The same beside the images of a multipart answer.
const MAX_UPLOAD_BYTES = MAX_ANSWER_IMAGES * MAX_IMAGE_BYTES + MAX_FORM_BYTES;
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
// The inbox holds only what asks this person for a decision: a trace note asks nothing, and a title saying
// so marks a test card. Both stay reachable under Other.
const ASKS_NOTHING = ['trace_note'];
const IGNORE_MARKS = ['(ignorar)', '(ignore)'];
// An open page asks again this often, and once when its tab comes back (static/live.js).
const LIVE_TRIGGER = 'every 20s, desk-visible';
const HTMX_CONFIG = JSON.stringify({
  allowEval: false,
  allowScriptTags: false,
  includeIndicatorStyles: false,
  selfRequestsOnly: true,
  historyEnabled: false,
  // htmx ignores 4xx and 5xx bodies unless told otherwise; the server retargets them to #feedback.
  responseHandling: [
    { code: '204', swap: false },
    { code: '[23]..', swap: true },
    { code: '[45]..', swap: true, error: true },
  ],
});

// Page colours come from the daisyUI theme (data-theme, set by static/theme.js), so one switch covers the
// desk's layout and the components. Unlayered rules here win over daisyUI's, which all sit in a CSS layer.
const BASE_CSS = `
:root{--hl-comment:#5c6068;--hl-keyword:#a0114f;--hl-string:#0a5c36;--hl-number:#0b57b0;--hl-name:#6b2fb3;--hl-type:#8a4100;--hl-add:#0a5c36;--hl-del:#a81c12;--bg:var(--color-base-200);--surface:var(--color-base-100);--text:var(--color-base-content);--muted:color-mix(in oklab,var(--color-base-content) 62%,transparent);--line:color-mix(in oklab,var(--color-base-content) 13%,transparent);--soft:#f1f1f2;--accent:var(--color-base-content);--link:#2f6fea;--ok:#15803d;--bad:#b42318;--mark:#e00000;--violet:#7c3aed;--amber:#c2410c;--cyan:#0e7490;--pink:#db2777;--green:#15803d;--blue:#2563eb;--grey:#6b6b70;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
:root[data-theme=dark]{--soft:#2a313c;--hl-comment:#9a9aa2;--hl-keyword:#ff8fb8;--hl-string:#8ee6a8;--hl-number:#8cc2ff;--hl-name:#cbb2ff;--hl-type:#ffc27a;--hl-add:#8ee6a8;--hl-del:#ffaaa3;--bg:var(--color-base-300);--link:#6f9dff;--ok:#86efac;--bad:#fca5a5;--violet:#c4b5fd;--amber:#fcd34d;--cyan:#67e8f9;--pink:#f9a8d4;--green:#86efac;--blue:#93c5fd;--grey:#a1a1aa}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text)}
a{color:var(--link)}
.top{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:1rem;padding:calc(.25rem + env(safe-area-inset-top)) max(1.25rem,env(safe-area-inset-right)) .25rem max(1.25rem,env(safe-area-inset-left));background:var(--bg);border-bottom:1px solid var(--line)}
.brand{display:inline-flex;align-items:center;min-height:44px;font-weight:650;white-space:nowrap;color:var(--text);text-decoration:none;letter-spacing:-.01em}
.top form{margin:0}
.top .btn{white-space:nowrap}
.top .actions{margin-left:auto}
.where{display:none}
.places{display:flex;gap:.25rem}
.places a{position:relative;display:inline-flex;align-items:center;gap:.4rem;min-height:44px;padding:0 .75rem;color:var(--muted);text-decoration:none;font-weight:600}
.places a[aria-current],.tabbar a[aria-current]{color:var(--text)}
.places a[aria-current]::after,.tabbar a[aria-current]::after{content:"";position:absolute;left:50%;bottom:4px;width:1.75rem;height:3px;transform:translateX(-50%);border-radius:2px;background:currentColor}
.count{display:inline-flex;align-items:center;justify-content:center;min-width:1.35rem;height:1.35rem;padding:0 .35rem;border-radius:999px;background:var(--text);color:var(--bg);font-size:.75rem;font-weight:700;line-height:1}
.count:empty{display:none}
.account{position:relative;margin-left:auto}
.account summary{list-style:none;cursor:pointer}.account summary::-webkit-details-marker{display:none}
.account .menu-items{position:absolute;right:0;top:calc(100% + .35rem);display:flex;flex-direction:column;align-items:stretch;gap:.25rem;width:max-content;min-width:12rem;padding:.5rem;background:var(--surface);border:1px solid var(--line);border-radius:.75rem;box-shadow:0 8px 24px #0004}
.account .menu-items .btn{width:100%;justify-content:flex-start;color:var(--text)}
.prefs{display:grid;gap:.5rem;max-width:22rem}.prefs .btn{width:100%;justify-content:flex-start;min-height:48px;background:var(--surface);border-color:var(--line);color:var(--text)}.prefs form{margin:0}
.cardnav{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin:0 0 .5rem}
.backlink,.nextlink,.otherlink a{display:inline-flex;align-items:center;gap:.35rem;color:var(--muted);text-decoration:none;font-size:.92rem;font-weight:600;min-height:44px}
.nextlink{margin-left:auto}.nextlink:hover{color:var(--text)}
.otherlink{margin:.5rem 0}
.backlink:hover{color:var(--text)}
.status{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap}
.status .notice,.status .error{margin:.25rem 0}
form.htmx-request button[type=submit]{opacity:.6;cursor:progress}
.saving{display:none;color:var(--muted);font-size:.9rem}
form.htmx-request .saving{display:inline}
main{max-width:46rem;margin:0 auto;padding:1.5rem max(1.25rem,env(safe-area-inset-right)) 4rem max(1.25rem,env(safe-area-inset-left))}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 .5rem;letter-spacing:-.015em}
h2{font-size:.8rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:2rem 0 .6rem}
h3{font-size:1rem;margin:1.25rem 0 .5rem}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:.9rem;padding:1.1rem 1.35rem}
.panel+.panel{margin-top:.75rem}.panel+.md{margin-top:2rem}
.meta{display:block;font-size:.85rem;color:var(--muted)}
.tag.unread{--hue:var(--grey)}
.tags{display:flex;flex-wrap:wrap;gap:.4rem;margin:.25rem 0 1.25rem;font-size:.85rem;color:var(--muted);align-items:center}
.tag,.filters a,.choice{--hue:var(--grey)}
.tag{color:var(--hue);background:color-mix(in srgb,var(--hue) 15%,transparent);border:1px solid color-mix(in srgb,var(--hue) 32%,transparent)}
.k-plan_draft{--hue:var(--violet)}.k-judge_label{--hue:var(--amber)}.k-trace_note{--hue:var(--cyan)}.k-kit_change{--hue:var(--pink)}
.s-open{--hue:var(--green)}.s-answered{--hue:var(--blue)}.s-closed{--hue:var(--grey)}
.origin{margin:0 0 1.25rem}
.asked{margin:0;overflow-wrap:anywhere}.asked a,.origin dd a{color:var(--link)}
.facts{display:flex;flex-wrap:wrap;gap:.4rem;margin:.5rem 0 0;align-items:center;font-size:.85rem;color:var(--muted)}
.facts .tag{padding:.1rem .6rem;border-radius:999px}
.tag.warn{--hue:var(--bad)}.tag.wait{--hue:var(--amber)}
.origin details{margin-top:.25rem;font-size:.85rem;color:var(--muted)}
.origin summary{cursor:pointer;min-height:32px;display:list-item;line-height:32px}
.origin dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:.2rem .75rem;margin:.25rem 0 0}
.origin dd{margin:0;overflow-wrap:anywhere;color:var(--text)}
.row .tag{margin-right:.4rem;font-size:.75rem;padding:0 .5rem}
.choice{display:inline-flex;margin:.3rem 0;padding:.1rem .65rem;border-radius:999px;font-weight:600;--hue:var(--violet);color:var(--hue);background:color-mix(in srgb,var(--hue) 15%,transparent)}
.md{overflow-wrap:anywhere}
.md>:first-child{margin-top:0}.md>:last-child{margin-bottom:0}
.md p{margin:.65rem 0}.md ol,.md ul{margin:.65rem 0;padding-left:1.4rem}.md li{margin:.3rem 0}
.md h3,.md h4,.md h5,.md h6{margin:1rem 0 .4rem;font-size:1rem;line-height:1.35}.md h3{font-size:1.2rem}.md h4{font-size:1.08rem}.md h6{color:var(--muted)}
.md li>ol,.md li>ul{margin:.3rem 0}
.md li.task{list-style:none;margin-left:-1.4rem}.md li.task>input{margin:0 .25rem 0 0;width:1rem;height:1rem;vertical-align:-.15rem}
.md blockquote{margin:.65rem 0;padding:.1rem 0 .1rem .9rem;border-left:3px solid var(--line);color:var(--muted)}
.md hr{border:0;border-top:1px solid var(--line);margin:1.25rem 0}
.tablewrap{overflow-x:auto;margin:.65rem 0;overflow-wrap:break-word}
.md table{border-collapse:collapse;min-width:100%;font-size:.92rem;line-height:1.45}
.md th,.md td{border:1px solid var(--line);padding:.4rem .65rem;text-align:left;vertical-align:top;min-width:5.5rem}
.md th{background:var(--soft);font-weight:650}
.md .al-l{text-align:left}.md .al-c{text-align:center}.md .al-r{text-align:right}
.md pre{overflow-x:auto;padding:.75rem 1rem;background:var(--soft);border:1px solid var(--line);border-radius:.5rem}.md pre code{border:0;padding:0;background:none}
.codeblock{margin:.65rem 0;background:var(--soft);border:1px solid var(--line);border-radius:.5rem}
.codebar{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.25rem .35rem 0 1rem;font-size:.75rem;color:var(--muted)}
.copy-code{display:none;margin-left:auto;min-height:44px;min-width:5rem;padding:0 .75rem;border:1px solid var(--line);border-radius:.4rem;background:var(--surface);color:var(--text)}
.can-copy .copy-code{display:inline-block}
.md .codeblock pre{margin:0;padding:.5rem 1rem .75rem;background:none;border:0;tab-size:2}
.hljs-comment,.hljs-quote,.hljs-meta{color:var(--hl-comment)}
.hljs-keyword,.hljs-selector-tag,.hljs-literal{color:var(--hl-keyword)}
.hljs-string,.hljs-regexp{color:var(--hl-string)}
.hljs-number,.hljs-symbol,.hljs-bullet{color:var(--hl-number)}
.hljs-attr,.hljs-attribute,.hljs-title,.hljs-section{color:var(--hl-name)}
.hljs-built_in,.hljs-type,.hljs-variable,.hljs-template-variable{color:var(--hl-type)}
.hljs-addition{color:var(--hl-add)}.hljs-deletion{color:var(--hl-del)}
.md details{margin-top:1.5rem}.md summary{cursor:pointer;font-weight:600}.md .client{margin-top:1.25rem}
.md code{font:.86em/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);border:1px solid var(--line);border-radius:.35rem;padding:.08rem .35rem}
.links{list-style:none;margin:0;padding:0;display:grid;gap:.4rem}
.links a{display:block;padding:.55rem .85rem;background:var(--surface);border:1px solid var(--line);border-radius:.5rem;text-decoration:none;overflow-wrap:anywhere;font-size:.92rem;color:var(--link)}
.links a:hover{border-color:var(--muted)}
.row{display:block;padding:.85rem 1rem;margin:.5rem 0;background:var(--surface);border:1px solid var(--line);border-radius:.65rem;text-decoration:none;color:var(--text);font-weight:550;min-height:44px}
.row:hover{border-color:var(--muted)}
.row[class*=k-]{border-left:3px solid var(--hue)}
.row .meta{font-weight:400;margin-top:.15rem}
.empty{color:var(--muted)}
form.answer-form{display:grid;grid-template-columns:minmax(0,1fr);gap:.5rem;min-width:0}
label.opt{display:flex;align-items:center;gap:.75rem;min-height:48px;padding:.6rem .9rem;background:var(--surface);border:1px solid var(--line);border-radius:.6rem;cursor:pointer}
label.opt:hover{border-color:var(--muted)}
label.opt:has(input:checked){border-color:var(--violet);box-shadow:0 0 0 1px var(--violet);background:color-mix(in srgb,var(--violet) 10%,var(--surface))}
.items{margin:0;padding:0;list-style:none;background:var(--surface);border:1px solid var(--line);border-radius:.6rem}
.items>li{display:grid;grid-template-columns:minmax(0,1fr);gap:.4rem;padding:.6rem .9rem;min-width:0}
.items>li+li{border-top:1px solid var(--line)}
.item-label{overflow-wrap:anywhere;font-size:.92rem}
.segments{display:flex;flex-wrap:wrap;gap:.3rem}
.segment{position:relative;flex:1 1 auto;display:flex;align-items:center;justify-content:center;min-height:44px;min-width:3.5rem;max-width:100%;padding:.25rem .65rem;border:1px solid var(--line);border-radius:.5rem;text-align:center;overflow-wrap:anywhere;font-size:.9rem;cursor:pointer}
.segment:hover{border-color:var(--muted)}
.segment input{position:absolute;opacity:0;width:1px;height:1px}
.segment:has(input:checked){background:var(--text);border-color:var(--text);color:var(--bg);font-weight:600}
.segment:has(input:focus-visible){outline:2px solid var(--violet);outline-offset:1px}
.picks{font-size:.92rem;margin-top:.35rem}
.picks>li{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.75rem;padding:.35rem .75rem}
.picks .choice{margin:0;border-radius:.6rem;text-align:right;overflow-wrap:anywhere;max-width:12rem}
.row .picks{display:block;font-weight:400;font-size:.85rem}
.row .picks>span{display:flex;justify-content:space-between;gap:.75rem;overflow-wrap:anywhere}
.row .picks b{text-align:right;max-width:50%}
.sections>li{gap:.6rem;padding:1rem .9rem}
.sections h3.item-label{margin:0;font-size:1rem;font-weight:650}
.sections .md{font-size:.95rem}
.item-note-field summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--muted);font-size:.9rem}
.item-note-field textarea{width:100%;min-height:5rem;font:inherit}
.image-note-field{margin:.25rem 0 .75rem}
.image-note-field summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--muted);font-size:.9rem}
.image-note-field textarea{width:100%;min-height:4rem;font:inherit}
.sections>li{position:relative}
.sections h3.item-label{padding-right:5.5rem}
.section-controls{display:grid;grid-template-columns:minmax(0,1fr);gap:.5rem;min-width:0}
.sections .shot{margin:.25rem 0}
.section-status{position:absolute;top:.85rem;right:.9rem}
.send-status{margin:.75rem 0 0}
.send-status:empty{display:none}
.picks .item-note{grid-column:1/-1;font-size:.9rem;color:var(--muted)}
@media (min-width:600px){.items:not(.picks):not(.sections)>li{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);align-items:center;gap:.75rem}.items:not(.picks):not(.sections) .segments{justify-content:flex-end}.items:not(.picks):not(.sections) .item-note-field,.items:not(.picks):not(.sections) .section-save{grid-column:1/-1}}
.field{display:grid;grid-template-columns:minmax(0,1fr);gap:.35rem;margin-top:.5rem;min-width:0}
.field label{font-size:.9rem;color:var(--muted)}
label.opt:focus-within{outline:2px solid var(--violet);outline-offset:1px}
select{min-height:44px;font:inherit;max-width:100%}
.scale td,.scale th{padding:.4rem .6rem;text-align:left}.wide{overflow-x:auto}.scales{display:flex;flex-wrap:wrap;gap:.4rem;margin:1rem 0}.scales [aria-current]{font-weight:600;border-color:var(--text)}
.answer{margin:.5rem 0;padding:.75rem 1rem;background:var(--surface);border:1px solid var(--line);border-radius:.6rem}
.answer{border-left:3px solid var(--blue)}
.answer .md{margin-top:.35rem}
.btn{min-height:2.75rem}
.btn:not(.btn-ghost,.btn-primary){background:var(--surface);border-color:var(--line);color:var(--text)}
input:not([type]),select{min-height:44px;padding:0 .6rem;font:inherit;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:.5rem}
.answer-form .textarea{width:100%;min-height:7rem;font-size:1rem}
.answer-form button[type=submit]{justify-self:start;min-height:44px;margin-top:.5rem}
.tools button,.withdraw button{min-height:44px;padding:0 1.1rem;font:inherit;cursor:pointer}
.alert{display:block;margin:.5rem 0}
.tag{font-weight:600}
.alert-success{color:var(--ok)}.alert-error{color:var(--bad)}
.row.card{display:flex;align-items:stretch}
.row>.tag{align-self:flex-start;margin:0 0 .25rem}
a.btn{text-decoration:none}
.tabbar{display:none}
.pane h1{font-size:1.3rem}
.row[aria-current]{background:var(--soft);box-shadow:0 0 0 1px var(--text)}
.pick{color:var(--muted);text-align:center;padding:6rem 1rem}
.pick .none,.split:has(.pane .nothing) .pick .choose{display:none}
.split:has(.pane .nothing) .pick .none{display:block}
@media (min-width:900px){
main.split{max-width:84rem;display:grid;grid-template-columns:minmax(19rem,25rem) minmax(0,1fr);gap:2rem;align-items:start}
.pane{position:sticky;top:4.5rem;max-height:calc(100vh - 5.5rem);overflow-y:auto;padding:0 2px}
.detail{max-width:50rem;min-width:0}
.at-list .pane .nothing{display:none}
}
@media (max-width:899px){.at-card .pane,.at-list .detail{display:none}}
.offline{position:fixed;left:50%;bottom:calc(1rem + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:4;width:max-content;max-width:calc(100% - 2rem);margin:0;padding:.6rem 1rem;background:var(--text);color:var(--bg);border-radius:.6rem;font-weight:600;box-shadow:0 4px 16px #0003}
.offline[hidden]{display:none}
/* Room under the last control, so neither the bottom tabs nor the banner covers it. */
@media (max-width:640px){
html{scroll-padding-bottom:calc(9rem + env(safe-area-inset-bottom))}
body:has(.offline:not([hidden])) main{padding-bottom:calc(9.5rem + env(safe-area-inset-bottom))}
}
.edited{position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:3;width:max-content;max-width:calc(100% - 2rem);margin:0;padding:.6rem 1rem;background:var(--surface);border:1px solid var(--line);border-radius:.6rem;box-shadow:0 4px 16px #0003}
.pull{position:fixed;top:0;left:0;right:0;z-index:5;height:0;overflow:hidden;display:flex;align-items:flex-end;justify-content:center;padding-bottom:.4rem;box-sizing:content-box;padding-top:env(safe-area-inset-top);background:var(--bg);color:var(--muted);font-size:.85rem}
.pull:empty{padding:0}
.pull.ready{color:var(--text)}
@media (max-width:640px){
/* One top row: the page's name, or on a page with a way back that row. The places are the bottom bar. */
.signed-in .brand,.places,.account{display:none}
.where{display:flex;align-items:center;min-height:44px;font-weight:700;font-size:1.05rem}
.at-place main h1.page{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.has-back .top{display:none}
/* An installed app has no browser back button, so the way back stays at the top. */
.cardnav{position:sticky;top:0;z-index:3;margin:-1.5rem calc(-1 * max(1.25rem,env(safe-area-inset-right))) 1rem calc(-1 * max(1.25rem,env(safe-area-inset-left)));padding:calc(.25rem + env(safe-area-inset-top)) max(1.25rem,env(safe-area-inset-right)) .25rem max(1.25rem,env(safe-area-inset-left));background:var(--bg);border-bottom:1px solid var(--line)}
.edited,.offline{bottom:calc(4.5rem + env(safe-area-inset-bottom))}
:root{--tabbar:56px}
main{padding-bottom:calc(var(--tabbar) + 1rem + env(safe-area-inset-bottom))}
.tabbar{position:fixed;left:0;right:0;bottom:0;z-index:2;display:flex;padding:0 .5rem max(0px,calc(env(safe-area-inset-bottom) - 14px));background:var(--bg);border-top:1px solid var(--line);transform:translateZ(0)}
.tabbar a{flex:1 1 auto;white-space:nowrap;display:flex;align-items:center;justify-content:center;gap:.3rem;position:relative;height:var(--tabbar);min-width:0;color:var(--muted);text-decoration:none;font-weight:600;font-size:.8rem}
.tabbar .count{min-width:1.15rem;height:1.15rem;padding:0 .3rem;font-size:.7rem}
.tabbar a[aria-current]::after{bottom:8px}
nav.filters{flex-wrap:nowrap;overflow-x:auto;padding:2px 0;scrollbar-width:none}
nav.filters a{flex:none;padding:0 .7rem;font-size:.8rem}
}
.row .decided{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin:.25rem 0 0}
.filters{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 .5rem}
.filters a{display:inline-flex;align-items:center;padding:0 .85rem;min-height:44px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--text);background:var(--surface);font-size:.9rem}
.filters a[aria-current]{color:var(--hue);background:color-mix(in srgb,var(--hue) 15%,transparent);border-color:color-mix(in srgb,var(--hue) 45%,transparent);font-weight:600}
.filters a.all{--hue:var(--text)}
.shot{margin:1rem 0}
.proto{display:block;width:100%;height:70vh;margin:0 0 .5rem;border:1px solid var(--line);border-radius:.6rem;background:#fff}
.stage{position:relative;line-height:0;width:fit-content;max-width:100%;margin-inline:auto;border:1px solid var(--line);border-radius:.5rem;overflow:hidden}
.stage img{display:block;max-width:100%;max-height:min(70vh,40rem);width:auto;height:auto}
.shot .imglinks{justify-content:center}
.overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.layer{position:absolute;inset:0}
.armed .layer{cursor:crosshair;touch-action:none}
.stage:not(.armed) .layer{pointer-events:none}
.layer .mark:not(.draft){pointer-events:auto}
.imglinks{display:flex;gap:1rem;margin:.25rem 0;font-size:.9rem}
.attached{display:flex;flex-wrap:wrap;gap:.75rem;margin:.5rem 0 0;padding:0;list-style:none;font-size:.9rem}
.attached img{display:block;width:8rem;height:8rem;object-fit:cover;border:1px solid var(--line);border-radius:.5rem}
.attached li>a+a{display:inline-block;margin-top:.25rem}
input[type=file]{font:inherit;min-height:44px;max-width:100%}
.picked{margin:0;padding:0;list-style:none}
.picked li{display:flex;gap:.5rem;align-items:center;justify-content:space-between;margin:.25rem 0;overflow-wrap:anywhere}
.tools{display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0}
.tools button{border:1px solid var(--line);border-radius:.5rem;background:var(--surface);color:var(--text)}
.tools button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:650}
.mark{position:absolute;box-sizing:border-box;min-width:1.6rem;min-height:1.6rem;border:2px solid var(--mark);background:#e0000040;color:var(--mark);font:700 .9rem/1.4rem system-ui,sans-serif;text-align:center;touch-action:none;cursor:grab;user-select:none}
.mark.point{width:1.6rem;height:1.6rem;margin:-.8rem 0 0 -.8rem;border-radius:50%}
.mark.box{border-radius:2px;text-align:left;padding-left:.2rem}
.mark:focus-visible,.mark.selected{outline:3px solid #06f;outline-offset:2px}
.mark.draft{pointer-events:none;border-style:dashed}
.notes{list-style:none;margin:.5rem 0;padding:0}
.notes li{display:flex;gap:.5rem;align-items:center;margin:.25rem 0}
.notes input{flex:1;min-width:0;min-height:44px;font:inherit;padding:0 .5rem;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:.4rem}
.marklist{margin:.25rem 0;padding-left:1.5rem;font-size:.9rem}
.marklist li{margin:.25rem 0}.marklist li>span{margin-right:.5rem}
.withdraw{display:inline}
button.remove,button[type=submit].remove{margin:0;min-height:44px;padding:0 .9rem;border:1px solid var(--line);border-radius:.6rem;background:transparent;color:var(--text);font-weight:600;white-space:nowrap}
/* Phone-first redesign (cckit #820). Later rules win over the ones above. */
:root{--bg:var(--color-base-200);--act:var(--color-primary);--wait:var(--color-warning);--soft:color-mix(in oklab,var(--color-base-content) 6%,var(--color-base-100));font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
:root[data-theme=dark]{--bg:var(--color-base-200);--soft:color-mix(in oklab,var(--color-base-content) 9%,var(--color-base-100))}
.btn,.filters a,.tabbar a,.places a,.account summary,.backlink,.nextlink{white-space:nowrap}
code{overflow-wrap:anywhere}
.send-section{margin-top:.75rem;min-height:2.5rem}
.send-all{margin-top:1rem}
.send-all .btn{min-height:3rem;font-size:1rem}
li[data-dirty] .send-section{background:var(--act);color:var(--color-primary-content);border-color:var(--act)}
li[data-dirty] .section-status::after{content:attr(data-unsent);font-size:.75rem;font-weight:600;color:var(--wait)}
@media (max-width:640px){p>.btn:only-child,form>.btn:only-of-type{width:100%;padding-inline:.75rem}}
pre{max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere}
svg.icon{width:1.15rem;height:1.15rem;flex:none;fill:currentColor}
.count{background:var(--wait);color:var(--color-warning-content)}
h2.waiting{display:flex;align-items:center;gap:.5rem;color:var(--wait)}
h2.waiting::before{content:"";width:.5rem;height:.5rem;border-radius:50%;background:currentColor}
.row.card{display:flex;flex-flow:row wrap;align-items:center;gap:.35rem .5rem;padding:.9rem 1rem;margin:.5rem 0;border:1px solid var(--line);border-radius:var(--radius-box);font-weight:400}
.row[class*=k-]{border-left-width:1px;border-left-color:var(--line)}
.row>.tag{align-self:center;margin:0}
.row .title{flex:1 0 100%;margin:.15rem 0 .1rem;font-weight:700;font-size:1.06rem;line-height:1.35}
.row>.meta,.row>.decided,.row>.picks{flex:1 0 100%;margin:0}
.row:hover{border-color:color-mix(in oklab,var(--act) 35%,var(--line))}
.row[aria-current]{background:color-mix(in oklab,var(--act) 6%,var(--surface));box-shadow:0 0 0 2px var(--act);border-color:transparent}
.tag.wait{--hue:var(--wait)}
.filters a{min-height:44px;padding:0 .9rem}
.filters a[aria-current]{background:var(--act);border-color:var(--act);color:var(--color-primary-content)}
.sections{display:grid;gap:.75rem;background:none;border:0;border-radius:0}
.sections>li{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-box);padding:1rem}
.sections>li+li{border-top:1px solid var(--line)}
.sections>li:has(.section-status .badge){border-color:color-mix(in oklab,var(--color-success) 45%,var(--line))}
.sections h3.item-label{display:flex;align-items:flex-start;gap:.75rem;padding-right:0;font-size:1.06rem;line-height:1.4}
.step{flex:none;display:inline-grid;place-items:center;width:1.75rem;height:1.75rem;margin-top:-.1rem;border-radius:50%;background:var(--soft);font-size:.85rem;font-weight:800;line-height:1}
.step svg{display:none;width:1rem;height:1rem;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.sections>li:has(.section-status .badge) .step{background:var(--color-success);color:var(--color-success-content)}
.sections>li:has(.section-status .badge) .step b{display:none}
.sections>li:has(.section-status .badge) .step svg{display:block}
.section-status{position:static}
.segments{flex-direction:column;flex-wrap:nowrap;gap:.5rem}
.segment,label.opt{justify-content:flex-start;align-items:center;gap:.75rem;min-height:3rem;padding:.7rem .9rem;text-align:left;font-size:1rem;font-weight:600;line-height:1.35;border:1.5px solid var(--line);border-radius:var(--radius-field);background:var(--surface)}
.segment::before{content:"";flex:none;box-sizing:border-box;width:1.25rem;height:1.25rem;border-radius:50%;border:2px solid var(--muted)}
.segment:has(input:checked),label.opt:has(input:checked){background:color-mix(in oklab,var(--act) 7%,var(--surface));color:var(--text);border-color:var(--act);box-shadow:none;font-weight:650}
.segment:has(input:checked)::before{border:6px solid var(--act)}
label.opt input{flex:none;width:1.25rem;height:1.25rem;margin:0;accent-color:var(--act)}
.segment:has(input:focus-visible),label.opt:focus-within{outline:3px solid var(--act);outline-offset:2px}
.segment.detailed,label.opt.detailed{align-items:flex-start}
.detailed::before,label.opt.detailed input{margin-top:.1rem}
.opt-text{display:flex;flex-direction:column;gap:.35rem;min-width:0;flex:1}
.opt-detail{font-weight:400;color:var(--muted);font-size:.9375rem}
.opt-points{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.3rem;font-weight:400;font-size:.9375rem}
.opt-points li{display:flex;align-items:flex-start;gap:.5rem;overflow-wrap:anywhere}
.opt-points .opt-sign{flex:none;display:inline-flex;align-items:center;justify-content:center;width:1.25rem;height:1.25rem;margin-top:.05rem;border-radius:50%;color:#fff}
.opt-points .opt-sign .icon{width:.7rem;height:.7rem;fill:currentColor}
.opt-points .pro .opt-sign{background:var(--color-success);color:var(--color-success-content,#fff)}
.theme-opts{display:grid;grid-template-columns:repeat(auto-fill,minmax(9.5rem,1fr));gap:.5rem;margin:.75rem 0 .5rem}
.theme-opt{display:flex;align-items:center;gap:.625rem;min-height:3rem;padding:.5rem .75rem;border:1px solid var(--line);border-radius:var(--radius-field,.625rem);background:var(--surface);color:inherit;font:inherit;text-align:left;cursor:pointer}
.theme-opt[aria-pressed=true],.theme-opt[aria-current=true]{border-color:var(--color-primary);box-shadow:inset 0 0 0 1px var(--color-primary);font-weight:600}
span.theme-opt{cursor:default}
.swatch{display:inline-flex;flex:none}
.swatch i{display:block;width:1rem;height:1rem;border-radius:50%;border:1px solid var(--line);margin-left:-.25rem}
.swatch i:first-child{margin-left:0}
.set-cards{display:grid;gap:1rem;max-width:46rem}
.set-card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-box,.75rem);padding:1rem 1.25rem;min-width:0}
.set-card h2{margin:0 0 .25rem;font-size:1.0625rem}
.set-card>.meta{margin:0 0 .75rem}
.set-row{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:3rem;border-top:1px solid var(--line);flex-wrap:wrap}
.set-row:first-of-type{border-top:0}
.set-value{display:flex;align-items:center;gap:.5rem;min-width:0;overflow-wrap:anywhere}
.brand-logo{display:block;max-height:2rem;max-width:12rem;width:auto}
.set-favicon{width:1.5rem;height:1.5rem}
.agent-list{list-style:none;margin:0 0 .75rem;padding:0}
.agent-row{display:flex;align-items:center;gap:.75rem;min-height:3.5rem;border-top:1px solid var(--line)}
.agent-row:first-child{border-top:0}
.agent-row>svg.icon{flex:none;width:1.25rem;height:1.25rem;color:var(--muted);fill:currentColor}
.agent-text{display:flex;flex-direction:column;min-width:0;flex:1;overflow-wrap:break-word}
.agent-text .meta{font-size:.8125rem}
.icon-action{width:2.75rem;height:2.75rem;min-height:2.75rem}
.icon-action svg.icon{width:1rem;height:1rem;fill:currentColor}
details.connect>summary{list-style:none;min-height:3rem}
details.connect>summary::-webkit-details-marker{display:none}
details.connect[open]>summary{margin-bottom:.75rem}
.row-points{display:flex;flex-direction:column;gap:.5rem;margin:.25rem 0}
.row-points .opt-points{font-size:1rem}
.row-tip{margin:0}
.opt-points .con .opt-sign{background:var(--color-warning);color:var(--color-warning-content,#000)}
.tag.wait,.facts .tag{white-space:nowrap}
@media (max-width:640px){
nav.filters{flex-wrap:wrap;overflow:visible}
nav.filters a{padding:0 .85rem;font-size:.9rem}
:root{--tabbar:62px}
.tabbar{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:0 .25rem env(safe-area-inset-bottom);background:var(--surface)}
.tabbar a{flex-direction:column;justify-content:center;gap:.15rem;font-size:.75rem}
.tabbar a[aria-current]{color:var(--act)}
.tabbar a[aria-current]::after{display:none}
.tabbar .count{position:absolute;top:.4rem;left:calc(50% + .3rem)}
.row .title{font-size:1.02rem}
}
@media (min-width:641px) and (max-width:899px){.places svg.icon{display:none}}
@media (min-width:900px){
body.signed-in{padding-left:var(--rail-w,15rem)}
.signed-in .top{position:fixed;inset:0 auto 0 0;width:var(--rail-w,15rem);flex-direction:column;align-items:stretch;gap:.25rem;padding:1.25rem .75rem;border-bottom:0;border-right:1px solid var(--line);background:var(--surface);overflow-y:auto}
.signed-in .top .brand{padding:0 .75rem .75rem}
.signed-in .places{flex-direction:column;gap:.25rem}
.signed-in .places a{width:100%;justify-content:flex-start;gap:.75rem;padding:0 .75rem;border-radius:var(--radius-field)}
.signed-in .places a:hover{background:var(--soft);color:var(--text)}
.signed-in .places a[aria-current]{background:color-mix(in oklab,var(--act) 9%,transparent);color:var(--text)}
.signed-in .places a[aria-current]::after{display:none}
.signed-in .places .count{margin-left:auto}
.signed-in .account{margin:auto 0 0}
.signed-in .account summary{width:100%;justify-content:space-between}
.signed-in .account .menu-items{top:auto;bottom:calc(100% + .35rem);left:0;right:auto;width:100%}
.pane{top:1.5rem;max-height:calc(100vh - 3rem)}
}
/* Inbox as a mail client: flush rows split by hairlines, no boxes. */
.row.card{border:0;border-bottom:1px solid var(--line);border-radius:0;margin:0;padding:.85rem .75rem;background:transparent;box-shadow:none;gap:.25rem .5rem}
:is(h2,h3,p)+.row.card,.row.card:first-child{border-top:1px solid var(--line)}
.row.card:hover{background:color-mix(in oklab,var(--act) 4%,transparent);border-color:var(--line)}
.row[aria-current]{background:color-mix(in oklab,var(--act) 7%,var(--surface));box-shadow:inset 3px 0 0 var(--act);border-color:var(--line)}
.row .title{font-size:1rem;font-weight:600;margin:.1rem 0 0}
.row>.meta{font-size:.85rem}
.row .tag.badge{font-size:.72rem;height:auto;padding:.05rem .45rem}
@media (max-width:640px){.row.card{margin-inline:calc(-1 * max(1.25rem,env(safe-area-inset-left)));padding-inline:max(1.25rem,env(safe-area-inset-left))}}
/* Desktop: menu, list and card sit flush, split by hairlines; the menu folds away. */
.rail-toggle{display:none}
@media (min-width:900px){
main.split{max-width:none;margin:0;padding:0;gap:0;grid-template-columns:minmax(20rem,26rem) minmax(0,1fr);min-height:100vh}
main.split>.pane{position:sticky;top:0;height:100vh;max-height:none;padding:1rem 0 2rem;border-right:1px solid var(--line);background:var(--surface)}
main.split>.pane>:not(.row){margin-inline:1rem}
main.split>.pane .row.card{margin-inline:0;padding-inline:1rem}
main.split>.detail{padding:1.25rem 2rem 4rem}
.signed-in .rail-toggle{display:inline-flex;position:fixed;z-index:30;bottom:4.5rem;left:.75rem;width:calc(var(--rail-w,15rem) - 1.5rem);justify-content:flex-start;gap:.75rem;padding:0 .75rem;color:var(--muted);font-weight:500;font-size:.95rem}
.signed-in .rail-toggle[hidden]{display:none}
html[data-rail=closed] body.signed-in{padding-left:0}
html[data-rail=closed] .signed-in .top{display:none}
html[data-rail=closed] .signed-in .rail-toggle{top:.75rem;bottom:auto;width:auto;background:var(--surface);border:1px solid var(--line);color:var(--text)}
html[data-rail=closed] main.split>.pane{padding-top:3.5rem}
}
/* Mail-style inbox (grill answers, cckit #820): the kind's square on each row, icon filters in one row, a
   note per kind, search, and on a phone a floating bar with the menu, the search field and the next card. */
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.row.card.mail{display:flex;flex-flow:row nowrap;align-items:flex-start;gap:.75rem}
.avatar{flex:none;width:2.5rem;height:2.5rem;border-radius:.65rem;display:grid;place-items:center;color:var(--hue);background:color-mix(in srgb,var(--hue) 16%,transparent)}
.avatar svg.icon{width:1.15rem;height:1.15rem}
.mail-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:.1rem}
.mail-body>*{flex:none}
.line1{display:flex;align-items:baseline;justify-content:space-between;gap:.75rem;font-size:.85rem;color:var(--muted)}
.line1 .from{font-weight:650;color:var(--text);overflow-wrap:anywhere}
.line1 .time{flex:none;white-space:nowrap}
.row.mail .title{display:block;margin:0;overflow-wrap:break-word}
.row.mail .title .tag{margin-right:.4rem;vertical-align:.1em}
.row.mail .summary{color:var(--muted);font-size:.9rem;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:break-word}
.row.mail .meta{font-size:.8rem;margin:0}
/* Every pill shows its icon and its name, at every width. A pill's width does not depend on which one is
   chosen, so switching filters moves nothing; a narrow list wraps them onto a second line. */
nav.filters{display:flex;flex-wrap:wrap;overflow:visible;gap:.4rem;padding:0}
nav.filters a,nav.filters a.only-icon{flex:none;min-width:44px;min-height:2.25rem;height:2.25rem;gap:.35rem;padding:0 .6rem;font-size:.8125rem;justify-content:center}
nav.filters a .label,nav.filters a.only-icon .label{position:static;width:auto;height:auto;clip:auto;overflow:visible}
nav.filters a{position:relative}
.filters .dot{flex:none;width:.5rem;height:.5rem;border-radius:50%;background:var(--wait,var(--act))}
nav.filters a[aria-current] .dot{background:currentColor}
.filters svg.icon{width:1rem;height:1rem}
.kind-hint{display:flex;align-items:flex-start;gap:.75rem;margin:.25rem 0 .75rem;padding:.75rem;min-height:6.75rem;box-sizing:border-box;border-radius:var(--radius-box);background:color-mix(in srgb,var(--hue) 10%,var(--surface));border:1px solid color-mix(in srgb,var(--hue) 30%,transparent)}
.kind-hint.k-all{--hue:var(--grey)}
.kind-hint p{flex:1;margin:0;font-size:.9rem;line-height:1.45}
.kind-hint [data-hint-close]{flex:none;margin:-.25rem -.25rem 0 0;width:44px;height:44px}
html[data-hints-off~=all] .kind-hint,html[data-hints-off~=plan_draft] .kind-hint.k-plan_draft,html[data-hints-off~=judge_label] .kind-hint.k-judge_label,html[data-hints-off~=trace_note] .kind-hint.k-trace_note,html[data-hints-off~=kit_change] .kind-hint.k-kit_change{display:none}
form.search{margin:0 0 .75rem}
form.search .input{width:100%;min-height:44px;display:flex;align-items:center;gap:.5rem;border-radius:999px}
form.search .input svg.icon{width:1rem;height:1rem;color:var(--muted)}
form.search input{flex:1;min-width:0;font-size:1rem}
nav.scope{margin:0 0 .75rem}
nav.scope{display:flex;gap:.4rem}
nav.scope .btn{min-height:44px}
nav.scope .btn[aria-current]{background:var(--act);border-color:var(--act);color:var(--color-primary-content)}
.cardnav .updown{display:inline-flex;gap:.25rem;margin-left:auto}
.cardnav .updown .btn{width:44px;height:44px;min-height:44px}
.cardnav svg.icon{width:1rem;height:1rem}
.cardnav .updown .btn{color:var(--text)}
.cardnav .updown .btn-disabled{color:var(--muted);opacity:.45;background:transparent}
.tabbar.mailbar{display:none}
.proto-open{margin:.25rem 0 1rem}
@media (max-width:640px){.proto-open .btn{width:100%}}
@media (max-width:640px){
.pane>form.search{display:none}
main{padding-bottom:calc(5rem + env(safe-area-inset-bottom))}
.tabbar.mailbar{display:flex;align-items:center;gap:.5rem;position:fixed;z-index:4;left:max(.75rem,env(safe-area-inset-left));right:max(.75rem,env(safe-area-inset-right));bottom:calc(.6rem + env(safe-area-inset-bottom));padding:0;border:0;background:transparent;grid-template-columns:none}
.mailbar .btn-circle{flex:none;width:3rem;height:3rem;min-height:3rem;padding:0;background:var(--surface);border:1px solid var(--line);color:var(--text);box-shadow:0 4px 18px rgb(0 0 0/.18)}
.mailbar summary{list-style:none}.mailbar summary::-webkit-details-marker{display:none}
.mailbar a.act{position:relative;height:3rem;flex-direction:row;background:var(--act);border-color:var(--act);color:var(--color-primary-content)}
.mailbar a.act .count{position:absolute;top:-.3rem;right:-.3rem;left:auto;min-width:1.3rem;height:1.3rem;font-size:.72rem;background:var(--wait);color:#fff;border:2px solid var(--bg)}
.mailbar a.act .count:empty{display:none}
.mailbar a::after{display:none}
.mailbar form.search{flex:1;min-width:0;margin:0}
.mailbar form.search .input{height:3rem;background:var(--surface);border:1px solid var(--line);box-shadow:0 4px 18px rgb(0 0 0/.18)}
.mailbar .menu{position:relative}
.mailbar .sheet{position:absolute;bottom:calc(100% + .5rem);left:0;min-width:15rem;display:flex;flex-direction:column;padding:.4rem;background:var(--surface);border:1px solid var(--line);border-radius:1rem;box-shadow:0 10px 30px rgb(0 0 0/.22)}
.tabbar.mailbar::before{content:"";position:fixed;left:0;right:0;bottom:0;height:calc(5rem + env(safe-area-inset-bottom));z-index:-1;pointer-events:none;background:linear-gradient(to top,var(--bg) 45%,transparent)}
.tabbar.mailbar{transform:none}
.tabbar.mailbar .sheet a,.tabbar.mailbar .sheet .label{color:var(--text)}
.mailbar .sheet a{flex-direction:row;justify-content:flex-start;gap:.75rem;height:auto;min-height:48px;padding:0 .85rem;border-radius:.65rem;color:var(--text);font-size:1rem;font-weight:600}
.mailbar .sheet a[aria-current]{background:color-mix(in oklab,var(--act) 12%,transparent);color:var(--text)}
.mailbar .sheet .count{position:static;margin-left:auto}
.has-back .tabbar.mailbar{display:none}
.has-back .send-all{position:sticky;bottom:calc(.75rem + env(safe-area-inset-bottom));z-index:5}
@media (max-width:899px){.has-back .send-all{position:fixed;left:max(.75rem,env(safe-area-inset-left));right:max(.75rem,env(safe-area-inset-right));margin:0}.has-back main{padding-bottom:6rem}}
.has-back .send-all .btn{box-shadow:0 6px 22px rgb(0 0 0/.25)}
}
@media (min-width:900px){main.split>.pane>form.search{margin:0 1rem .75rem}}
/* Timeline of the card: versions and answers, oldest first, on one line. */
.state-line{margin:0 0 1rem;padding:.75rem 1rem;border-radius:.5rem;border-left:4px solid var(--color-primary);background:color-mix(in oklab,var(--color-primary) 10%,transparent);overflow-wrap:anywhere}
.state-line.s-answered{border-color:var(--color-success);background:color-mix(in oklab,var(--color-base-content) 5%,transparent)}
.state-line.s-closed,.state-line.s-read{border-color:var(--line);background:color-mix(in oklab,var(--color-base-content) 5%,transparent)}
.replaces{margin:0 0 .5rem;overflow-wrap:anywhere}
details.history{margin:2rem 0 1rem;border-top:1px solid var(--line);padding-top:.75rem}
details.history>summary{cursor:pointer;font-weight:600;min-height:3rem;display:flex;align-items:center}
.timeline-list{list-style:none;margin:.5rem 0 1rem;padding:0 0 0 1.25rem;border-left:2px solid var(--line)}
.timeline-list>li{position:relative;margin:0 0 .75rem}
.timeline-list>li::before{content:"";position:absolute;left:calc(-1.25rem - 6px);top:1rem;width:10px;height:10px;border-radius:50%;background:var(--surface);border:2px solid var(--muted)}
.timeline-list>li:has(.answer)::before{border-color:var(--blue);background:var(--blue)}
.timeline-list .answer{margin:0}
.version-event{padding:.5rem 0}
.proto-notes-done{margin-top:.35rem}.proto-notes-done ol{margin:.25rem 0 0;padding-left:1.25rem}
/* Prototype: notes under the frame, and full screen on the card. */
.proto-wrap{position:relative}
.proto-close{display:none}
.proto-full,main.split>.detail>.proto-full{position:fixed;inset:0;z-index:50;max-width:none;width:auto;display:flex;flex-direction:column;background:var(--bg);padding:max(.5rem,env(safe-area-inset-top)) .5rem max(.5rem,env(safe-area-inset-bottom))}
.proto-full .proto-close{display:inline-flex;align-self:flex-end;margin:0 0 .5rem}
.proto-full .proto{flex:1;height:auto;margin:0}
html.proto-open-full{overflow:hidden}
.proto-notes{margin:0 0 1rem;padding-left:1.5rem}
.proto-notes li{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.25rem 0;border-bottom:1px solid var(--line)}
.proto-notes li span{overflow-wrap:break-word;min-width:0}
/* Tags. A state is a tag: one shape and size everywhere, sentence case, one meaning per colour (amber an
   agent waits, red cannot be undone, blue sent, grey closed). A chosen answer is a value, not a state: a pill.
   Each kind keeps its own colour, which no state uses: plan violet, rating green, note cyan, kit pink. */
.k-judge_label{--hue:var(--green)}
.tag,.row .tag,.row.mail .title .tag,.facts .tag,.row .tag.badge{display:inline-flex;align-items:center;height:1.375rem;padding:0 .5rem;border-radius:.375rem;font-size:.75rem;font-weight:600;line-height:1;letter-spacing:0;text-transform:none;white-space:nowrap;vertical-align:.1em;color:var(--hue);background:color-mix(in srgb,var(--hue) 12%,transparent);border:1px solid color-mix(in srgb,var(--hue) 30%,transparent)}
.row .tag,.row.mail .title .tag{margin:0 .375rem 0 0}
.facts .tag{margin:0}
.tag.wait{--hue:var(--wait)}.tag.warn{--hue:var(--bad)}.tag.s-answered{--hue:var(--blue)}.tag.s-closed{--hue:var(--grey)}.tag.s-open{--hue:var(--green)}
.choice{--hue:var(--text);border-radius:999px;font-size:.8125rem;font-weight:600;padding:.125rem .625rem;line-height:1.35;color:var(--text);background:var(--soft)}
/* Filters: the number still to answer on each. */
.filters .n{margin-left:.35rem;font-size:.75rem;font-weight:700;font-variant-numeric:tabular-nums}
/* List headings: the group (uppercase label), then the kind or conversation in plain text. */
.pane h3{font-size:.875rem;font-weight:600;margin:1.25rem 0 .5rem;color:var(--text)}
.pane h3.conversation{display:flex;justify-content:space-between;gap:.5rem}
/* Desktop: the phone's large targets give way to a denser layout, like a dashboard at 100 %. */
@media (min-width:900px){
main.split{grid-template-columns:var(--list-w,26rem) minmax(0,1fr)}
.signed-in .places a{min-height:2.5rem}
.row.card{padding:.7rem 1rem}
.row .title{font-size:.9375rem;line-height:1.35}
.row .summary{font-size:.875rem}
.row .line1{font-size:.8125rem}
.row .mail-body>.meta:last-child{font-size:.75rem}
.avatar{width:2.25rem;height:2.25rem;border-radius:.55rem}
.avatar svg.icon{width:1.05rem;height:1.05rem}
main.split>.pane form.search .input,.filters a,nav.filters a{min-height:2.25rem;height:2.25rem;font-size:.8125rem}
main.split>.detail{padding:1.25rem 2.5rem 4rem;max-width:none}
main.split>.detail>*{max-width:52rem;margin-inline:auto}
main.split>.detail{padding-bottom:7rem}
.has-back .send-all{position:fixed;left:calc(var(--rail-on,var(--rail-w,15rem)) + var(--list-w,26rem));right:0;bottom:0;margin:0;padding:.75rem 2.5rem calc(.75rem + env(safe-area-inset-bottom));background:linear-gradient(to top,var(--bg) 60%,transparent)}
.has-back .send-all .btn{display:flex;width:100%;max-width:52rem;margin-inline:auto}
html[data-rail=closed]{--rail-on:0rem}
/* The dividers between menu, list and card: drag, arrow keys, double click to reset (static/theme.js). */
.resizer{position:fixed;top:0;bottom:0;width:8px;z-index:31;cursor:col-resize;touch-action:none}
.resizer[data-resize=rail]{left:calc(var(--rail-w,15rem) - 4px)}
.resizer[data-resize=list]{left:calc(var(--rail-on,var(--rail-w,15rem)) + var(--list-w,26rem) - 4px)}
html[data-rail=closed] .resizer[data-resize=rail]{display:none}
.resizer::after{content:"";position:absolute;inset:0 3px;background:transparent;transition:background .15s}
.resizer:hover::after,.resizer:focus-visible::after,.resizer.dragging::after{background:var(--act)}
.resizer:focus-visible{outline:none}
.detail h1{font-size:1.5rem}
.segment,label.opt{min-height:2.5rem;padding:.5rem .85rem;font-size:.9375rem}
.btn:not(.btn-sm):not(.btn-xs):not(.btn-circle):not(.btn-square){min-height:2.25rem;height:auto;font-size:.875rem}
.panel.md,.md{font-size:.9375rem}
}
/* The main actions are never under 3rem (48 px) tall, on any screen. */
:is(.send-all,.section-controls) .btn:not(.btn-sm):not(.btn-xs):not(.btn-circle):not(.btn-square){min-height:3rem;height:auto;font-size:1rem}
`;

// Each preset's swatch colours, as classes: the page's CSP allows no inline style attribute.
const CSS =
  BASE_CSS +
  PRESET_IDS.map((id) => {
    const l = colours({ preset: id, custom: {} }, 'light');
    const d = colours({ preset: id, custom: {} }, 'dark');
    return `.swatch.s-${id} i:nth-child(1){background:${l.primary}}.swatch.s-${id} i:nth-child(2){background:${d['base-200']}}.swatch.s-${id} i:nth-child(3){background:${d.primary}}`;
  }).join('\n');

const sha256 = (text) =>
  crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then((d) => {
    let bin = '';
    for (const b of new Uint8Array(d)) bin += String.fromCharCode(b);
    return btoa(bin);
  });
let cssHash;
const styleHash = () => (cssHash ??= sha256(CSS));
// The theme's own <style> changes when the theme does, so its hash is taken per text.
const themeHashes = new Map();
const themeHash = (text) => {
  if (!themeHashes.has(text)) themeHashes.set(text, sha256(text));
  return themeHashes.get(text);
};

export const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isFragment = (request) =>
  request.headers.get('hx-request') === 'true' && request.headers.get('hx-history-restore-request') !== 'true';

// `frame` is the one other origin a page may show in an iframe: the prototype host, on a card that has one.
async function securityHeaders(contentType, frame = null, formTarget = null) {
  return new Headers({
    'content-type': contentType,
    'content-security-policy': `default-src 'self'; script-src 'self'; img-src 'self'; style-src 'self' 'sha256-${await styleHash()}'${deskThemeCss ? ` 'sha256-${await themeHash(deskThemeCss)}'` : ''}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'${formTarget ? ` ${formTarget}` : ''}${frame ? `; frame-src ${frame}` : ''}`,
    'x-content-type-options': 'nosniff',
    // same-origin, not no-referrer: with no-referrer Chrome sends `Origin: null` on a plain form POST, and the
    // same-origin check in checkForm refuses every form that htmx does not send (the MCP sign-in Allow button,
    // sign-out). Other sites still get no referrer.
    'referrer-policy': 'same-origin',
    'cache-control': 'no-store',
  });
}

// One column: the way back, the arrows to the card above and below it in the inbox, the title and the content.
function columnHtml(title, inner, { back, backTo, backLabel = copy.viewOpen, next = null, prev = null, place = false }) {
  const arrow = (id, name, label) => id
    ? `<a class="btn btn-ghost btn-square" href="/cards/${esc(encodeURIComponent(id))}" aria-label="${esc(label)}" title="${esc(label)}">${icon(name)}</a>`
    : `<span class="btn btn-ghost btn-square btn-disabled" aria-disabled="true" aria-label="${esc(label)}">${icon(name)}</span>`;
  const arrows = prev || next ? `<span class="updown">${arrow(prev, 'up', copy.prevCard)}${arrow(next, 'down', copy.nextCard)}</span>` : '';
  const bar = back ? `<nav class="cardnav"><a class="backlink" href="${esc(backTo)}">${icon('back')} ${esc(backLabel)}</a>${arrows}</nav>` : '';
  const feedback = inner.includes('id="feedback"') ? '' : '<div id="feedback" aria-live="polite"></div>';
  return `${bar}<h1${place ? ' class="page"' : ''}>${esc(title)}</h1>${feedback}${inner}`;
}

// A page is one column, or with a `pane` the list beside what is open. On a narrow screen only one of the
// two shows: the list at /, the card at /cards/:id.
function mainHtml(title, inner, { pane, ...column }) {
  const { back } = column;
  if (pane === null) return `<main>${columnHtml(title, inner, column)}</main>`;
  const open = back ? columnHtml(title, inner, column) : inner;
  return `<main class="split ${back ? 'at-card' : 'at-list'}" data-l-resize-rail="${esc(copy.resizeRail)}" data-l-resize-list="${esc(copy.resizeList)}"><div class="pane">${pane}</div><div class="detail">${open}</div></main>`;
}

async function htmlResponse(status, title, inner, { nav = null, cookies = [], annotate = false, attach = false, pins = false, back = false, place = null, refresh = false, live = false, frame = null, pane = null, backTo = '/', backLabel, next = null, prev = null, formTarget = null, q = '' } = {}) {
  const page = `<!doctype html><html lang="${esc(copy.lang)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(title)} - ${esc(copy.title)}</title>
<meta name="htmx-config" content='${HTMX_CONFIG}'>
${project.favicon ? `<link rel="icon" href="${esc(project.favicon)}">` : ''}<link rel="manifest" href="${MANIFEST_PATH}"><link rel="apple-touch-icon" href="${iconPath(180)}"><meta name="theme-color" content="${THEME_COLORS.light}" data-light="${THEME_COLORS.light}" data-dark="${THEME_COLORS.dark}">
<link rel="stylesheet" href="/static/daisyui.css"><style>${CSS}</style>${deskThemeCss ? `<style id="desk-theme">${deskThemeCss}</style>` : ''}<script src="/static/theme.js"></script><script src="/static/htmx.min.js" defer></script><script src="/static/offline.js" defer></script><script src="/static/copy.js" defer></script>${refresh ? '<script src="/static/refresh.js" defer></script>' : ''}${live ? '<script src="/static/live.js" defer></script>' : ''}${annotate ? '<script type="module" src="/static/annotate.js"></script>' : ''}${attach ? '<script src="/static/attach.js" defer></script>' : ''}${pins ? '<script src="/static/proto-notes.js" defer></script>' : ''}</head><body class="${[nav && 'signed-in', back && 'has-back', !back && place && 'at-place'].filter(Boolean).join(' ')}">${headerBar(nav, place)}${mainHtml(title, inner, { back, backTo, backLabel, next, prev, pane, place: !back && Boolean(place) })}${nav ? tabbarHtml(nav, place, q) : ''}<p id="offline" class="offline" role="status" hidden>${esc(copy.offline)}</p></body></html>`;
  const headers = await securityHeaders('text/html; charset=utf-8', frame, formTarget);
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(page, { status, headers });
}

// A piece of a page, for a request htmx made. `extra` carries HX-* response headers.
async function fragmentResponse(status, html, extra = {}) {
  const headers = await securityHeaders('text/html; charset=utf-8');
  headers.set('vary', 'HX-Request');
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(html, { status, headers });
}

// An error for an htmx request: shown in #feedback instead of replacing what the person was working on.
const errorFragment = (status, message) =>
  fragmentResponse(status, `<p class="error alert alert-error alert-soft" role="alert">${esc(message)}</p>`, {
    'hx-retarget': '#feedback',
    'hx-reswap': 'innerHTML',
  });

const errorPage = (status, message, cookies = []) => {
  const title = status === 404 ? copy.notFoundTitle : copy.errorTitle;
  const inner = `<p>${esc(message)}</p><p><a class="btn" href="/">${esc(copy.back)}</a> <a class="btn" href="/login">${esc(copy.signIn)}</a></p>`;
  return htmlResponse(status, title, inner, { cookies });
};

// What a piece of a page shows, as a short hash: a poll that still matches it is answered 204.
async function versionOf(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return b64url(digest).slice(0, 22);
}

const unchanged = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

// A stored time, shown in the desk's zone like the card header.
const when = (iso) => exactTime(iso, zone, copy.lang);

// What the navigation of a signed-in page needs: the sign-out token and how many decisions wait.
async function nav(env, session) {
  return { csrf: await csrfToken(env, session, 'logout'), pending: await pendingCount(env, session.role) };
}

// The places of the desk, in the order both navigations show them.
const PLACES = () => [
  ['inbox', '/', copy.viewOpen],
  ['history', '/?view=history', copy.viewHistory],
  ['settings', '/preferences', copy.preferences],
];

// How many decisions wait, as a badge; empty at zero. `oob` swaps it in with a live update of the list.
const countHtml = (id, pending, oob = false) =>
  `<span class="count" id="${id}"${oob ? ' hx-swap-oob="true"' : ''}>${pending || ''}</span>`;

// Each place's icon, drawn beside its name, never alone.
// Font Awesome Free 7.3.1, regular style (icons CC BY 4.0, https://fontawesome.com/license/free): envelope, clock,
// comments and circle-user, inlined so the page loads no font or file for them.
const PLACE_ICONS = {
  inbox: ['0 0 512 512', '<path d="M61.4 64C27.5 64 0 91.5 0 125.4 0 126.3 0 127.1 .1 128L0 128 0 384c0 35.3 28.7 64 64 64l384 0c35.3 0 64-28.7 64-64l0-256-.1 0c0-.9 .1-1.7 .1-2.6 0-33.9-27.5-61.4-61.4-61.4L61.4 64zM464 192.3L464 384c0 8.8-7.2 16-16 16L64 400c-8.8 0-16-7.2-16-16l0-191.7 154.8 117.4c31.4 23.9 74.9 23.9 106.4 0L464 192.3zM48 125.4C48 118 54 112 61.4 112l389.2 0c7.4 0 13.4 6 13.4 13.4 0 4.2-2 8.2-5.3 10.7L280.2 271.5c-14.3 10.8-34.1 10.8-48.4 0L53.3 136.1c-3.3-2.5-5.3-6.5-5.3-10.7z"/>'],
  history: ['0 0 512 512', '<path d="M464 256a208 208 0 1 1 -416 0 208 208 0 1 1 416 0zM0 256a256 256 0 1 0 512 0 256 256 0 1 0 -512 0zM232 120l0 136c0 8 4 15.5 10.7 20l96 64c11 7.4 25.9 4.4 33.3-6.7s4.4-25.9-6.7-33.3L280 243.2 280 120c0-13.3-10.7-24-24-24s-24 10.7-24 24z"/>'],
  agents: ['0 0 576 512', '<path d="M76.2 258.7c6.1-15.2 4-32.6-5.6-45.9-14.5-20.1-22.6-43.7-22.6-68.8 0-66.8 60.5-128 144-128s144 61.2 144 128-60.5 128-144 128c-15.9 0-31.1-2.3-45.3-6.5-10.3-3.1-21.4-2.5-31.4 1.5l-50.4 20.2 11.4-28.5zM0 144c0 35.8 11.6 69.1 31.7 96.8L1.9 315.2c-1.3 3.2-1.9 6.6-1.9 10 0 14.8 12 26.8 26.8 26.8 3.4 0 6.8-.7 10-1.9l96.3-38.5c18.6 5.5 38.4 8.4 58.9 8.4 106 0 192-78.8 192-176S298-32 192-32 0 46.8 0 144zM384 512c20.6 0 40.3-3 58.9-8.4l96.3 38.5c3.2 1.3 6.6 1.9 10 1.9 14.8 0 26.8-12 26.8-26.8 0-3.4-.7-6.8-1.9-10l-29.7-74.4c20-27.8 31.7-61.1 31.7-96.8 0-82.4-61.7-151.5-145-170.7-1.6 16.3-5.1 31.9-10.1 46.9 63.9 14.8 107.2 67.3 107.2 123.9 0 25.1-8.1 48.7-22.6 68.8-9.6 13.3-11.7 30.6-5.6 45.9l11.4 28.5-50.4-20.2c-10-4-21.1-4.5-31.4-1.5-14.2 4.2-29.4 6.5-45.3 6.5-72.2 0-127.1-45.7-140.7-101.2-15.6 3.2-31.7 5-48.1 5.2 16.4 81.9 94.7 144 188.8 144z"/>'],
  settings: ['0 0 512 512', '<path d="M406.5 399.6C387.4 352.9 341.5 320 288 320l-64 0c-53.5 0-99.4 32.9-118.5 79.6-35.6-37.3-57.5-87.9-57.5-143.6 0-114.9 93.1-208 208-208s208 93.1 208 208c0 55.7-21.9 106.2-57.5 143.6zm-40.1 32.7C334.4 452.4 296.6 464 256 464s-78.4-11.6-110.5-31.7c7.3-36.7 39.7-64.3 78.5-64.3l64 0c38.8 0 71.2 27.6 78.5 64.3zM256 512a256 256 0 1 0 0-512 256 256 0 1 0 0 512zm0-272a40 40 0 1 1 0-80 40 40 0 1 1 0 80zm-88-40a88 88 0 1 0 176 0 88 88 0 1 0 -176 0z"/>'],
};
// Settings is a gear: Font Awesome Free 7.3.1 solid "gear".
PLACE_ICONS.settings = ['0 0 512 512', '<path d="M195.1 9.5C198.1-5.3 211.2-16 226.4-16l59.8 0c15.2 0 28.3 10.7 31.3 25.5L332 79.5c14.1 6 27.3 13.7 39.3 22.8l67.8-22.5c14.4-4.8 30.2 1.2 37.8 14.4l29.9 51.8c7.6 13.2 4.9 29.8-6.5 39.9L447 233.3c.9 7.4 1.3 15 1.3 22.7s-.5 15.3-1.3 22.7l53.4 47.5c11.4 10.1 14 26.8 6.5 39.9l-29.9 51.8c-7.6 13.1-23.4 19.2-37.8 14.4l-67.8-22.5c-12.1 9.1-25.3 16.7-39.3 22.8l-14.4 69.9c-3.1 14.9-16.2 25.5-31.3 25.5l-59.8 0c-15.2 0-28.3-10.7-31.3-25.5l-14.4-69.9c-14.1-6-27.2-13.7-39.3-22.8L73.5 432.3c-14.4 4.8-30.2-1.2-37.8-14.4L5.8 366.1c-7.6-13.2-4.9-29.8 6.5-39.9l53.4-47.5c-.9-7.4-1.3-15-1.3-22.7s.5-15.3 1.3-22.7L12.3 185.8c-11.4-10.1-14-26.8-6.5-39.9L35.7 94.1c7.6-13.2 23.4-19.2 37.8-14.4l67.8 22.5c12.1-9.1 25.3-16.7 39.3-22.8L195.1 9.5zM256.3 336a80 80 0 1 0 -.6-160 80 80 0 1 0 .6 160z"/>'];
const placeIcon = (id) => {
  const [box, paths] = PLACE_ICONS[id] ?? ['0 0 512 512', ''];
  return `<svg class="icon" viewBox="${box}" aria-hidden="true">${paths}</svg>`;
};

// Icons for the inbox rows, the filters and the phone bars. Font Awesome Free 7.3.1 like PLACE_ICONS: solid for
// the controls (bars, magnifying-glass, chevrons, xmark, layer-group), regular for the kinds (file-lines, star,
// note-sticky, pen-to-square). An icon alone always carries a label for screen readers beside it.
const ICONS = {
  bars: ['0 0 448 512', '<path d="M0 96C0 78.3 14.3 64 32 64l384 0c17.7 0 32 14.3 32 32s-14.3 32-32 32L32 128C14.3 128 0 113.7 0 96zM0 256c0-17.7 14.3-32 32-32l384 0c17.7 0 32 14.3 32 32s-14.3 32-32 32L32 288c-17.7 0-32-14.3-32-32zM448 416c0 17.7-14.3 32-32 32L32 448c-17.7 0-32-14.3-32-32s14.3-32 32-32l384 0c17.7 0 32 14.3 32 32z"/>'],
  search: ['0 0 512 512', '<path d="M416 208c0 45.9-14.9 88.3-40 122.7L502.6 457.4c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0L330.7 376C296.3 401.1 253.9 416 208 416 93.1 416 0 322.9 0 208S93.1 0 208 0 416 93.1 416 208zM208 352a144 144 0 1 0 0-288 144 144 0 1 0 0 288z"/>'],
  up: ['0 0 448 512', '<path d="M201.4 105.4c12.5-12.5 32.8-12.5 45.3 0l192 192c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0L224 173.3 54.6 342.6c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3l192-192z"/>'],
  down: ['0 0 448 512', '<path d="M201.4 406.6c12.5 12.5 32.8 12.5 45.3 0l192-192c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L224 338.7 54.6 169.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3l192 192z"/>'],
  back: ['0 0 320 512', '<path d="M9.4 233.4c-12.5 12.5-12.5 32.8 0 45.3l192 192c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L77.3 256 246.6 86.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0l-192 192z"/>'],
  close: ['0 0 384 512', '<path d="M55.1 73.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L147.2 256 9.9 393.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L192.5 301.3 329.9 438.6c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L237.8 256 375.1 118.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L192.5 210.7 55.1 73.4z"/>'],
  all: ['0 0 512 512', '<path d="M232.5 5.2c14.9-6.9 32.1-6.9 47 0l218.6 101c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L13.9 149.8C5.4 145.8 0 137.3 0 128s5.4-17.9 13.9-21.8L232.5 5.2zM48.1 218.4l164.3 75.9c27.7 12.8 59.6 12.8 87.3 0l164.3-75.9 34.1 15.8c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L13.9 277.8C5.4 273.8 0 265.3 0 256s5.4-17.9 13.9-21.8l34.1-15.8zM13.9 362.2l34.1-15.8 164.3 75.9c27.7 12.8 59.6 12.8 87.3 0l164.3-75.9 34.1 15.8c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L13.9 405.8C5.4 401.8 0 393.3 0 384s5.4-17.9 13.9-21.8z"/>'],
  plan_draft: ['0 0 384 512', '<path d="M64 48l112 0 0 88c0 39.8 32.2 72 72 72l88 0 0 240c0 8.8-7.2 16-16 16L64 464c-8.8 0-16-7.2-16-16L48 64c0-8.8 7.2-16 16-16zM224 67.9l92.1 92.1-68.1 0c-13.3 0-24-10.7-24-24l0-68.1zM64 0C28.7 0 0 28.7 0 64L0 448c0 35.3 28.7 64 64 64l256 0c35.3 0 64-28.7 64-64l0-261.5c0-17-6.7-33.3-18.7-45.3L242.7 18.7C230.7 6.7 214.5 0 197.5 0L64 0zm56 256c-13.3 0-24 10.7-24 24s10.7 24 24 24l144 0c13.3 0 24-10.7 24-24s-10.7-24-24-24l-144 0zm0 96c-13.3 0-24 10.7-24 24s10.7 24 24 24l144 0c13.3 0 24-10.7 24-24s-10.7-24-24-24l-144 0z"/>'],
  judge_label: ['0 0 576 512', '<path d="M288.1-32c9 0 17.3 5.1 21.4 13.1L383 125.3 542.9 150.7c8.9 1.4 16.3 7.7 19.1 16.3s.5 18-5.8 24.4L441.7 305.9 467 465.8c1.4 8.9-2.3 17.9-9.6 23.2s-17 6.1-25 2L288.1 417.6 143.8 491c-8 4.1-17.7 3.3-25-2s-11-14.2-9.6-23.2L134.4 305.9 20 191.4c-6.4-6.4-8.6-15.8-5.8-24.4s10.1-14.9 19.1-16.3l159.9-25.4 73.6-144.2c4.1-8 12.4-13.1 21.4-13.1zm0 76.8L230.3 158c-3.5 6.8-10 11.6-17.6 12.8l-125.5 20 89.8 89.9c5.4 5.4 7.9 13.1 6.7 20.7l-19.8 125.5 113.3-57.6c6.8-3.5 14.9-3.5 21.8 0l113.3 57.6-19.8-125.5c-1.2-7.6 1.3-15.3 6.7-20.7l89.8-89.9-125.5-20c-7.6-1.2-14.1-6-17.6-12.8L288.1 44.8z"/>'],
  trace_note: ['0 0 448 512', '<path d="M240 432L64 432c-8.8 0-16-7.2-16-16L48 96c0-8.8 7.2-16 16-16l320 0c8.8 0 16 7.2 16 16l0 176-88 0c-39.8 0-72 32.2-72 72l0 88zM380.1 320L288 412.1 288 344c0-13.3 10.7-24 24-24l68.1 0zM0 416c0 35.3 28.7 64 64 64l197.5 0c17 0 33.3-6.7 45.3-18.7L429.3 338.7c12-12 18.7-28.3 18.7-45.3L448 96c0-35.3-28.7-64-64-64L64 32C28.7 32 0 60.7 0 96L0 416z"/>'],
  kit_change: ['0 0 512 512', '<path d="M441 58.9L453.1 71c9.4 9.4 9.4 24.6 0 33.9L424 134.1 377.9 88 407 58.9c9.4-9.4 24.6-9.4 33.9 0zM209.8 256.2L344 121.9 390.1 168 255.8 302.2c-2.9 2.9-6.5 5-10.4 6.1l-58.5 16.7 16.7-58.5c1.1-3.9 3.2-7.5 6.1-10.4zM373.1 25L175.8 222.2c-8.7 8.7-15 19.4-18.3 31.1l-28.6 100c-2.4 8.4-.1 17.4 6.1 23.6s15.2 8.5 23.6 6.1l100-28.6c11.8-3.4 22.5-9.7 31.1-18.3L487 138.9c28.1-28.1 28.1-73.7 0-101.8L474.9 25C446.8-3.1 401.2-3.1 373.1 25zM88 64C39.4 64 0 103.4 0 152L0 424c0 48.6 39.4 88 88 88l272 0c48.6 0 88-39.4 88-88l0-112c0-13.3-10.7-24-24-24s-24 10.7-24 24l0 112c0 22.1-17.9 40-40 40L88 464c-22.1 0-40-17.9-40-40l0-272c0-22.1 17.9-40 40-40l112 0c13.3 0 24-10.7 24-24s-10.7-24-24-24L88 64z"/>'],
};
ICONS.agent = PLACE_ICONS.agents;
ICONS.pro = ['0 0 448 512', '<path d="M256 64c0-17.7-14.3-32-32-32s-32 14.3-32 32l0 160-160 0c-17.7 0-32 14.3-32 32s14.3 32 32 32l160 0 0 160c0 17.7 14.3 32 32 32s32-14.3 32-32l0-160 160 0c17.7 0 32-14.3 32-32s-14.3-32-32-32l-160 0 0-160z"/>'];
ICONS.con = ['0 0 448 512', '<path d="M0 256c0-17.7 14.3-32 32-32l384 0c17.7 0 32 14.3 32 32s-14.3 32-32 32L32 288c-17.7 0-32-14.3-32-32z"/>'];

const icon = (name) => {
  const [box, paths] = ICONS[name] ?? ['0 0 512 512', ''];
  return `<svg class="icon" viewBox="${box}" aria-hidden="true">${paths}</svg>`;
};

// An option's own text: its label, then what the agent said about it (one sentence or two, then a pro per line
// with a green plus and a con per line with a red minus). The words "pro" and "con" are for screen readers only.
function pointsHtml(pros = [], cons = []) {
  const point = (kind, text) => `<li class="${kind}"><span class="opt-sign">${icon(kind)}</span><span class="sr-only">${esc(kind === 'pro' ? copy.pro : copy.con)}: </span>${esc(text)}</li>`;
  return [...pros.map((t) => point('pro', t)), ...cons.map((t) => point('con', t))].join('');
}

// A row's own pros, cons and suggestion, under its text.
const rowPoints = (item) => {
  const points = pointsHtml(item.pros, item.cons);
  const tip = item.suggestion ? `<p class="row-tip"><strong>${esc(copy.suggestion)}</strong> ${esc(item.suggestion)}</p>` : '';
  return points || tip ? `<div class="row-points">${points ? `<ul class="opt-points">${points}</ul>` : ''}${tip}</div>` : '';
};

function optionText(label, details) {
  if (!details) return `<span>${esc(label)}</span>`;
  const points = pointsHtml(details.pros, details.cons);
  return `<span class="opt-text"><span class="opt-label">${esc(label)}</span>${details.detail ? `<span class="opt-detail">${esc(details.detail)}</span>` : ''}${points ? `<ul class="opt-points">${points}</ul>` : ''}</span>`;
}

const placeLink = (current, pending, badge) => ([id, href, label]) =>
  `<a href="${href}"${current === id ? ' aria-current="page"' : ''}>${placeIcon(id)}<span class="label">${esc(label)}</span>${id === 'inbox' ? countHtml(badge, pending) : ''}</a>`;

const themeButton = () =>
  `<button type="button" data-theme-toggle class="btn btn-ghost" hidden data-l-dark="${esc(copy.darkMode)}" data-l-light="${esc(copy.lightMode)}">${esc(copy.darkMode)}</button>`;

const signOutForm = (csrf) =>
  `<form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(csrf)}"><button type="submit" class="btn btn-ghost">${esc(copy.signOut)}</button></form>`;

// The project the desk belongs to (src/project.js). Set per request in handlePage, like the clock.
let project = { name: null, logo: null, favicon: null };
// The desk's colour theme (src/theme.js), read once per request in handlePage.
let deskTheme = DEFAULT_THEME;
let deskThemeCss = '';
const brandHtml = () => {
  const name = project.name ?? copy.title;
  return `<a class="brand" href="/">${project.logo ? `<img class="brand-logo" src="${esc(project.logo)}" alt="${esc(name)}">` : esc(name)}</a>`;
};

// The top row. Signed in: on a wide screen the places and the account menu, on a phone only the page's name.
function headerBar(nav, place) {
  const brand = brandHtml();
  if (!nav) return `<header class="top">${brand}<div class="actions">${themeButton()}</div></header>`;
  const [, , name = copy.title] = PLACES().find(([id]) => id === place) ?? [];
  const links = PLACES().map(placeLink(place, nav.pending, 'count-top')).join('');
  const menu = `${themeButton()}<a class="btn btn-ghost" href="/settings">${esc(copy.settings)}</a><a class="btn btn-ghost" href="/preferences">${esc(copy.preferences)}</a>${signOutForm(nav.csrf)}`;
  const bars = icon('bars');
  // From 900 px the left menu folds away (static/theme.js keeps the choice); the button names what it does.
  const toggle = `<button type="button" class="rail-toggle btn btn-ghost btn-sm" data-rail-toggle hidden aria-expanded="true" data-l-hide="${esc(copy.railHide)}" data-l-show="${esc(copy.railShow)}">${bars}<span class="label">${esc(copy.railHide)}</span></button>`;
  return `${toggle}<header class="top">${brand}<span class="where" aria-hidden="true">${esc(name)}</span><nav class="places" aria-label="${esc(copy.places)}">${links}</nav><details class="account"><summary class="btn btn-ghost">${esc(copy.account)} <span aria-hidden="true">▾</span></summary><div class="menu-items">${menu}</div></details></header>`;
}

// The phone's bottom bar, as in a mail app: a menu with every place, the search field and one action that opens
// the next card waiting for a decision, with how many wait. Hidden on wider screens and on an open card.
function tabbarHtml(nav, place, q = '') {
  const menu = `<details class="menu"><summary class="btn btn-circle" aria-label="${esc(copy.menu)}">${icon('bars')}</summary><nav class="sheet" aria-label="${esc(copy.places)}">${PLACES().map(placeLink(place, 0, 'count-menu')).join('')}</nav></details>`;
  const act = `<a class="act btn btn-circle btn-primary" href="/next" aria-label="${esc(copy.nextPending)}">${placeIcon('inbox')}${countHtml('count-bar', nav.pending)}</a>`;
  return `<div class="tabbar mailbar">${menu}${searchForm(q)}${act}</div>`;
}

// The search field: a plain GET form on the list, so a result list has an address like any other.
const searchForm = (q = '', scope = 'open') =>
  `<form class="search" method="get" action="/" role="search"><label class="input">${icon('search')}<input type="search" name="q" value="${esc(q)}" placeholder="${esc(copy.search)}" aria-label="${esc(copy.search)}" maxlength="100" enterkeyhint="search"></label>${scope === 'all' ? '<input type="hidden" name="scope" value="all">' : ''}</form>`;

// GET /preferences: what the desktop account menu holds, as a page for a phone.
// GET /preferences (and /connections): Settings, one card per section. The project's name, logo and icon;
// the look; the agents connected over MCP, as a compact list with icon actions and the steps to connect one
// behind a click; the model scales; the account.
async function preferencesPage(env, session, { revoked = false, origin = '' } = {}) {
  const data = await nav(env, session);
  const section = (id, title, body, intro = '') =>
    `<section class="set-card" id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h">${esc(title)}</h2>${intro ? `<p class="meta">${esc(intro)}</p>` : ''}${body}</section>`;
  const fact = (label, value) => `<div class="set-row"><span>${esc(label)}</span><span class="set-value">${value}</span></div>`;
  const unset = `<span class="meta">${esc(copy.projectUnset)}</span>`;
  const projectCard = section('project', copy.projectTitle,
    fact(copy.projectName, project.name ? esc(project.name) : `${esc(copy.title)} <span class="meta">(${esc(copy.projectDefault)})</span>`)
    + fact(copy.projectLogo, project.logo ? `<img class="brand-logo" src="${esc(project.logo)}" alt="">` : unset)
    + fact(copy.projectFavicon, project.favicon ? `<img class="set-favicon" src="${esc(project.favicon)}" alt="">` : unset),
    copy.projectIntro);
  const lookCard = section('look', copy.lookTitle, `<div class="set-row"><span>${esc(copy.lookTheme)}</span>${themeButton()}</div>${await themePicker(env, session)}`);
  const token = await csrfToken(env, session, 'connections');
  const agents = (await grantsOf(env, session.id))
    .map((g) => {
      const state = g.revoked_at ? `${copy.connectionRevoked} ${when(g.revoked_at)}` : `${copy.connectionLastUsed}: ${g.last_used_at ? when(g.last_used_at) : copy.connectionNever}`;
      const label = `${copy.connectionRevoke}: ${g.name}`;
      const action = g.revoked_at
        ? ''
        : `<form method="post" action="/connections/${esc(encodeURIComponent(g.id))}/revoke"><input type="hidden" name="csrf" value="${esc(token)}"><button type="submit" class="btn btn-ghost btn-square icon-action" aria-label="${esc(label)}" title="${esc(label)}">${icon('close')}</button></form>`;
      return `<li class="agent-row">${icon('agent')}<div class="agent-text"><strong>${esc(g.name)}</strong><span class="meta">${esc(copy.connectionSince)} ${esc(when(g.created_at))} · ${esc(state)}</span></div>${action}</li>`;
    })
    .join('');
  const notice = revoked ? `<p class="notice alert alert-success alert-soft" role="status">${esc(copy.connectionRevokedNotice)}</p>` : '';
  const agentsCard = section('agents', copy.agentsTitle,
    agents
      ? `${notice}<ul class="agent-list">${agents}</ul><details class="connect"><summary class="btn">${esc(copy.connectAddTitle)}</summary>${connectSteps(origin)}</details>`
      : `${notice}<details class="connect" open><summary class="btn">${esc(copy.connectAddTitle)}</summary>${connectSteps(origin)}</details><p class="meta">${esc(copy.noConnections)}</p>`,
    copy.connectionsIntro);
  const modelsCard = section('models', copy.settings, `<a class="btn" href="/settings">${esc(copy.modelsOpen)}</a>`, copy.modelsIntro);
  const accountCard = section('account', copy.account, signOutForm(data.csrf));
  const inner = `<div class="set-cards">${projectCard}${lookCard}${agentsCard}${modelsCard}${accountCard}</div>`;
  return htmlResponse(200, copy.preferences, inner, { nav: data, place: 'settings' });
}

// GET /settings: the model scales. Tabs pick a scale; an admin sets the active one, edits a scale,
// adds or removes one. Everyone else reads.
async function settingsPage(env, session, notice, wanted) {
  const doc = await readDocument(env.DB, env);
  const names = Object.keys(doc.scales);
  const shown = doc.scales[wanted] ? wanted : doc.active;
  const scale = doc.scales[shown];
  const editable = canSetModels(session.role);
  const cols = [...clients(env).map((c) => ({ billing: 'usage', client: c.id, head: c.id })), { billing: 'api', client: null, head: copy.billing_api }];
  const cellName = (col, r) => (col.billing === 'api' ? `api.${r}` : `usage.${col.client}.${r}`);
  const value = (col, r) => (col.billing === 'api' ? scale.api[r] : scale.usage[col.client][r]);
  const cell = (col, r) => {
    const v = value(col, r);
    if (!editable) return esc(v ?? copy.modelUnset);
    const ids = idsFor(env, col.billing, col.client);
    const opts = [`<option value="">${esc(copy.modelUnset)}</option>`]
      .concat(ids.map((id) => `<option value="${esc(id)}"${id === v ? ' selected' : ''}>${esc(id)}</option>`));
    return `<select name="${esc(cellName(col, r))}" aria-label="${esc(`${col.head}: ${copy[`role_${r}`]}`)}">${opts.join('')}</select>`;
  };
  const usageCount = cols.length - 1;
  const head = `<tr><th></th><th scope="colgroup" colspan="${usageCount}">${esc(copy.billing_usage)}</th><th scope="col">${esc(copy.billing_api_group)}</th></tr>
<tr><th></th>${cols.map((c) => `<th scope="col">${esc(c.head)}</th>`).join('')}</tr>`;
  const rows = MODEL_ROLES.map((r) => `<tr><th scope="row">${esc(copy[`role_${r}`])}</th>${cols.map((c) => `<td>${cell(c, r)}</td>`).join('')}</tr>`).join('');
  const table = `<div class="wide"><table class="scale"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
  const tabs = `<nav class="scales" aria-label="${esc(copy.scales)}">${names
    .map((n) => `<a class="btn"${n === shown ? ' aria-current="page"' : ''} href="/settings?scale=${encodeURIComponent(n)}">${esc(doc.scales[n].label)}${n === doc.active ? ` · ${esc(copy.scaleActive)}` : ''}</a>`)
    .join('')}</nav>`;
  const meta = doc.updated_at ? `<p class="meta">${esc(copy.modelsUpdated)} ${esc(when(doc.updated_at))} · ${esc(doc.updated_by)}</p>` : '';
  const notices = { saved: copy.modelsSaved, activated: copy.scaleActivated, created: copy.scaleCreated, removed: copy.scaleRemoved };
  let inner = `${notices[notice] ? `<p role="status">${esc(notices[notice])}</p>` : ''}<p>${esc(copy.modelsIntro)}</p>${meta}`;
  if (editable) {
    const token = await csrfToken(env, session, 'settings');
    const form = (op, body) => `<form method="post" action="/settings"><input type="hidden" name="csrf" value="${esc(token)}"><input type="hidden" name="op" value="${op}"><input type="hidden" name="scale" value="${esc(shown)}">${body}</form>`;
    inner += form('activate', `<label>${esc(copy.scaleActiveLabel)} <select name="active">${names.map((n) => `<option value="${esc(n)}"${n === doc.active ? ' selected' : ''}>${esc(doc.scales[n].label)}</option>`).join('')}</select></label> <button type="submit" class="btn">${esc(copy.scaleUse)}</button>`);
    inner += tabs;
    inner += form('save', `<p><label>${esc(copy.scaleLabel)} <input name="label" maxlength="40" value="${esc(scale.label)}"></label></p>${table}<p><button type="submit" class="btn">${esc(copy.save)}</button></p>`);
    if (shown !== doc.active) inner += form('remove', `<p><button type="submit" class="btn">${esc(copy.scaleRemove)}</button></p>`);
    inner += `<h2>${esc(copy.scaleNew)}</h2>` + form('create', `<p>${esc(copy.scaleNewIntro)}</p><p><label>${esc(copy.scaleName)} <input name="name" required pattern="[a-z0-9][a-z0-9-]{0,31}" maxlength="32"></label> <label>${esc(copy.scaleLabel)} <input name="label" maxlength="40"></label> <button type="submit" class="btn">${esc(copy.scaleCreate)}</button></p>`);
  } else {
    inner += `<p><strong>${esc(copy.scaleActiveLabel)}</strong> ${esc(doc.scales[doc.active].label)}</p>${tabs}${table}`;
  }
  return htmlResponse(200, copy.modelsTitle, inner, { nav: await nav(env, session), place: 'settings', back: true, backTo: '/preferences', backLabel: copy.preferences });
}

// POST /settings: one form per operation. An empty select is "not set" (null).
// Settings › Appearance: one swatch per preset, the chosen one marked. A person who may set models picks one
// (POST /preferences/theme); everyone else sees which one is on. Custom colours come from an agent (set_theme)
// and are kept when a person picks another preset only if they still pass the contrast check.
async function themePicker(env, session) {
  const may = canSetModels(session.role);
  const swatch = (id) => {
    const on = deskTheme.preset === id;
    const dots = `<span class="swatch s-${id}" aria-hidden="true"><i></i><i></i><i></i></span>`;
    const label = `${dots}<span>${esc(copy[`theme_${id}`] ?? id)}</span>`;
    return may
      ? `<button type="submit" name="preset" value="${id}" class="theme-opt"${on ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${label}</button>`
      : `<span class="theme-opt"${on ? ' aria-current="true"' : ''}>${label}</span>`;
  };
  const custom = Object.keys(deskTheme.custom.light).length + Object.keys(deskTheme.custom.dark).length;
  const note = custom ? `<p class="meta">${esc(copy.themeCustom)}</p>` : '';
  const list = PRESET_IDS.map(swatch).join('');
  if (!may) return `<div class="theme-opts" role="group" aria-label="${esc(copy.themePresets)}">${list}</div>${note}`;
  const token = await csrfToken(env, session, 'theme');
  return `<form method="post" action="/preferences/theme" class="theme-form"><input type="hidden" name="csrf" value="${esc(token)}"><div class="theme-opts" role="group" aria-label="${esc(copy.themePresets)}">${list}</div></form>${note}<p class="meta">${esc(copy.themeAgents)}</p>`;
}

async function saveTheme(request, env, session, deps) {
  if (!canSetModels(session.role)) throw new HttpError(403, copy.modelsNotYours);
  const form = await readForm(request);
  await checkForm(request, env, session, 'theme', form);
  const preset = String(form.get('preset') || '');
  let theme;
  try {
    theme = parseTheme({ preset, custom: deskTheme.custom });
  } catch {
    theme = parseTheme({ preset });
  }
  await writeTheme(env.DB, theme, session.id, deps.now().toISOString());
  return redirect('/preferences#look', { status: 303 });
}

async function saveSettings(request, env, session, deps) {
  if (!canSetModels(session.role)) throw new HttpError(403, copy.modelsNotYours);
  const form = await readForm(request);
  await checkForm(request, env, session, 'settings', form);
  const doc = await readDocument(env.DB, env);
  const next = { active: doc.active, scales: { ...doc.scales } };
  const shown = String(form.get('scale') || '');
  const op = form.get('op');
  let notice = 'saved';
  let goTo = shown;
  if (op === 'activate') {
    next.active = String(form.get('active') || '');
    notice = 'activated';
  } else if (op === 'save') {
    if (!next.scales[shown]) throw new HttpError(404, copy.notFoundTitle);
    const cells = (prefix) => Object.fromEntries(MODEL_ROLES.map((r) => [r, form.get(`${prefix}.${r}`) || null]));
    next.scales[shown] = {
      label: String(form.get('label') || shown),
      usage: Object.fromEntries(clients(env).map((c) => [c.id, cells(`usage.${c.id}`)])),
      api: cells('api'),
    };
  } else if (op === 'create') {
    const name = String(form.get('name') || '').trim();
    if (next.scales[name]) throw new HttpError(409, copy.scaleExists);
    next.scales[name] = { ...structuredClone(doc.scales[shown] ?? emptyScale(env, name)), label: String(form.get('label') || name) };
    notice = 'created';
    goTo = name;
  } else if (op === 'remove') {
    if (shown === doc.active) throw new HttpError(409, copy.scaleRemoveActive);
    delete next.scales[shown];
    notice = 'removed';
    goTo = doc.active;
  } else {
    throw new HttpError(400, copy.errorTitle);
  }
  await writeDocument(env.DB, env, parseDocument(next, env), session.id, deps.now().toISOString());
  return redirect(`/settings?scale=${encodeURIComponent(goTo)}&notice=${notice}`, { status: 303 });
}

// The three lists: the inbox, the other open cards, and the history of answered and closed ones.
const VIEWS = ['open', 'other', 'history'];
// A card the person answered stays in the inbox this long, in its place and marked Sent, so it does not jump
// away while they correct it over several saves. After that it moves to the history.
export const GRACE_MS = 10 * 60 * 1000;
// The page handler sets this from deps.now on every request (tests move the clock).
let clock = () => new Date();
const graceSince = () => new Date(clock().getTime() - GRACE_MS).toISOString();

// How many rows a listed card has and how many the last answer decided; partial while some are left.
function rowsDecided(c) {
  const items = JSON.parse(c.items_json || '[]');
  const chosen = c.last_choices ? Object.keys(JSON.parse(c.last_choices)).length : 0;
  return { total: items.length, chosen };
}
// An answer that chose no row (a note only, often on a card a newer one replaced) counts as sent whole.
const isPartial = (c) => {
  const { total, chosen } = rowsDecided(c);
  return c.status === 'answered' && chosen > 0 && total > chosen;
};
const isPending = (c) => c.status === 'open' || isPartial(c);

const decisionKinds = (role) => KINDS.filter((kind) => !ASKS_NOTHING.includes(kind) && canAnswer(role, kind));
const inInbox = (card, role) =>
  card.status === 'open' && decisionKinds(role).includes(card.kind) && !IGNORE_MARKS.some((mark) => card.title.toLowerCase().includes(mark));
// The same rule in SQL, for cards as `c` and the decision kinds as JSON in ?7.
// Answered, but the person's last answer chose some rows and left others: sent in part, so still to finish.
const LAST_CHOSEN_SQL = `coalesce((SELECT count(*) FROM json_each(
  (SELECT a.choices_json FROM answers a WHERE a.card_id = c.id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1))), 0)`;
const PARTIAL_SQL = `(c.status = 'answered' AND ${LAST_CHOSEN_SQL} > 0 AND json_array_length(c.items_json) > ${LAST_CHOSEN_SQL})`;
const INBOX_SQL = `((c.status = 'open' OR ${PARTIAL_SQL}) AND c.kind IN (SELECT value FROM json_each(?7))
  AND ${IGNORE_MARKS.map((mark) => `instr(lower(c.title), '${mark}') = 0`).join(' AND ')})`;
// Sent whole within the grace window (?10 is its start): still shown in the inbox, not counted as pending.
const JUST_SENT_SQL = `(c.status = 'answered' AND c.kind IN (SELECT value FROM json_each(?7))
  AND (SELECT max(a.created_at) FROM answers a WHERE a.card_id = c.id) >= ?10)`;

// How many cards of each kind the inbox still asks about, for its filters.
async function pendingByKind(env, role) {
  const { results } = await env.DB.prepare(`SELECT c.kind, count(*) AS n FROM cards c WHERE ${INBOX_SQL.replace('?7', '?1')} GROUP BY c.kind`)
    .bind(JSON.stringify(decisionKinds(role)))
    .all();
  return new Map(results.map((r) => [r.kind, r.n]));
}

async function pendingCount(env, role) {
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM cards c WHERE ${INBOX_SQL.replace('?7', '?1')}`)
    .bind(JSON.stringify(decisionKinds(role)))
    .first();
  return row.n;
}

const listUrl = (kind, extra = {}) => {
  const q = new URLSearchParams();
  if (kind) q.set('kind', kind);
  if (extra.view === 'open') delete extra.view;
  for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
  const qs = q.toString();
  return qs ? `/?${qs}` : '/';
};

// The list's query string: an optional kind, a cursor and a page size. A bad value is a 400, not a guess.
function listParams(url) {
  const kind = url.searchParams.get('kind') || null;
  if (kind && !KINDS.includes(kind)) throw new HttpError(400, copy.badKind);
  const before = url.searchParams.get('before') || null;
  const beforeId = url.searchParams.get('before_id') || null;
  if ((before && before.length > 40) || (beforeId && beforeId.length > 100)) throw new HttpError(400, copy.badCursor);
  const asked = Number.parseInt(url.searchParams.get('limit') || '', 10);
  const limit = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), MAX_PAGE_SIZE) : PAGE_SIZE;
  const view = url.searchParams.get('view') || 'open';
  if (!VIEWS.includes(view)) throw new HttpError(400, copy.badView);
  const conversation = url.searchParams.get('conversation') || null;
  if (conversation && conversation.length > 200) throw new HttpError(400, copy.badConversation);
  // The card open beside the list, so its row is marked.
  const current = url.searchParams.get('current')?.slice(0, 100) || null;
  // A search: words matched in the title and the text, among the pending cards or all of them.
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100) || null;
  const scope = url.searchParams.get('scope') === 'all' ? 'all' : 'open';
  return { kind, view, before, beforeId, limit, conversation, current, q, scope };
}

// D1 refuses an undefined binding, so every optional filter defaults to null (the card page's side list
// passes none of the cursor or conversation filters).
async function listCards(env, { kind = null, view, before = null, beforeId = null, limit, conversation = null, q = null, scope = 'open' }, role) {
  // Newest first, ties broken by id; the cursor is the last row of the page before. The history rows also
  // carry the latest answer, so a reader sees what was decided without opening the card.
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.kind, c.title, c.status, c.created_by, c.created_at, c.closed_by, c.closed_at,
            c.author, c.model, c.requested_from, c.conversation_id, c.conversation_title, c.items_json, c.blocking,
            substr(c.body_md, 1, 600) AS body_head,
            (SELECT a.choices_json FROM answers a WHERE a.card_id = c.id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) AS last_choices,
            (SELECT a.choice FROM answers a WHERE a.card_id = c.id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) AS last_choice,
            (SELECT a.answered_by FROM answers a WHERE a.card_id = c.id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) AS last_by,
            (SELECT max(a.created_at) FROM answers a WHERE a.card_id = c.id) AS last_at
       FROM cards c
      WHERE (?6 IS NOT NULL OR (?8 IS NOT NULL AND ?9 = 'all') OR (CASE ?5 WHEN 'history' THEN c.status <> 'open'
                                  WHEN 'other' THEN c.status = 'open' AND NOT ${INBOX_SQL}
                                  ELSE ${INBOX_SQL} OR ${JUST_SENT_SQL} END)) AND (?1 IS NULL OR kind = ?1)
        AND (?2 IS NULL OR created_at < ?2 OR (?3 IS NOT NULL AND created_at = ?2 AND id > ?3))
        AND (?6 IS NULL OR c.conversation_id = ?6)
        AND (?8 IS NULL OR c.title LIKE ?8 ESCAPE '\\' OR c.body_md LIKE ?8 ESCAPE '\\')
      ORDER BY (?8 IS NOT NULL AND c.title LIKE ?8 ESCAPE '\\') DESC, created_at DESC, id LIMIT ?4`,
  )
    .bind(kind, before, beforeId, limit + 1, view, conversation, JSON.stringify(decisionKinds(role)), q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null, scope, graceSince())
    .all();
  return { cards: results.slice(0, limit), more: results.length > limit };
}

// `requested_from` as a URL when it is an https one without credentials, else null: only those become links.
function httpsOf(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

// Who asked and from where on a list row: "author · model · where". The row is itself a link, so an https
// address shows as its host.
function provenanceHtml(card, { withAuthor = true } = {}) {
  const parts = [withAuthor ? card.author : null, card.model].filter(Boolean).map(esc);
  if (card.requested_from) {
    const url = httpsOf(card.requested_from);
    parts.push(esc(url ? url.host : card.requested_from));
  }
  return parts.join(' · ');
}

const provenanceLine = (card, tag, options) => {
  const inner = provenanceHtml(card, options);
  return inner ? `<${tag} class="meta provenance">${inner}</${tag}>` : '';
};

// The rows of an answered card, each with what was chosen. `choices` is {item_id: option}.
const chosenOf = (choices, item) => (Object.hasOwn(choices, item.id) ? choices[item.id] : null);

function picksHtml(items, choices, notes = {}) {
  if (items.length === 0) return '';
  const rows = items
    .map((item) => {
      const chosen = chosenOf(choices, item);
      const note = Object.hasOwn(notes, item.id) ? `<div class="md item-note">${renderMarkdown(notes[item.id])}</div>` : '';
      return `<li><span class="item-label">${esc(item.label)}</span>${chosen === null ? `<span class="meta">${esc(copy.itemEmpty)}</span>` : `<span class="choice">${esc(chosen)}</span>`}${note}</li>`;
    })
    .join('');
  return `<ul class="items picks">${rows}</ul>`;
}

// The same inside a list row, which is a link: spans only.
function rowPicksHtml(items, choices) {
  if (items.length === 0) return '';
  const rows = items.map((item) => `<span><span>${esc(item.label)}</span><b>${esc(chosenOf(choices, item) ?? copy.itemEmpty)}</b></span>`).join('');
  return `<span class="picks">${rows}</span>`;
}

// Every row is a section: its label, its own text (body_md) and images, then its choice, a note and "Save and
// continue". A saved row (a choice or a note in the person's progress) shows what was saved and an Edit button
// at its top right instead. Only the controls swap, so the images and any marks drawn on them stay put.
// `required` only adds the hint: the browser never blocks the send, and the desk names any row left empty (a
// note lets it through). `progress` is what the person saved before (see loadProgress).
// The person's last answer on this card, in the shape of saved progress, or null.
function latestOwn(answers, personId) {
  const a = answers.filter((x) => x.answered_by === personId).at(-1);
  if (!a) return null;
  return {
    choice: a.choice,
    choices: JSON.parse(a.choices_json),
    item_notes: JSON.parse(a.item_notes_json ?? '{}'),
    image_notes: JSON.parse(a.image_notes_json ?? '{}'),
    proto_notes: parseProtoNotes(a.proto_notes_json),
    note: a.note,
    updated_at: a.created_at,
    sent: true,
  };
}

// The line under the form: when the answer was last sent, which rows are still open, and the next card.
function sendLine(state, items, next = null) {
  if (!state?.sent) return '';
  const open = items.filter((i) => !Object.hasOwn(state.choices, i.id) && !Object.hasOwn(state.item_notes, i.id)).map((i) => i.label);
  const parts = [`<b>${esc(fill(copy.sentAt, { time: when(state.updated_at) }))}</b>`];
  if (open.length) parts.push(esc(fill(copy.rowsOpen, { rows: open.join(' · ') })));
  if (next) parts.push(`<a href="/cards/${esc(encodeURIComponent(next))}">${esc(copy.nextCard)}</a>`);
  return parts.join(' · ');
}


// A section's controls: its options, a note, whether it was sent, and its own send button. Nothing is sent by a
// change: the section's button sends that section alone, "Send all" at the foot sends everything.
const sectionStatus = (item, sent) =>
  `<span class="section-status" id="status-${esc(item.id)}">${sent ? `<span class="tag s-answered">${esc(copy.sectionSent)}</span>` : ''}</span>`;

const sentRow = (state, item) => Boolean(state?.sent) && (Object.hasOwn(state.choices, item.id) || Object.hasOwn(state.item_notes, item.id));

function sectionControls(cardId, items, item, state, final = false) {
  const id = `item-${esc(item.id)}`;
  const chosen = state?.choices[item.id] ?? null;
  const note = state?.item_notes[item.id] ?? '';
  const details = item.option_details ?? {};
  const segments = item.options
    .map((o) => `<label class="segment${details[o] ? ' detailed' : ''}"><input type="radio" name="item.${esc(item.id)}" value="${esc(o)}"${o === chosen ? ' checked' : ''}>${optionText(o, details[o])}</label>`)
    .join('');
  const noteField = `<details class="item-note-field"${note ? ' open' : ''}><summary>${esc(note ? copy.itemNote : copy.addItemNote)}</summary><textarea class="textarea" name="item_note.${esc(item.id)}" aria-label="${esc(fill(copy.itemNoteFor, { label: item.label }))}">${esc(note)}</textarea></details>`;
  // Sent by its own button (static/attach.js); without the script "Send all" sends every section.
  const send = `<button type="button" class="btn send-section${final ? ' btn-primary' : ''}" data-send-section hidden>${esc(final ? copy.sendDecision : copy.sendSection)}</button>`;
  return `<div class="section-controls" id="controls-${esc(item.id)}">${sectionStatus(item, sentRow(state, item))}<div class="segments" role="radiogroup" aria-labelledby="${id}">${segments}</div>${noteField}${send}</div>`;
}

// A label that numbers itself ("1. Preparation") loses that number: the step circle beside it already shows it.
const stepLabel = (label, n) => label.replace(new RegExp(`^${n}[.)]\\s+`), '');

function itemsFieldHtml(items, required, { cardId = '', progress = null, figuresOf = () => '', irreversible = false } = {}) {
  if (items.length === 0) return '';
  const rows = items
    .map((item, n) => {
      const body = (item.body_md ? `<div class="md">${renderMarkdown(item.body_md)}</div>` : '') + rowPoints(item);
      // Every row is sent by its own button; the final decision (or every row of an irreversible card) is marked.
      const final = Boolean(item.final) || irreversible;
      return `<li id="section-${esc(item.id)}" data-section${final ? ' class="final"' : ''}><h3 class="item-label" id="item-${esc(item.id)}"><span class="step" aria-hidden="true"><b>${n + 1}</b><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg></span><span>${esc(stepLabel(item.label, n + 1))}</span></h3>${body}${figuresOf(item)}${sectionControls(cardId, items, item, progress, final)}</li>`;
    })
    .join('');
  const intro = required ? esc(copy.itemsRequired) : '';
  return `${intro ? `<p class="meta">${intro}</p>` : ''}<ul class="items sections">${rows}</ul>`;
}

// The items of a card nobody can answer from this view: what each row offers.
function itemsListHtml(items) {
  if (items.length === 0) return '';
  const rows = items.map((item) => `<li>${esc(item.label)}: ${item.options.map(esc).join(' · ')}${item.body_md ? `<div class="md">${renderMarkdown(item.body_md)}</div>` : ''}</li>`).join('');
  return `<h2>${esc(copy.itemsHeading)}</h2><ul>${rows}</ul>`;
}

// A card's text as one plain line for the row's summary: markdown marks, links and code blocks left out.
function summaryOf(md) {
  if (!md) return '';
  return md
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// The time on a row: the hour for today, else the day, in the desk's zone. The exact time is its title.
function shortTime(iso, now = new Date()) {
  const opts = { timeZone: zone };
  const day = (d) => new Intl.DateTimeFormat('en-CA', { ...opts, dateStyle: 'short' }).format(d);
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  if (day(at) === day(now)) return new Intl.DateTimeFormat(copy.lang, { ...opts, hour: '2-digit', minute: '2-digit' }).format(at);
  return new Intl.DateTimeFormat(copy.lang, { ...opts, day: 'numeric', month: 'short' }).format(at);
}

// A card's state as a tag. In the inbox a sent card also says how long ago, so the reader sees why it stayed.
const statusTagHtml = (status, at = null) =>
  `<span class="tag s-${esc(status)}">${esc(copy.statuses[status] ?? status)}${at ? ` · ${esc(ago(at, clock(), copy))}` : ''}</span>`;

// The square at the start of a row: the kind's colour and icon, its name for a screen reader.
const kindAvatar = (kind) =>
  `<span class="avatar k-${esc(kind)}">${icon(kind)}<span class="sr-only">${esc(copy.kinds[kind] ?? kind)}</span></span>`;

// One row of a list, laid out like a mail: the kind's square, who asked (the author, else the agent's token) and when, the full title, then two
// lines of the card's text. A history row shows what was decided instead of the text.
function cardRow(c, role, { flat = false, view = 'open', current = null } = {}) {
  const readOnly = canAnswer(role, c.kind) ? '' : copy.readOnlyTag;
  const open = `<a class="row card mail k-${esc(c.kind)}"${c.id === current ? ' aria-current="page"' : ''} href="/cards/${esc(encodeURIComponent(c.id))}">${kindAvatar(c.kind)}<span class="mail-body">`;
  const line1 = `<span class="line1"><span class="from">${esc(c.author || c.created_by)}</span><time class="time" datetime="${esc(c.created_at)}" title="${esc(when(c.created_at))}">${esc(shortTime(c.created_at))}</time></span>`;
  const rows = rowsDecided(c);
  const statusTag = isPartial(c) && view === 'open'
    ? `<span class="tag s-answered">${esc(fill(copy.partlySent, { n: rows.chosen, m: rows.total }))}</span>`
    : c.status !== 'open' ? statusTagHtml(c.status, view === 'open' ? c.last_at : null) : '';
  const wait = c.blocking && isPending(c) ? `<span class="tag wait">${esc(copy.blocking)}</span>` : '';
  const title = `<span class="title">${wait}${statusTag}${esc(c.title)}</span>`;
  if (view === 'history') {
    const items = JSON.parse(c.items_json);
    const chip = c.last_choice ? `<span class="choice">${esc(c.last_choice)}</span>` : '';
    const decided = c.last_by
      ? `${chip}<span class="meta">${esc(c.last_by)}</span>`
      : `<span class="meta">${esc(copy.noAnswers)}</span>`;
    const picks = c.last_by ? rowPicksHtml(items, JSON.parse(c.last_choices)) : '';
    const closed = c.status === 'closed' && c.closed_by ? `${copy.closedBy} ${c.closed_by} · ${when(c.closed_at)}` : '';
    return `${open}${line1}${title}<span class="decided">${decided}</span>${picks}${closed ? `<span class="meta">${esc(closed)}</span>` : ''}${provenanceLine(c, 'span', { withAuthor: false })}</span></a>`;
  }
  const summary = summaryOf(c.body_head);
  const tag = [flat && view !== 'history' ? copy.kinds[c.kind] ?? c.kind : '', readOnly && (flat || view === 'other') ? readOnly : ''].filter(Boolean).join(' · ');
  return `${open}${line1}${title}${summary ? `<span class="summary">${esc(summary)}</span>` : ''}${tag ? `<span class="meta">${esc(tag)}</span>` : ''}${provenanceLine(c, 'span', { withAuthor: false })}</span></a>`;
}

// The "Load more" link: a plain link that works without JavaScript, upgraded by htmx to append rows.
function moreHtml(last, params, { oob = false } = {}) {
  const attrs = oob ? ' hx-swap-oob="true"' : '';
  if (!last) return `<p id="more"${attrs}></p>`;
  const href = listUrl(params.kind, {
    view: params.view, ...(params.conversation ? { conversation: params.conversation } : {}),
    before: last.created_at, before_id: last.id, ...(params.limit === PAGE_SIZE ? {} : { limit: params.limit }),
  });
  return `<p id="more"${attrs}><a class="btn" href="${esc(href)}" hx-get="${esc(href)}" hx-target="#rows" hx-swap="beforeend">${esc(copy.loadMore)}</a></p>`;
}

// The kind filters are plain links that load the page, so the address and the selected filter always agree.
// Pills as in Mail, one row that never scrolls sideways: in a wide list every pill shows its icon and name and
// they share the width; in a narrow one only the chosen pill shows its name, the others their icon, named for a
// screen reader and on hover. No numbers: in the inbox a dot marks a kind that still asks something (its count
// is in the dot's accessible name), and a kind with nothing left is not offered unless it is the one chosen.
function filtersHtml(kind, view = 'open', pending = null) {
  const total = pending ? [...pending.values()].reduce((a, b) => a + b, 0) : null;
  const link = (value, label) => {
    const href = esc(listUrl(value, { view }));
    const on = kind === value;
    const n = pending ? (value ? pending.get(value) ?? 0 : total) : null;
    const name = `<span class="label">${esc(label)}</span>`;
    const count = n ? `<span class="dot" role="img" aria-label="${esc(fill(copy.pendingN, { n }))}"></span>` : '';
    const title = label;
    return `<a class="${value ? `k-${esc(value)}` : 'all'}${on ? '' : ' only-icon'}" href="${href}"${on ? ' aria-current="true"' : ''} title="${esc(title)}">${icon(value ?? 'all')}${name}${count}</a>`;
  };
  // The inbox never holds a kind that asks nothing, so it offers no filter for one.
  const kinds = (view === 'open' ? KINDS.filter((k) => !ASKS_NOTHING.includes(k)) : KINDS).filter((k) => !pending || k === kind || pending.get(k));
  return `<nav class="filters" aria-label="${esc(copy.filterLabel)}">${link(null, copy.allKinds)}${kinds.map((k) => link(k, copy.kinds[k])).join('')}</nav>`;
}

// Above the inbox: what the chosen filter shows, "all" included, so the list starts at the same height whatever
// the filter. Closed once, it stays closed for every filter (static/theme.js).
const kindHintHtml = (kind) =>
  copy.kindHints[kind ?? 'all']
    ? `<div class="kind-hint k-${esc(kind ?? 'all')}" data-hint="${esc(kind ?? 'all')}">${kind ? kindAvatar(kind) : `<span class="avatar k-all">${icon('all')}</span>`}<p><strong>${esc(kind ? copy.kinds[kind] : copy.allKinds)}</strong> ${esc(copy.kindHints[kind ?? 'all'])}</p><button type="button" class="btn btn-ghost btn-circle btn-sm" data-hint-close aria-label="${esc(copy.hintClose)}" hidden>${icon('close')}</button></div>`
    : '';

// Above a list filtered to one conversation: its title (from a card, else the id) and a link back to all cards.
const conversationHeading = (card, id) =>
  `<p class="conversation-filter">${esc(copy.conversation)}: <strong>${esc(card?.conversation_title || id)}</strong> · <a href="/">${esc(copy.conversationClear)}</a></p>`;

// The inbox in the order it is shown: a conversation's cards together, newest conversation first, then the
// rest by kind.
// The order inside a group of the inbox: a card sent in part first (you started it), then the untouched ones,
// then cards sent whole, which wait at the foot while you can still correct them; newest first within each, as
// the pages that follow are.
const priority = (c) => (isPartial(c) ? 0 : c.status === 'open' ? 1 : 2);
const byPriority = (list) => [...list].sort((a, b) => priority(a) - priority(b) || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));

function inboxGroups(cards) {
  const waits = (c) => c.blocking && isPending(c);
  const waiting = byPriority(cards.filter(waits));
  const byConversation = new Map();
  for (const c of cards) {
    if (waits(c)) continue;
    if (!c.conversation_id) continue;
    if (!byConversation.has(c.conversation_id)) byConversation.set(c.conversation_id, []);
    byConversation.get(c.conversation_id).push(c);
  }
  const rest = cards.filter((c) => !c.conversation_id && !waits(c));
  return {
    waiting,
    conversations: [...byConversation].map(([id, group]) => [id, byPriority(group)]),
    kinds: KINDS.map((kind) => [kind, byPriority(rest.filter((c) => c.kind === kind))]).filter(([, group]) => group.length),
  };
}

// What sits inside #cards: the grouped first page, an empty #rows for the pages that follow, the link for them.
function cardsHtml(cards, more, role, params) {
  const { current } = params;
  const tail = `<div id="rows"></div>${moreHtml(more ? cards.at(-1) : null, params)}`;
  const rows = (list, view) => list.map((c) => cardRow(c, role, { view, current })).join('');
  if (params.q) {
    // A search: the best matches first (a title match before a text match), then the newest.
    const scope = (value, label) => `<a class="btn btn-sm${params.scope === value ? ' btn-active' : ''}" href="${esc(listUrl(null, { q: params.q, ...(value === 'all' ? { scope: 'all' } : {}) }))}"${params.scope === value ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
    const head = `<h2>${esc(copy.searchResults.replace('{q}', params.q))}</h2><nav class="scope join" aria-label="${esc(copy.scopeLabel)}">${scope('open', copy.scopeOpen)}${scope('all', copy.scopeAll)}</nav>`;
    const found = cards.map((c) => cardRow(c, role, { flat: true, view: c.status === 'open' ? 'open' : 'history', current })).join('');
    return `${head}${cards.length === 0 ? `<p>${esc(copy.noResults)}</p>` : found}<div id="rows"></div><p id="more"></p>`;
  }
  if (params.conversation) {
    // One conversation: every card of it, open or not, newest first, each with its status.
    const empty = cards.length === 0 ? `<p>${esc(copy.noCardsAtAll)}</p>` : '';
    return `${conversationHeading(cards[0], params.conversation)}${empty}${rows(cards, 'history')}${tail}`;
  }
  if (params.view === 'history') {
    const empty = cards.length === 0 ? `<p>${esc(copy.noHistory)}</p>` : '';
    return `<h2>${esc(copy.historyHeading)}</h2>${empty}${rows(cards, 'history')}${tail}`;
  }
  if (params.view === 'other') {
    const empty = cards.length === 0 ? `<p>${esc(copy.noOther)}</p>` : '';
    const list = cards.map((c) => cardRow(c, role, { flat: true, view: 'other', current })).join('');
    return `<h2>${esc(copy.otherHeading)}</h2>${empty}${list}${tail}`;
  }
  if (cards.length === 0) return `<p class="empty nothing">${esc(copy.nothingToAnswer)}</p>${tail}`;
  // Everything left was just sent: nothing to decide, and the sent cards stay below for a correction.
  if (cards.every((c) => c.status !== 'open')) return `<p class="empty nothing">${esc(copy.nothingToAnswer)}</p><h2>${esc(copy.justSent)}</h2>${rows(cards)}${tail}`;
  const groups = inboxGroups(cards);
  let inner = groups.waiting.length
    ? `<h2 class="waiting">${esc(copy.waitingHeading)}</h2>${rows(groups.waiting)}${groups.waiting.length < cards.length ? `<h2>${esc(copy.whenYouCan)}</h2>` : ''}`
    : `<h2>${esc(copy.toAnswer)}</h2>`;
  for (const [conversationId, group] of groups.conversations) {
    const title = group.find((c) => c.conversation_title)?.conversation_title || conversationId;
    const href = listUrl(null, { conversation: conversationId });
    inner += `<h3 class="conversation">${esc(title)} <a class="meta" href="${esc(href)}">${esc(copy.conversationAll)}</a></h3>${rows(group)}`;
  }
  for (const [kind, group] of groups.kinds) inner += `<h3>${esc(copy.kinds[kind])}</h3>${rows(group)}`;
  return `${inner}${tail}`;
}

// The inbox's card ids in the order it shows them.
// With `pendingOnly`, the cards still to answer: what "next" moves to. Without it, every row the inbox shows,
// sent ones included, for the arrows.
async function inboxOrder(env, role, { pendingOnly = false } = {}) {
  const { cards } = await listCards(env, { view: 'open', limit: MAX_PAGE_SIZE }, role);
  const groups = inboxGroups(cards);
  const order = [...groups.waiting, ...[...groups.conversations, ...groups.kinds].flatMap(([, group]) => group)];
  return order.filter((c) => !pendingOnly || isPending(c)).map((c) => c.id);
}

// The id of the card that follows `card` in the inbox, from the top when it was the last; null when no other.
async function nextInInbox(env, role, card) {
  const order = await inboxOrder(env, role);
  const pending = new Set(await inboxOrder(env, role, { pendingOnly: true }));
  const at = order.indexOf(card.id);
  return [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find((id) => id !== card.id && pending.has(id)) ?? null;
}

// The cards above and below `card` in the inbox, for the arrows on an open card. They stop at either end; a
// card outside the inbox gets only a way down, to its first card.
async function inboxNeighbours(env, role, card) {
  const order = await inboxOrder(env, role);
  const at = order.indexOf(card.id);
  if (at === -1) return { prev: null, next: order[0] ?? null };
  return { prev: order[at - 1] ?? null, next: order[at + 1] ?? null };
}

// GET /next: the phone bar's action, the first card the inbox shows, or the inbox when nothing waits.
async function nextPending(env, session) {
  const [first] = await inboxOrder(env, session.role, { pendingOnly: true });
  return redirect(first ? `/cards/${encodeURIComponent(first)}` : '/', { status: 303 });
}

// The list pane: tabs, kind filters and #cards. It alone keeps itself current; on a later page, reached by a
// plain "Load more" link, not even that.
async function listPane(env, role, params) {
  const { cards, more } = await listCards(env, params.q ? { ...params, limit: 50, before: null, beforeId: null } : params, role);
  const html = cardsHtml(cards, more, role, params);
  const pending = await pendingCount(env, role);
  const version = await versionOf(`${pending}${html}`);
  const body = `<i hidden data-version="${version}"></i>${html}`;
  const href = listUrl(params.kind, {
    view: params.view,
    ...(params.conversation ? { conversation: params.conversation } : {}),
    ...(params.current ? { current: params.current } : {}),
  });
  const live = params.before || params.q ? '' : ` hx-get="${esc(href)}" hx-trigger="${LIVE_TRIGGER}" data-live="${params.limit}"`;
  const pull = params.current ? '' : ` data-l-pull="${esc(copy.pullToRefresh)}" data-l-release="${esc(copy.releaseToRefresh)}" data-l-refreshing="${esc(copy.refreshing)}"`;
  // The other open cards are not a place of their own: they hang off the inbox.
  const back = params.view === 'other' ? `<p class="otherlink"><a href="/"><span aria-hidden="true">←</span> ${esc(copy.viewOpen)}</a></p>` : '';
  const other = params.view === 'open' && !params.conversation ? `<p class="otherlink"><a href="/?view=other">${esc(copy.otherLink)}</a></p>` : '';
  return {
    version,
    body,
    // What a live update swaps in: the list, and the badges beside it.
    update: `${body}${countHtml('count-top', pending, true)}${countHtml('count-bar', pending, true)}`,
    html: `${searchForm(params.q ?? '', params.scope)}${back}${params.q ? '' : filtersHtml(params.kind, params.view, params.view === 'open' ? await pendingByKind(env, role) : null)}${params.view === 'open' && !params.q ? kindHintHtml(params.kind) : ''}<div id="cards"${live}${pull}>${body}</div>${params.q ? '' : other}`,
  };
}

const savedNotice = () => `<p class="notice alert alert-success alert-soft" role="status">${esc(copy.saved)}</p>`;

async function listPage(request, url, env, session) {
  const params = listParams(url);
  if (isFragment(request) && params.before) {
    // "Load more": plain rows for #rows, and a fresh link (or none) swapped in for the old one.
    const { cards, more } = await listCards(env, params, session.role);
    const view = params.conversation ? 'history' : params.view;
    const rows = cards.map((c) => cardRow(c, session.role, { flat: true, view })).join('');
    return fragmentResponse(200, `${rows}${moreHtml(more ? cards.at(-1) : null, params, { oob: true })}`);
  }
  const pane = await listPane(env, session.role, params);
  if (isFragment(request)) {
    return request.headers.get('x-desk-version') === pane.version ? unchanged() : fragmentResponse(200, pane.update);
  }
  const done = url.searchParams.get('done') === '1' ? savedNotice() : '';
  const pick = `<div class="pick"><p class="choose">${esc(copy.pickCard)}</p><p class="none">${esc(copy.nothingToAnswer)}</p></div>`;
  const title = params.q ? copy.search : { open: copy.viewOpen, other: copy.viewOther, history: copy.viewHistory }[params.view];
  return htmlResponse(200, title, pick, {
    nav: await nav(env, session), place: params.view === 'history' ? 'history' : 'inbox', refresh: true, live: true, q: params.q ?? '',
    pane: `<h1 class="page">${esc(title)}</h1><div id="feedback" aria-live="polite">${done}</div>${pane.html}`,
  });
}

function linksHtml(links) {
  const safe = links.filter((l) => {
    try {
      return new URL(l).protocol === 'https:';
    } catch {
      return false;
    }
  });
  if (!safe.length) return '';
  const items = safe.map((l) => `<li><a href="${esc(l)}" rel="noopener noreferrer">${esc(l)}</a></li>`).join('');
  return `<h2>${esc(copy.links)}</h2><ul class="links">${items}</ul>`;
}

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(values, key) ? String(values[key]) : whole));

// One sentence: who asks and from where, with the conversation named once and linked (to requested_from
// when that is https, else to the conversation's page).
function askedHtml(card) {
  const url = card.requested_from ? httpsOf(card.requested_from) : null;
  const { who, title, place } = originOf({ author: card.author, token: card.created_by, title: card.conversation_title, place: url ? '' : card.requested_from });
  let conversation = esc(title);
  if (url) conversation = `<a href="${esc(url.href)}" rel="noopener noreferrer">${esc(title || url.host)}</a>`;
  else if (card.conversation_id) conversation = `<a href="${esc(listUrl(null, { conversation: card.conversation_id }))}">${esc(title || copy.thisConversation)}</a>`;
  const template = conversation ? (place ? copy.asksFromPlaceIn : copy.asksFrom) : (place ? copy.asksFrom : copy.asks);
  return fill(esc(template), { who: `<strong>${esc(who)}</strong>`, place: esc(place), conversation, from: conversation || esc(place) });
}

// What the person needs at a glance, then the rest under "Details". `oob` is for the htmx swap after an answer.
function headerHtml(card, env, now, { oob = false } = {}) {
  const local = exactTime(card.created_at, env.DESK_TIMEZONE, copy.lang);
  const chips = [
    `<span class="tag k-${esc(card.kind)}">${esc(copy.needs[card.kind] ?? card.kind)}</span>`,
    card.irreversible ? `<span class="tag warn">${esc(copy.irreversible)}</span>` : '',
    card.blocking && card.status === 'open' ? `<span class="tag wait">${esc(copy.blocking)}</span>` : '',
    // An answered card's state is the line under the header (your turn or sent), so only a closed card gets a chip.
    card.status === 'open' || card.status === 'answered' ? '' : statusTagHtml(card.status),
  ].join('');
  const details = [
    [copy.detailModel, card.model],
    [copy.detailAuthor, card.author],
    [copy.detailToken, card.created_by],
    [copy.detailPlace, card.requested_from],
    [copy.detailOrigin, card.origin],
    [copy.detailLocal, local],
    [copy.detailUtc, `${String(card.created_at).slice(0, 19).replace('T', ' ')} UTC`],
    [copy.detailVersion, card.version],
  ]
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`);
  if (card.conversation_id) {
    const href = listUrl(null, { conversation: card.conversation_id });
    details.push(`<dt>${esc(copy.conversation)}</dt><dd><a href="${esc(href)}">${esc(copy.conversationAll)}</a></dd>`);
  }
  return `<div id="card-meta"${oob ? ' hx-swap-oob="true"' : ''} class="origin"><p class="asked">${askedHtml(card)}</p>
<p class="facts">${chips}<time datetime="${esc(card.created_at)}" title="${esc(local)}">${esc(ago(card.created_at, now, copy))}</time></p>
<details><summary>${esc(copy.details)}</summary><dl>${details.join('')}</dl></details></div>`;
}

// Labels the annotate script needs; it reads them from data attributes so no string lives in the script.
const annotateLabels = () =>
  Object.entries({
    point: copy.toolPoint, box: copy.toolBox, label: copy.markLabel, note: copy.markNote,
    placeholder: copy.markNotePlaceholder, remove: copy.markRemove, hint: copy.annotateHint, move: copy.markMoveHint,
  })
    .map(([k, v]) => ` data-l-${k}="${esc(v)}"`)
    .join('');

const imageLinks = (src) =>
  `<a href="${src}" target="_blank" rel="noopener">${esc(copy.openFull)}</a> <a href="${src}?download=1" download>${esc(copy.download)}</a>`;

// The images a person attached to one answer.
function attachedHtml(cardId, answerId, images = []) {
  if (images.length === 0) return '';
  const items = images
    .map((img) => {
      const src = `/cards/${esc(encodeURIComponent(cardId))}/answers/${esc(encodeURIComponent(answerId))}/images/${img.n}`;
      const alt = esc(fill(copy.imageAlt, { n: img.n, total: images.length }));
      return `<li><a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${alt}" loading="lazy"></a><a href="${src}?download=1" download>${esc(copy.download)}</a></li>`;
    })
    .join('');
  return `<ul class="attached">${items}</ul>`;
}

// The file field. static/attach.js adds pasted images to it and lists what is chosen.
function attachHtml() {
  const labels = Object.entries({
    remove: copy.attachRemove, many: fill(copy.attachTooMany, { max: MAX_ANSWER_IMAGES }), big: copy.attachTooBig, type: copy.attachBadType,
  })
    .map(([k, v]) => ` data-l-${k}="${esc(v)}"`)
    .join('');
  return `<div class="field" data-attach data-max="${MAX_ANSWER_IMAGES}" data-max-bytes="${MAX_IMAGE_BYTES}"${labels}><label for="images">${esc(fill(copy.attachLabel, { max: MAX_ANSWER_IMAGES }))}</label><input type="file" id="images" name="images" accept="${ANSWER_TYPES.join(',')}" multiple><ul class="picked"></ul><p class="meta" role="status" data-attach-status></p></div>`;
}

// Every image of the card. Earlier answers' marks are drawn faded in an SVG laid over the image, which needs no
// script. When `interactive`, the annotate script adds the tools on top.
function figureHtml(card, img, n, total, history, interactive, notes = null) {
  const earlier = history.filter((m) => m.image_id === img.id);
  const overlay = earlier.length
    ? `<svg class="overlay" viewBox="0 0 ${img.width} ${img.height}" aria-hidden="true" focusable="false">${markShapes(earlier, img.width, img.height, { opacity: 0.45, color: '#7a7a7a' })}</svg>`
    : '';
  const attrs = interactive
    ? ` data-annotate="marks-field" data-image-id="${esc(img.id)}" data-image-no="${n}"${annotateLabels()}`
    : '';
  const src = `/cards/${esc(encodeURIComponent(card.id))}/images/${esc(encodeURIComponent(img.id))}`;
  const alt = esc(fill(copy.imageAlt, { n, total }));
  return `<figure class="shot"${attrs}><div class="stage"><a href="${src}" target="_blank" rel="noopener"><img src="${src}" width="${img.width}" height="${img.height}" alt="${alt}"></a>${overlay}<div class="layer"></div></div><p class="imglinks">${imageLinks(src)}</p>${notes ? imageNoteField(img, n, notes) : ''}</figure>`;
}

// A note on this one image, right under it. It belongs to the answer form by its id, so it also works for the
// card's images drawn above the form; it is saved with each section and sent with the answer.
function imageNoteField(img, n, notes) {
  const note = notes[img.id] ?? '';
  return `<details class="image-note-field"${note ? ' open' : ''}><summary>${esc(note ? copy.imageNote : copy.addImageNote)}</summary><textarea class="textarea" form="answer-form" name="image_note.${esc(img.id)}" aria-label="${esc(fill(copy.imageNoteFor, { n }))}">${esc(note)}</textarea></details>`;
}

// What an earlier answer noted beside each image, by the image's number.
function imageNotesHtml(images, notes) {
  const rows = images
    .map((img, i) => [img, i + 1])
    .filter(([img]) => Object.hasOwn(notes, img.id))
    .map(([img, n]) => `<li><span class="item-label">${esc(fill(copy.imageNoteFor, { n }))}</span><div class="md item-note">${renderMarkdown(notes[img.id])}</div></li>`)
    .join('');
  return rows ? `<ul class="items picks image-notes">${rows}</ul>` : '';
}

// Images of the card that belong to no row (or to a row the card no longer has), numbered with all the
// card's images. A row's own images are drawn inside its section (see itemsFieldHtml).
function imagesHtml(card, images, history, { interactive, rowIds = new Set(), notes = null }) {
  const loose = images.map((img, i) => [img, i + 1]).filter(([img]) => !img.item_id || !rowIds.has(img.item_id));
  if (loose.length === 0) return '';
  return `<h2>${esc(copy.imagesHeading)}</h2>${loose.map(([img, n]) => figureHtml(card, img, n, images.length, history, interactive, notes)).join('')}`;
}

// What itemsFieldHtml draws under a row's text: that row's images.
function rowFigures(card, images, history, interactive, notes = null) {
  return (item) => images
    .map((img, i) => [img, i + 1])
    .filter(([img]) => img.item_id === item.id)
    .map(([img, n]) => figureHtml(card, img, n, images.length, history, interactive, notes))
    .join('');
}

// `withdraw` carries the form pieces when the reader placed these marks and may take them back.
function earlierMarksHtml(marks, images, withdraw = null) {
  if (!marks || marks.length === 0) return '';
  const items = marks
    .map((m) => {
      const at = images.findIndex((img) => img.id === m.image_id);
      const label = fill(copy.earlierMark, { image: at < 0 ? '?' : at + 1, n: m.n, kind: copy.markKinds[m.kind] ?? m.kind });
      const button = withdraw
        ? `<form class="withdraw" method="post" action="${withdraw.action}" hx-post="${withdraw.action}" hx-target="#answers" hx-swap="outerHTML" hx-disabled-elt="find button"><input type="hidden" name="csrf" value="${esc(withdraw.token)}"><input type="hidden" name="answer_id" value="${esc(m.answer_id)}"><input type="hidden" name="image_id" value="${esc(m.image_id)}"><input type="hidden" name="n" value="${esc(m.n)}"><button type="submit" class="remove" aria-label="${esc(fill(copy.withdrawMark, { label }))}">✕ ${esc(copy.withdraw)}</button></form>`
        : '';
      return `<li><span>${esc(label)}${m.note ? `: ${esc(m.note)}` : ''}</span>${button}</li>`;
    })
    .join('');
  return `<ol class="marklist" aria-label="${esc(copy.earlierMarks)}">${items}</ol>`;
}

// A line of the timeline for a version of the card: a link to it, or plain for the version on screen.
function versionEvent(card, version, label, at) {
  const tag = card.version > 1 ? `v${esc(version)} · ` : '';
  const body = version === card.version ? `${tag}${esc(label)}` : `<a href="${versionHref(card, version)}">${tag}${esc(label)}</a>`;
  return `<div class="version-event"><span class="meta">${esc(copy.timelineVersion)} · ${esc(when(at))}</span> ${body}</div>`;
}

// The notes an answer pinned on the prototype, numbered as the pins are.
function protoNotesHtml(notes) {
  if (!notes.length) return '';
  const pages = new Set(notes.map((n) => n.page));
  const items = notes
    .map((n) => `<li>${pages.size > 1 ? `<span class="meta">${esc(n.page)}</span> ` : ''}${n.target ? `<q>${esc(n.target)}</q> ` : ''}${esc(n.note)}</li>`)
    .join('');
  return `<div class="proto-notes-done"><span class="meta">${esc(copy.protoNotesHeading)}</span><ol>${items}</ol></div>`;
}

// The hidden field's value: the person's last pinned notes, which the next answer carries again.
const protoNotesValue = (own) => (own?.proto_notes?.length ? JSON.stringify(own.proto_notes) : '');

// The card's state, one line on top: what is asked of the reader now.
// - Te toca: the newest answer leaves rows (or the choice) unanswered. Only these cards wait in the inbox.
// - Enviada: everything is answered; the agent has it. Says whether the agent has read it.
// - Reemplazada: a newer proposal took its place; links to it. Cerrada: nothing to do.
// A card that replaced an earlier round says so, so the reader knows this is the newest proposal.
async function stateBlock(env, card, session, { oob = false } = {}) {
  const { results: answers } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid').bind(card.id).all();
  const html = await stateLine(env, card, answers, JSON.parse(card.items_json), JSON.parse(card.options_json), await readsByCard(env.DB, card.id), session);
  return `<div id="state"${oob ? ' hx-swap-oob="true"' : ''}>${html}</div>`;
}

async function stateLine(env, card, answers, items, options, reads, session) {
  const link = async (id) => {
    const row = id ? await env.DB.prepare('SELECT id, title FROM cards WHERE id = ?').bind(id).first() : null;
    return row ? `<a href="/cards/${esc(encodeURIComponent(row.id))}">${esc(row.title)}</a>` : '';
  };
  const line = (cls, text, extra = '') => `<p class="state-line ${cls}" role="status"><strong>${esc(text)}</strong>${extra ? ` ${extra}` : ''}</p>`;
  let html = '';
  if (card.replaces) {
    const earlier = await link(card.replaces);
    if (earlier) html += `<p class="meta replaces">${esc(copy.stateReplaces)} ${earlier}</p>`;
  }
  if (card.status === 'closed') {
    const newer = await link(card.replaced_by);
    const by = card.closed_by ? esc(`${copy.closedBy} ${card.closed_by} · ${when(card.closed_at)}.`) : '';
    return html + (newer ? line('s-closed', copy.stateReplacedBy, newer) : line('s-closed', copy.stateClosed, by));
  }
  if (ASKS_NOTHING.includes(card.kind)) return html + line('s-read', copy.stateReadOnly);
  if (!canAnswer(session.role, card.kind)) return html;
  const last = answers.at(-1);
  const choices = last ? JSON.parse(last.choices_json) : {};
  const notes = last ? JSON.parse(last.item_notes_json ?? '{}') : {};
  const open = items.filter((i) => !Object.hasOwn(choices, i.id) && !Object.hasOwn(notes, i.id)).length;
  const total = items.length || (options.length ? 1 : 0);
  const pending = items.length ? open : last ? 0 : total;
  if (!last || pending > 0) {
    const text = total > 1 ? fill(copy.stateYourTurnOf, { n: pending, m: total }) : copy.stateYourTurn;
    return html + line('s-open', text);
  }
  const read = reads.has(last.id) ? copy.stateAgentRead : copy.stateAgentNotRead;
  return html + line('s-answered', copy.stateSent, esc(read));
}

// The part of the card page an answer changes: earlier answers and the form. It is its own element so
// htmx can swap it after a save; without htmx the form posts, redirects, and the whole page reloads.
async function answersSection(card, env, session, { saved = false, note: typed = '', next = null, proto = null } = {}) {
  let note = typed;
  const { results: answers } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid')
    .bind(card.id)
    .all();
  const options = JSON.parse(card.options_json);
  const items = JSON.parse(card.items_json);
  const images = await listImages(env.DB, card.id);
  const marksOf = await marksByAnswer(env.DB, card.id);
  const attached = await answerImagesByAnswer(env.DB, card.id);
  const history = answers.flatMap((a) => marksOf.get(a.id) ?? []);
  const interactive = card.status !== 'closed' && canAnswer(session.role, card.kind);
  // What the form shows: the person's last answer, or saved progress newer than it (from before sections sent themselves).
  const kept = interactive ? await loadProgress(env.DB, card, session.id) : null;
  const own = latestOwn(answers, session.id);
  const progress = interactive ? (kept && (!own || kept.updated_at > own.updated_at) ? kept : own) : null;
  const imageNotes = interactive ? progress?.image_notes ?? {} : null;

  const withdrawAction = `/cards/${esc(encodeURIComponent(card.id))}/marks/withdraw`;
  const withdrawToken = card.status !== 'closed' && answers.some((a) => a.answered_by === session.id) ? await csrfToken(env, session, card.id) : null;

  const reads = await readsByCard(env.DB, card.id);
  // One timeline, oldest first: when the card was made, each edit that made a new version, and every answer.
  // Each answer is the person's whole answer at that moment, so the timeline shows every iteration.
  const events = [{ at: card.created_at, html: versionEvent(card, 1, copy.timelineCreated, card.created_at) }];
  for (const v of await listVersions(env.DB, card.id)) events.push({ at: v.edited_at, html: versionEvent(card, v.version + 1, v.note, v.edited_at) });
  const count = new Map();
  for (const a of answers) {
    const n = (count.get(a.answered_by) ?? 0) + 1;
    count.set(a.answered_by, n);
    const drafted = a.drafted_by ? ` · ${esc(fill(copy.draftedIn, { client: a.drafted_by }))}` : '';
    const read = reads.has(a.id) ? '' : ` <span class="tag unread">${esc(copy.agentNotRead)}</span>`;
    const corrected = n > 1 ? ` · ${esc(fill(copy.correctedTimes, { n: n - 1 }))}` : '';
    const version = card.version > 1 ? ` · v${esc(a.card_version)}` : '';
    const withdraw = withdrawToken && a.answered_by === session.id ? { action: withdrawAction, token: withdrawToken } : null;
    const extra = `${attachedHtml(card.id, a.id, attached.get(a.id))}${earlierMarksHtml(marksOf.get(a.id), images, withdraw)}`;
    events.push({
      at: a.created_at,
      html: `<div class="answer"><span class="meta">${esc(a.answered_by)} (${esc(a.answered_by_role)}) · ${esc(when(a.created_at))}${version}${corrected}${drafted}${read}</span>
${a.choice === null && items.length && !options.length ? '' : `<span class="choice">${esc(a.choice ?? copy.noChoice)}</span>`}${picksHtml(items, JSON.parse(a.choices_json), JSON.parse(a.item_notes_json ?? '{}'))}${imageNotesHtml(images, JSON.parse(a.image_notes_json ?? '{}'))}${protoNotesHtml(parseProtoNotes(a.proto_notes_json))}${a.note ? `<div class="md">${renderMarkdown(a.note)}</div>` : ''}${extra}</div>`,
    });
  }
  // Same moment: the stable sort keeps the card before its answers.
  events.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  // What the card asks of the reader now, from the stored answers: never from an agent remembering to close it.
  let inner = '';
  // Earlier answers and versions stay out of the way of the questions: one folded history at the end.
  const history_ = answers.length || events.length > 1
    ? `<details class="history"><summary>${esc(fill(answers.length === 1 ? copy.historySummaryOne : copy.historySummary, { n: answers.length, v: card.version }))}</summary><ol class="timeline-list">${events.map((e) => `<li>${e.html}</li>`).join('')}</ol></details>`
    : '';
  const rowIds = new Set(items.map((i) => i.id));
  inner += imagesHtml(card, images, history, { interactive, rowIds: interactive ? rowIds : new Set(), notes: imageNotes });
  // Without a form, the rows of an unanswered card are still readable.
  if (!interactive && answers.length === 0) inner += itemsListHtml(items);

  if (card.status === 'closed') {
    // The state line on top says it is closed, by whom, or which card replaced it.
  } else if (!canAnswer(session.role, card.kind)) {
    inner += `<p>${esc(copy.cannotAnswer)}</p>`;
  } else {
    const token = await csrfToken(env, session, card.id);
    const action = `/cards/${esc(encodeURIComponent(card.id))}/answer`;
    const optionDetails = card.option_details_json ? JSON.parse(card.option_details_json) : {};
    const radios = options
      .map((o) => `<label class="opt${optionDetails[o] ? ' detailed' : ''}"><input type="radio" class="radio radio-primary" name="choice" value="${esc(o)}"${progress?.choice === o ? ' checked' : ''}> ${optionText(o, optionDetails[o])}</label>`)
      .join('');
    if (!note && progress?.note) note = progress.note;
    inner += `<h2>${esc(copy.answerHeading)}</h2>
<p class="meta">${esc(copy.autoSendHint)}</p>
<form class="answer-form" id="answer-form" data-l-unsent="${esc(copy.unsent)}" method="post" action="${action}" hx-post="${action}" hx-trigger="submit, desk-send" hx-swap="none" hx-sync="this:queue last" enctype="multipart/form-data" hx-encoding="multipart/form-data">
<input type="hidden" name="csrf" value="${esc(token)}"><input type="hidden" name="version" value="${esc(card.version)}"><input type="hidden" name="marks" id="marks-field" value="">${proto ? `<input type="hidden" name="proto_notes" id="proto-notes-field" value="${esc(protoNotesValue(own))}">` : ''}${itemsFieldHtml(items, card.items_required === 1, { cardId: card.id, progress, figuresOf: rowFigures(card, images, history, true, imageNotes), irreversible: card.irreversible === 1 })}<div id="send"></div>${radios}
<div class="field"><label for="note">${esc(copy.note)}</label><textarea class="textarea" id="note" name="note">${esc(note)}</textarea></div>
${attachHtml()}
<p class="meta send-status" id="send-status" role="status" aria-live="polite">${sendLine(progress, items, next)}</p><span class="saving" aria-hidden="true">${esc(copy.sending)}</span><div class="send-all"><button type="submit" class="btn btn-primary btn-block" name="send_all" value="1" data-send-all>${esc(items.length ? copy.sendAll : copy.submit)}</button></div><div id="feedback" aria-live="polite">${saved ? savedNotice() : ''}</div></form>`;
  }
  if (saved && !interactive) inner += `<p class="notice alert alert-success alert-soft" role="status">${esc(copy.saved)}</p>`;
  inner += history_;
  return { html: `<section id="answers">${inner}</section>`, hasImages: images.length > 0, hasForm: interactive };
}

// What an edit of a card can change. Answers and status are left out: the person's own answer is not an edit.
async function cardVersion(env, card) {
  const images = await listImages(env.DB, card.id);
  return versionOf(JSON.stringify([
    card.kind, card.title, card.body_md, card.options_json, card.option_details_json ?? null, card.links_json, card.items_json, card.items_required, images.map((img) => [img.id, img.item_id ?? null]),
    await prototypeStamp(env, card.id),
  ]));
}

// GET /cards/:id/version?v=: 204 while the card is what the page shows, else a notice that replaces the
// poller (so it asks no more). The card on screen is never swapped: the person reloads when ready.
async function cardEdited(id, url, env) {
  const card = await loadCard(env.DB, id);
  if (url.searchParams.get('v') === (await cardVersion(env, card))) return unchanged();
  const href = `/cards/${esc(encodeURIComponent(card.id))}`;
  return fragmentResponse(200, `<p class="edited" role="status">${esc(copy.cardEdited)} <a href="${href}">${esc(copy.reload)}</a></p>`);
}

// The card's prototype in a sandboxed frame. Never add allow-same-origin or allow-top-navigation.
// With `pins`, the hosted pin script inside the frame reports notes to static/proto-notes.js.
function prototypeHtml(url, { pins = false } = {}) {
  const labels = pins
    ? ` data-pins data-l-pin="${esc(copy.pinStart)}" data-l-armed="${esc(copy.pinArmed)}" data-l-note="${esc(copy.pinNote)}" data-l-remove="${esc(copy.pinRemove)}" data-l-done="${esc(copy.pinDone)}"`
    : '';
  return `<h2 id="prototype">${esc(copy.prototypeHeading)}</h2>${pins ? `<p class="meta">${esc(copy.pinHint)}</p>` : ''}<div class="proto-wrap"><button type="button" class="btn proto-close">${esc(copy.protoClose)}</button><iframe class="proto" src="${esc(url)}" title="${esc(copy.prototypeHeading)}" sandbox="allow-scripts allow-forms allow-modals" referrerpolicy="no-referrer"${labels}></iframe></div>
${pins ? `<ol class="proto-notes" id="proto-notes-list" aria-label="${esc(copy.protoNotesHeading)}" hidden></ol>` : ''}<p><a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(copy.prototypeNewTab)}</a></p>`;
}

// Opens the frame full screen on the card (static/proto-notes.js); without the script, a new tab.
const protoButton = (url) =>
  `<p class="proto-open"><a class="btn btn-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-proto-expand>${esc(copy.prototypeOpen)}</a></p>`;

const versionHref = (card, version) => `/cards/${esc(encodeURIComponent(card.id))}?v=${esc(version)}`;

// The latest edit's note. Every version is a line of the timeline (answersSection).
function editedHtml(card, versions) {
  if (card.version <= 1 || versions.length === 0) return '';
  return `<p class="meta">${esc(copy.edited)} · v${esc(card.version)} · ${esc(versions.at(-1).note)} · <a href="#answers">${esc(copy.timelineLink)}</a></p>`;
}

// The card as it is now, with the answer form. `note` refills the form after a refused answer.
async function currentCard(card, env, session, { now, saved = false, note = '', editing = null }) {
  const proto = await prototypeUrl(env, card.id);
  // A card with a prototype opens it from the top, before the reader scrolls past the text.
  let inner = headerHtml(card, env, now) + (await stateBlock(env, card, session)) + (proto ? protoButton(proto) : '');
  if (card.body_md) inner += `<div class="panel md">${renderMarkdown(card.body_md)}</div>`;
  inner += linksHtml(JSON.parse(card.links_json));
  inner += editedHtml(card, await listVersions(env.DB, card.id));
  const pins = Boolean(proto) && card.status !== 'closed' && canAnswer(session.role, card.kind);
  if (proto) inner += prototypeHtml(proto, { pins });
  const section = await answersSection(card, env, session, { saved, note, editing, proto: pins });
  const poll = `/cards/${encodeURIComponent(card.id)}/version?v=${await cardVersion(env, card)}`;
  const poller = `<div hx-get="${esc(poll)}" hx-trigger="${LIVE_TRIGGER}" hx-swap="outerHTML" data-live></div>`;
  return { inner: inner + section.html + poller, hasImages: section.hasImages, hasForm: section.hasForm, pins, frame: proto && new URL(proto).origin };
}

// An earlier version, read-only: what it said and offered. Images and prototype files are not versioned.
async function earlierVersion(card, env, asked) {
  const versions = await listVersions(env.DB, card.id);
  const old = versions.find((v) => String(v.version) === asked);
  if (!old) throw new HttpError(404, 'no such version');
  let inner = `<p class="notice alert alert-info alert-soft">${esc(fill(copy.oldVersion, { v: old.version, current: card.version }))} <a href="/cards/${esc(encodeURIComponent(card.id))}">${esc(copy.currentVersion)}</a></p>`;
  if (old.body_md) inner += `<div class="panel md">${renderMarkdown(old.body_md)}</div>`;
  inner += linksHtml(JSON.parse(old.links_json));
  const options = JSON.parse(old.options_json);
  if (options.length) inner += `<h2>${esc(copy.optionsHeading)}</h2><ul>${options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>`;
  inner += itemsListHtml(JSON.parse(old.items_json));
  const proto = await prototypeUrl(env, card.id);
  if (proto) inner += prototypeHtml(proto);
  const images = await listImages(env.DB, card.id);
  inner += imagesHtml(card, images, [], { interactive: false });
  return { title: old.title, inner, hasImages: false, frame: proto && new URL(proto).origin };
}

// The list beside an open card, and where "back" leads from it.
// A card answered moments ago still sits in the inbox (GRACE_MS), so it keeps the inbox beside it.
// Whether the inbox lists `card`: pending, or (with `sent`) also sent whole moments ago.
async function inInboxList(env, role, card, { sent = true } = {}) {
  const row = await env.DB.prepare(`SELECT 1 AS yes FROM cards c WHERE c.id = ?1 AND (${INBOX_SQL} OR (?4 AND ${JUST_SENT_SQL}))`.replace(/\?7/g, '?2').replace(/\?10/g, '?3'))
    .bind(card.id, JSON.stringify(decisionKinds(role)), graceSince(), sent ? 1 : 0)
    .first();
  return Boolean(row);
}

async function besideCard(env, session, card) {
  const inbox = await inInboxList(env, session.role, card);
  const view = inbox ? 'open' : card.status === 'open' ? 'other' : 'history';
  const pane = await listPane(env, session.role, { view, kind: null, limit: PAGE_SIZE, current: card.id });
  return {
    pane: pane.html,
    place: view === 'history' ? 'history' : 'inbox',
    backTo: listUrl(null, { view }),
    backLabel: { open: copy.viewOpen, other: copy.viewOther, history: copy.viewHistory }[view],
    ...(await inboxNeighbours(env, session.role, card)),
  };
}

async function cardResponse(status, env, session, card, shown) {
  return htmlResponse(status, shown.title, shown.inner, { ...(await besideCard(env, session, card)), nav: await nav(env, session), annotate: shown.hasImages, attach: shown.hasForm, pins: Boolean(shown.pins), back: true, live: true, frame: shown.frame });
}

async function cardPage(id, env, session, { now, saved, version, done, editing = null }) {
  const card = await loadCard(env.DB, id);
  const shown = version === null || version === String(card.version)
    ? { title: card.title, ...(await currentCard(card, env, session, { now, saved, editing })) }
    : await earlierVersion(card, env, version);
  if (done) shown.inner = savedNotice() + shown.inner;
  return cardResponse(200, env, session, card, shown);
}

// An answer to a version that is no longer current: nothing was stored. Shows the card as it is now with the
// typed note still in the form. htmx swaps the whole card column, since the title and body changed too.
async function staleCardPage(request, id, env, session, { now, note, hadMarks, hadImages }) {
  const card = await loadCard(env.DB, id);
  const shown = await currentCard(card, env, session, { now, note });
  const warning = `<p class="error alert alert-error alert-soft" role="alert">${esc(copy.staleCard)}${hadMarks ? ` ${esc(copy.staleMarks)}` : ''}${hadImages ? ` ${esc(copy.staleImages)}` : ''}</p>`;
  if (isFragment(request)) {
    const beside = await besideCard(env, session, card);
    return fragmentResponse(409, columnHtml(card.title, warning + shown.inner, { ...beside, back: true }), { 'hx-retarget': '.detail', 'hx-reswap': 'innerHTML show:window:top' });
  }
  return cardResponse(409, env, session, card, { ...shown, title: card.title, inner: warning + shown.inner });
}

// A POST from our own forms: same origin, and a token that belongs to this session and this scope.
async function checkForm(request, env, session, scope, form) {
  const origin = request.headers.get('origin');
  if (origin !== new URL(request.url).origin) throw new HttpError(403, copy.badRequestToken);
  if (!(await csrfOk(env, session, scope, form.get('csrf')))) throw new HttpError(403, copy.badRequestToken);
}

async function readForm(request) {
  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_FORM_BYTES) throw new HttpError(413, 'request body too large');
  return new URLSearchParams(body);
}

// The answer form is multipart (it may carry images); a plain urlencoded one is read too.
async function readAnswerForm(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().startsWith('multipart/form-data')) return readForm(request);
  const bytes = await readCapped(request, MAX_UPLOAD_BYTES, 'request body too large');
  try {
    return await new Response(bytes, { headers: { 'content-type': type } }).formData();
  } catch {
    throw new HttpError(400, copy.badUpload);
  }
}

async function answerCard(id, request, env, ctx, session, deps) {
  const form = await readAnswerForm(request);
  const field = (name) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  await checkForm(request, env, session, id, form);
  const who = { type: 'person', id: session.id, role: session.role };
  const card = await loadAnswerableCard(id, env, who);
  const choice = field('choice');
  const note = field('note').trim();
  const choices = Object.fromEntries([...form.keys()].filter((k) => k.startsWith('item.')).map((k) => [k.slice('item.'.length), field(k)]));
  const item_notes = itemNotesOf(form, field);
  // The annotate script fills the hidden `marks` field with JSON; without the script it stays empty.
  let marks = null;
  const rawMarks = field('marks').trim();
  if (rawMarks) {
    try {
      marks = JSON.parse(rawMarks);
    } catch {
      throw new HttpError(400, copy.badMarks);
    }
  }
  // static/proto-notes.js fills `proto_notes` with the notes pinned on the prototype.
  let protoNotes = null;
  const rawProto = field('proto_notes').trim();
  if (rawProto) {
    try {
      protoNotes = JSON.parse(rawProto);
    } catch {
      throw new HttpError(400, copy.badMarks);
    }
  }
  // Answering a card of the inbox moves on to the next one; the order is read while this card is still in it.
  const decided = await inInboxList(env, session.role, card, { sent: false });
  const listed = decided || (await inInboxList(env, session.role, card));
  const sendAll = field('send_all') === '1';
  const next = listed ? await nextInInbox(env, session.role, card) : null;
  const images = await readAnswerImages(form.getAll('images'));
  try {
    await insertAnswer(card, { choice: choice || null, choices, item_notes, image_notes: imageNotesOf(form, field), note: note || null, marks, proto_notes: protoNotes, version: field('version') }, env, ctx, who, deps, images, { partial: isFragment(request) });
  } catch (e) {
    if (e instanceof MissingItemsError) throw new HttpError(400, fill(copy.itemsMissing, { rows: e.labels.join(' · ') }));
    if (!(e instanceof StaleCardError)) throw e;
    return staleCardPage(request, id, env, session, { now: deps.now(), note: field('note'), hadMarks: Boolean(marks?.length), hadImages: images.length > 0 });
  }
  // "Send all" moves on to the next card of the inbox; a section sent alone stays on the card.
  if (isFragment(request) && sendAll && listed) {
    return fragmentResponse(200, '', { 'hx-redirect': next ? `/cards/${encodeURIComponent(next)}?done=1` : '/?done=1' });
  }
  if (isFragment(request)) {
    const fresh = await loadCard(env.DB, id);
    const header = headerHtml(fresh, env, deps.now(), { oob: true }) + (await stateBlock(env, fresh, session, { oob: true }));
    // Marks and images belong to the answer they came with: redraw the section so they are not sent again.
    if (marks?.length || images.length) {
      const section = (await answersSection(fresh, env, session, { next })).html;
      return fragmentResponse(200, `${section}${header}`, { 'hx-retarget': '#answers', 'hx-reswap': 'outerHTML' });
    }
    const { results } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid').bind(id).all();
    const state = latestOwn(results, session.id);
    const items = JSON.parse(fresh.items_json);
    const statuses = items.map((item) => sectionStatus(item, sentRow(state, item)).replace('<span class="section-status"', '<span class="section-status" hx-swap-oob="true"')).join('');
    return fragmentResponse(200, `<p class="meta send-status" id="send-status" role="status" aria-live="polite" hx-swap-oob="true">${sendLine(state, items, next)}</p><div id="feedback" aria-live="polite" hx-swap-oob="true"></div>${statuses}${header}${header}`);
  }
  if (decided) {
    const location = next ? `/cards/${encodeURIComponent(next)}?done=1` : '/?done=1';
    return redirect(location, { status: 303 });
  }
  return redirect(`/cards/${encodeURIComponent(id)}?saved=1`, { status: 303 });
}

// {item_id: note} from the form's item_note.<id> fields.
const itemNotesOf = (form, field) =>
  Object.fromEntries([...new Set(form.keys())].filter((k) => k.startsWith('item_note.')).map((k) => [k.slice('item_note.'.length), field(k)]));

// {image_id: note} from the form's image_note.<id> fields.
const imageNotesOf = (form, field) =>
  Object.fromEntries([...new Set(form.keys())].filter((k) => k.startsWith('image_note.')).map((k) => [k.slice('image_note.'.length), field(k)]));

// POST /cards/:id/progress: keeps what the form holds (choices, notes per item, the note) for this person,
// without sending an answer. htmx gets the section's "saved" line and the progress line; a plain form
// post goes back to the section on the card.
async function keepProgress(id, request, env, session, deps) {
  const form = await readAnswerForm(request);
  const field = (name) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  await checkForm(request, env, session, id, form);
  const who = { type: 'person', id: session.id, role: session.role };
  const card = await loadAnswerableCard(id, env, who);
  const choices = Object.fromEntries([...form.keys()].filter((k) => k.startsWith('item.')).map((k) => [k.slice('item.'.length), field(k)]).filter(([, v]) => v));
  let kept;
  try {
    kept = await saveProgress(card, { choice: field('choice') || null, choices, item_notes: itemNotesOf(form, field), image_notes: imageNotesOf(form, field), note: field('note').trim() || null, version: field('version') }, env, who, deps.now());
  } catch (e) {
    if (e instanceof StaleCardError) throw new HttpError(409, copy.staleCard);
    throw e;
  }
  const section = field('section');
  if (isFragment(request)) {
    const items = JSON.parse(card.items_json);
    const item = items.find((i) => i.id === section);
    const controls = item ? sectionControls(card.id, items, item, kept) : '';
    return fragmentResponse(200, controls);
  }
  const anchor = /^[a-z0-9_-]{1,64}$/.test(section) ? `#section-${section}` : '';
  return redirect(`/cards/${encodeURIComponent(id)}?kept=1${anchor}`, { status: 303 });
}

// POST /cards/:id/marks/withdraw: the person who placed a mark takes it back. The mark row stays; a
// withdrawn_marks row hides it everywhere marks are read.
async function withdrawMark(id, request, env, session, deps) {
  const form = await readForm(request);
  await checkForm(request, env, session, id, form);
  const card = await loadCard(env.DB, id);
  if (card.status === 'closed') throw new HttpError(409, copy.closedCard);
  const answerId = form.get('answer_id') ?? '';
  const imageId = form.get('image_id') ?? '';
  const n = Number(form.get('n'));
  if (!Number.isInteger(n)) throw new HttpError(400, copy.badMarks);
  const answer = await env.DB.prepare('SELECT id, card_id, answered_by FROM answers WHERE id = ?').bind(answerId).first();
  if (!answer || answer.card_id !== id) throw new HttpError(404, 'no such answer');
  if (answer.answered_by !== session.id) throw new HttpError(403, copy.notYourMark);
  const mark = await env.DB.prepare('SELECT 1 FROM answer_marks WHERE answer_id = ? AND image_id = ? AND n = ?').bind(answerId, imageId, n).first();
  if (!mark) throw new HttpError(404, 'no such mark');
  await env.DB.prepare(
    'INSERT OR IGNORE INTO withdrawn_marks (answer_id, image_id, n, withdrawn_by, withdrawn_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(answerId, imageId, n, session.id, deps.now().toISOString())
    .run();
  if (isFragment(request)) return fragmentResponse(200, (await answersSection(card, env, session)).html);
  return redirect(`/cards/${encodeURIComponent(id)}`, { status: 303 });
}

const signedOutPage = (cookies = []) =>
  htmlResponse(200, copy.signedOutTitle, `<p>${esc(copy.signedOutBody)}</p><p><a class="btn" href="/login">${esc(copy.signIn)}</a></p>`, { cookies });

async function logout(request, env, session, deps) {
  const cookies = [clearCookie(SESSION_COOKIE)];
  if (!session) return signedOutPage(cookies);
  await checkForm(request, env, session, 'logout', await readForm(request));
  // 303 so the browser follows with a GET; the issuer sends it back to /signed-out.
  const target = await endSessionUrl(request, env, session, deps);
  if (target) return redirect(target, { status: 303, cookies });
  return signedOutPage(cookies);
}

// The fields of an authorization request, carried through the consent form unchanged.
const AUTHORIZE_FIELDS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

// MCP sign-in, step 2: the signed-in person approves or refuses a client (src/oauth.js does the rest).
async function authorizePage(request, url, env, session) {
  const checked = await checkAuthorize(url.searchParams, env, url.origin);
  if (checked.error) return redirect(redirectWith(checked.redirectUri, { error: checked.error, error_description: checked.description, state: checked.state }));
  const token = await csrfToken(env, session, `oauth:${checked.client.id}`);
  const hidden = AUTHORIZE_FIELDS.filter((f) => url.searchParams.get(f) !== null)
    .map((f) => `<input type="hidden" name="${f}" value="${esc(url.searchParams.get(f))}">`)
    .join('');
  const host = new URL(checked.redirectUri).host;
  const inner = `<div class="panel md"><p>${esc(fill(copy.authorizeAsk, { client: checked.client.name, person: session.id }))}</p><p>${esc(copy.authorizeMay)}</p><p class="meta">${esc(copy.authorizeReturn)}: ${esc(host)}</p></div>
<form method="post" action="/oauth/authorize"><input type="hidden" name="csrf" value="${esc(token)}">${hidden}
<p><button class="btn" type="submit" name="decision" value="allow">${esc(copy.authorizeAllow)}</button> <button class="btn" type="submit" name="decision" value="deny">${esc(copy.authorizeDeny)}</button></p></form>`;
  // The consent form's answer redirects to the client; browsers apply form-action to that redirect too.
  return htmlResponse(200, copy.authorizeTitle, inner, { nav: await nav(env, session), formTarget: new URL(checked.redirectUri).origin });
}

async function authorizeDecision(request, url, env, session, deps) {
  const form = await readForm(request);
  const checked = await checkAuthorize(form, env, url.origin);
  await checkForm(request, env, session, `oauth:${checked.client.id}`, form);
  if (checked.error) return redirect(redirectWith(checked.redirectUri, { error: checked.error, error_description: checked.description, state: checked.state }), { status: 303 });
  if (form.get('decision') !== 'allow') {
    return redirect(redirectWith(checked.redirectUri, { error: 'access_denied', state: checked.state }), { status: 303 });
  }
  const code = await issueCode(env, deps, checked, session.id, session.role);
  return redirect(redirectWith(checked.redirectUri, { code, state: checked.state, iss: url.origin }), { status: 303 });
}

// The clients this person approved, with a button to disconnect each.

async function revokeConnection(id, request, env, session, deps) {
  const form = await readForm(request);
  await checkForm(request, env, session, 'connections', form);
  if (!(await revokeGrant(env, deps, session.id, id))) throw new HttpError(404, 'not found');
  return redirect('/connections?revoked=1', { status: 303 });
}

// Linking a Slack user (see README, Slack): the person opens the link the bot sent and confirms.
async function slackLinkPage(url, env, session, deps) {
  const token = url.searchParams.get('t') || '';
  if (!slackConfigured(env)) throw new HttpError(404, 'not found');
  if (!(await linkTokenUser(env, token, deps))) {
    return htmlResponse(410, copy.slackLinkTitle, `<p>${esc(copy.slackLinkExpired)}</p>`, { nav: await nav(env, session) });
  }
  const csrf = await csrfToken(env, session, 'slack-link');
  const inner = `<div class="panel md"><p>${esc(fill(copy.slackLinkAsk, { person: session.id }))}</p></div>
<form method="post" action="/slack/link"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="t" value="${esc(token)}">
<p><button class="btn" type="submit">${esc(copy.slackLinkConfirm)}</button></p></form>`;
  return htmlResponse(200, copy.slackLinkTitle, inner, { nav: await nav(env, session) });
}

async function slackLinkDecision(request, env, session, deps) {
  if (!slackConfigured(env)) throw new HttpError(404, 'not found');
  const form = await readForm(request);
  await checkForm(request, env, session, 'slack-link', form);
  const done = await completeLink(env, form.get('t'), session, deps);
  const body = done ? copy.slackLinkDone : copy.slackLinkExpired;
  return htmlResponse(done ? 200 : 410, copy.slackLinkTitle, `<p>${esc(body)}</p>`, { nav: await nav(env, session) });
}

// How to connect an MCP client. Public: it holds no token and no card, only config blocks for this host.
// How to connect an agent: sign-in steps per client first, then token setup folded. Holds no token.
function connectSteps(origin) {
  const signIn = signInClients(origin)
    .map(
      (c) =>
        `<div class="client"><h3>${esc(c.name)}</h3><pre><code>${esc(c.command)}</code></pre><ol>${c.steps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol></div>`,
    )
    .join('');
  const tokenClients = connectClients(origin)
    .map(
      (c) =>
        `<h3>${esc(c.name)}</h3><p class="meta">${esc(copy.connectFile)}: <code>${esc(c.file)}</code></p><pre><code>${esc(c.block)}</code></pre><p>${esc(c.note)}</p>`,
    )
    .join('');
  const tokenSteps = tokenSetup()
    .map((st) => `<li>${esc(st)}</li>`)
    .join('');
  return `<div class="md"><h2>${esc(copy.connectAddTitle)}</h2><p>${esc(copy.connectIntro)}</p>${signIn}
<h3>${esc(copy.connectAfter)}</h3><p>${esc(copy.connectAfterBody)}</p>
<details><summary>${esc(copy.connectToken)}</summary><p>${esc(copy.connectTokenIntro)}</p><ol>${tokenSteps}</ol>${tokenClients}</details></div>`;
}

// Public: the same steps for someone not signed in yet.
async function connectPage(url) {
  return htmlResponse(200, copy.connectTitle, `${connectSteps(url.origin)}<p><a class="btn" href="/connections">${esc(copy.connectSeeYours)}</a></p>`);
}

// A draft a chat app wrote for this person (src/drafts.js): the card, the draft, Confirm and Discard.
async function draftPage(id, env, deps, session) {
  const draft = await loadDraft(env, deps, id, session);
  const card = await loadCard(env.DB, draft.card_id);
  const cardHref = `/cards/${encodeURIComponent(card.id)}`;
  let state = '';
  if (draft.confirmed_at) state = copy.draftConfirmed;
  else if (draft.discarded_at) state = copy.draftDiscarded;
  else if (draft.expires_at <= deps.now().toISOString()) state = copy.draftExpired;
  else if (draft.card_version !== card.version) state = copy.draftStale;
  let inner = `<p>${esc(fill(copy.draftIntro, { client: draft.drafted_by }))}</p>
<div class="panel"><p class="meta">${esc(card.kind)}</p><p><a href="${esc(cardHref)}"><strong>${esc(card.title)}</strong></a></p></div>
<div class="answer"><span class="meta">${esc(copy.draftLabel)} · ${esc(when(draft.created_at))}</span><span class="choice">${esc(draft.choice ?? copy.noChoice)}</span>${draft.note ? `<div class="md">${renderMarkdown(draft.note)}</div>` : ''}</div>`;
  if (state) {
    inner += `<p class="notice alert alert-info alert-soft">${esc(state)}</p><p><a class="btn" href="${esc(cardHref)}">${esc(copy.draftOpenCard)}</a></p>`;
  } else {
    const token = await csrfToken(env, session, `draft:${draft.id}`);
    const base = `/drafts/${encodeURIComponent(draft.id)}`;
    inner += `<p class="meta">${esc(fill(copy.draftExpires, { when: when(draft.expires_at) }))}</p>
<form method="post" action="${esc(base)}/confirm"><input type="hidden" name="csrf" value="${esc(token)}"><button class="btn btn-primary" type="submit">${esc(copy.draftConfirm)}</button></form>
<form method="post" action="${esc(base)}/discard"><input type="hidden" name="csrf" value="${esc(token)}"><button class="btn" type="submit">${esc(copy.draftDiscard)}</button></form>
<p><a href="${esc(cardHref)}">${esc(copy.draftOpenCard)}</a></p>`;
  }
  return htmlResponse(200, copy.draftTitle, inner, { nav: await nav(env, session), place: 'inbox', back: true });
}

async function draftDecision(id, action, request, env, ctx, deps, session) {
  const form = await readForm(request);
  // The draft's state first (its owner only): an expired draft has no form, so it answers 410, not 403.
  await loadDraft(env, deps, id, session, { forUse: true });
  await checkForm(request, env, session, `draft:${id}`, form);
  if (action === 'confirm') {
    const { card } = await confirmDraft(env, ctx, deps, id, session);
    return redirect(`/cards/${encodeURIComponent(card.id)}?saved=1`, { status: 303 });
  }
  await discardDraft(env, deps, id, session);
  return redirect(`/drafts/${encodeURIComponent(id)}`, { status: 303 });
}

export const isPagePath = (pathname) =>
  isAppPath(pathname) ||
  ['/', '/login', '/auth/callback', '/logout', SIGNED_OUT_PATH, '/connect', '/oauth/authorize', '/connections', '/settings', '/preferences', '/preferences/theme', '/slack/link', '/next'].includes(pathname) ||
  /^\/connections\/[^/]+\/revoke$/.test(pathname) ||
  /^\/drafts\/[^/]+(\/confirm|\/discard)?$/.test(pathname) ||
  /^\/cards\/[^/]+(\/answer|\/progress|\/version|\/marks\/withdraw|\/images\/[^/]+|\/answers\/[^/]+\/images\/[^/]+)?$/.test(pathname);

async function route(request, env, ctx, deps) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/login' && method === 'GET') return login(request, env, deps);
  if (pathname === '/auth/callback' && method === 'GET') return callback(request, env, deps);
  if (pathname === SIGNED_OUT_PATH && method === 'GET') return signedOutPage();
  if (pathname === '/connect' && method === 'GET') return connectPage(url);
  if (!sessionConfigured(env)) throw new HttpError(503, copy.notConfigured);

  const session = await getSession(request, env, deps);
  if (pathname === '/logout' && method === 'POST') return logout(request, env, session, deps);

  // The app at /app: its page signs in like the others; its JSON answers 401 instead of redirecting.
  if (isAppPath(pathname)) {
    if (!session) {
      if (pathname.startsWith('/app/api/')) throw new HttpError(401, copy.signInExpired);
      return redirect(`/login?next=${APP_DESK_PATH.test(pathname) ? pathname : '/app'}`);
    }
    if (!canRead(session.role)) throw new HttpError(403, copy.noAccessTitle);
    // The app shows one desk, in that desk's colours (desks.js). Its page lives at /app/<slug>; its JSON
    // names the desk in X-Desk (the page sends it), so two tabs can show two desks.
    const slugged = APP_DESK_PATH.exec(pathname);
    if (method === 'GET' && (pathname === '/app' || pathname === '/app/' || slugged) && deskList(env).length > 1) {
      const wanted = slugged ? deskBySlug(env, slugged[1]) : null;
      if (!wanted || !(await mayUseDesk(env, session, wanted))) {
        const here = await personDesk(request, env, session);
        return redirect(`/app/${deskSlug(env, here)}${url.search}`);
      }
      session.desk = wanted;
    } else {
      session.desk = await personDesk(request, env, session);
    }
    let css = deskThemeCss;
    if (session.desk !== MAIN) {
      try {
        css = themeCss(await readTheme(env.DB, session.desk));
      } catch {
        css = '';
      }
    }
    const res = await handleApp(request, env, ctx, deps, session, { themeCss: css, themeHash: css ? await themeHash(css) : '' });
    // Opening a desk's address makes it the one the classic pages and a bare /app open next.
    if (slugged && method === 'GET' && res.status === 200 && readDeskCookie(request) !== session.desk) res.headers.append('set-cookie', deskCookie(session.desk));
    return res;
  }

  const card = /^\/cards\/([^/]+)$/.exec(pathname);
  const answer = /^\/cards\/([^/]+)\/answer$/.exec(pathname);
  const progress = /^\/cards\/([^/]+)\/progress$/.exec(pathname);
  const image = /^\/cards\/([^/]+)\/images\/([^/]+)$/.exec(pathname);
  const withdraw = /^\/cards\/([^/]+)\/marks\/withdraw$/.exec(pathname);
  const attachment = /^\/cards\/([^/]+)\/answers\/([^/]+)\/images\/([^/]+)$/.exec(pathname);
  const version = /^\/cards\/([^/]+)\/version$/.exec(pathname);
  const revoke = /^\/connections\/([^/]+)\/revoke$/.exec(pathname);
  const draft = /^\/drafts\/([^/]+)(?:\/(confirm|discard))?$/.exec(pathname);
  const known = pathname === '/' || pathname === '/next' || pathname === '/oauth/authorize' || pathname === '/connections' || pathname === '/settings' || pathname === '/preferences' || pathname === '/preferences/theme' || pathname === '/slack/link' || card || answer || progress || image || withdraw || version || revoke || draft || attachment;
  if (!known) throw new HttpError(404, 'not found');
  if (!session) {
    // A card page may hold a half-written answer: its background polls must not send it to sign-in.
    if (isFragment(request) && (version || url.searchParams.has('current'))) return unchanged();
    if (isFragment(request)) {
      return new Response(null, { status: 401, headers: { 'hx-redirect': '/login', 'cache-control': 'no-store' } });
    }
    // After sign-in the person comes back here, with the query (an MCP sign-in request) intact.
    if (method === 'GET') return redirect(pathname === '/' ? '/login' : `/login?next=${encodeURIComponent(pathname + url.search)}`);
    throw new HttpError(401, copy.signInExpired);
  }
  if (!canRead(session.role)) {
    return htmlResponse(403, copy.noAccessTitle, `<p>${esc(copy.noAccessBody)}</p>`, { nav: await nav(env, session) });
  }
  const idOf = (m, group = 1) => {
    try {
      return decodeURIComponent(m[group]);
    } catch {
      throw new HttpError(404, 'not found');
    }
  };
  // Desks (desks.js): these pages show the main desk only; the app shows every desk. A card's link of
  // another desk the person may use switches to that desk and opens the card in the app; an image is
  // served only for the desk the person is on, since the app shows images from these addresses.
  session.desk = await personDesk(request, env, session);
  const cardId = card || answer || progress || image || withdraw || attachment || version;
  if (cardId) {
    const id = idOf(cardId);
    const row = await env.DB.prepare('SELECT desk_id FROM cards WHERE id = ?').bind(id).first();
    if (!row) throw new HttpError(404, 'not found');
    if (image || attachment) {
      if (row.desk_id !== session.desk) throw new HttpError(404, 'not found');
    } else if (row.desk_id !== session.desk) {
      if (method !== 'GET' || !card || !(await mayUseDesk(env, session, row.desk_id))) throw new HttpError(404, 'not found');
      const to = row.desk_id === MAIN ? pathname : `/app#/c/${encodeURIComponent(id)}`;
      return redirect(to, { status: 303, cookies: [deskCookie(row.desk_id)] });
    } else if (row.desk_id !== MAIN) {
      if (method === 'GET' && card) return redirect(`/app#/c/${encodeURIComponent(id)}`, { status: 303 });
      throw new HttpError(404, 'not found');
    }
  } else if (session.desk !== MAIN && ['/', '/next', '/settings', '/preferences', '/preferences/theme', '/connections'].includes(pathname)) {
    if (method === 'GET') return redirect('/app', { status: 303 });
    throw new HttpError(409, 'switch to the main desk to use this page');
  }
  // With DESK_APP_MAIN=1 the app is the desk's main address: the inbox and a card's link open in the
  // app. A query (`/?view=history`, `/?classic=1`) and htmx fragments still reach these pages.
  const appMain = env.DESK_APP_MAIN === '1' && method === 'GET' && !isFragment(request) && !url.search;
  if (appMain && pathname === '/') return redirect('/app');
  if (appMain && card) return redirect(`/app#/c/${encodeURIComponent(idOf(card))}`);
  if (pathname === '/' && method === 'GET') return listPage(request, url, env, session);
  if (pathname === '/next' && method === 'GET') return nextPending(env, session);
  if (version && method === 'GET') return cardEdited(idOf(version), url, env);
  if (pathname === '/settings' && method === 'GET') return settingsPage(env, session, url.searchParams.get('notice'), url.searchParams.get('scale'));
  if (pathname === '/settings' && method === 'POST') return saveSettings(request, env, session, deps);
  if (pathname === '/oauth/authorize' && method === 'GET') return authorizePage(request, url, env, session);
  if (pathname === '/oauth/authorize' && method === 'POST') return authorizeDecision(request, url, env, session, deps);
  if (pathname === '/preferences/theme' && method === 'POST') return saveTheme(request, env, session, deps);
  if ((pathname === '/preferences' || pathname === '/connections') && method === 'GET') return preferencesPage(env, session, { revoked: url.searchParams.get('revoked') === '1', origin: url.origin });
  if (pathname === '/slack/link' && method === 'GET') return slackLinkPage(url, env, session, deps);
  if (pathname === '/slack/link' && method === 'POST') return slackLinkDecision(request, env, session, deps);
  if (revoke && method === 'POST') return revokeConnection(idOf(revoke), request, env, session, deps);
  if (draft && !draft[2] && method === 'GET') return draftPage(idOf(draft), env, deps, session);
  if (draft && draft[2] && method === 'POST') return draftDecision(idOf(draft), draft[2], request, env, ctx, deps, session);
  const download = url.searchParams.get('download') === '1';
  if (image && method === 'GET') return serveImage(env, idOf(image), idOf(image, 2), { download });
  if (attachment && method === 'GET') return serveAnswerImage(env, idOf(attachment), idOf(attachment, 2), idOf(attachment, 3), { download });
  if (card && method === 'GET') return cardPage(idOf(card), env, session, { now: deps.now(), saved: url.searchParams.get('saved') === '1', version: url.searchParams.get('v'), done: url.searchParams.get('done') === '1', editing: url.searchParams.get('edit') });
  if (answer && method === 'POST') return answerCard(idOf(answer), request, env, ctx, session, deps);
  if (progress && method === 'POST') return keepProgress(idOf(progress), request, env, session, deps);
  if (withdraw && method === 'POST') return withdrawMark(idOf(withdraw), request, env, session, deps);
  throw new HttpError(405, 'method not allowed');
}

export async function handlePage(request, env, ctx, deps) {
  if (typeof deps?.now === 'function') clock = deps.now;
  project = await readProject(env);
  try {
    deskTheme = await readTheme(env.DB);
  } catch {
    deskTheme = DEFAULT_THEME;
  }
  deskThemeCss = themeCss(deskTheme);
  try {
    return await route(request, env, ctx, deps);
  } catch (e) {
    // The app's JSON answers errors in JSON.
    if (e instanceof HttpError && new URL(request.url).pathname.startsWith('/app/api/')) {
      return new Response(JSON.stringify({ error: e.message }), { status: e.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (e instanceof HttpError) return isFragment(request) ? errorFragment(e.status, e.message) : errorPage(e.status, e.message, e.cookies);
    console.error(e);
    return isFragment(request) ? errorFragment(500, copy.errorTitle) : errorPage(500, 'internal error');
  }
}
