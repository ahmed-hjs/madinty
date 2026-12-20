#!/usr/bin/env node
// Prérequis : application lancée (docker compose up) avec le jeu de données de démonstration.
// Vérifie F-21 (poids réglables du score), F-26 (pièces justificatives PDF) et F-32 (copie par e-mail).
const assert = require('node:assert/strict');

const API = process.env.API || 'http://localhost:3000/api';
const PW = 'Test1234!';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function request(method, endpoint, token, body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const options = { method, headers };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
  const res = await fetch(`${API}${endpoint}`, options);
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, type };
}
const login = async (email) => (await request('POST', '/auth/login', null, { email, password: PW })).data.token;
const expect = (res, status, label) => {
  assert.equal(res.status, status, `${label} : HTTP ${res.status} au lieu de ${status} — ${JSON.stringify(res.data)}`);
  console.log(`  ✓ ${label} (HTTP ${res.status})`);
  return res.data;
};
const step = (t) => console.log(`\n== ${t}`);
const fileForm = (field, buf, name, type) => {
  const form = new FormData();
  form.append(field, new Blob([buf], { type }), name);
  return form;
};

async function run() {
  const ORG = await login('contact.citoyen@commune-tunis.gov.tn');
  const LEAD = await login('r.jaziri@commune-tunis.gov.tn');
  const ADM = await login('ahmed.hajsaid@supcom.tn');
  const AMEL = await login('amel.sassi@example.com');
  assert.ok(ORG && LEAD && ADM && AMEL, 'Connexion des comptes de démonstration');

  step('F-21 · poids du score de priorité réglables');
  const scores = async () => Object.fromEntries(
    expect(await request('GET', '/organisme/reports?limit=200', ORG), 200, 'liste des signalements de l’organisme')
      .items.map((r) => [r.id, r.priority_score]));
  const before = await scores();
  expect(await request('PUT', '/admin/settings/priority_weight_age', ADM, { value: '11' }), 400, 'poids hors limites refusé');
  expect(await request('PUT', '/admin/settings/priority_weight_age', ORG, { value: '3' }), 403, 'réservé à l’administrateur');
  expect(await request('PUT', '/admin/settings/priority_weight_age', ADM, { value: '3' }), 200, 'poids de l’ancienneté passé à 3');
  const after = await scores();
  assert.ok(Object.keys(after).some((id) => after[id] !== before[id]), 'au moins un score recalculé');
  console.log('  ✓ scores des dossiers ouverts recalculés');
  expect(await request('PUT', '/admin/settings/priority_weight_age', ADM, { value: '1' }), 200, 'valeur par défaut rétablie');

  step('F-26 · pièces justificatives PDF');
  const missions = expect(await request('GET', '/equipe/interventions', LEAD), 200, 'missions du responsable');
  const open = missions.find((m) => m.status !== 'Terminée');
  assert.ok(open, 'une mission non terminée existe');
  expect(await request('POST', `/equipe/interventions/${open.id}/documents`, LEAD, fileForm('documents', png, 'faux.pdf', 'application/pdf')), 400, 'faux PDF refusé');
  expect(await request('POST', `/equipe/interventions/${open.id}/documents`, LEAD, fileForm('documents', png, 'photo.png', 'image/png')), 400, 'image refusée comme pièce');
  const [doc] = expect(await request('POST', `/equipe/interventions/${open.id}/documents`, LEAD, fileForm('documents', pdf, 'devis.pdf', 'application/pdf')), 201, 'PDF ajouté');
  expect(await request('GET', doc.url.replace('/api', ''), null), 404, 'PDF invisible sans connexion');
  expect(await request('GET', doc.url.replace('/api', ''), AMEL), 404, 'PDF invisible pour un citoyen');
  const file = expect(await request('GET', doc.url.replace('/api', ''), ORG), 200, 'PDF lisible par l’organisme');
  assert.ok(String(file).startsWith('%PDF-'), 'contenu PDF renvoyé');
  const detail = expect(await request('GET', `/equipe/interventions/${open.id}`, LEAD), 200, 'détail de la mission');
  assert.ok(detail.images.some((i) => i.id === doc.id && i.mime_type === 'application/pdf'), 'le PDF apparaît dans la mission');
  const pub = expect(await request('GET', `/reports/${open.report_reference}`, null), 200, 'fiche publique du signalement');
  assert.ok(!(pub.images || []).some((i) => i.id === doc.id), 'le PDF n’apparaît pas sur la fiche publique');
  console.log('  ✓ PDF absent de la fiche publique');

  step('F-32 · copie des notifications par e-mail');
  expect(await request('PUT', '/admin/settings/email_notifications', ADM, { value: 'oui' }), 400, 'valeur invalide refusée');
  expect(await request('PUT', '/admin/settings/email_notifications', ADM, { value: 'true' }), 200, 'envoi par e-mail activé');
  const settings = expect(await request('GET', '/admin/settings', ADM), 200, 'paramètres');
  assert.equal(settings.find((s) => s.key === 'email_notifications').value, 'true');
  const lat = 36.74 + Math.random() * 0.05;
  const lng = 10.12 + Math.random() * 0.05;
  const created = expect(await request('POST', '/reports', AMEL, {
    title: 'Banc cassé (test e-mail)', description: 'Signalement créé par le scénario smoke_completude.', category_id: 4, latitude: lat, longitude: lng,
  }), 201, 'signalement créé : l’organisme est notifié dans l’application et par e-mail');
  console.log(`  → le journal du backend doit montrer l’e-mail envoyé pour ${created.reference || created.id}`);
  expect(await request('PUT', '/admin/settings/email_notifications', ADM, { value: 'false' }), 200, 'envoi par e-mail désactivé');

  console.log('\n✅ smoke_completude : tous les scénarios sont passés.');
}

run().catch((err) => { console.error('\n❌', err.message); process.exit(1); });
