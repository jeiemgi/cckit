// The pages outside the app (src/app.js): sign-in and sign-out, an agent's sign-in consent, the Slack link and how
// to connect an agent. The old addresses of the inbox, a card, a drafted answer and the settings open the app.
// Server-rendered HTML with no script beyond static/app-mode.js. Every value that reaches the page goes through `esc`.
import { serveAnswerImage } from './answer-images.js';
import { HttpError, redirect } from './http.js';
import { MANIFEST_PATH, iconPath } from './install.js';
import { serveImage } from './images.js';
import { APP_DESK_PATH, handleApp, isAppPath } from './app.js';
import { ALL, MAIN, deskBySlug, deskCookie, deskList, deskSlug, mayUseAll, mayUseDesk, personDesk, readDeskCookie } from './desks.js';
import { connectClients, signInClients, tokenSetup } from './guide.js';
import { copy } from './lang.js';
import { loadDraft } from './drafts.js';
import { readProject } from './project.js';
import { checkAuthorize, issueCode, redirectWith } from './oauth.js';
import { canRead } from './roles.js';
import { DEFAULT_THEME, readTheme, themeCss } from './theme.js';
import { SIGNED_OUT_PATH, callback, endSessionUrl, login } from './signin.js';
import { completeLink, linkTokenUser, slackConfigured } from './slack.js';
import { SESSION_COOKIE, clearCookie, csrfOk, csrfToken, getSession, sessionConfigured } from './session.js';

// Room for 50 marks of 1000 characters each, URL-encoded, beside the answer's own note.
const MAX_FORM_BYTES = 256 * 1024;
// The few pages left outside the app: daisyUI's theme colours, one readable column.
const CSS = `
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;background:var(--color-base-200);color:var(--color-base-content);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.top{display:flex;align-items:center;min-height:3.5rem;padding:.5rem 1.25rem;border-bottom:1px solid var(--color-base-300);background:var(--color-base-100)}
.brand{font-weight:650;color:inherit;text-decoration:none}.brand-logo{max-height:2rem}
main{max-width:40rem;margin:0 auto;padding:2rem 1.25rem}
h1{font-size:1.5rem;margin:0 0 1rem}
a{color:var(--color-primary)}
form{margin:1rem 0}.btn{min-height:3rem}
ol,ul{padding-left:1.25rem}code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}
pre{overflow-x:auto;padding:.75rem;border-radius:.5rem;background:var(--color-base-100)}
`;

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

// The pages left outside the app (sign-in, sign-out, the agent sign-in consent, the Slack link, errors): one
// column under the project's name, in the desk's colours.
async function htmlResponse(status, title, inner, { cookies = [], formTarget = null } = {}) {
  const page = `<!doctype html><html lang="${esc(copy.lang)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(title)} - ${esc(copy.title)}</title>
${project.favicon ? `<link rel="icon" href="${esc(project.favicon)}">` : ''}<link rel="manifest" href="${MANIFEST_PATH}"><link rel="apple-touch-icon" href="${iconPath(180)}">
<link rel="stylesheet" href="/static/daisyui.css"><style>${CSS}</style>${deskThemeCss ? `<style id="desk-theme">${deskThemeCss}</style>` : ''}<script src="/static/app-mode.js"></script></head>
<body><header class="top">${brandHtml()}</header><main><h1>${esc(title)}</h1>${inner}</main></body></html>`;
  const headers = await securityHeaders('text/html; charset=utf-8', null, formTarget);
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(page, { status, headers });
}

const errorPage = (status, message, cookies = []) => {
  const title = status === 404 ? copy.notFoundTitle : copy.errorTitle;
  const inner = `<p>${esc(message)}</p><p><a class="btn" href="/app">${esc(copy.back)}</a> <a class="btn" href="/login">${esc(copy.signIn)}</a></p>`;
  return htmlResponse(status, title, inner, { cookies });
};

