import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../ebay-deletion-endpoint/worker.js';

const env = { ENDPOINT: 'https://cv-ebay.example.workers.dev', VERIFICATION_TOKEN: 'abcdefghijklmnopqrstuvwxyz0123456789_-AB' };

test('challenge: 200 JSON with sha256(challengeCode + token + endpoint) in that order', async () => {
  const r = await worker.fetch(new Request(`${env.ENDPOINT}?challenge_code=a8628072-3d33-45ee-9004-bee86830a22d`), env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/json');
  const want = crypto.createHash('sha256').update('a8628072-3d33-45ee-9004-bee86830a22d' + env.VERIFICATION_TOKEN + env.ENDPOINT).digest('hex');
  assert.deepEqual(await r.json(), { challengeResponse: want });
});

test('notifications are acknowledged; misconfiguration is reported, never a wrong hash', async () => {
  const r = await worker.fetch(new Request(env.ENDPOINT, { method: 'POST', body: JSON.stringify({ metadata: { topic: 'MARKETPLACE_ACCOUNT_DELETION' }, notification: { data: { username: 'x' } } }), headers: { 'content-type': 'application/json' } }), env);
  assert.equal(r.status, 204);
  const bad = await worker.fetch(new Request(`${env.ENDPOINT}?challenge_code=1`), { ENDPOINT: env.ENDPOINT, VERIFICATION_TOKEN: 'short' });
  assert.equal(bad.status, 500);
  assert.equal((await worker.fetch(new Request(env.ENDPOINT, { method: 'PUT' }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(env.ENDPOINT), env)).status, 200);
});
