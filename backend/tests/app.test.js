require('./helpers/env');
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/config/db');

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.pool.end();
});

const call = (path, options) => fetch(base + path, options);
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('une route inconnue renvoie 404 en JSON', async () => {
  const res = await call('/api/inexistante');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Route introuvable.' });
});

test('/api/health renvoie 503 quand la base est injoignable', async () => {
  const res = await call('/api/health');
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { status: 'error', db: 'down' });
});

test('les en-têtes de sécurité helmet sont présents', async () => {
  const res = await call('/api/inexistante');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('le CORS autorise l\'origine du frontend', async () => {
  const res = await call('/api/inexistante', { headers: { Origin: 'http://localhost:4200' } });
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:4200');
});

test('un JSON invalide renvoie 400', async () => {
  const res = await call('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{pas du json' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'JSON invalide.' });
});

for (const path of [
  '/api/auth/me',
  '/api/reports/mine',
  '/api/reports/supported',
  '/api/notifications',
  '/api/organisme/reports',
  '/api/organisme/interventions',
  '/api/equipe/interventions',
  '/api/admin/users',
  '/api/admin/audit-logs',
  '/api/admin/moderation',
  '/api/organisme/teams',
  '/api/organisme/indicators?zone=1',
  '/api/organisme/me',
]) {
  test(`${path} exige une authentification (401)`, async () => {
    const res = await call(path);
    assert.equal(res.status, 401);
  });
}

test('l\'inscription refuse un mot de passe faible (400)', async () => {
  const res = await call('/api/auth/register', json({ full_name: 'Test', email: 'test@example.com', password: 'faible', privacy_accepted: true }));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'Données invalides.');
  assert.ok(body.details.some((d) => d.champ === 'password'));
});

test('l\'inscription exige le consentement à la politique de confidentialité (400)', async () => {
  const res = await call('/api/auth/register', json({ full_name: 'Test', email: 'test@example.com', password: 'Motdepasse1', privacy_accepted: false }));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.ok(body.details.some((d) => d.champ === 'privacy_accepted'));
});

test('la connexion avec un e-mail invalide renvoie un message générique (401)', async () => {
  const res = await call('/api/auth/login', json({ email: 'invalide', password: 'x' }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Identifiants invalides.' });
});

for (const [method, path] of [
  ['POST', '/api/organisme/reports/1/merge'],
  ['POST', '/api/organisme/reports/1/unmerge'],
  ['POST', '/api/organisme/reports/1/not-duplicate'],
  ['POST', '/api/organisme/teams'],
  ['PATCH', '/api/organisme/teams/1'],
  ['DELETE', '/api/organisme/teams/1'],
  ['POST', '/api/admin/organizations'],
  ['PATCH', '/api/admin/organizations/1'],
  ['DELETE', '/api/admin/organizations/1'],
  ['POST', '/api/admin/moderation/reports/1'],
  ['POST', '/api/admin/moderation/images/1'],
]) {
  test(`${method} ${path} exige une authentification (401)`, async () => {
    const res = await call(path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' });
    assert.equal(res.status, 401);
  });
}

const { slugify } = require('../src/lib/slug');
const { teamLoad } = require('../src/lib/teams');
const { resolvePeriod } = require('../src/lib/period');

test('slugify : minuscules, sans accents ni apostrophes, tirets', () => {
  assert.equal(slugify('Municipalité de Tunis'), 'municipalite-de-tunis');
  assert.equal(slugify('Office National de l’Assainissement'), 'office-national-de-l-assainissement');
  assert.equal(slugify('  STEG — Électricité & Gaz  '), 'steg-electricite-gaz');
  assert.equal(slugify('!!!'), 'organisme');
  assert.ok(slugify('a'.repeat(200)).length <= 80);
});

test('charge d’équipe : (en cours + ½ à faire) / membres', () => {
  assert.equal(teamLoad({ en_cours: 5, a_faire: 4, members_count: 8 }), 88);
  assert.equal(teamLoad({ en_cours: 0, a_faire: 0, members_count: 3 }), 0);
  assert.equal(teamLoad({ en_cours: 2, a_faire: 0, members_count: 0 }), null);
});

test('période des indicateurs : months ou from/to, contrôlés', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const p = resolvePeriod({ months: 3 }, now);
  assert.equal(p.label, '3 derniers mois');
  assert.equal(p.from.toISOString().slice(0, 7), '2026-03');
  assert.equal(resolvePeriod({}, now).months, 6);
  const q = resolvePeriod({ from: '2026-01-01', to: '2026-01-31' });
  assert.equal(q.to.toISOString(), '2026-01-31T23:59:59.999Z');
  assert.throws(() => resolvePeriod({ from: '2026-02-01', to: '2026-01-01' }), { status: 400 });
  assert.throws(() => resolvePeriod({ from: '2026-01-01' }), { status: 400 });
  assert.throws(() => resolvePeriod({ months: 2, from: '2026-01-01', to: '2026-01-02' }), { status: 400 });
  assert.throws(() => resolvePeriod({ from: '2020-01-01', to: '2026-01-02' }), { status: 400 });
});