// The project the desk belongs to (src/project.js). Set per request in handlePage, like the clock.
let project = { name: null, logo: null, favicon: null };
// The desk's colour theme (src/theme.js), read once per request in handlePage.
let deskTheme = DEFAULT_THEME;
let deskThemeCss = '';
const brandHtml = () => {
  const name = project.name ?? copy.title;
  return `<a class="brand" href="/">${project.logo ? `<img class="brand-logo" src="${esc(project.logo)}" alt="${esc(name)}">` : esc(name)}</a>`;
};

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(values, key) ? String(values[key]) : whole));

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
  return htmlResponse(200, copy.authorizeTitle, inner, { formTarget: new URL(checked.redirectUri).origin });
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


// Linking a Slack user (see README, Slack): the person opens the link the bot sent and confirms.
async function slackLinkPage(url, env, session, deps) {
  const token = url.searchParams.get('t') || '';
  if (!slackConfigured(env)) throw new HttpError(404, 'not found');
  if (!(await linkTokenUser(env, token, deps))) {
    return htmlResponse(410, copy.slackLinkTitle, `<p>${esc(copy.slackLinkExpired)}</p>`);
  }
  const csrf = await csrfToken(env, session, 'slack-link');
  const inner = `<div class="panel md"><p>${esc(fill(copy.slackLinkAsk, { person: session.id }))}</p></div>
<form method="post" action="/slack/link"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="t" value="${esc(token)}">
<p><button class="btn" type="submit">${esc(copy.slackLinkConfirm)}</button></p></form>`;
  return htmlResponse(200, copy.slackLinkTitle, inner);
}

async function slackLinkDecision(request, env, session, deps) {
  if (!slackConfigured(env)) throw new HttpError(404, 'not found');
  const form = await readForm(request);
  await checkForm(request, env, session, 'slack-link', form);
  const done = await completeLink(env, form.get('t'), session, deps);
  const body = done ? copy.slackLinkDone : copy.slackLinkExpired;
  return htmlResponse(done ? 200 : 410, copy.slackLinkTitle, `<p>${esc(body)}</p>`);
}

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
  return htmlResponse(200, copy.connectTitle, `${connectSteps(url.origin)}<p><a class="btn" href="/app#/ajustes">${esc(copy.connectSeeYours)}</a></p>`);
}

