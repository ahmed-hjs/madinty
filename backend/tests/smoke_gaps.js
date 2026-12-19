#!/usr/bin/env node
// Scénarios de bout en bout des fonctionnalités « écarts au cahier des charges » :
// regroupement de doublons, « pas un doublon », CRUD organisme, modération, indicateurs, équipes.
// Prérequis : application lancée (docker compose up) avec le jeu de données de démonstration.
const assert = require('node:assert/strict');

const API = process.env.API || 'http://localhost:3000/api';
const PW = 'Test1234!';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function request(method, endpoint, token, body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const options = { method, headers };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
  const res = await fetch(`${API}${endpoint}`, options);
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* corps vide ou binaire */ }
  return { status: res.status, data };
}
const login = async (email) => (await request('POST', '/auth/login', null, { email, password: PW })).data.token;
const expect = (res, status, label) => {
  assert.equal(res.status, status, `${label} : HTTP ${res.status} au lieu de ${status} — ${JSON.stringify(res.data)}`);
  console.log(`  ✓ ${label} (HTTP ${res.status})`);
  return res.data;
};
const step = (t) => console.log(`\n== ${t}`);

async function run() {
  const AMEL = await login('amel.sassi@example.com');
  const YOUSSEF = await login('youssef.ayari@example.com');
  const INES = await login('ines.mansour@example.com');
  const ORG = await login('contact.citoyen@commune-tunis.gov.tn');
  const ADM = await login('ahmed.hajsaid@supcom.tn');
  assert.ok(AMEL && YOUSSEF && INES && ORG && ADM, 'Connexion des comptes de démonstration');

  // Emplacement aléatoire (≈ 5 km autour de Tunis) pour ne pas croiser les exécutions précédentes.
  const lat = 36.74 + Math.random() * 0.05;
  const lng = 10.12 + Math.random() * 0.05;
  const create = (token, title, dLat = 0) => request('POST', '/reports', token, {
    title, description: 'Signalement créé par le scénario smoke_gaps.', category_id: 4, latitude: lat + dLat, longitude: lng,
  });

  step('Doublons : proposition puis regroupement (F-16, F-17, F-20)');
  const A = expect(await create(AMEL, 'Lampadaire éteint (principal)'), 201, 'Amel crée A');
  const B = expect(await create(YOUSSEF, 'Lampadaire éteint (doublon)', 0.0001), 201, 'Youssef crée B à ≈ 11 m');
  const C = expect(await create(INES, 'Lampadaire éteint (autre)', 0.0002), 201, 'Ines crée C à ≈ 22 m');
  let d = expect(await request('GET', `/organisme/reports/${B.id}`, ORG), 200, 'Détail de B');
  const candidate = d.possible_duplicates.find((x) => x.id === A.id);
  assert.ok(candidate, 'A est proposé comme doublon possible de B');
  assert.ok(Number.isInteger(candidate.distance_m) && candidate.status, 'distance et statut présents (F-17)');

  expect(await request('POST', `/organisme/reports/${B.id}/merge`, ORG, { target_id: B.id }), 400, 'Regroupement avec soi-même refusé');
  const merged = expect(await request('POST', `/organisme/reports/${B.id}/merge`, ORG, { target_id: A.id, comment: 'Même lampadaire' }), 200, 'B regroupé avec A');
  assert.equal(merged.duplicate_of_id, A.id);
  d = expect(await request('GET', `/organisme/reports/${B.id}`, ORG), 200, 'B après regroupement');
  assert.equal(d.merged_into.id, A.id);
  assert.ok(d.history.some((h) => h.comment.includes(`Regroupé avec ${A.reference}`)), 'historique du doublon');
  d = expect(await request('GET', `/organisme/reports/${A.id}`, ORG), 200, 'A après regroupement');
  assert.ok(d.merged_reports.some((x) => x.id === B.id), 'A liste B parmi ses doublons');
  assert.ok(d.supports_count >= 1, 'le soutien de l’auteur de B est transféré sur A');
  const map = expect(await request('GET', '/reports?limit=500'), 200, 'Carte publique');
  assert.ok(!map.some((r) => r.id === B.id), 'B absent de la carte');
  const orgList = expect(await request('GET', '/organisme/reports?limit=200', ORG), 200, 'Liste organisme');
  assert.ok(!orgList.items.some((r) => r.id === B.id), 'B absent de la liste de travail');
  const onlyMerged = expect(await request('GET', '/organisme/reports?merged=only&limit=200', ORG), 200, 'Filtre « regroupés »');
  assert.ok(onlyMerged.items.some((r) => r.id === B.id), 'B présent avec le filtre dédié');
  const bPublic = expect(await request('GET', `/reports/${B.reference}`, YOUSSEF), 200, 'Youssef ouvre B');
  assert.equal(bPublic.merged_into.reference, A.reference, 'lien vers le dossier principal côté citoyen');
  expect(await request('POST', `/reports/${B.id}/support`, INES), 409, 'Soutien d’un doublon redirigé vers le principal');

  step('Regroupement refusé : cible close, autre organisme, chaîne');
  expect(await request('POST', `/organisme/reports/${C.id}/merge`, ORG, { target_id: 13 }), 409, 'Cible « Clos » (MD-0013)');
  expect(await request('POST', `/organisme/reports/${C.id}/merge`, ORG, { target_id: 4 }), 404, 'Cible d’un autre organisme (MD-0004, SONEDE)');
  expect(await request('POST', `/organisme/reports/${C.id}/merge`, ORG, { target_id: B.id }), 409, 'Cible elle-même doublon (chaîne)');
  expect(await request('POST', `/organisme/reports/${B.id}/merge`, ORG, { target_id: C.id }), 409, 'Doublon déjà regroupé');

  step('Annulation du regroupement');
  const un = expect(await request('POST', `/organisme/reports/${B.id}/unmerge`, ORG, {}), 200, 'B détaché de A');
  assert.equal(un.status, 'Soumis', 'statut d’origine conservé');
  const orgList2 = expect(await request('GET', '/organisme/reports?limit=200', ORG), 200, 'Liste organisme');
  assert.ok(orgList2.items.some((r) => r.id === B.id), 'B de retour dans la liste');
  expect(await request('POST', `/organisme/reports/${B.id}/unmerge`, ORG, {}), 409, 'Double annulation refusée');

  step('« Ce n’est pas un doublon » (RG-17)');
  d = expect(await request('GET', `/organisme/reports/${C.id}`, ORG), 200, 'Détail de C');
  assert.ok(d.possible_duplicates.some((x) => x.id === A.id), 'A proposé pour C');
  expect(await request('POST', `/organisme/reports/${C.id}/not-duplicate`, ORG, { other_id: A.id }), 200, 'Paire C/A écartée');
  d = expect(await request('GET', `/organisme/reports/${C.id}`, ORG), 200, 'Détail de C');
  assert.ok(!d.possible_duplicates.some((x) => x.id === A.id), 'A n’est plus proposé pour C');
  d = expect(await request('GET', `/organisme/reports/${A.id}`, ORG), 200, 'Détail de A');
  assert.ok(!d.possible_duplicates.some((x) => x.id === C.id), 'C n’est plus proposé pour A (paire symétrique)');

  step('Modération : masquer puis rétablir (F-37)');
  const statsBefore = expect(await request('GET', '/public/stats'), 200, 'Stats publiques');
  expect(await request('POST', `/admin/moderation/reports/${A.id}`, ADM, { action: 'hide' }), 400, 'Masquer sans motif refusé');
  expect(await request('POST', `/admin/moderation/reports/${A.id}`, ADM, { action: 'hide', reason: 'Donnée personnelle visible' }), 200, 'A masqué');
  const statsHidden = expect(await request('GET', '/public/stats'), 200, 'Stats publiques');
  assert.equal(statsHidden.signalements, statsBefore.signalements - 1, 'A exclu de /api/public/stats');
  assert.ok(!(await request('GET', '/reports?limit=500')).data.some((r) => r.id === A.id), 'A absent de la carte');
  expect(await request('GET', `/reports/${A.reference}`), 404, 'A introuvable pour un anonyme');
  expect(await request('GET', `/reports/${A.reference}`, YOUSSEF), 404, 'A introuvable pour un autre citoyen');
  const own = expect(await request('GET', `/reports/${A.reference}`, AMEL), 200, 'A visible pour son auteure');
  assert.equal(own.is_hidden, true);
  assert.equal(own.hidden_reason, 'Donnée personnelle visible');
  expect(await request('GET', `/organisme/reports/${A.id}`, ORG), 200, 'A visible pour l’organisme');
  expect(await request('POST', `/admin/moderation/reports/${A.id}`, ADM, { action: 'restore' }), 200, 'A rétabli');
  assert.equal((await request('GET', '/public/stats')).data.signalements, statsBefore.signalements, 'A de retour dans les stats');

  const form = new FormData();
  form.append('photos', new Blob([png], { type: 'image/png' }), 'photo.png');
  const [img] = expect(await request('POST', `/reports/${C.id}/images`, INES, form), 201, 'Ines ajoute une photo à C');
  expect(await request('POST', `/admin/moderation/images/${img.id}`, ADM, { action: 'hide', reason: 'Visage reconnaissable' }), 200, 'Photo masquée');
  expect(await request('GET', `/images/${img.id}`), 404, 'Photo masquée : 404 pour un anonyme');
  expect(await request('GET', `/images/${img.id}`, INES), 200, 'Photo masquée visible pour son auteure');
  const cPublic = expect(await request('GET', `/reports/${C.reference}`), 200, 'C pour un anonyme');
  assert.ok(!cPublic.images.some((i) => i.id === img.id), 'photo masquée absente de la fiche publique');
  const queue = expect(await request('GET', '/admin/moderation?visibility=hidden&type=images', ADM), 200, 'File de modération (masqués)');
  assert.ok(queue.items.some((i) => i.kind === 'image' && i.id === img.id));
  expect(await request('POST', `/admin/moderation/images/${img.id}`, ADM, { action: 'restore' }), 200, 'Photo rétablie');
  expect(await request('GET', `/images/${img.id}`), 200, 'Photo de nouveau publique');

  step('CRUD organisme (F-36)');
  const suffix = Math.random().toString(36).slice(2, 7);
  const org = expect(await request('POST', '/admin/organizations', ADM, {
    name: `Régie Éclairage Test ${suffix}`, type: 'Test', public_email: `test-${suffix}@example.com`,
  }), 201, 'Création');
  assert.equal(org.slug, `regie-eclairage-test-${suffix}`);
  expect(await request('POST', '/admin/organizations', ADM, { name: 'X', public_email: 'pas-un-email' }), 400, 'Validation serveur');
  const renamed = expect(await request('PATCH', `/admin/organizations/${org.id}`, ADM, { name: `Régie Lumière ${suffix}` }), 200, 'Renommage');
  assert.equal(renamed.slug, `regie-lumiere-${suffix}`, 'slug régénéré');
  expect(await request('GET', `/public/organizations/${renamed.slug}`), 200, 'Page publique au nouveau slug');
  const cat = expect(await request('POST', '/admin/categories', ADM, { label: `Catégorie test ${suffix}`, organization_id: org.id }), 201, 'Catégorie rattachée');
  const refused = expect(await request('DELETE', `/admin/organizations/${org.id}`, ADM), 409, 'Suppression refusée');
  assert.match(refused.error, /catégorie/);
  expect(await request('PATCH', `/admin/categories/${cat.id}`, ADM, { organization_id: 1, is_active: false }), 200, 'Catégorie réaffectée');
  expect(await request('DELETE', `/admin/organizations/${org.id}`, ADM), 204, 'Suppression acceptée');

  step('Indicateurs filtrés (F-34, F-35)');
  const all = expect(await request('GET', '/organisme/indicators', ORG), 200, 'Sans filtre');
  assert.ok(Array.isArray(all.zones) && all.zones.length >= 1 && Array.isArray(all.concentration));
  expect(await request('GET', '/organisme/indicators?category_id=7', ORG), 400, 'Catégorie d’un autre organisme refusée');
  expect(await request('GET', '/organisme/indicators?status=Inconnu', ORG), 400, 'Statut inconnu refusé');
  expect(await request('GET', '/organisme/indicators?from=2026-02-01&to=2026-01-01', ORG), 400, 'Période inversée refusée');
  const byCat = expect(await request('GET', '/organisme/indicators?category_id=4', ORG), 200, 'Filtre catégorie');
  assert.ok(byCat.par_categorie.every((c) => c.category_id === 4));
  const centre = all.zones.find((z) => z.name === 'Centre-ville');
  const byZone = expect(await request('GET', `/organisme/indicators?zone=${centre.id}`, ORG), 200, 'Filtre zone');
  assert.ok(byZone.total > 0 && byZone.par_zone.every((z) => z.zone_id === centre.id));
  const byStatus = expect(await request('GET', '/organisme/indicators?status=Soumis&months=12', ORG), 200, 'Filtre statut');
  assert.equal(byStatus.total, byStatus.a_examiner);
  assert.ok(!JSON.stringify(all).includes('@'), 'aucune adresse e-mail dans les indicateurs (RG-03)');

  step('Équipes (F-24, RG-09)');
  const leads = expect(await request('GET', '/organisme/team-leads', ORG), 200, 'Responsables de l’organisme');
  const gharbi = await login('m.gharbi@sonede.com.tn');
  const me = (await request('GET', '/auth/me', gharbi)).data;
  const gharbiId = me.id ?? me.user?.id;
  expect(await request('POST', '/organisme/teams', ORG, { name: `Équipe test ${suffix}`, members_count: 3, lead_id: gharbiId }), 400, 'Responsable d’un autre organisme refusé');
  const team = expect(await request('POST', '/organisme/teams', ORG, { name: `Équipe test ${suffix}`, domain: 'Voirie', members_count: 3, lead_id: leads[0].id }), 201, 'Création d’équipe');
  expect(await request('PATCH', `/organisme/teams/${team.id}`, ORG, { members_count: 5, lead_id: null }), 200, 'Modification');
  const teams = expect(await request('GET', '/organisme/teams', ORG), 200, 'Liste avec charge');
  assert.ok(teams.every((t) => 'charge' in t && 'members_count' in t));
  const busy = teams.find((t) => t.name === 'Équipe éclairage');
  expect(await request('DELETE', `/organisme/teams/${busy.id}`, ORG), 409, 'Équipe avec interventions actives non supprimable');
  expect(await request('DELETE', `/organisme/teams/${team.id}`, ORG), 204, 'Suppression d’une équipe libre');

  console.log('\n✅ smoke_gaps : tous les scénarios sont passés.');
}

run().catch((err) => {
  console.error('\n❌ smoke_gaps :', err.message);
  process.exit(1);
});
