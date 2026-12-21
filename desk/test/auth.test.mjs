import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUDIENCE, ISSUER, makeDesk, signJwt } from './helpers.mjs';

const get = (d, token) => d.call('GET', '/api/cards', { token });

test('unknown, revoked and missing agent tokens get 401', async () => {
  const d = await makeDesk();
  assert.equal((await get(d, 'dsk_notstored')).status, 401);
  assert.equal((await get(d, undefined)).status, 401);
  const token = await d.agentToken();
  assert.equal((await get(d, token)).status, 200);
  await d.db.prepare('UPDATE agent_tokens SET revoked_at = ?').bind('2026-12-01T00:00:00.000Z').run();
  assert.equal((await get(d, token)).status, 401);
});

test('only the hash of an agent token is stored', async () => {
  const d = await makeDesk();
  const token = await d.agentToken();
  const rows = (await d.db.prepare('SELECT * FROM agent_tokens').all()).results;
  assert.ok(!JSON.stringify(rows).includes(token));
});

test('RS256 and ES256 ID tokens verify', async () => {
  const d = await makeDesk();
  assert.equal((await get(d, await d.personToken('admin'))).status, 200);
  assert.equal((await get(d, await d.personToken('admin', {}, d.ec))).status, 200);
});

test('a forged signature gets 401', async () => {
  const d = await makeDesk();
  const token = await d.personToken('superadmin');
  const [h, p, s] = token.split('.');
  const forgedClaims = Buffer.from(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: 'x', exp: d.nowSec() + 3600, desk_role: 'superadmin' })).toString('base64url');
  assert.equal((await get(d, `${h}.${forgedClaims}.${s}`)).status, 401);
  assert.equal((await get(d, `${h}.${p}.${s.slice(0, -4)}AAAA`)).status, 401);
  // Signed by a key the issuer never published.
  const other = await (await import('./helpers.mjs')).makeKey('RS256', 'rsa-1');
  const rogue = await signJwt(other, { iss: ISSUER, aud: AUDIENCE, sub: 'x', exp: d.nowSec() + 3600, desk_role: 'admin' });
  assert.equal((await get(d, rogue)).status, 401);
});

test('alg none and HS256 are refused', async () => {
  const d = await makeDesk();
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = b({ iss: ISSUER, aud: AUDIENCE, sub: 'x', exp: d.nowSec() + 3600, desk_role: 'admin' });
  assert.equal((await get(d, `${b({ alg: 'none' })}.${claims}.`)).status, 401);
  assert.equal((await get(d, `${b({ alg: 'HS256', kid: 'rsa-1' })}.${claims}.AAAA`)).status, 401);
});

test('wrong issuer, wrong audience, expired and not-yet-valid tokens get 401', async () => {
  const d = await makeDesk();
  assert.equal((await get(d, await d.personToken('admin', { iss: 'https://evil.example.com/' }))).status, 401);
  assert.equal((await get(d, await d.personToken('admin', { aud: 'someone-else' }))).status, 401);
  assert.equal((await get(d, await d.personToken('admin', { aud: ['x', AUDIENCE] }))).status, 200);
  assert.equal((await get(d, await d.personToken('admin', { exp: d.nowSec() - 120 }))).status, 401);
  assert.equal((await get(d, await d.personToken('admin', { exp: d.nowSec() - 30 }))).status, 200, 'inside the 60 s skew');
  assert.equal((await get(d, await d.personToken('admin', { nbf: d.nowSec() + 600 }))).status, 401);
  assert.equal((await get(d, await d.personToken('admin', { nbf: d.nowSec() + 30 }))).status, 200, 'inside the 60 s skew');
  const { exp, ...noExp } = { iss: ISSUER, aud: AUDIENCE, sub: 'x', desk_role: 'admin' };
  assert.equal((await get(d, await signJwt(d.rsa, noExp))).status, 401);
  void exp;
});

test('the role claim name is configurable', async () => {
  const d = await makeDesk();
  d.env.OIDC_ROLE_CLAIM = 'groups_role';
  assert.equal((await get(d, await d.personToken('admin'))).status, 403, 'default claim is no longer read');
  assert.equal((await get(d, await d.personToken('admin', { groups_role: 'trainer' }))).status, 200);
});

test('an unconfigured desk refuses ID tokens', async () => {
  const d = await makeDesk();
  const token = await d.personToken('admin');
  d.env.OIDC_ISSUER = '';
  assert.equal((await get(d, token)).status, 401);
});

test('the JWKS is fetched once and cached', async () => {
  const d = await makeDesk();
  let jwksFetches = 0;
  const { createHandler } = await import('../src/index.js');
  const handler = createHandler({
    now: () => new Date(d.clock.t),
    fetch: async () => {
      jwksFetches += 1;
      return new Response(JSON.stringify({ keys: [d.rsa.jwk] }));
    },
  });
  const token = await d.personToken('admin');
  for (let i = 0; i < 3; i += 1) {
    const res = await handler.fetch(new Request('https://desk.example.com/api/cards', { headers: { authorization: `Bearer ${token}` } }), d.env, d.ctx);
    assert.equal(res.status, 200);
  }
  assert.equal(jwksFetches, 1);
});
