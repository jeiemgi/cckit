// Page-level helpers for tests that sign in through the fake issuer and post the answer form.
export const ORIGIN = 'https://desk.example.com';

const cookieHeader = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

export async function send(d, method, path, { jar, form, hx = false, origin = ORIGIN } = {}) {
  const headers = {};
  if (jar) headers.cookie = cookieHeader(jar);
  if (hx) headers['hx-request'] = 'true';
  let body;
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
    if (origin) headers.origin = origin;
  }
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body, redirect: 'manual' }), d.env, d.ctx);
  return { res, status: res.status, text: await res.text() };
}

// Same, for a response that is not text (an image).
export async function sendRaw(d, path, { jar } = {}) {
  const headers = jar ? { cookie: cookieHeader(jar) } : {};
  const res = await d.handler.fetch(new Request(`${ORIGIN}${path}`, { headers, redirect: 'manual' }), d.env, d.ctx);
  return { res, status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
}

export async function signIn(d, role) {
  const start = await send(d, 'GET', '/login');
  const target = new URL(start.res.headers.get('location'));
  const loginCookie = start.res.headers.getSetCookie()[0].split(';')[0].split('=').slice(1).join('=');
  d.issuer.nextIdToken = await d.personToken(role, { nonce: target.searchParams.get('nonce') });
  const back = await send(d, 'GET', `/auth/callback?code=abc&state=${target.searchParams.get('state')}`, {
    jar: { desk_login: loginCookie },
  });
  const session = back.res.headers.getSetCookie().find((c) => c.startsWith('desk_session='));
  return { desk_session: session.split(';')[0].split('=').slice(1).join('=') };
}

export async function seedCard(d, over = {}, agentName = 'planner') {
  const agent = await d.agentToken(agentName);
  const { body } = await d.call('POST', '/api/cards', {
    token: agent,
    body: { kind: 'judge_label', title: 'Label this', body_md: 'Body', options: ['pass', 'fail'], ...over },
  });
  return { card: body, agent };
}

// The last token on the page: the answer form comes after the sign-out form in the header.
export const csrfIn = (html) => [...html.matchAll(/name="csrf" value="([^"]+)"/g)].at(-1)[1];

// The sign-out token the app reads from /app/api/me (its forms post /logout with it).
export async function logoutCsrf(d, jar) {
  return JSON.parse((await send(d, 'GET', '/app/api/me', { jar })).text).logout_csrf;
}