export const isPagePath = (pathname) =>
  isAppPath(pathname) ||
  ['/', '/login', '/auth/callback', '/logout', SIGNED_OUT_PATH, '/connect', '/oauth/authorize', '/connections', '/settings', '/preferences', '/slack/link', '/next'].includes(pathname) ||
  /^\/drafts\/[^/]+$/.test(pathname) ||
  /^\/cards\/[^/]+(\/images\/[^/]+|\/answers\/[^/]+\/images\/[^/]+)?$/.test(pathname);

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
      // /app/all is All (desks.js): every desk's cards, for a person who may use them all.
      const wanted = slugged ? (slugged[1] === ALL ? ALL : deskBySlug(env, slugged[1])) : null;
      if (!wanted || !(await (wanted === ALL ? mayUseAll(env, session) : mayUseDesk(env, session, wanted)))) {
        const here = await personDesk(request, env, session, { all: true });
        return redirect(`/app/${here === ALL ? ALL : deskSlug(env, here)}${url.search}`);
      }
      session.desk = wanted;
    } else {
      session.desk = await personDesk(request, env, session, { all: true });
    }
    // All wears the first desk's colours.
    let css = deskThemeCss;
    if (session.desk !== MAIN && session.desk !== ALL) {
      try {
        css = themeCss(await readTheme(env.DB, session.desk));
      } catch {
        css = '';
      }
    }
    const res = await handleApp(request, env, ctx, deps, session, { themeCss: css, themeHash: css ? await themeHash(css) : '' });
    // Opening a desk's address makes it the one a bare /app and an old card link open next.
    if (slugged && method === 'GET' && res.status === 200 && readDeskCookie(request) !== session.desk) res.headers.append('set-cookie', deskCookie(session.desk));
    return res;
  }

  const card = /^\/cards\/([^/]+)$/.exec(pathname);
  const image = /^\/cards\/([^/]+)\/images\/([^/]+)$/.exec(pathname);
  const attachment = /^\/cards\/([^/]+)\/answers\/([^/]+)\/images\/([^/]+)$/.exec(pathname);
  const draft = /^\/drafts\/([^/]+)$/.exec(pathname);
  // The classic pages are gone: their addresses open the app, which does what each did.
  const toApp = ['/', '/next', '/settings', '/preferences', '/connections'].includes(pathname);
  const known = toApp || pathname === '/oauth/authorize' || pathname === '/slack/link' || card || image || attachment || draft;
  if (!known) throw new HttpError(404, 'not found');
  if (!session) {
    // After sign-in the person comes back here, with the query (an MCP sign-in request) intact.
    if (method === 'GET') return redirect(toApp ? '/login' : `/login?next=${encodeURIComponent(pathname + url.search)}`);
    throw new HttpError(401, copy.signInExpired);
  }
  if (!canRead(session.role)) {
    return htmlResponse(403, copy.noAccessTitle, `<p>${esc(copy.noAccessBody)}</p>`);
  }
  const idOf = (m, group = 1) => {
    try {
      return decodeURIComponent(m[group]);
    } catch {
      throw new HttpError(404, 'not found');
    }
  };
  if (toApp && method === 'GET') return redirect(['/settings', '/preferences', '/connections'].includes(pathname) ? '/app#/ajustes' : '/app');
  if (pathname === '/oauth/authorize' && method === 'GET') return authorizePage(request, url, env, session);
  if (pathname === '/oauth/authorize' && method === 'POST') return authorizeDecision(request, url, env, session, deps);
  if (pathname === '/slack/link' && method === 'GET') return slackLinkPage(url, env, session, deps);
  if (pathname === '/slack/link' && method === 'POST') return slackLinkDecision(request, env, session, deps);
  // A card's link, or a drafted answer's link, opens the card in the app, on the card's desk when the
  // person may use it (desks.js). An image is served only for the desk the person is on.
  session.desk = await personDesk(request, env, session, { all: true });
  let cardId = card || image || attachment ? idOf(card || image || attachment) : null;
  if (draft && method === 'GET') cardId = (await loadDraft(env, deps, idOf(draft), session)).card_id;
  if (!cardId) throw new HttpError(405, 'method not allowed');
  const row = await env.DB.prepare('SELECT desk_id FROM cards WHERE id = ?').bind(cardId).first();
  if (!row) throw new HttpError(404, 'not found');
  if ((card || draft) && method === 'GET') {
    const to = `/app#/c/${encodeURIComponent(cardId)}`;
    if (row.desk_id === session.desk) return redirect(to, { status: 303 });
    if (!(await mayUseDesk(env, session, row.desk_id))) throw new HttpError(404, 'not found');
    // On All the card opens there, without leaving it.
    if (session.desk === ALL) return redirect(to, { status: 303 });
    return redirect(to, { status: 303, cookies: [deskCookie(row.desk_id)] });
  }
  // All shows every desk's cards, so it serves their images too (the person may use every desk).
  if (row.desk_id !== session.desk && !(session.desk === ALL && (await mayUseDesk(env, session, row.desk_id)))) throw new HttpError(404, 'not found');
  const download = url.searchParams.get('download') === '1';
  if (image && method === 'GET') return serveImage(env, cardId, idOf(image, 2), { download });
  if (attachment && method === 'GET') return serveAnswerImage(env, cardId, idOf(attachment, 2), idOf(attachment, 3), { download });
  throw new HttpError(405, 'method not allowed');
}

export async function handlePage(request, env, ctx, deps) {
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
    if (e instanceof HttpError) return errorPage(e.status, e.message, e.cookies);
    console.error(e);
    return errorPage(500, 'internal error');
  }
}
