// The deployment's chat agent, when it has one: a Worker bound as AGENT (a service binding). The desk
// passes /app/api/agent/<path> to it as /api/<path>, with the signed-in person in `x-desk-person`;
// the agent trusts that header because nothing but this desk can reach it. The desk keeps nothing of
// the conversation: the agent stores it. A reply streams back untouched.
import { HttpError } from './http.js';

export const PREFIX = '/app/api/agent/';
const PATHS = [/^me$/, /^settings$/, /^conversations$/, /^conversations\/[0-9a-f-]{36}$/, /^conversations\/[0-9a-f-]{36}\/messages$/];
const WRITES = ['POST', 'PUT', 'PATCH'];

export const hasAgent = (env) => typeof env.AGENT?.fetch === 'function';

export async function proxyAgent(request, env, session) {
  if (!hasAgent(env)) throw new HttpError(404, 'not found');
  const url = new URL(request.url);
  const rest = url.pathname.slice(PREFIX.length);
  if (!PATHS.some((p) => p.test(rest))) throw new HttpError(404, 'not found');
  const method = request.method;
  if (method !== 'GET' && !WRITES.includes(method)) throw new HttpError(405, 'method not allowed');
  if (WRITES.includes(method)) {
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) throw new HttpError(415, 'send application/json');
    const site = request.headers.get('sec-fetch-site');
    const origin = request.headers.get('origin');
    if ((site && site !== 'same-origin') || (origin && origin !== url.origin)) throw new HttpError(403, 'cross-site request');
  }
  const headers = new Headers({ 'x-desk-person': JSON.stringify({ sub: session.id, role: session.role, email: '', name: '' }) });
  if (WRITES.includes(method)) headers.set('content-type', 'application/json');
  return env.AGENT.fetch(new Request(`https://agent/api/${rest}`, {
    method,
    headers,
    body: WRITES.includes(method) ? await request.text() : undefined,
  }));
}
