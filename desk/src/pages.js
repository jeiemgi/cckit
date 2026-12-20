// The pages people use: the list of cards, one card with its answer form, sign-out.
// Server-rendered HTML, no client code. Every value that reaches the page goes through `esc`.

import { insertAnswer, loadAnswerableCard, loadCard } from './answers.js';
import copy from './copy.js';
import { HttpError, redirect } from './http.js';
import { KINDS, canAnswer, canRead } from './roles.js';
import { callback, login } from './signin.js';
import {
  SESSION_COOKIE, clearCookie, csrfOk, csrfToken, getSession, sessionConfigured,
} from './session.js';

const MAX_FORM_BYTES = 64 * 1024;
const LIST_LIMIT = 200;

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

async function htmlResponse(status, title, inner, { nav = '', cookies = [] } = {}) {
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - ${esc(copy.title)}</title>
<style>${CSS}</style></head><body><header><h1>${esc(title)}</h1>${nav}</header><main>${inner}</main></body></html>`;
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'self'; style-src 'sha256-${await styleHash()}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(page, { status, headers });
}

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

async function listPage(env, session) {
  const { results } = await env.DB.prepare(
    "SELECT id, kind, title, created_by, created_at FROM cards WHERE status = 'open' ORDER BY created_at DESC, id LIMIT ?",
  )
    .bind(LIST_LIMIT)
    .all();
  const row = (c) =>
    `<a class="row" href="/cards/${esc(encodeURIComponent(c.id))}">${esc(c.title)}<span class="meta">${esc(c.created_by)} · ${esc(when(c.created_at))}</span></a>`;
  const mine = results.filter((c) => canAnswer(session.role, c.kind));
  const others = results.filter((c) => !canAnswer(session.role, c.kind));

  let inner = `<h2>${esc(copy.toAnswer)}</h2>`;
  if (mine.length === 0) inner += `<p>${esc(results.length === 0 ? copy.noCardsAtAll : copy.nothingToAnswer)}</p>`;
  for (const kind of KINDS) {
    const group = mine.filter((c) => c.kind === kind);
    if (group.length) inner += `<h3>${esc(copy.kinds[kind])}</h3>${group.map(row).join('')}`;
  }
  if (others.length) inner += `<h2>${esc(copy.readOnly)}</h2>${others.map(row).join('')}`;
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

async function cardPage(id, env, session, saved) {
  const card = await loadCard(env.DB, id);
  const { results: answers } = await env.DB.prepare('SELECT * FROM answers WHERE card_id = ? ORDER BY created_at, rowid')
    .bind(id)
    .all();
  const options = JSON.parse(card.options_json);

  let inner = '';
  if (saved) inner += `<p class="notice" role="status">${esc(copy.saved)}</p>`;
  inner += `<p class="meta">${esc(copy.kind)}: ${esc(copy.kinds[card.kind] ?? card.kind)} · ${esc(copy.status)}: ${esc(card.status)}<br>
${esc(copy.askedBy)}: ${esc(card.created_by)} · ${esc(copy.askedAt)}: ${esc(when(card.created_at))}</p>`;
  if (card.body_md) inner += `<div class="body">${esc(card.body_md)}</div>`;
  inner += linksHtml(JSON.parse(card.links_json));

  inner += `<h2>${esc(copy.earlierAnswers)}</h2>`;
  if (answers.length === 0) inner += `<p>${esc(copy.noAnswers)}</p>`;
  for (const a of answers) {
    inner += `<div class="answer"><span class="meta">${esc(a.answered_by)} (${esc(a.answered_by_role)}) · ${esc(when(a.created_at))}</span>
<strong>${esc(a.choice ?? copy.noChoice)}</strong>${a.note ? `<div class="body">${esc(a.note)}</div>` : ''}</div>`;
  }

  if (card.status === 'closed') {
    inner += `<p>${esc(copy.closedCard)}</p>`;
  } else if (!canAnswer(session.role, card.kind)) {
    inner += `<p>${esc(copy.cannotAnswer)}</p>`;
  } else {
    const token = await csrfToken(env, session, card.id);
    const radios = options
      .map((o) => `<label class="opt"><input type="radio" name="choice" value="${esc(o)}"> <span>${esc(o)}</span></label>`)
      .join('');
    inner += `<h2>${esc(copy.answerHeading)}</h2>
<form method="post" action="/cards/${esc(encodeURIComponent(card.id))}/answer">
<input type="hidden" name="csrf" value="${esc(token)}">${radios}
<p><label for="note">${esc(copy.note)}</label><textarea id="note" name="note"></textarea></p>
<button type="submit">${esc(copy.submit)}</button></form>`;
  }
  inner += `<p><a class="btn" href="/">${esc(copy.back)}</a></p>`;
  return htmlResponse(200, card.title, inner, { nav: await nav(env, session) });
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
  await insertAnswer(card, { choice: choice || null, note: note || null }, env, ctx, who, deps);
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
  ['/', '/login', '/auth/callback', '/logout'].includes(pathname) || /^\/cards\/[^/]+(\/answer)?$/.test(pathname);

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
  const known = pathname === '/' || card || answer;
  if (!known) throw new HttpError(404, 'not found');
  if (!session) {
    if (method === 'GET') return redirect('/login');
    throw new HttpError(401, copy.signInExpired);
  }
  if (!canRead(session.role)) {
    return htmlResponse(403, copy.noAccessTitle, `<p>${esc(copy.noAccessBody)}</p>`, { nav: await nav(env, session) });
  }
  const idOf = (m) => {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      throw new HttpError(404, 'not found');
    }
  };
  if (pathname === '/' && method === 'GET') return listPage(env, session);
  if (card && method === 'GET') return cardPage(idOf(card), env, session, url.searchParams.get('saved') === '1');
  if (answer && method === 'POST') return answerCard(idOf(answer), request, env, ctx, session, deps);
  throw new HttpError(405, 'method not allowed');
}

export async function handlePage(request, env, ctx, deps) {
  try {
    return await route(request, env, ctx, deps);
  } catch (e) {
    if (e instanceof HttpError) return errorPage(e.status, e.message, e.cookies);
    console.error(e);
    return errorPage(500, 'internal error');
  }
}
