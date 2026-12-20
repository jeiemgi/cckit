// The pages people use: the list of cards, one card with its answer form, sign-out.
// Server-rendered HTML. The only client code is the vendored htmx file (see vendor/README.md): with it
// the answer form, the kind filter and "Load more" swap fragments; without it every one still works as a
// plain link or form. Every value that reaches the page goes through `esc`.

import { insertAnswer, loadAnswerableCard, loadCard } from './answers.js';
import copy from './copy.js';
import { HttpError, redirect } from './http.js';
import { listImages, serveImage } from './images.js';
import { markShapes, marksByAnswer } from './marks.js';
import { KINDS, canAnswer, canRead } from './roles.js';
import { callback, login } from './signin.js';
import {
  SESSION_COOKIE, clearCookie, csrfOk, csrfToken, getSession, sessionConfigured,
} from './session.js';

// Room for 50 marks of 1000 characters each, URL-encoded, beside the answer's own note.
const MAX_FORM_BYTES = 256 * 1024;
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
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

const CSS = `
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
body{margin:0 auto;max-width:42rem;padding:1rem}
header{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1rem}
h1{font-size:1.4rem;margin:0}h2{font-size:1.1rem;margin:1.5rem 0 .5rem}
a{color:inherit}
.row{display:block;padding:.75rem;margin:.5rem 0;border:1px solid #8886;border-radius:.5rem;text-decoration:none;min-height:44px;box-sizing:border-box}
.meta{display:block;font-size:.85rem;opacity:.75}
.body{white-space:pre-wrap;overflow-wrap:anywhere;border-left:3px solid #8886;padding-left:.75rem}
.notice{padding:.75rem;border:1px solid #2a8;border-radius:.5rem}
label.opt{display:flex;align-items:center;gap:.75rem;min-height:44px}
label.opt input{width:1.4rem;height:1.4rem}
textarea{width:100%;min-height:8rem;box-sizing:border-box;font:inherit;padding:.5rem}
button,.btn{min-height:44px;padding:0 1rem;font:inherit;cursor:pointer}
.answer{margin:.5rem 0;padding:.5rem .75rem;border:1px solid #8886;border-radius:.5rem}
.filters{display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0}
.filters a{display:inline-flex;align-items:center;padding:0 .75rem;min-height:44px;border:1px solid #8886;border-radius:.5rem;text-decoration:none}
.filters a[aria-current]{font-weight:700;border-width:2px}
.error{padding:.75rem;border:1px solid #c33;border-radius:.5rem}
.btn{display:inline-flex;align-items:center;border:1px solid #8886;border-radius:.5rem;text-decoration:none}
.shot{margin:1rem 0}
.stage{position:relative;line-height:0;max-width:100%}
.stage img{display:block;width:100%;height:auto}
.overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.layer{position:absolute;inset:0}
.armed .layer{cursor:crosshair;touch-action:none}
.tools{display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0}
.tools button[aria-pressed=true]{font-weight:700;border-width:2px}
.mark{position:absolute;box-sizing:border-box;min-width:1.6rem;min-height:1.6rem;border:2px solid #e00000;background:#e0000040;color:#e00000;font:700 .9rem/1.4rem system-ui,sans-serif;text-align:center;touch-action:none;cursor:grab;user-select:none}
.mark.point{width:1.6rem;height:1.6rem;margin:-.8rem 0 0 -.8rem;border-radius:50%}
.mark.box{border-radius:2px;text-align:left;padding-left:.2rem}
.mark:focus-visible,.mark.selected{outline:3px solid #06f;outline-offset:2px}
.mark.draft{pointer-events:none;border-style:dashed}
.notes{list-style:none;margin:.5rem 0;padding:0}
.notes li{display:flex;gap:.5rem;align-items:center;margin:.25rem 0}
.notes input{flex:1;min-height:44px;box-sizing:border-box;font:inherit;padding:0 .5rem}
.marklist{margin:.25rem 0;padding-left:1.5rem;font-size:.9rem}
`;

let cssHash;
const styleHash = () => {
  cssHash ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(CSS)).then((d) => {
    let bin = '';
    for (const b of new Uint8Array(d)) bin += String.fromCharCode(b);
    return btoa(bin);
  });
  return cssHash;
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

async function securityHeaders(contentType) {
  return new Headers({
    'content-type': contentType,
    'content-security-policy': `default-src 'self'; script-src 'self'; img-src 'self'; style-src 'sha256-${await styleHash()}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  });
}

async function htmlResponse(status, title, inner, { nav = '', cookies = [], annotate = false } = {}) {
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - ${esc(copy.title)}</title>
<meta name="htmx-config" content='${HTMX_CONFIG}'>
<style>${CSS}</style><script src="/static/htmx.min.js" defer></script>${annotate ? '<script type="module" src="/static/annotate.js"></script>' : ''}</head><body><header><h1>${esc(title)}</h1>${nav}</header><main><div id="feedback" aria-live="polite"></div>${inner}</main></body></html>`;
  const headers = await securityHeaders('text/html; charset=utf-8');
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
  fragmentResponse(status, `<p class="error" role="alert">${esc(message)}</p>`, {
    'hx-retarget': '#feedback',
    'hx-reswap': 'innerHTML',
  });

const errorPage = (status, message, cookies = []) => {
  const title = status === 404 ? copy.notFoundTitle : copy.errorTitle;
  const inner = `<p>${esc(message)}</p><p><a class="btn" href="/">${esc(copy.back)}</a> <a class="btn" href="/login">${esc(copy.signIn)}</a></p>`;
  return htmlResponse(status, title, inner, { cookies });
};

const when = (iso) => `${String(iso).slice(0, 16).replace('T', ' ')} UTC`;

async function nav(env, session) {
  const token = await csrfToken(env, session, 'logout');
  return `<form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(token)}">
<button type="submit">${esc(copy.signOut)}</button></form>`;
}

const listUrl = (kind, extra = {}) => {
  const q = new URLSearchParams();
  if (kind) q.set('kind', kind);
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
  return { kind, before, beforeId, limit };
}

async function listCards(env, { kind, before, beforeId, limit }) {
  // Newest first, ties broken by id; the cursor is the last row of the page before.
  const { results } = await env.DB.prepare(
    `SELECT id, kind, title, created_by, created_at FROM cards
      WHERE status = 'open' AND (?1 IS NULL OR kind = ?1)
        AND (?2 IS NULL OR created_at < ?2 OR (?3 IS NOT NULL AND created_at = ?2 AND id > ?3))
      ORDER BY created_at DESC, id LIMIT ?4`,
  )
    .bind(kind, before, beforeId, limit + 1)
    .all();
  return { cards: results.slice(0, limit), more: results.length > limit };
}

function cardRow(c, role, { flat = false } = {}) {
  const tag = flat ? ` · ${copy.kinds[c.kind] ?? c.kind}${canAnswer(role, c.kind) ? '' : ` · ${copy.readOnlyTag}`}` : '';
  return `<a class="row" href="/cards/${esc(encodeURIComponent(c.id))}">${esc(c.title)}<span class="meta">${esc(c.created_by)} · ${esc(when(c.created_at))}${esc(tag)}</span></a>`;
}

// The "Load more" link: a plain link that works without JavaScript, upgraded by htmx to append rows.
function moreHtml(last, params, { oob = false } = {}) {
  const attrs = oob ? ' hx-swap-oob="true"' : '';
  if (!last) return `<p id="more"${attrs}></p>`;
  const href = listUrl(params.kind, {
    before: last.created_at, before_id: last.id, ...(params.limit === PAGE_SIZE ? {} : { limit: params.limit }),
  });
  return `<p id="more"${attrs}><a class="btn" href="${esc(href)}" hx-get="${esc(href)}" hx-target="#rows" hx-swap="beforeend">${esc(copy.loadMore)}</a></p>`;
}

function filtersHtml(kind) {
  const link = (value, label) =>
    `<a href="${esc(listUrl(value))}" hx-get="${esc(listUrl(value))}" hx-target="#cards" hx-swap="innerHTML"${kind === value ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
  return `<nav class="filters" aria-label="${esc(copy.filterLabel)}">${link(null, copy.allKinds)}${KINDS.map((k) => link(k, copy.kinds[k])).join('')}</nav>`;
}

// What sits inside #cards: the grouped first page, an empty #rows for the pages that follow, the link for them.
function cardsHtml(cards, more, role, params) {
  const mine = cards.filter((c) => canAnswer(role, c.kind));
  const others = cards.filter((c) => !canAnswer(role, c.kind));
  let inner = `<h2>${esc(copy.toAnswer)}</h2>`;
  if (mine.length === 0) inner += `<p>${esc(cards.length === 0 ? copy.noCardsAtAll : copy.nothingToAnswer)}</p>`;
  for (const kind of KINDS) {
    const group = mine.filter((c) => c.kind === kind);
    if (group.length) inner += `<h3>${esc(copy.kinds[kind])}</h3>${group.map((c) => cardRow(c, role)).join('')}`;
  }
  if (others.length) inner += `<h2>${esc(copy.readOnly)}</h2>${others.map((c) => cardRow(c, role)).join('')}`;
  return `${inner}<div id="rows"></div>${moreHtml(more ? cards.at(-1) : null, params)}`;
}

async function listPage(request, url, env, session) {
  const params = listParams(url);
  const { cards, more } = await listCards(env, params);
  if (isFragment(request)) {
    if (params.before) {
      // "Load more": plain rows for #rows, and a fresh link (or none) swapped in for the old one.
      const rows = cards.map((c) => cardRow(c, session.role, { flat: true })).join('');
      return fragmentResponse(200, `${rows}${moreHtml(more ? cards.at(-1) : null, params, { oob: true })}`);
    }
    return fragmentResponse(200, cardsHtml(cards, more, session.role, params));
  }
  const inner = `${filtersHtml(params.kind)}<div id="cards">${cardsHtml(cards, more, session.role, params)}</div>`;
  return htmlResponse(200, copy.home, inner, { nav: await nav(env, session) });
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
  return `<h2>${esc(copy.links)}</h2><ul>${items}</ul>`;
}

const metaHtml = (card, { oob = false } = {}) =>
  `<p class="meta" id="card-meta"${oob ? ' hx-swap-oob="true"' : ''}>${esc(copy.kind)}: ${esc(copy.kinds[card.kind] ?? card.kind)} · ${esc(copy.status)}: ${esc(card.status)}<br>
${esc(copy.askedBy)}: ${esc(card.created_by)} · ${esc(copy.askedAt)}: ${esc(when(card.created_at))}</p>`;

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(values, key) ? String(values[key]) : whole));

// Labels the annotate script needs; it reads them from data attributes so no string lives in the script.
const annotateLabels = () =>
  Object.entries({
    point: copy.toolPoint, box: copy.toolBox, label: copy.markLabel, note: copy.markNote,
    placeholder: copy.markNotePlaceholder, remove: copy.markRemove, hint: copy.annotateHint, move: copy.markMoveHint,
  })
    .map(([k, v]) => ` data-l-${k}="${esc(v)}"`)
    .join('');

// Every image of the card. Earlier answers' marks are drawn faded in an SVG laid over the image, which needs no
// script. When `interactive`, the annotate script adds the tools on top.
function imagesHtml(card, images, history, { interactive }) {
  if (images.length === 0) return '';
  const figures = images.map((img, i) => {
    const earlier = history.filter((m) => m.image_id === img.id);
    const overlay = earlier.length
      ? `<svg class="overlay" viewBox="0 0 ${img.width} ${img.height}" aria-hidden="true" focusable="false">${markShapes(earlier, img.width, img.height, { opacity: 0.45, color: '#7a7a7a' })}</svg>`
      : '';
    const attrs = interactive
      ? ` data-annotate="marks-field" data-image-id="${esc(img.id)}" data-image-no="${i + 1}"${annotateLabels()}`
      : '';
    const src = `/cards/${esc(encodeURIComponent(card.id))}/images/${esc(encodeURIComponent(img.id))}`;
    const alt = esc(fill(copy.imageAlt, { n: i + 1, total: images.length }));
    return `<figure class="shot"${attrs}><div class="stage"><img src="${src}" width="${img.width}" height="${img.height}" alt="${alt}">${overlay}<div class="layer"></div></div></figure>`;
  });
  return `<h2>${esc(copy.imagesHeading)}</h2>${figures.join('')}`;
}

function earlierMarksHtml(marks, images) {
  if (!marks || marks.length === 0) return '';
  const items = marks
    .map((m) => {
      const at = images.findIndex((img) => img.id === m.image_id);
      const label = fill(copy.earlierMark, { image: at < 0 ? '?' : at + 1, n: m.n, kind: copy.markKinds[m.kind] ?? m.kind });
      return `<li>${esc(label)}${m.note ? `: ${esc(m.note)}` : ''}</li>`;
    })
    .join('');
  return `<ol class="marklist" aria-label="${esc(copy.earlierMarks)}">${items}</ol>`;
}

// The part of the card page an answer changes: earlier answers and the form. It is its own element so
// htmx can swap it after a save; without htmx the form posts, redirects, and the whole page reloads.
async function answersSection(card, env, session, { saved = false } = {}) {
  const { results: answers } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid')
    .bind(card.id)
    .all();
  const options = JSON.parse(card.options_json);
  const images = await listImages(env.DB, card.id);
  const marksOf = await marksByAnswer(env.DB, card.id);
  const history = answers.flatMap((a) => marksOf.get(a.id) ?? []);
  const interactive = card.status !== 'closed' && canAnswer(session.role, card.kind);

  let inner = saved ? `<p class="notice" role="status">${esc(copy.saved)}</p>` : '';
  inner += `<h2>${esc(copy.earlierAnswers)}</h2>`;
  if (answers.length === 0) inner += `<p>${esc(copy.noAnswers)}</p>`;
  for (const a of answers) {
    inner += `<div class="answer"><span class="meta">${esc(a.answered_by)} (${esc(a.answered_by_role)}) · ${esc(when(a.created_at))}</span>
<strong>${esc(a.choice ?? copy.noChoice)}</strong>${a.note ? `<div class="body">${esc(a.note)}</div>` : ''}${earlierMarksHtml(marksOf.get(a.id), images)}</div>`;
  }
  inner += imagesHtml(card, images, history, { interactive });

  if (card.status === 'closed') {
    inner += `<p>${esc(copy.closedCard)}</p>`;
  } else if (!canAnswer(session.role, card.kind)) {
    inner += `<p>${esc(copy.cannotAnswer)}</p>`;
  } else {
    const token = await csrfToken(env, session, card.id);
    const action = `/cards/${esc(encodeURIComponent(card.id))}/answer`;
    const radios = options
      .map((o) => `<label class="opt"><input type="radio" name="choice" value="${esc(o)}"> <span>${esc(o)}</span></label>`)
      .join('');
    inner += `<h2>${esc(copy.answerHeading)}</h2>
<form method="post" action="${action}" hx-post="${action}" hx-target="#answers" hx-swap="outerHTML" hx-disabled-elt="find button">
<input type="hidden" name="csrf" value="${esc(token)}"><input type="hidden" name="marks" id="marks-field" value="">${radios}
<p><label for="note">${esc(copy.note)}</label><textarea id="note" name="note"></textarea></p>
<button type="submit">${esc(copy.submit)}</button></form>`;
  }
  return { html: `<section id="answers">${inner}</section>`, hasImages: images.length > 0 };
}

async function cardPage(id, env, session, saved) {
  const card = await loadCard(env.DB, id);
  let inner = '';
  if (saved) inner += `<p class="notice" role="status">${esc(copy.saved)}</p>`;
  inner += metaHtml(card);
  if (card.body_md) inner += `<div class="body">${esc(card.body_md)}</div>`;
  inner += linksHtml(JSON.parse(card.links_json));
  const section = await answersSection(card, env, session);
  inner += section.html;
  inner += `<p><a class="btn" href="/">${esc(copy.back)}</a></p>`;
  return htmlResponse(200, card.title, inner, { nav: await nav(env, session), annotate: section.hasImages });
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

async function answerCard(id, request, env, ctx, session, deps) {
  const form = await readForm(request);
  await checkForm(request, env, session, id, form);
  const who = { type: 'person', id: session.id, role: session.role };
  const card = await loadAnswerableCard(id, env, who);
  const choice = form.get('choice');
  const note = (form.get('note') ?? '').trim();
  // The annotate script fills the hidden `marks` field with JSON; without the script it stays empty.
  let marks = null;
  const rawMarks = (form.get('marks') ?? '').trim();
  if (rawMarks) {
    try {
      marks = JSON.parse(rawMarks);
    } catch {
      throw new HttpError(400, copy.badMarks);
    }
  }
  await insertAnswer(card, { choice: choice || null, note: note || null, marks }, env, ctx, who, deps);
  if (isFragment(request)) {
    const fresh = await loadCard(env.DB, id);
    return fragmentResponse(200, `${(await answersSection(fresh, env, session, { saved: true })).html}${metaHtml(fresh, { oob: true })}`);
  }
  return redirect(`/cards/${encodeURIComponent(id)}?saved=1`, { status: 303 });
}

async function logout(request, env, session) {
  if (session) {
    await checkForm(request, env, session, 'logout', await readForm(request));
  }
  const inner = `<p>${esc(copy.signedOutBody)}</p><p><a class="btn" href="/login">${esc(copy.signIn)}</a></p>`;
  return htmlResponse(200, copy.signedOutTitle, inner, { cookies: [clearCookie(SESSION_COOKIE)] });
}

export const isPagePath = (pathname) =>
  ['/', '/login', '/auth/callback', '/logout'].includes(pathname) || /^\/cards\/[^/]+(\/answer|\/images\/[^/]+)?$/.test(pathname);

async function route(request, env, ctx, deps) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/login' && method === 'GET') return login(request, env, deps);
  if (pathname === '/auth/callback' && method === 'GET') return callback(request, env, deps);
  if (!sessionConfigured(env)) throw new HttpError(503, copy.notConfigured);

  const session = await getSession(request, env, deps);
  if (pathname === '/logout' && method === 'POST') return logout(request, env, session);

  const card = /^\/cards\/([^/]+)$/.exec(pathname);
  const answer = /^\/cards\/([^/]+)\/answer$/.exec(pathname);
  const image = /^\/cards\/([^/]+)\/images\/([^/]+)$/.exec(pathname);
  const known = pathname === '/' || card || answer || image;
  if (!known) throw new HttpError(404, 'not found');
  if (!session) {
    if (isFragment(request)) {
      return new Response(null, { status: 401, headers: { 'hx-redirect': '/login', 'cache-control': 'no-store' } });
    }
    if (method === 'GET') return redirect('/login');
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
  if (pathname === '/' && method === 'GET') return listPage(request, url, env, session);
  if (image && method === 'GET') return serveImage(env, idOf(image), idOf(image, 2));
  if (card && method === 'GET') return cardPage(idOf(card), env, session, url.searchParams.get('saved') === '1');
  if (answer && method === 'POST') return answerCard(idOf(answer), request, env, ctx, session, deps);
  throw new HttpError(405, 'method not allowed');
}

export async function handlePage(request, env, ctx, deps) {
  try {
    return await route(request, env, ctx, deps);
  } catch (e) {
    if (e instanceof HttpError) return isFragment(request) ? errorFragment(e.status, e.message) : errorPage(e.status, e.message, e.cookies);
    console.error(e);
    return isFragment(request) ? errorFragment(500, copy.errorTitle) : errorPage(500, 'internal error');
  }
}
